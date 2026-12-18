#!/usr/bin/env bash
# Resolve the real kit proxies and navigation code without altering Shooter.
set -euo pipefail
if (( $# < 2 )); then
  echo 'usage: check-gallery.sh SHOOTER_CHECKOUT GALLERY_JSON ...' >&2
  exit 2
fi
root=$(realpath "$1")
shift
test -f "$root/crates/shooter-sim/Cargo.toml"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/src"
cp "$(dirname "$0")/gallery.rs" "$tmp/src/main.rs"
python3 - "$root" > "$tmp/Cargo.toml" <<'PY'
import json,sys
print('[package]\nname="gallery-proof"\nversion="0.1.0"\nedition="2024"\n[dependencies]\nserde_json="1"')
print('shooter-sim={path='+json.dumps(sys.argv[1]+'/crates/shooter-sim')+'}')
PY
cargo run --quiet --manifest-path "$tmp/Cargo.toml" -- "$@"
