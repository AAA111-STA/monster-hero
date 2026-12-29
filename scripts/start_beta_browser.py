"""Start the local browser Beta without packaging or touching the normal workspace."""
from pathlib import Path
import os
import socket
import shutil
import subprocess
import time
import urllib.request
import webbrowser
import sys

ROOT = Path(__file__).resolve().parents[1]
HOME = ROOT / "data" / "browser-beta"
NODE = ROOT / "agent-runtime" / "node" / "node.exe"
if not NODE.is_file():
    NODE = Path(shutil.which("node") or "node")
PYTHON = ROOT / "runtime" / "venv" / "Scripts" / "python.exe"
URL = "http://127.0.0.1:5280/?preview=beta"
env = dict(os.environ, GIS_STUDIO_HOME=str(HOME), GIS_STUDIO_AGENT_PORT="18772",
           GIS_STUDIO_ENGINE_PORT="18771", GIS_STUDIO_ENGINE_URL="http://127.0.0.1:18771", PYTHONUTF8="1")
(HOME / "logs").mkdir(parents=True, exist_ok=True)


def ensure(port, name, args, cwd, health, marker):
    with socket.socket() as sock:
        occupied = sock.connect_ex(("127.0.0.1", port)) == 0
    child = None
    if not occupied:
        with (HOME/"logs"/(name+".log")).open("ab") as log:
            child = subprocess.Popen(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                     creationflags=subprocess.CREATE_NO_WINDOW)
    deadline = time.monotonic()+60
    while time.monotonic()<deadline:
        if child and child.poll() is not None:
            break
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/{health}", timeout=2) as res:
                if marker in res.read():
                    print(name, "ready", port)
                    return
                break
        except OSError:
            time.sleep(.4)
    raise RuntimeError(f"Check {name} on port {port} and {HOME/'logs'}")


if __name__ == "__main__":
    if not PYTHON.is_file():
        raise SystemExit("请先运行 scripts/bootstrap_runtime.ps1")
    if not (ROOT / "frontend/node_modules/vite/bin/vite.js").is_file():
        raise SystemExit("请先运行 npm ci --prefix frontend")
    ensure(18771,"engine",[PYTHON,"-B","-u","engine/gis_engine.py"], ROOT, "health", b"layerCount")
    ensure(18772,"bridge",[NODE,"agent-bridge/server.mjs"], ROOT, "health", b"kernelReady")
    ensure(5280,"vite",[NODE,"node_modules/vite/bin/vite.js","--port","5280","--host","127.0.0.1","--strictPort"],
           ROOT/"frontend", "src/api.ts", b"betaPreview")
    print(URL)
    if "--no-open" not in sys.argv:
        webbrowser.open(URL)
