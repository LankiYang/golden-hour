package game

import (
	"bytes"
	"testing"
	"time"
)

func TestCompactSnapshotNegotiation(t *testing.T) {
	h := NewHub(floorWorld())
	version := len(weaponProtocolLimits)
	packed, plain, old := &testPeer{}, &testPeer{}, &testPeer{}
	a, err := h.Join(Hello{Create: true, ShotAcks: true, WeaponProtocol: version, CompactSnapshots: true}, packed)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.Join(Hello{Room: a.Room, ShotAcks: true, WeaponProtocol: version}, plain); err != nil {
		t.Fatal(err)
	}
	if _, err = h.Join(Hello{Room: a.Room, ShotAcks: true, WeaponProtocol: version - 1, CompactSnapshots: true}, old); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 2; i++ {
		h.Tick(h.Started.Add(time.Duration(i) * time.Second / TickRate))
	}
	if len(packed.data) < SnapshotHeader || packed.data[3] != 5 || plain.data[3] != 4 || old.data[3] != 4 || !bytes.Equal(packed.data, compactSnapshot(plain.data)) {
		t.Fatal("mixed room did not negotiate per peer")
	}
	h.Disconnect(a)
	resumed := &testPeer{}
	if _, err = h.Join(Hello{Room: a.Room, Resume: h.Rooms[a.Room].Players[a.ID].Token, CompactSnapshots: true, WeaponProtocol: version}, resumed); err != nil {
		t.Fatal(err)
	}
	for i := 3; i <= 4; i++ {
		h.Tick(h.Started.Add(time.Duration(i) * time.Second / TickRate))
	}
	if len(resumed.data) < SnapshotHeader || resumed.data[3] != 2 {
		t.Fatal("resumed without shot ACKs but inherited compressed layout")
	}
}

func TestCompactSnapshotEncoding(t *testing.T) {
	dense := bytes.Repeat([]byte{255}, SnapshotHeader+68)
	dense[3] = 4
	if got := compactSnapshot(dense); !bytes.Equal(got, dense) {
		t.Fatal("dense packet expanded")
	}
	raw := make([]byte, SnapshotHeader+12)
	raw[3] = 4
	copy(raw[SnapshotHeader:], []byte{2, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 7})
	got := compactSnapshot(raw)
	if got[3] != 5 || raw[3] != 4 || !bytes.Equal(got[SnapshotHeader:], []byte{129, 2, 8, 8, 7}) {
		t.Fatal("mask order or partial tail corrupted")
	}
}
