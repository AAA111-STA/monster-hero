#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PY="${GIS_STUDIO_PYTHON:-}"
if [ -z "$PY" ]; then
  for candidate in python3.11 python3.12 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then PY="$(command -v "$candidate")"; break; fi
  done
fi
if [ -z "$PY" ]; then
  echo "需要 Python 3.11 或 3.12。可以用 Homebrew 安装：brew install python@3.11"
  exit 1
fi
mkdir -p runtime
if [ ! -x runtime/venv/bin/python3 ]; then
  "$PY" -m venv runtime/venv
fi
VENV_PY="$ROOT/runtime/venv/bin/python3"
if [ -d runtime/wheels ] && [ -n "$(ls -A runtime/wheels 2>/dev/null || true)" ]; then
  "$VENV_PY" -m pip install --no-index --find-links runtime/wheels -r engine/requirements.txt
else
  "$VENV_PY" -m pip install --upgrade pip
  "$VENV_PY" -m pip install -r engine/requirements.txt
fi
"$VENV_PY" -c "import geopandas, rasterio, sklearn, optuna, xgboost; print('Monster Hero 运行环境检查通过')"