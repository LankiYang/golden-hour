#!/usr/bin/env bash
# Syncs the host's Let's Encrypt short-lived IP certificate into a golden-hour
# group-readable directory using atomic rename so the Go server's TLS reloader
# picks up renewals with zero downtime and without modifying source permissions.
set -euo pipefail

SRC_DIR="${GH_TLS_SRC_DIR:-/etc/cs2-tls/prod/certificates}"
DST_DIR="${GH_TLS_DST_DIR:-/etc/golden-hour/tls}"
IP="${GH_TLS_IP:-111.170.156.109}"
GROUP="${GH_TLS_GROUP:-golden-hour}"

SRC_CRT="$SRC_DIR/$IP.crt"
SRC_KEY="$SRC_DIR/$IP.key"
DST_CRT="$DST_DIR/$IP.crt"
DST_KEY="$DST_DIR/$IP.key"

if [ ! -s "$SRC_CRT" ] || [ ! -s "$SRC_KEY" ]; then
  echo "missing source certificate or key under $SRC_DIR" >&2
  exit 1
fi

install -d -m 0750 -o root -g "$GROUP" "$DST_DIR"

if [ -f "$DST_CRT" ] && [ -f "$DST_KEY" ] &&
   cmp -s "$SRC_CRT" "$DST_CRT" && cmp -s "$SRC_KEY" "$DST_KEY"; then
  exit 0
fi

TMP_CRT=$(mktemp "$DST_DIR/.${IP}.crt.XXXXXX")
TMP_KEY=$(mktemp "$DST_DIR/.${IP}.key.XXXXXX")
cleanup() { rm -f "$TMP_CRT" "$TMP_KEY"; }
trap cleanup EXIT

install -m 0640 -o root -g "$GROUP" "$SRC_CRT" "$TMP_CRT"
install -m 0640 -o root -g "$GROUP" "$SRC_KEY" "$TMP_KEY"
mv -f "$TMP_KEY" "$DST_KEY"
mv -f "$TMP_CRT" "$DST_CRT"
trap - EXIT
