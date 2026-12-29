"""
GIS Studio 3.0 — Real VS Code-Style Remote Explorer Backend (SSH + WSL2).

Provides genuine local host integration:
  - SSH: Parses/edits ~/.ssh/config, probes OS / CPU / GPU (nvidia-smi) / Python & Conda,
         lists remote directories, executes commands, and runs active GIS Python scripts on remote GPU servers.
  - WSL: Calls real `wsl.exe -l -v` to list Windows Subsystem for Linux distributions & states,
         starts/terminates distros, browses WSL folders, executes commands, and runs scripts inside WSL2.
"""

from __future__ import annotations

import base64
import os
import re
import shlex
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any


def _ssh_config_path() -> Path:
    return Path.home() / ".ssh" / "config"


def _ssh_exe() -> str:
    return shutil.which("ssh") or "ssh"


def _wsl_exe() -> str | None:
    return shutil.which("wsl") or shutil.which("wsl.exe")


def _run_proc(cmd: list[str], timeout: int = 20, input_bytes: bytes | None = None) -> tuple[int, str, str, float]:
    t0 = time.perf_counter()
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            cmd,
            input=input_bytes,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            creationflags=creationflags,
        )
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        out = _decode_console(proc.stdout)
        err = _decode_console(proc.stderr)
        return int(proc.returncode), out, err, elapsed
    except subprocess.TimeoutExpired:
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        return 124, "", f"命令超时（>{timeout}s），请检查网络或 SSH 免密配置。", elapsed
    except FileNotFoundError as exc:
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        return 127, "", f"未找到本机可执行程序：{exc}", elapsed


def _decode_console(raw: bytes) -> str:
    if not raw:
        return ""
    # wsl.exe often emits UTF-16LE with null bytes
    if b"\x00" in raw[:120]:
        try:
            return raw.decode("utf-16-le", errors="replace").lstrip("\ufeff")
        except Exception:
            pass
    for enc in ("utf-8", "gbk", "cp936", "latin-1"):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode("utf-8", errors="replace")


# =============================================================================
# SSH Config Management & Remote Execution
# =============================================================================

def read_ssh_config_raw() -> dict[str, Any]:
    p = _ssh_config_path()
    content = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
    return {"ok": True, "path": str(p), "exists": p.exists(), "content": content}


def save_ssh_config_raw(content: str) -> dict[str, Any]:
    p = _ssh_config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(str(content), encoding="utf-8")
    return {"ok": True, "path": str(p), "hosts": list_ssh_hosts()["hosts"]}


def list_ssh_hosts() -> dict[str, Any]:
    p = _ssh_config_path()
    hosts: list[dict[str, Any]] = []
    if p.exists():
        text = p.read_text(encoding="utf-8", errors="replace")
        current: dict[str, Any] | None = None
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            m = re.match(r"^([A-Za-z0-9_]+)\s+(.+)$", line)
            if not m:
                continue
            key, val = m.group(1).lower(), m.group(2).strip()
            if key == "host":
                aliases = [a for a in val.split() if "*" not in a and "?" not in a]
                if not aliases:
                    current = None
                    continue
                current = {
                    "alias": aliases[0],
                    "hostName": aliases[0],
                    "user": "",
                    "port": 22,
                    "identityFile": "",
                    "proxyJump": "",
                    "source": str(p),
                }
                hosts.append(current)
            elif current is not None:
                if key == "hostname":
                    current["hostName"] = val
                elif key == "user":
                    current["user"] = val
                elif key == "port":
                    try:
                        current["port"] = int(val)
                    except Exception:
                        pass
                elif key == "identityfile":
                    current["identityFile"] = val
                elif key == "proxyjump":
                    current["proxyJump"] = val
    return {
        "ok": True,
        "configPath": str(p),
        "sshAvailable": bool(shutil.which("ssh")),
        "hosts": hosts,
    }


