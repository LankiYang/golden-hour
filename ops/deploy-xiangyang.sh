#!/usr/bin/env bash
# Atomic build, upload, cutover, verification, and rollback tool for Golden Hour
# on Xiangyang production host (xiangyang-109 / 111.170.156.109:8008).
#
# Usage:
#   ./ops/deploy-xiangyang.sh --status
#   ./ops/deploy-xiangyang.sh <release-name> [--skip-tests]
#   ./ops/deploy-xiangyang.sh --rollback <backup-dir-on-server>
#
# Guarantees:
#   - Uses strict SSH host key verification (never disables StrictHostKeyChecking)
#     over a single multiplexed ControlMaster with connection-reset retry.
#   - Syncs directly from repo source (INCLUDING assets/maps/**/gameplay.json
#     required by loadStatic; NEVER uses stripped bin/toy/assets).
#   - Uses rsync --link-dest against the current active release to avoid
#     re-uploading unchanged map/model binaries or wasting server disk space.
#   - Verifies exact SHA-256 of the cross-compiled Linux amd64 server binary.
#   - Preserves /etc/golden-hour/admin.env, /etc/golden-hour/tls/*,
#     /var/lib/golden-hour/moderation/bans.json, golden-hour-stun.service,
#     and co-located CS2 Nginx services.
#   - Backs up app symlink + systemd unit before cutover and polls /api/health
#     (up to 20s) + CORS + redirect + ports + moderation after restart.
set -euo pipefail

HOST="${GH_DEPLOY_HOST:-xiangyang-109}"
PUBLIC_URL="${GH_PUBLIC_URL:-https://111.170.156.109:8008}"
TOY_ORIGIN="${GH_TOY_ORIGIN:-https://www.bilibilitoy.com}"
TOY_PLAYER_URL="${GH_TOY_PLAYER_URL:-https://www.bilibili.com/toy/golden-hour/index.html}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

CTRL=""
STAGING=""

cleanup() {
  if [ -n "$CTRL" ]; then
    ssh -o StrictHostKeyChecking=yes -o "ControlPath=$CTRL" -O exit "$HOST" 2>/dev/null || true
    rm -f "$CTRL"
  fi
  if [ -n "$STAGING" ] && [ -d "$STAGING" ]; then
    rm -rf "$STAGING"
  fi
}
trap cleanup EXIT

open_ssh_master() {
  CTRL="/tmp/gh-ssh-deploy-$$"
  for i in 1 2 3 4 5; do
    if ssh -o StrictHostKeyChecking=yes -o ControlMaster=yes -o "ControlPath=$CTRL" -o ControlPersist=120 -fN "$HOST"; then
      return 0
    fi
    echo "[deploy] SSH retry $i/5..." >&2
    sleep 2
  done
  echo "[deploy] ERROR: failed to open SSH connection to $HOST" >&2
  exit 1
}

rssh() {
  ssh -o StrictHostKeyChecking=yes -o "ControlPath=$CTRL" "$HOST" "$@"
}

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

show_status() {
  open_ssh_master
  echo "=== XIANGYANG LIVE STATUS ($HOST / $PUBLIC_URL) ==="
  local catalog_sha
  catalog_sha="$(sha256sum "$REPO_ROOT/client/weapon-catalog.js" | awk '{print $1}')"
  rssh bash -s "$catalog_sha" <<'REMOTE'
set -euo pipefail
PID="$(systemctl show -p MainPID --value golden-hour)"
echo "ActiveState : $(systemctl show -p ActiveState --value golden-hour) ($(systemctl show -p SubState --value golden-hour)), NRestarts=$(systemctl show -p NRestarts --value golden-hour), MainPID=$PID"
echo "AppSymlink  : $(readlink -f /opt/golden-hour/app)"
if [ "$PID" -gt 0 ] 2>/dev/null; then
  echo "ProcExe     : $(readlink -f "/proc/$PID/exe")"
  echo "BinarySHA256: $(sha256sum "/proc/$PID/exe" | awk '{print $1}')"
fi
if [ "$(sha256sum /opt/golden-hour/app/client/weapon-catalog.js | awk '{print $1}')" = "$1" ]; then
  echo "WeaponCatalog: matches local checkout"
else
  echo "WeaponCatalog: WARNING deployed catalog differs from local checkout"
fi
echo "Companion   : stun=$(systemctl is-active golden-hour-stun), cert-timer=$(systemctl is-active cs2-ip-cert-renew.timer)"
echo "CertDates   : $(openssl x509 -in /etc/golden-hour/tls/111.170.156.109.crt -noout -dates | tr '\n' ' ')"
echo "Releases    : $(ls -1t /opt/golden-hour/releases | tr '\n' ' ')"
echo "Backups     : $(ls -1t /opt/golden-hour/backups | head -n 5 | tr '\n' ' ')"
REMOTE
  echo "Health      : $(curl -fsS "$PUBLIC_URL/api/health")"
  echo "Rooms       : $(curl -fsS "$PUBLIC_URL/api/rooms")"
  if command -v toy >/dev/null 2>&1; then
    echo "ToyStatus   : $(toy mylist --json 2>/dev/null | python3 -c 'import sys,json; items=json.load(sys.stdin).get("list",[]); m=[x for x in items if str(x.get("id"))=="54263300497408"]; print(json.dumps({k:m[0][k] for k in ("id","title","status","mtime","url")}, ensure_ascii=False) if m else "not-found")' 2>/dev/null || echo unavailable)"
  fi
}

