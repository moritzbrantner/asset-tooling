#!/usr/bin/env bash
# For shared Linux machines with heavy installed. The process adapter clears HOME.
set -euo pipefail
export HOME="${HOME:-$(getent passwd "$(id -u)" | cut -d: -f6)}"
if [[ ${1:-} == --version ]]; then
  exec blender "$@"
fi
exec heavy --gpu blender "$@"