def upsert_ssh_host(payload: dict[str, Any]) -> dict[str, Any]:
    alias = re.sub(r"\s+", "-", str(payload.get("alias") or "").strip())
    host_name = str(payload.get("hostName") or "").strip()
    user = str(payload.get("user") or "").strip()
    port = int(payload.get("port") or 22)
    identity = str(payload.get("identityFile") or "").strip()
    proxy_jump = str(payload.get("proxyJump") or "").strip()
    if not alias or not host_name:
        raise ValueError("SSH 主机别名 (Alias) 与主机地址 (HostName) 不能为空。")

    block_lines = [f"Host {alias}", f"    HostName {host_name}"]
    if user:
        block_lines.append(f"    User {user}")
    if port and port != 22:
        block_lines.append(f"    Port {port}")
    if identity:
        block_lines.append(f"    IdentityFile {identity}")
    if proxy_jump:
        block_lines.append(f"    ProxyJump {proxy_jump}")
    block_lines.append("    ServerAliveInterval 60")
    new_block = "\n".join(block_lines) + "\n"

    p = _ssh_config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    old_text = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""

    # Replace existing matching Host block if present
    lines = old_text.splitlines()
    out_lines: list[str] = []
    skipping = False
    replaced = False
    for raw_line in lines:
        stripped = raw_line.strip()
        if re.match(r"^Host\s+", stripped, re.IGNORECASE):
            tokens = stripped.split()[1:]
            if alias in tokens and len(tokens) == 1:
                skipping = True
                if not replaced:
                    out_lines.append(new_block.rstrip("\n"))
                    replaced = True
                continue
            else:
                skipping = False
        if not skipping:
            out_lines.append(raw_line)
    if not replaced:
        if out_lines and out_lines[-1].strip():
            out_lines.append("")
        out_lines.append(new_block.rstrip("\n"))
    p.write_text("\n".join(out_lines).rstrip() + "\n", encoding="utf-8")
    return {"ok": True, "alias": alias, **list_ssh_hosts()}


def delete_ssh_host(alias: str) -> dict[str, Any]:
    target = str(alias or "").strip()
    p = _ssh_config_path()
    if p.exists() and target:
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        out_lines: list[str] = []
        skipping = False
        for raw_line in lines:
            stripped = raw_line.strip()
            if re.match(r"^Host\s+", stripped, re.IGNORECASE):
                tokens = stripped.split()[1:]
                skipping = target in tokens and len(tokens) == 1
                if skipping:
                    continue
            if not skipping:
                out_lines.append(raw_line)
        p.write_text("\n".join(out_lines).rstrip() + "\n", encoding="utf-8")
    return {"ok": True, "deleted": target, **list_ssh_hosts()}


def _ssh_base_cmd(alias: str, connect_timeout: int = 7) -> list[str]:
    return [
        _ssh_exe(),
        "-o", "BatchMode=yes",
        "-o", f"ConnectTimeout={connect_timeout}",
        "-o", "StrictHostKeyChecking=accept-new",
        alias,
    ]


def probe_ssh_host(alias: str) -> dict[str, Any]:
    target = str(alias or "").strip()
    if not target:
        raise ValueError("缺少 SSH 主机别名。")
    probe_script = (
        "echo __OS__=$(uname -srm 2>/dev/null || echo unknown); "
        "echo __USER__=$(whoami 2>/dev/null || echo unknown); "
        "echo __HOST__=$(hostname 2>/dev/null || echo unknown); "
        "echo __PWD__=$(pwd 2>/dev/null || echo ~); "
        "echo __CPU__=$(nproc 2>/dev/null || echo ?); "
        "echo __MEM__=$(free -h 2>/dev/null | awk '/Mem:/{print $3\"/\"$2}' || echo ?); "
        "echo __PY__=$(python3 --version 2>&1 || python --version 2>&1 || echo none); "
        "echo __GPU__=$(command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,memory.total,utilization.gpu --format=csv,noheader | head -n 2 | tr '\\n' ';' || echo none)"
    )
    rc, out, err, elapsed = _run_proc(_ssh_base_cmd(target, 7) + [probe_script], timeout=12)
    info: dict[str, str] = {}
    for line in out.splitlines():
        if line.startswith("__") and "=" in line:
            k, v = line.split("=", 1)
            info[k.strip("_").lower()] = v.strip()
    ok = rc == 0 and bool(info)
    hint = ""
    if not ok:
        if "permission denied" in err.lower() or "publickey" in err.lower():
            hint = f"需要配置免密公钥（可在终端运行：ssh-copy-id {target} 或在 ~/.ssh/config 指定 IdentityFile）。"
        elif "could not resolve" in err.lower() or "timed out" in err.lower():
            hint = "无法解析或连接目标主机，请检查 IP/端口/VPN/校园网连接。"
    return {
        "ok": ok,
        "alias": target,
        "elapsedMs": elapsed,
        "info": info,
        "stdout": out,
        "stderr": err,
        "hint": hint,
    }


