"""Open Monster Hero in the local browser.

Packaged browser build: serve frontend/dist on 127.0.0.1:5280, start the Python
engine on 18765 and the agent bridge on 18766, then open the default browser.
Source checkout without frontend/dist: delegate to start_beta_browser.py.
"""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = ROOT / "data" / "browser-beta"
DIST = ROOT / "frontend" / "dist"
INDEX = DIST / "index.html"
ENGINE_PORT = 18765
BRIDGE_PORT = 18766
WEB_PORT = 5280
URL = f"http://127.0.0.1:{WEB_PORT}/"
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def python_exe() -> Path:
    candidates = ("runtime/python/python.exe", "runtime/venv/Scripts/python.exe",
                  "runtime/python/bin/python3", "runtime/venv/bin/python3")
    for rel in candidates:
        p = ROOT / rel
        if p.is_file():
            return p
    return Path(sys.executable)


def node_exe() -> str:
    for rel in ("agent-runtime/node/node.exe", "agent-runtime/node/bin/node", "agent-runtime/node/node"):
        p = ROOT / rel
        if p.is_file():
            return str(p)
    import shutil
    return shutil.which("node") or "node"


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.4)
        return s.connect_ex(("127.0.0.1", port)) == 0


def wait_http(port: int, path: str, marker: bytes, child: subprocess.Popen | None, timeout: int) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if child is not None and child.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=2) as res:
                if marker in res.read(65536):
                    return True
        except Exception:
            time.sleep(0.35)
    return False


def serve_static() -> None:
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import unquote, urlparse

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def translate_path(self, path: str) -> str:
            clean = unquote(urlparse(path).path).lstrip("/")
            target = (DIST / clean).resolve()
            try:
                target.relative_to(DIST.resolve())
            except ValueError:
                return str(INDEX)
            if not clean or not target.is_file():
                if "." in Path(clean).name:
                    return str(DIST / "__missing__")
                return str(INDEX)
            return str(target)

    server = ThreadingHTTPServer(("127.0.0.1", WEB_PORT), Handler)
    server.serve_forever()


def source_mode() -> bool:
    script = ROOT / "scripts" / "start_beta_browser.py"
    if not script.is_file():
        raise SystemExit("找不到 scripts/start_beta_browser.py。")
    print("未检测到 frontend/dist，改用源码 Beta 模式。")
    cmd = [str(python_exe()), "-B", str(script)] + sys.argv[1:]
    raise SystemExit(subprocess.call(cmd))


def browser_mode() -> None:
    if not INDEX.is_file():
        source_mode()
    py = str(python_exe())
    node = node_exe()
    py_bin = Path(py)
    bundled_py = py_bin if py_bin.is_file() else Path(sys.executable)
    env = dict(os.environ)
    env.update({
        "GIS_STUDIO_HOME": str(HOME),
        "GIS_STUDIO_ENGINE_PORT": str(ENGINE_PORT),
        "GIS_STUDIO_AGENT_PORT": str(BRIDGE_PORT),
        "GIS_STUDIO_ENGINE_URL": f"http://127.0.0.1:{ENGINE_PORT}",
        "PYTHONUTF8": "1",
        "PYTHONNOUSERSITE": "1",
    })
    env.pop("GIS_STUDIO_ENGINE_TOKEN", None)
    (HOME / "logs").mkdir(parents=True, exist_ok=True)

    def spawn(name: str, args: list[str], cwd: Path) -> subprocess.Popen | None:
        log_path = HOME / "logs" / f"{name}.log"
        log = log_path.open("ab", buffering=0)
        extra = {"creationflags": CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
        proc = subprocess.Popen(args, cwd=str(cwd), env=env, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=log, **extra)
        return proc

    # Static server is started as its own process so it stays alive after this command returns.
    if not port_open(WEB_PORT):
        spawn("web", [str(bundled_py), "-B", str(Path(__file__).resolve()), "--serve-static"], ROOT)
    elif not wait_http(WEB_PORT, "/", b"Monster Hero", None, 2):
        raise SystemExit(f"端口 {WEB_PORT} 已被其他程序占用，请先关闭占用该端口的程序。")

    engine_proc = None
    if not port_open(ENGINE_PORT):
        engine_proc = spawn("engine", [py, "-B", "-u", "engine/gis_engine.py"], ROOT)
    try:
        if not wait_http(ENGINE_PORT, "/health", b"layerCount", engine_proc, 90):
            raise RuntimeError(f"引擎没有就绪，请查看 {HOME / 'logs' / 'engine.log'}")
        print("engine ready", ENGINE_PORT)

        bridge_proc = None
        if not port_open(BRIDGE_PORT):
            bridge_proc = spawn("bridge", [node, "agent-bridge/server.mjs"], ROOT)
        if not wait_http(BRIDGE_PORT, "/health", b"kernelReady", bridge_proc, 90):
            raise RuntimeError(f"智能体服务没有就绪，请查看 {HOME / 'logs' / 'bridge.log'}")
        print("bridge ready", BRIDGE_PORT)

        if not wait_http(WEB_PORT, "/", b"Monster Hero", None, 15):
            raise RuntimeError(f"页面服务没有就绪，请查看 {HOME / 'logs' / 'web.log'}")
        print(URL)
        if "--no-open" not in sys.argv:
            webbrowser.open(URL)
    except Exception:
        for proc in [engine_proc]:
            if proc is not None and proc.poll() is None:
                proc.terminate()
        raise


if __name__ == "__main__":
    if "--serve-static" in sys.argv:
        serve_static()
    else:
        browser_mode()