verify_public() {
  echo "=== VERIFY PUBLIC ENDPOINTS ($PUBLIC_URL) ==="
  local ok=0
  for i in $(seq 1 20); do
    if HEALTH="$(curl -fsS "$PUBLIC_URL/api/health" 2>/dev/null)" && echo "$HEALTH" | grep -q '"status":"ok"'; then
      echo "Health (${i}s): $HEALTH"
      ok=1
      break
    fi
    sleep 1
  done
  if [ "$ok" -ne 1 ]; then
    echo "[deploy] ERROR: $PUBLIC_URL/api/health did not become healthy within 20s!" >&2
    rssh "journalctl -u golden-hour -n 30 --no-pager" >&2 || true
    return 1
  fi

  echo "Config      : $(curl -fsS "$PUBLIC_URL/api/config")"
  echo "Rooms       : $(curl -fsS "$PUBLIC_URL/api/rooms")"

  local cors_hdr
  cors_hdr="$(curl -fsS -D - -o /dev/null -H "Origin: $TOY_ORIGIN" "$PUBLIC_URL/api/config" | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)"
  echo "CORS GET    : $cors_hdr"
  echo "$cors_hdr" | grep -qi "$TOY_ORIGIN"

  local bad_code
  bad_code="$(curl -sS -o /dev/null -w '%{http_code}' -H "Origin: https://evil.example" "$PUBLIC_URL/api/config")"
  echo "BadOrigin   : HTTP $bad_code (expect 403)"
  [ "$bad_code" = "403" ]

  local redir_loc
  redir_loc="$(curl -sS -D - -o /dev/null "$PUBLIC_URL/" | tr -d '\r' | grep -i '^location:' || true)"
  echo "RootRedirect: $redir_loc"
  echo "$redir_loc" | grep -q "$TOY_PLAYER_URL"

  rssh bash -s "${1:-rollback}" <<'REMOTE'
set -euo pipefail
PID="$(systemctl show -p MainPID --value golden-hour)"
echo "RemotePID   : $PID (NRestarts=$(systemctl show -p NRestarts --value golden-hour))"
if [ "$1" != rollback ]; then
  running_sha="$(sha256sum "/proc/$PID/exe" | awk '{print $1}')"
  echo "RunningSHA256: $running_sha"
  [ "$running_sha" = "$1" ] || { echo "Running binary differs from staged server" >&2; exit 1; }
fi
echo "RemoteApp   : $(readlink -f /opt/golden-hour/app)"
echo "RemoteExe   : $(readlink -f "/proc/$PID/exe")"
systemctl is-active --quiet golden-hour
systemctl is-active --quiet golden-hour-stun
systemctl is-active --quiet cs2-ip-cert-renew.timer
ss -lntup | grep -E ":(8008|8009|443)\b" || true
python3 /opt/golden-hour/app/ops/moderate.py --local-insecure players >/dev/null
echo "Moderation  : OK (players endpoint verified)"
REMOTE
}

do_rollback() {
  local bkp="$1"
  if [ -z "$bkp" ]; then
    echo "ERROR: --rollback requires a backup directory path on $HOST" >&2
    exit 1
  fi
  open_ssh_master
  echo "=== ROLLING BACK TO $bkp ==="
  rssh bash -s "$bkp" <<'REMOTE'
set -euo pipefail
BKP="$1"
test -f "$BKP/app.target"
test -f "$BKP/golden-hour.service"
OLD_APP="$(cat "$BKP/app.target")"
test -d "$OLD_APP"

ln -sfn "$OLD_APP" /opt/golden-hour/.app.rollback
mv -Tf /opt/golden-hour/.app.rollback /opt/golden-hour/app
cp -a "$BKP/golden-hour.service" /etc/systemd/system/golden-hour.service
chmod 0644 /etc/systemd/system/golden-hour.service
systemctl daemon-reload
systemctl reset-failed golden-hour || true
systemctl restart golden-hour
REMOTE
  verify_public
  echo "=== ROLLBACK VERIFIED ==="
}

