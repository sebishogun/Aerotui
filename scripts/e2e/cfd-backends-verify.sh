#!/usr/bin/env bash
# Compiled CFD PTY checks. Use focused-window.py separately for changed UI screenshots.
set -euo pipefail
if [[ $# -ne 1 ]]; then
  echo "Usage: $0 /absolute/path/to/compiled-aerotui" >&2
  exit 2
fi
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$script_dir/../ci/smoke-compiled-tui.py" "$1" --cfd-backends
