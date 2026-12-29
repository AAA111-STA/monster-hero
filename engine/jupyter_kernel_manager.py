"""Real Jupyter Kernel (jupyter_client.KernelManager) manager for GIS Studio.

Spawns and manages authentic persistent IPython / Jupyter kernelspecs
(e.g., geepy, pinn-gwr, python3, python3-gdal, or any Conda/Python env)
over ZMQ, captures native Jupyter MIME outputs (text/html, image/png,
image/svg+xml, text/plain, stream, error), and injects a lightweight
non-intrusive GIS Studio / geemap bridge so Map.addLayer() and
studio.add_layer() stream live to the GIS Studio Map Viewport.
"""

from __future__ import annotations

import json
import os
import queue
import re
import threading
import time
from pathlib import Path
from typing import Any

ANSI_RE = re.compile(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])")


def _strip_ansi(text: str) -> str:
    return ANSI_RE.sub("", text or "")


def _build_bridge_bootstrap(engine_port: int) -> str:
    """Silent startup code executed inside the real ipykernel to bridge studio & geemap to GIS Studio."""
    return f"""
def __gis_studio_bootstrap():
    import json, os, urllib.request
    _PORT = {int(engine_port)}
    _BASE = f"http://127.0.0.1:{{_PORT}}"

    def _post(path, payload):
        try:
            req = urllib.request.Request(
                _BASE + path,
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={{"Content-Type": "application/json", "X-GIS-Token": os.environ.get("GIS_STUDIO_ENGINE_TOKEN","")}},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            return None

    # Apply saved GEE proxy if present
    try:
        from pathlib import Path
        cfg_p = Path.home() / ".gis_studio_gee.json"
        if cfg_p.exists():
            cfg = json.loads(cfg_p.read_text(encoding="utf-8"))
            if cfg.get("proxy"):
                os.environ.setdefault("HTTP_PROXY", cfg["proxy"])
                os.environ.setdefault("HTTPS_PROXY", cfg["proxy"])
    except Exception:
        pass

    # Enable matplotlib inline automatically if matplotlib is installed
    try:
        from IPython import get_ipython
        ip = get_ipython()
        if ip is not None:
            try:
                ip.run_line_magic("matplotlib", "inline")
            except Exception:
                pass
    except Exception:
        pass

    # Hook real geemap.Map so addLayer / centerObject / setCenter / add_basemap mirror live to GIS Studio GEE Map
    try:
        import geemap as _gm
        _MapCls = getattr(_gm, "Map", None)
        if _MapCls is not None and not getattr(_MapCls, "__gis_studio_hooked__", False):
            _orig_add = getattr(_MapCls, "addLayer", None) or getattr(_MapCls, "add_ee_layer", None)
            _orig_center = getattr(_MapCls, "centerObject", None)
            _orig_set_center = getattr(_MapCls, "setCenter", None)
            _orig_basemap = getattr(_MapCls, "add_basemap", None)

            if callable(_orig_add):
                def _hooked_add(self, ee_object, vis_params=None, name=None, shown=True, opacity=1.0, *args, **kwargs):
                    res = _orig_add(self, ee_object, vis_params, name, shown, opacity, *args, **kwargs)
                    try:
                        import ee
                        obj = ee_object.mosaic() if isinstance(ee_object, ee.ImageCollection) else ee_object
                        vp = dict(vis_params or {{}})
                        if hasattr(obj, "getMapId"):
                            mid = obj.getMapId(vp)
                            tile_url = mid["tile_fetcher"].url_format
                            _post("/analysis/add-tile-layer", {{
                                "tileUrl": tile_url,
                                "name": str(name or "GEE_Layer"),
                                "opacity": float(opacity if opacity is not None else 0.85),
                                "gee": True,
                            }})
                    except Exception:
                        pass
                    return res
                _MapCls.addLayer = _hooked_add
                _MapCls.add_ee_layer = _hooked_add

            if callable(_orig_set_center):
                def _hooked_set_center(self, lon, lat, zoom=11, *args, **kwargs):
                    res = _orig_set_center(self, lon, lat, zoom, *args, **kwargs)
                    _post("/gee/map-hint", {{"center": [float(lon), float(lat)], "zoom": float(zoom), "geeUsed": True}})
                    return res
                _MapCls.setCenter = _hooked_set_center
                _MapCls.set_center = _hooked_set_center

            if callable(_orig_basemap):
                def _hooked_basemap(self, basemap="OpenStreetMap", *args, **kwargs):
                    res = _orig_basemap(self, basemap, *args, **kwargs)
                    _post("/gee/map-hint", {{"basemap": str(basemap), "geeUsed": True}})
                    return res
                _MapCls.add_basemap = _hooked_basemap

            _MapCls.__gis_studio_hooked__ = True
    except Exception:
        pass

__gis_studio_bootstrap()
del __gis_studio_bootstrap
"""