do_deploy() {
  local rel="$1"
  local skip_tests="$2"

  if ! [[ "$rel" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "ERROR: invalid release name '$rel' (allowed: A-Z a-z 0-9 . _ -)" >&2
    exit 1
  fi

  cd "$REPO_ROOT"
  node --input-type=module -e 'import { checkWeaponCatalog } from "./tools/sync-weapon-catalog.mjs"; await checkWeaponCatalog()'
  if [ "$skip_tests" != "1" ]; then
    echo "=== 1. RUN LOCAL GO TESTS ==="
    go test -count=1 ./...
  else
    echo "=== 1. SKIPPED LOCAL GO TESTS (--skip-tests) ==="
  fi

  STAGING="$(mktemp -d "/tmp/gh-release-${rel}-XXXXXX")"
  echo "=== 2. CROSS-COMPILE LINUX AMD64 SERVER ==="
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -o "$STAGING/server" ./cmd/server
  chmod 0755 "$STAGING/server"
  local local_sha
  local_sha="$(sha256sum "$STAGING/server" | awk '{print $1}')"
  echo "BinarySHA256: $local_sha"

  echo "=== 3. STAGE CLEAN RUNTIME SOURCE (INCLUDING gameplay.json) ==="
  mkdir -p "$STAGING/source/ops" "$STAGING/source/dist"
  cp "$REPO_ROOT/index.html" "$REPO_ROOT/i18n-zh.js" "$STAGING/source/"
  cp "$REPO_ROOT/dist/game.js" "$STAGING/source/dist/game.js"
  rsync -a --exclude 'embed.go' "$REPO_ROOT/assets/" "$STAGING/source/assets/"
  if [ "${GH_CORDON_FIELD:-0}" = 1 ]; then
    bash "$REPO_ROOT/ops/stage-field.sh" "$STAGING/source"
  fi
  rsync -a --exclude 'cordon-halsey.webp' --exclude '*.test.js' --exclude '*.test.mjs' "$REPO_ROOT/client/" "$STAGING/source/client/"
  cp "$REPO_ROOT/ops/moderate.py" "$REPO_ROOT/ops/sync-ip-cert.sh" "$STAGING/source/ops/"
  chmod 0755 "$STAGING/source/ops/sync-ip-cert.sh"

  # Guard against stripped bin/toy assets missing server-required gameplay.json
  for required in \
    "assets/maps/catalog.json" \
    "assets/maps/hotel/2/gameplay.json" \
    "assets/maps/hotel/3/gameplay.json" \
    "assets/maps/shipment/3/gameplay.json" \
    "assets/maps/sublevel-07/4/gameplay.json" \
    "assets/maps/terminal/4/gameplay.json" \
    "assets/maps/nuketown/3/gameplay.json"; do
    if [ ! -s "$STAGING/source/$required" ]; then
      echo "ERROR: staged release missing required runtime file: $required" >&2
      exit 1
    fi
  done

  # Local umask may be 077 for private logs. Normalize only the runtime tree.
  find "$STAGING/source" -type d -exec chmod 0755 {} +
  find "$STAGING/source" -type f -exec chmod a+r {} +
  echo "=== 4. UPLOAD TO $HOST (/opt/golden-hour/releases/$rel) ==="
  open_ssh_master
  local prev_app
  prev_app="$(rssh "readlink -f /opt/golden-hour/app 2>/dev/null || true")"
  rssh "mkdir -p /opt/golden-hour/releases/$rel/source"

  local link_args=()
  if [ -n "$prev_app" ]; then
    link_args=(--link-dest="$prev_app")
  fi

  rsync -az --stats --no-o --no-g --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r \
    "${link_args[@]}" \
    -e "ssh -o StrictHostKeyChecking=yes -o ControlPath=$CTRL" \
    "$STAGING/source/" "$HOST:/opt/golden-hour/releases/$rel/source/"

  rsync -az --stats --no-o --no-g --chmod=u=rwx,go=rx \
    -e "ssh -o StrictHostKeyChecking=yes -o ControlPath=$CTRL" \
    "$STAGING/server" "$HOST:/opt/golden-hour/releases/$rel/server"

  local remote_sha
  remote_sha="$(rssh "chmod 0755 /opt/golden-hour/releases/$rel/server /opt/golden-hour/releases/$rel/source/ops/sync-ip-cert.sh && sha256sum /opt/golden-hour/releases/$rel/server | awk '{print \$1}'")"
  if [ "$local_sha" != "$remote_sha" ]; then
    echo "ERROR: SHA-256 mismatch! local=$local_sha remote=$remote_sha" >&2
    exit 1
  fi
  echo "RemoteSHA256: $remote_sha (MATCH)"

  echo "=== 5. BACKUP, ATOMIC SWITCH & RESTART ==="
  local bkp_dir
  bkp_dir="$(rssh bash -s "$rel" "${GH_CORDON_FIELD:-0}" <<'REMOTE'
set -euo pipefail
REL="$1"
REL_DIR="/opt/golden-hour/releases/$REL"
TS="$(date +%Y%m%d-%H%M%S)"
BKP="/opt/golden-hour/backups/pre-${REL}-${TS}"

FIELD_ARG=""
if [ "$2" = 1 ]; then
  test -s "$REL_DIR/source/.local/cordon/assets/maps/cordon-field/1/scene.glb"
  FIELD_ARG="-cordon-field "
fi

# Check access as the service account before moving the active symlink.
SERVICE_USER="$(systemctl show golden-hour --property=User --value)"
test -n "$SERVICE_USER"
runuser -u "$SERVICE_USER" -- test -x "$REL_DIR/server"
runuser -u "$SERVICE_USER" -- test -r "$REL_DIR/source/index.html"
DENIED="$(cd "$REL_DIR" && runuser -u "$SERVICE_USER" -- find "$REL_DIR/source" \
  \( ! -readable -o \( -type d ! -executable \) \) -print -quit)"
test -z "$DENIED" || { echo "Release inaccessible: $DENIED" >&2; exit 1; }

HEALTH_BEFORE="$(curl -sS https://111.170.156.109:8008/api/health || true)"
ROOMS_BEFORE="$(curl -sS https://111.170.156.109:8008/api/rooms || true)"
echo "PreSwitchHealth: $HEALTH_BEFORE" >&2
echo "PreSwitchRooms : $ROOMS_BEFORE" >&2

mkdir -p "$BKP"
readlink -f /opt/golden-hour/app > "$BKP/app.target"
cp -a /etc/systemd/system/golden-hour.service "$BKP/golden-hour.service"
{
  systemctl show golden-hour -p MainPID -p ExecStart -p ActiveState -p SubState -p NRestarts
  echo "HEALTH_BEFORE=$HEALTH_BEFORE"
  echo "ROOMS_BEFORE=$ROOMS_BEFORE"
} > "$BKP/service.before"

ln -sfn "$REL_DIR/source" /opt/golden-hour/.app.next
mv -Tf /opt/golden-hour/.app.next /opt/golden-hour/app

TMP_UNIT="$(mktemp /etc/systemd/system/.golden-hour.service.XXXXXX)"
sed -E "s|^ExecStart=/opt/golden-hour/releases/[^/]+/server (-cordon-field )?|ExecStart=${REL_DIR}/server ${FIELD_ARG}|" /etc/systemd/system/golden-hour.service > "$TMP_UNIT"
grep -q "^ExecStart=${REL_DIR}/server " "$TMP_UNIT"
chmod 0644 "$TMP_UNIT"
mv -f "$TMP_UNIT" /etc/systemd/system/golden-hour.service

systemctl daemon-reload
systemctl reset-failed golden-hour || true
systemctl restart golden-hour
echo "$BKP"
REMOTE
)"
  echo "BackupDir   : $bkp_dir"

  if ! verify_public "$local_sha"; then
    echo "DEPLOY VERIFICATION FAILED! Roll back immediately with:" >&2
    echo "  ./ops/deploy-xiangyang.sh --rollback $bkp_dir" >&2
    exit 1
  fi

  echo "=== DEPLOY SUCCESSFUL ==="
  echo "Release     : $rel"
  echo "BinarySHA256: $local_sha"
  echo "BackupDir   : $bkp_dir"
  echo "RollbackCmd : ./ops/deploy-xiangyang.sh --rollback $bkp_dir"
}

if [ $# -lt 1 ]; then
  usage
fi

case "$1" in
  --status)
    show_status
    ;;
  --rollback)
    [ $# -eq 2 ] || usage
    do_rollback "$2"
    ;;
  -h|--help)
    usage
    ;;
  *)
    REL_NAME="$1"
    SKIP_TESTS=0
    if [ "${2:-}" = "--skip-tests" ]; then
      SKIP_TESTS=1
    elif [ $# -gt 1 ]; then
      usage
    fi
    do_deploy "$REL_NAME" "$SKIP_TESTS"
    ;;
esac
