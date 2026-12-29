"""Render a self-contained chart. The browser supplies the already edited SVG."""

import base64
import io
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET


def checked_svg(svg):
    if len(svg) > 32_000_000 or "<!" in svg or "<?" in svg:
        raise ValueError("图件过大或包含不支持的声明。")
    root = ET.fromstring(svg)
    if root.tag != "{http://www.w3.org/2000/svg}svg":
        raise ValueError("图件需要 SVG 根元素。")
    allowed = set(
        "svg g defs rect circle line ellipse path polygon polyline text tspan use clipPath image title desc metadata linearGradient radialGradient stop pattern marker mask symbol".split()
    )
    for node in root.iter():
        tag = node.tag.rsplit("}", 1)[-1]
        if tag not in allowed:
            raise ValueError("不支持的图件元素 " + tag)
        for key, value in node.attrib.items():
            key = key.rsplit("}", 1)[-1].lower()
            if key.startswith("on") or key in {"src", "base"}:
                raise ValueError("不支持的外部属性")
            if key == "href" and not (
                re.fullmatch(r"#[\w.-]+", value)
                or (
                    tag == "image"
                    and re.fullmatch(
                        r"data:image/(png|jpeg|webp);base64,[\sA-Za-z0-9+/=]+", value
                    )
                )
            ):
                raise ValueError("图件中只能引用嵌入的图像或本地标记。")
            if key == "style" and any(c in value for c in ("@", "\\", "/*")):
                raise ValueError("不支持的样式引用")
            cleaned = re.sub(
                r"""url\(\s*["']?#[\w.-]+["']?\s*\)""", "", value, flags=re.I
            )
            if re.search(r"url\s*\(", cleaned, re.I):
                raise ValueError("不支持外链资源")
    return svg


def illustrator(folder, svg):
    (folder / "plot.svg").write_text(svg, encoding="utf8")
    exe = shutil.which("powershell.exe")
    if not exe:
        raise RuntimeError("AI 需要 Windows PowerShell 和本机 Adobe Illustrator。")
    script = Path(__file__).with_name("save_illustrator.ps1")
    try:
        result = subprocess.run(
            [
                exe,
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-File",
                str(script),
                str(folder),
            ],
            capture_output=True,
            timeout=135,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except subprocess.TimeoutExpired as e:
        raise RuntimeError(
            "Illustrator 导出超时，请检查软件是否有待确认的对话框。"
        ) from e
    path = folder / "plot.ai"
    if result.returncode or not path.is_file():
        raise RuntimeError(
            "AI 导出失败，请确认本机 Illustrator 已安装并已完成登录。"
            + result.stderr.decode("utf-8", "replace")[:240]
        )
    return path.read_bytes()


def export_edited(payload):
    fmt = payload.get("format")
    if fmt == "tif":
        from PIL import Image

        dpi = int(payload["dpi"])
        if not 72 <= dpi <= 1200:
            raise ValueError("请输入 72 至 1200 DPI")
        with Image.open(
            io.BytesIO(base64.b64decode(payload["png"], validate=True)), formats=["PNG"]
        ) as img:
            if img.width * img.height > 48_000_000:
                raise ValueError("请降低 DPI 后再导出。")
            data = io.BytesIO()
            img.convert("RGBA").save(
                data, format="TIFF", compression="tiff_lzw", dpi=(dpi, dpi)
            )
            blob = data.getvalue()
    elif fmt in {"pdf", "eps", "ai"}:
        svg = checked_svg(payload["editedSvg"])
        with tempfile.TemporaryDirectory(
            prefix="gis-plot-", ignore_cleanup_errors=True
        ) as tmp:
            folder = Path(tmp)
            if fmt == "ai":
                blob = illustrator(folder, svg)
            else:
                from vl_convert import svg_to_pdf

                blob = svg_to_pdf(svg)
                if fmt == "eps":
                    exe = shutil.which("pdftops")
                    if not exe:
                        raise RuntimeError(
                            "EPS 导出需要安装 pdftops（Poppler 或 MiKTeX）。"
                        )
                    (folder / "plot.pdf").write_bytes(blob)
                    res = subprocess.run(
                        [exe, "-eps", "plot.pdf", "plot.eps"],
                        cwd=folder,
                        timeout=45,
                        capture_output=True,
                    )
                    if res.returncode or not (folder / "plot.eps").exists():
                        raise RuntimeError("pdftops 生成 EPS 失败。")
                    blob = (folder / "plot.eps").read_bytes()
    else:
        raise ValueError("不支持的图像格式")
    return {"ok": True, "base64": base64.b64encode(blob).decode("ascii")}
