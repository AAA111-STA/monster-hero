#!/bin/bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
if [ -d "$DIR/gis-studio.app" ]; then
  open "$DIR/gis-studio.app"
  exit 0
fi
if [ -x "$DIR/runtime/venv/bin/python3" ]; then
  PY="$DIR/runtime/venv/bin/python3"
elif [ -x "$DIR/runtime/python/bin/python3" ]; then
  PY="$DIR/runtime/python/bin/python3"
elif command -v python3 >/dev/null 2>&1; then
  PY="$(command -v python3)"
else
  echo "找不到 Python 3。请先运行 scripts/bootstrap_runtime_mac.sh，或从 Release 下载 macOS 版本。"
  exit 1
fi
exec "$PY" -B "$DIR/scripts/start_browser_workbench.py" "$@"