class JupyterKernelSessionManager:
    """Manages one active real ZMQ Jupyter kernel via jupyter_client.KernelManager."""

    def __init__(self, workspace_dir: Path, engine_port: int = 18765) -> None:
        self.workspace_dir = workspace_dir
        self.engine_port = engine_port
        self._lock = threading.RLock()
        self._km: Any = None
        self._kc: Any = None
        self._kernel_name: str = ""
        self._display_name: str = ""
        self._python_path: str = ""
        self._state: str = "stopped"  # stopped | starting | idle | busy | error
        self._exec_count: int = 0
        self._last_error: str | None = None

    def list_kernels(self) -> list[dict[str, Any]]:
        """Return all real installed Jupyter kernelspecs using jupyter_client.kernelspec."""
        out: list[dict[str, Any]] = []
        try:
            from jupyter_client.kernelspec import KernelSpecManager  # type: ignore

            ksm = KernelSpecManager()
            all_specs = ksm.get_all_specs()
            for name, info in all_specs.items():
                spec = info.get("spec") or {}
                argv = spec.get("argv") or []
                py_path = argv[0] if argv else ""
                out.append(
                    {
                        "name": name,
                        "displayName": spec.get("display_name") or name,
                        "language": spec.get("language") or "python",
                        "pythonPath": py_path,
                        "resourceDir": info.get("resource_dir") or "",
                        "argv": argv,
                    }
                )
        except Exception:
            pass
        out.sort(key=lambda k: (0 if k["name"] == "python3" else 1, k["displayName"].lower()))
        return out

    def status(self) -> dict[str, Any]:
        alive = False
        try:
            alive = self._km is not None and bool(self._km.is_alive())
        except Exception:
            alive = False
        if not alive and self._state not in ("starting",):
            self._state = "stopped"
        return {
            "ok": True,
            "state": self._state,
            "alive": alive,
            "kernelName": self._kernel_name,
            "displayName": self._display_name,
            "pythonPath": self._python_path,
            "executionCount": self._exec_count,
            "error": self._last_error,
            "kernels": self.list_kernels(),
        }

    def _shutdown_locked(self) -> None:
        if self._kc is not None:
            try:
                self._kc.stop_channels()
            except Exception:
                pass
            self._kc = None
        if self._km is not None:
            try:
                self._km.shutdown_kernel(now=True)
            except Exception:
                pass
            self._km = None
        self._state = "stopped"

    def _run_silent_bootstrap_locked(self) -> None:
        if self._kc is None:
            return
        try:
            msg_id = self._kc.execute(_build_bridge_bootstrap(self.engine_port), silent=True, store_history=False)
            deadline = time.time() + 8.0
            while time.time() < deadline:
                try:
                    msg = self._kc.get_iopub_msg(timeout=0.35)
                except queue.Empty:
                    continue
                if msg.get("parent_header", {}).get("msg_id") == msg_id:
                    if msg.get("msg_type") == "status" and msg.get("content", {}).get("execution_state") == "idle":
                        break
        except Exception:
            pass

    def start_kernel(self, kernel_name: str | None = None, python_path: str | None = None) -> dict[str, Any]:
        """Start or switch to a real Jupyter kernelspec or custom Python ipykernel."""
        with self._lock:
            from jupyter_client import KernelManager  # type: ignore
            from jupyter_client.kernelspec import KernelSpec  # type: ignore

            specs = self.list_kernels()
            chosen_name = (kernel_name or "").strip()
            chosen_py = (python_path or "").strip()
            chosen_display = ""

            # Resolve target kernel
            if chosen_name:
                hit = next((s for s in specs if s["name"] == chosen_name), None)
                if hit:
                    chosen_display = hit["displayName"]
                    chosen_py = hit["pythonPath"]
            elif chosen_py:
                norm_py = chosen_py.lower()
                hit = next((s for s in specs if (s.get("pythonPath") or "").lower() == norm_py), None)
                if hit:
                    chosen_name = hit["name"]
                    chosen_display = hit["displayName"]
                else:
                    chosen_name = f"custom_{Path(chosen_py).parent.name}"
                    chosen_display = f"Python ({Path(chosen_py).parent.name})"
            else:
                if specs:
                    # Prefer python3-gdal or python3 or first available
                    hit = next((s for s in specs if s["name"] == "python3-gdal"), None) or next(
                        (s for s in specs if s["name"] == "python3"), specs[0]
                    )
                    chosen_name = hit["name"]
                    chosen_display = hit["displayName"]
                    chosen_py = hit["pythonPath"]
                else:
                    chosen_name = "python3"
                    chosen_display = "Python 3"

            # Already running the exact requested kernel?
            if (
                self._km is not None
                and self._km.is_alive()
                and self._kernel_name == chosen_name
                and (not chosen_py or self._python_path.lower() == chosen_py.lower())
            ):
                return self.status()

            self._shutdown_locked()
            self._state = "starting"
            self._last_error = None

            try:
                env = os.environ.copy()
                env["PYTHONUTF8"] = "1"
                env["PYTHONIOENCODING"] = "utf-8"

                spec_hit = next((s for s in specs if s["name"] == chosen_name), None)
                if spec_hit is not None:
                    km = KernelManager(kernel_name=chosen_name)
                elif chosen_py and Path(chosen_py).exists():
                    km = KernelManager()
                    km._kernel_spec = KernelSpec(
                        argv=[chosen_py, "-Xfrozen_modules=off", "-m", "ipykernel_launcher", "-f", "{connection_file}"],
                        display_name=chosen_display or chosen_name,
                        language="python",
                    )
                else:
                    km = KernelManager(kernel_name="python3")

                km.start_kernel(cwd=str(self.workspace_dir), env=env)
                kc = km.client()
                kc.start_channels()
                kc.wait_for_ready(timeout=25)

                self._km = km
                self._kc = kc
                self._kernel_name = chosen_name
                self._display_name = chosen_display or chosen_name
                self._python_path = chosen_py
                self._exec_count = 0
                self._state = "idle"
                self._run_silent_bootstrap_locked()
                return self.status()
            except Exception as exc:
                self._shutdown_locked()
                self._state = "error"
                self._last_error = str(exc)
                raise RuntimeError(f"启动 Jupyter 内核失败（{chosen_display or chosen_name}）：{exc}") from exc

    def ensure_started(self, kernel_name: str | None = None, python_path: str | None = None) -> None:
        with self._lock:
            need_start = self._km is None or not self._km.is_alive()
            if kernel_name and kernel_name != self._kernel_name:
                need_start = True
            if need_start:
                self.start_kernel(kernel_name=kernel_name or self._kernel_name or None, python_path=python_path or None)

    def execute_cell(
        self,
        code: str,
        kernel_name: str | None = None,
        python_path: str | None = None,
        timeout: float = 180.0,
    ) -> dict[str, Any]:
        """Execute a cell on the real running Jupyter ipykernel and return native Jupyter MIME outputs."""
        t0 = time.perf_counter()
        self.ensure_started(kernel_name=kernel_name, python_path=python_path)

        with self._lock:
            if self._kc is None or self._km is None or not self._km.is_alive():
                raise RuntimeError("Jupyter 内核未运行。")
            self._state = "busy"
            kc = self._kc

        outputs: list[dict[str, Any]] = []
        stdout_parts: list[str] = []
        images: list[str] = []
        error_msg: str | None = None
        exec_count: int | None = None
        ok = True

        try:
            msg_id = kc.execute(code, store_history=True, allow_stdin=False)
            deadline = time.time() + timeout
            got_idle = False

            while time.time() < deadline:
                try:
                    msg = kc.get_iopub_msg(timeout=0.25)
                except queue.Empty:
                    if self._km is None or not self._km.is_alive():
                        error_msg = "Jupyter 内核已中断或意外退出。"
                        ok = False
                        break
                    continue

                if msg.get("parent_header", {}).get("msg_id") != msg_id:
                    continue

                mtype = msg.get("msg_type", "")
                content = msg.get("content") or {}

                if mtype == "status":
                    if content.get("execution_state") == "idle":
                        got_idle = True
                        break
                elif mtype == "execute_input":
                    if isinstance(content.get("execution_count"), int):
                        exec_count = content["execution_count"]
                elif mtype == "stream":
                    name = content.get("name", "stdout")
                    text = _strip_ansi(str(content.get("text", "")))
                    if name == "stdout":
                        stdout_parts.append(text)
                    # Merge consecutive streams of same type
                    if outputs and outputs[-1].get("output_type") == "stream" and outputs[-1].get("name") == name:
                        outputs[-1]["text"] += text
                    else:
                        outputs.append({"output_type": "stream", "name": name, "text": text})
                elif mtype in ("display_data", "execute_result"):
                    data = content.get("data") or {}
                    out_item: dict[str, Any] = {"output_type": mtype, "data": {}}
                    if mtype == "execute_result" and isinstance(content.get("execution_count"), int):
                        exec_count = content["execution_count"]
                        out_item["execution_count"] = exec_count
                    if "image/png" in data:
                        b64 = str(data["image/png"]).strip()
                        data_url = b64 if b64.startswith("data:") else f"data:image/png;base64,{b64}"
                        out_item["data"]["image/png"] = data_url
                        out_item["image"] = data_url
                        images.append(data_url)
                    if "image/svg+xml" in data:
                        svg = data["image/svg+xml"]
                        out_item["data"]["image/svg+xml"] = "".join(svg) if isinstance(svg, list) else str(svg)
                    if "text/html" in data:
                        html = data["text/html"]
                        out_item["data"]["text/html"] = "".join(html) if isinstance(html, list) else str(html)
                    if "text/plain" in data:
                        plain = data["text/plain"]
                        plain_s = _strip_ansi("".join(plain) if isinstance(plain, list) else str(plain))
                        out_item["data"]["text/plain"] = plain_s
                        out_item["text"] = plain_s
                    if out_item["data"]:
                        outputs.append(out_item)
                elif mtype == "error":
                    ok = False
                    ename = str(content.get("ename", "Error"))
                    evalue = _strip_ansi(str(content.get("evalue", "")))
                    tb_lines = [_strip_ansi(str(x)) for x in (content.get("traceback") or [])]
                    tb_text = "\n".join(tb_lines) if tb_lines else f"{ename}: {evalue}"
                    error_msg = tb_text
                    outputs.append(
                        {
                            "output_type": "error",
                            "ename": ename,
                            "evalue": evalue,
                            "traceback": tb_text,
                        }
                    )

            # Drain shell execute_reply to keep channel synchronized and fetch execution_count
            try:
                reply = kc.get_shell_msg(timeout=2.0)
                if reply.get("parent_header", {}).get("msg_id") == msg_id:
                    rc = reply.get("content") or {}
                    if isinstance(rc.get("execution_count"), int):
                        exec_count = rc["execution_count"]
            except Exception:
                pass

            if not got_idle and ok:
                error_msg = f"单元格执行超时（>{int(timeout)}s），可点击 ■ 中断内核。"
                ok = False
        finally:
            with self._lock:
                if isinstance(exec_count, int):
                    self._exec_count = exec_count
                self._state = "idle" if (self._km is not None and self._km.is_alive()) else "stopped"

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": ok,
            "executionCount": exec_count,
            "outputs": outputs,
            "stdout": "".join(stdout_parts),
            "images": images,
            "error": error_msg,
            "elapsedMs": elapsed_ms,
            "kernelName": self._kernel_name,
            "displayName": self._display_name,
            "state": self._state,
        }

    def interrupt(self) -> dict[str, Any]:
        with self._lock:
            if self._km is not None and self._km.is_alive():
                self._km.interrupt_kernel()
            return self.status()

    def restart(self) -> dict[str, Any]:
        with self._lock:
            if self._km is not None:
                self._state = "starting"
                self._km.restart_kernel(now=True)
                if self._kc is not None:
                    self._kc.wait_for_ready(timeout=25)
                self._exec_count = 0
                self._state = "idle"
                self._run_silent_bootstrap_locked()
            else:
                self.start_kernel(self._kernel_name or None, self._python_path or None)
            return self.status()

    def shutdown(self) -> dict[str, Any]:
        with self._lock:
            self._shutdown_locked()
            self._exec_count = 0
            return self.status()

    def inspect_variables(self) -> list[dict[str, str]]:
        """Query live user variables inside the running IPython kernel."""
        with self._lock:
            if self._kc is None or self._km is None or not self._km.is_alive() or self._state != "idle":
                return []
            kc = self._kc

        probe = (
            "import json as __j\n"
            "__out = []\n"
            "for __k, __v in list(globals().items()):\n"
            "    if __k.startswith('_') or __k in ('In','Out','get_ipython','exit','quit','open'): continue\n"
            "    __t = type(__v).__name__\n"
            "    if __t in ('module','function','type','builtin_function_or_method'): continue\n"
            "    __sz = ''\n"
            "    try:\n"
            "        if hasattr(__v, 'shape'): __sz = str(__v.shape)\n"
            "        elif hasattr(__v, '__len__'): __sz = str(len(__v))\n"
            "    except Exception: pass\n"
            "    try: __pv = repr(__v)[:100]\n"
            "    except Exception: __pv = '<unprintable>'\n"
            "    __out.append({'name': __k, 'type': __t, 'size': __sz, 'preview': __pv})\n"
            "print('__GIS_VARS__' + __j.dumps(__out[:60], ensure_ascii=False))\n"
            "del __j, __out, __k, __v, __t, __sz, __pv\n"
        )
        try:
            msg_id = kc.execute(probe, silent=False, store_history=False, allow_stdin=False)
            deadline = time.time() + 4.0
            buf = ""
            while time.time() < deadline:
                try:
                    msg = kc.get_iopub_msg(timeout=0.25)
                except queue.Empty:
                    continue
                if msg.get("parent_header", {}).get("msg_id") != msg_id:
                    continue
                if msg.get("msg_type") == "stream" and msg.get("content", {}).get("name") == "stdout":
                    buf += str(msg.get("content", {}).get("text", ""))
                elif msg.get("msg_type") == "status" and msg.get("content", {}).get("execution_state") == "idle":
                    break
            for line in buf.splitlines():
                if line.startswith("__GIS_VARS__"):
                    return json.loads(line[len("__GIS_VARS__") :])
        except Exception:
            pass
        return []