def list_ssh_dir(alias: str, remote_path: str = "~") -> dict[str, Any]:
    target = str(alias or "").strip()
    rpath = str(remote_path or "~").strip() or "~"
    py_ls = (
        "python3 -c \"import os,json; p=os.path.expanduser(" + repr(rpath) + "); "
        "entries=[]; "
        "\nfor nm in sorted(os.listdir(p), key=lambda x:(not os.path.isdir(os.path.join(p,x)), x.lower()))[:120]:\n"
        " fp=os.path.join(p,nm)\n"
        " try:\n  st=os.stat(fp)\n  entries.append({'name':nm,'path':fp,'isDir':os.path.isdir(fp),'size':st.st_size})\n"
        " except Exception: pass\n"
        "print(json.dumps({'cwd':os.path.abspath(p),'entries':entries}))\""
    )
    rc, out, err, elapsed = _run_proc(_ssh_base_cmd(target, 7) + [py_ls], timeout=14)
    if rc == 0 and out.strip():
        try:
            import json
            data = json.loads(out.strip().splitlines()[-1])
            return {"ok": True, "alias": target, "elapsedMs": elapsed, **data}
        except Exception:
            pass
    return {"ok": False, "alias": target, "cwd": rpath, "entries": [], "error": err or out or "远程目录读取失败"}


def exec_ssh_command(alias: str, command: str, cwd: str | None = None, timeout: int = 35) -> dict[str, Any]:
    target = str(alias or "").strip()
    cmd_str = str(command or "").strip()
    if not target or not cmd_str:
        raise ValueError("SSH 主机别名与执行命令不能为空。")
    full = f"cd {shlex.quote(cwd)} && {cmd_str}" if cwd and cwd.strip() else cmd_str
    rc, out, err, elapsed = _run_proc(_ssh_base_cmd(target, 8) + [full], timeout=timeout)
    return {"ok": rc == 0, "alias": target, "exitCode": rc, "stdout": out, "stderr": err, "elapsedMs": elapsed}


def run_script_on_ssh(alias: str, script_name: str, content: str, python_bin: str = "python3", remote_dir: str = "~/gis_studio_runs") -> dict[str, Any]:
    target = str(alias or "").strip()
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", Path(script_name or "remote_job.py").name)
    b64 = base64.b64encode(content.encode("utf-8")).decode("ascii")
    remote_cmd = (
        f"mkdir -p {remote_dir} && "
        f"echo {shlex.quote(b64)} | base64 -d > {remote_dir}/{safe_name} && "
        f"cd {remote_dir} && {shlex.quote(python_bin or 'python3')} {safe_name}"
    )
    rc, out, err, elapsed = _run_proc(_ssh_base_cmd(target, 8) + [remote_cmd], timeout=60)
    return {
        "ok": rc == 0,
        "alias": target,
        "remoteFile": f"{remote_dir}/{safe_name}",
        "exitCode": rc,
        "stdout": out,
        "stderr": err,
        "elapsedMs": elapsed,
    }


# =============================================================================
# WSL (Windows Subsystem for Linux) Management & Execution
# =============================================================================

def list_wsl_distros() -> dict[str, Any]:
    wsl = _wsl_exe()
    if not wsl:
        return {"ok": True, "wslAvailable": False, "distros": [], "message": "本机未检测到 wsl.exe"}
    rc, out, err, _ = _run_proc([wsl, "-l", "-v"], timeout=10)
    distros: list[dict[str, Any]] = []
    if rc == 0:
        for line in out.splitlines():
            clean = line.replace("\r", "").strip()
            if not clean or clean.upper().startswith("NAME") or "WINDOWS SUBSYSTEM" in clean.upper() or "没有已安装" in clean:
                continue
            is_default = clean.startswith("*")
            body = clean.lstrip("*").strip()
            parts = re.split(r"\s{2,}", body)
            if len(parts) >= 3:
                distros.append({
                    "name": parts[0].strip(),
                    "state": parts[1].strip(),
                    "version": parts[2].strip(),
                    "isDefault": is_default,
                })
            else:
                toks = body.split()
                if len(toks) >= 3:
                    distros.append({
                        "name": toks[0],
                        "state": toks[1],
                        "version": toks[2],
                        "isDefault": is_default,
                    })
    return {
        "ok": True,
        "wslAvailable": True,
        "distros": distros,
        "raw": out if not distros else "",
        "error": err if rc != 0 else "",
    }


