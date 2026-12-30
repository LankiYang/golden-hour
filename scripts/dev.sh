#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Only the no-argument, loopback-only launch opts out of Toy authentication.
# Go flags provided by the caller come last and override the local addresses.
if [ "$#" -eq 0 ]; then
  set -- -require-uid=false
fi
set -- -addr=127.0.0.1:19643 -rtc-addr=127.0.0.1:19644 \
  -http-addr=127.0.0.1:19081 -public-url=https://127.0.0.1:19643 \
  -origins=http://127.0.0.1:19081,http://localhost:19081 "$@"

# Prefer the working tree over a binary built against an older map catalog.
if [ -n "${GO:-}" ]; then
  exec "$GO" run ./cmd/server "$@"
fi
if go version >/dev/null 2>&1; then
  exec go run ./cmd/server "$@"
fi
for sdk in "$HOME"/.cache/golden-hour/toolchains/*/go/bin/go; do
  if [ -x "$sdk" ]; then
    exec "$sdk" run ./cmd/server "$@"
  fi
done
if [ -x ./bin/golden-hour-server ]; then
  exec ./bin/golden-hour-server "$@"
fi
echo 'Install Go 1.26+ and run ./scripts/dev.sh' >&2
exit 1
