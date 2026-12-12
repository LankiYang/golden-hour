#!/usr/bin/env bash
# Add only the stadium runtime to an empty release overlay.
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${1:?missing staging source directory}"
field=.local/cordon/assets/maps/cordon-field/1
mkdir -p "$dest/$field" "$dest/docs/design/grayharbor"
for file in manifest.json world.json gameplay.json actors.json scene.glb {ammo,drone,med}.glb {walker,runner,brute}-lod{1,2,3}.glb; do
  test -s "$field/$file" && test ! -L "$field/$file" || exit 1
  cp "$field/$file" "$dest/$field/"
done
cp .local/cordon/poses.json "$dest/.local/cordon/"
cp docs/design/grayharbor/balance.json "$dest/docs/design/grayharbor/"
