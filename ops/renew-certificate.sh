#!/usr/bin/env bash
set -euo pipefail

state=/var/lib/golden-hour/tls
ip=114.66.0.56
restart=true
for arg in "$@"; do
  case "$arg" in
    --no-restart) restart=false ;;
    *) printf 'Unknown argument: %s\n' "$arg" >&2; exit 2 ;;
  esac
done

install -d -o root -g golden-hour -m 0750 "$state"
exec 9>"$state/.renew.lock"
flock 9
cert="$state/current/dev-cert.pem"
key="$state/current/dev-key.pem"
if [[ -s "$cert" && -s "$key" ]] &&
   openssl x509 -in "$cert" -noout -checkend 259200 >/dev/null 2>&1 &&
   openssl x509 -in "$cert" -noout -checkip "$ip" >/dev/null 2>&1; then
  cert_pub=$(openssl x509 -in "$cert" -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256)
  key_pub=$(openssl pkey -in "$key" -pubout -outform DER | openssl dgst -sha256)
  if [[ "$cert_pub" == "$key_pub" ]]; then
    printf 'Certificate valid for more than 3 days; no renewal needed.\n'
    exit 0
  fi
fi

next=$(mktemp -d "$state/cert-XXXXXXXX")
trap 'rm -rf -- "$next"; rm -f -- "$state/.current-$$"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -sha256 -days 13 -subj "/CN=$ip" \
  -addext "subjectAltName=IP:$ip,IP:127.0.0.1,IP:::1,DNS:localhost" \
  -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature' \
  -addext 'extendedKeyUsage=serverAuth' \
  -keyout "$next/dev-key.pem" -out "$next/dev-cert.pem"
openssl x509 -in "$next/dev-cert.pem" -noout -checkend 259200
chown -R root:golden-hour "$next"
chmod 0750 "$next"
chmod 0640 "$next/dev-key.pem"
chmod 0644 "$next/dev-cert.pem"
ln -s "$(basename "$next")" "$state/.current-$$"
mv -Tf "$state/.current-$$" "$state/current"
trap - EXIT
printf 'Installed certificate: '
openssl x509 -in "$cert" -noout -enddate -fingerprint -sha256
if "$restart" && systemctl is-active --quiet golden-hour.service; then
  flock -u 9
  systemctl restart golden-hour.service
fi
