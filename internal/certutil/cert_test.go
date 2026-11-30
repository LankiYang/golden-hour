package certutil

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDevelopmentCertificatePinning(t *testing.T) {
	dir := t.TempDir()
	cert, hash, dev, err := Load("", "", dir)
	if err != nil || !dev || hash == "" {
		t.Fatal("development certificate", err)
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := leaf.PublicKey.(*ecdsa.PublicKey); !ok {
		t.Fatal("certificate must use ECDSA for browser pinning")
	}
	if leaf.NotAfter.Sub(leaf.NotBefore) > 14*24*time.Hour || time.Now().Before(leaf.NotBefore) {
		t.Fatal("invalid WebTransport certificate validity")
	}
	if err := leaf.VerifyHostname("localhost"); err != nil {
		t.Fatal(err)
	}
	_, same, _, err := Load("", "", dir)
	if err != nil || same != hash {
		t.Fatal("certificate hash changed across restarts")
	}
	info, err := os.Stat(filepath.Join(dir, "dev-key.pem"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("private key permissions", err)
	}
	if _, _, _, err = Load("missing.pem", "", dir); err == nil {
		t.Fatal("incomplete production keypair accepted")
	}
}

func writeSelfSignedIP(t *testing.T, certPath, keyPath string, serialNum int64) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	tmpl := x509.Certificate{
		SerialNumber: big.NewInt(serialNum),
		Subject:      pkix.Name{CommonName: "test-ip"},
		NotBefore:    now.Add(-time.Hour),
		NotAfter:     now.Add(6 * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("111.170.156.109")},
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER}), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestReloaderHotSwapsCertificate(t *testing.T) {
	dir := t.TempDir()
	certPath := filepath.Join(dir, "ip.crt")
	keyPath := filepath.Join(dir, "ip.key")
	writeSelfSignedIP(t, certPath, keyPath, 101)

	reloader, err := NewReloader(certPath, keyPath, time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	first, err := reloader.GetCertificate(&tls.ClientHelloInfo{})
	if err != nil {
		t.Fatal(err)
	}
	leaf1, err := x509.ParseCertificate(first.Certificate[0])
	if err != nil || leaf1.SerialNumber.Int64() != 101 {
		t.Fatalf("expected serial 101, got %v (%v)", leaf1, err)
	}

	// Replace with renewed cert (different mtime & serial) and verify hot-reload.
	time.Sleep(5 * time.Millisecond)
	writeSelfSignedIP(t, certPath, keyPath, 202)
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(certPath, future, future)
	_ = os.Chtimes(keyPath, future, future)

	second, err := reloader.GetCertificate(&tls.ClientHelloInfo{})
	if err != nil {
		t.Fatal(err)
	}
	leaf2, err := x509.ParseCertificate(second.Certificate[0])
	if err != nil || leaf2.SerialNumber.Int64() != 202 {
		t.Fatalf("expected hot-reloaded serial 202, got %v (%v)", leaf2, err)
	}

	// Corrupting the file mid-write must keep serving the last good certificate.
	time.Sleep(5 * time.Millisecond)
	if err := os.WriteFile(certPath, []byte("truncated"), 0600); err != nil {
		t.Fatal(err)
	}
	third, err := reloader.GetCertificate(&tls.ClientHelloInfo{})
	if err != nil {
		t.Fatal(err)
	}
	leaf3, err := x509.ParseCertificate(third.Certificate[0])
	if err != nil || leaf3.SerialNumber.Int64() != 202 {
		t.Fatalf("expected fallback to serial 202 on partial write, got %v (%v)", leaf3, err)
	}
}