def wsl_action(distro: str, action: str, path: str = "~") -> dict[str, Any]:
    wsl = _wsl_exe()
    if not wsl:
        raise RuntimeError("本机未检测到 wsl.exe。")
    d = str(distro or "").strip()
    act = str(action or "probe").lower()
    if not d:
        raise ValueError("缺少 WSL 发行版名称。")
    if act == "terminate":
        rc, out, err, elapsed = _run_proc([wsl, "--terminate", d], timeout=12)
        return {"ok": rc == 0, "distro": d, "action": act, "stdout": out, "stderr": err, "elapsedMs": elapsed, "distros": list_wsl_distros()["distros"]}
    if act == "start":
        rc, out, err, elapsed = _run_proc([wsl, "-d", d, "--", "sh", "-c", "echo WSL_READY && uname -srm"], timeout=15)
        return {"ok": rc == 0, "distro": d, "action": act, "stdout": out, "stderr": err, "elapsedMs": elapsed, "distros": list_wsl_distros()["distros"]}
    if act == "ls":
        py_ls = (
            "python3 -c \"import os,json; p=os.path.expanduser(" + repr(path or "~") + "); "
            "entries=[]; "
            "\nfor nm in sorted(os.listdir(p), key=lambda x:(not os.path.isdir(os.path.join(p,x)), x.lower()))[:120]:\n"
            " fp=os.path.join(p,nm)\n"
            " try:\n  st=os.stat(fp)\n  entries.append({'name':nm,'path':fp,'isDir':os.path.isdir(fp),'size':st.st_size})\n"
            " except Exception: pass\n"
            "print(json.dumps({'cwd':os.path.abspath(p),'entries':entries}))\""
        )
        rc, out, err, elapsed = _run_proc([wsl, "-d", d, "--", "sh", "-c", py_ls], timeout=15)
        if rc == 0 and out.strip():
            try:
                import json
                return {"ok": True, "distro": d, "elapsedMs": elapsed, **json.loads(out.strip().splitlines()[-1])}
            except Exception:
                pass
        return {"ok": False, "distro": d, "cwd": path, "entries": [], "error": err or out or "WSL 目录读取失败"}

    # probe
    probe_cmd = (
        "echo __OS__=$(uname -srm 2>/dev/null); "
        "echo __USER__=$(whoami 2>/dev/null); "
        "echo __PWD__=$(pwd 2>/dev/null); "
        "echo __PY__=$(python3 --version 2>&1 || python --version 2>&1 || echo none); "
        "echo __GPU__=$(command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,memory.total --format=csv,noheader | head -n 1 || echo none)"
    )
    rc, out, err, elapsed = _run_proc([wsl, "-d", d, "--", "sh", "-c", probe_cmd], timeout=15)
    info: dict[str, str] = {}
    for line in out.splitlines():
        if line.startswith("__") and "=" in line:
            k, v = line.split("=", 1)
            info[k.strip("_").lower()] = v.strip()
    return {"ok": rc == 0, "distro": d, "elapsedMs": elapsed, "info": info, "stdout": out, "stderr": err}


def exec_wsl_command(distro: str, command: str, cwd: str | None = None, timeout: int = 35) -> dict[str, Any]:
    wsl = _wsl_exe()
    if not wsl:
        raise RuntimeError("本机未检测到 wsl.exe。")
    d = str(distro or "").strip()
    cmd_str = str(command or "").strip()
    if not d or not cmd_str:
        raise ValueError("WSL 发行版与命令不能为空。")
    full = f"cd {shlex.quote(cwd)} && {cmd_str}" if cwd and cwd.strip() else cmd_str
    rc, out, err, elapsed = _run_proc([wsl, "-d", d, "--", "sh", "-c", full], timeout=timeout)
    return {"ok": rc == 0, "distro": d, "exitCode": rc, "stdout": out, "stderr": err, "elapsedMs": elapsed}


def run_script_in_wsl(distro: str, script_name: str, content: str, python_bin: str = "python3") -> dict[str, Any]:
    wsl = _wsl_exe()
    if not wsl:
        raise RuntimeError("本机未检测到 wsl.exe。")
    d = str(distro or "").strip()
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", Path(script_name or "wsl_job.py").name)
    b64 = base64.b64encode(content.encode("utf-8")).decode("ascii")
    wcmd = (
        f"mkdir -p ~/gis_studio_runs && "
        f"echo {shlex.quote(b64)} | base64 -d > ~/gis_studio_runs/{safe_name} && "
        f"cd ~/gis_studio_runs && {shlex.quote(python_bin or 'python3')} {safe_name}"
    )
    rc, out, err, elapsed = _run_proc([wsl, "-d", d, "--", "sh", "-c", wcmd], timeout=60)
    return {
        "ok": rc == 0,
        "distro": d,
        "remoteFile": f"~/gis_studio_runs/{safe_name}",
        "exitCode": rc,
        "stdout": out,
        "stderr": err,
        "elapsedMs": elapsed,
    }
