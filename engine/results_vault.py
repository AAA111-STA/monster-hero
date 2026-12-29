"""
GIS Studio 3.0 — Persistent Results Vault (结果仓库)
Stores every real analysis output (GeoTIFF, GeoJSON, CSV/XLSX, 300 DPI figures,
metrics/confusion matrices, and FULL runnable reproduction scripts) in `<workspace>/outputs/`.
"""

from __future__ import annotations

import base64
import io
import json
import os
import shutil
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any


def _vault_root(workspace_dir: Path) -> Path:
    root = Path(os.environ.get("GIS_STUDIO_JOB_STAGE") or workspace_dir) / "outputs"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _index_path(workspace_dir: Path) -> Path:
    return _vault_root(workspace_dir) / "vault_index.json"


def _read_index(workspace_dir: Path) -> list[dict[str, Any]]:
    idx_file = _index_path(workspace_dir)
    if not idx_file.exists():
        return []
    try:
        data = json.loads(idx_file.read_text(encoding="utf-8"))
        items = data.get("items", []) if isinstance(data, dict) else []
        return items if isinstance(items, list) else []
    except Exception:
        return []


def _write_index(workspace_dir: Path, items: list[dict[str, Any]]) -> None:
    idx_file = _index_path(workspace_dir)
    tmp = idx_file.with_name(uuid.uuid4().hex+".tmp")
    tmp.write_text(
        json.dumps({"version": 1, "updatedAt": datetime.now().isoformat(), "items": items}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    os.replace(tmp,idx_file)


def create_item_dir(workspace_dir: Path, prefix: str = "res") -> tuple[str, Path]:
    item_id = f"{prefix}_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    item_dir = _vault_root(workspace_dir) / item_id
    item_dir.mkdir(parents=True, exist_ok=True)
    return item_id, item_dir


def register_vault_item(
    workspace_dir: Path,
    *,
    item_id: str | None = None,
    title: str,
    category: str,
    summary: str = "",
    file_path: str | Path | None = None,
    extra_files: list[str | Path] | None = None,
    layer_name: str | None = None,
    layer_type: str | None = None,
    preview_data_url: str | None = None,
    metrics: dict[str, Any] | None = None,
    source_code: str | None = None,
    language: str = "python",
    tags: list[str] | None = None,
) -> dict[str, Any]:
    """Persist an analysis result bundle (files + preview + metrics + full runnable source code)."""
    if item_id:
        item_dir = _vault_root(workspace_dir) / item_id
        item_dir.mkdir(parents=True, exist_ok=True)
    else:
        item_id, item_dir = create_item_dir(workspace_dir, prefix=category[:8] or "res")

    # Save reproducible script alongside result
    script_path: str | None = None
    if source_code and source_code.strip():
        ext = ".R" if language == "r" else ".py"
        sp = item_dir / f"reproduce{ext}"
        sp.write_text(source_code, encoding="utf-8")
        script_path = str(sp)

    # Save preview image to disk if data URL provided
    preview_path: str | None = None
    if preview_data_url and preview_data_url.startswith("data:image/"):
        try:
            header, b64 = preview_data_url.split(",", 1)
            ext = ".svg" if "svg" in header else ".png"
            pp = item_dir / f"preview{ext}"
            pp.write_bytes(base64.b64decode(b64))
            preview_path = str(pp)
        except Exception:
            pass

    # Save metrics JSON
    metrics_path: str | None = None
    if metrics:
        mp = item_dir / "metrics.json"
        mp.write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
        metrics_path = str(mp)

    all_files: list[str] = []
    for f in [file_path, *(extra_files or []), script_path, preview_path, metrics_path]:
        if f:
            p = str(Path(f))
            if p not in all_files and Path(p).exists():
                all_files.append(p)

    total_size = sum(Path(p).stat().st_size for p in all_files if Path(p).exists())

    entry: dict[str, Any] = {
        "id": item_id,
        "title": title,
        "category": category,
        "summary": summary,
        "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "starred": False,
        "tags": tags or [],
        "filePath": str(file_path) if file_path else (all_files[0] if all_files else ""),
        "scriptPath": script_path or "",
        "previewPath": preview_path or "",
        "layerName": layer_name or "",
        "layerType": layer_type or "",
        "language": language,
        "metrics": metrics or {},
        "files": all_files,
        "sizeBytes": total_size,
        "hasCode": bool(source_code and source_code.strip()),
        "hasPreview": bool(preview_path or preview_data_url),
        "dirPath": str(item_dir),
    }

    items = _read_index(workspace_dir)
    items = [it for it in items if it.get("id") != item_id]
    items.insert(0, entry)
    _write_index(workspace_dir, items[:300])
    return entry


def list_vault_items(workspace_dir: Path, category: str = "", query: str = "") -> list[dict[str, Any]]:
    items = _read_index(workspace_dir)
    cat = (category or "").strip().lower()
    q = (query or "").strip().lower()
    out: list[dict[str, Any]] = []
    for it in items:
        if cat and cat != "all" and str(it.get("category", "")).lower() != cat:
            continue
        if q:
            hay = f"{it.get('title', '')} {it.get('summary', '')} {it.get('layerName', '')} {' '.join(it.get('tags') or [])}".lower()
            if q not in hay:
                continue
        # Attach lightweight inline thumbnail if small PNG exists
        thumb = ""
        pp = it.get("previewPath")
        if pp and Path(pp).exists():
            try:
                raw = Path(pp).read_bytes()
                if len(raw) <= 600_000:
                    mime = "image/svg+xml" if pp.lower().endswith(".svg") else "image/png"
                    thumb = f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"
            except Exception:
                pass
        out.append({**it, "previewUrl": thumb})
    out.sort(key=lambda x: (0 if x.get("starred") else 1, ""), reverse=False)
    return out


def get_vault_item_detail(workspace_dir: Path, item_id: str) -> dict[str, Any]:
    items = _read_index(workspace_dir)
    entry = next((it for it in items if it.get("id") == item_id), None)
    if not entry:
        raise FileNotFoundError(f"结果仓库中未找到条目：{item_id}")

    source_code = ""
    sp = entry.get("scriptPath")
    if sp and Path(sp).exists():
        source_code = Path(sp).read_text(encoding="utf-8", errors="replace")

    preview_url = ""
    pp = entry.get("previewPath")
    if pp and Path(pp).exists():
        raw = Path(pp).read_bytes()
        mime = "image/svg+xml" if pp.lower().endswith(".svg") else "image/png"
        preview_url = f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"

    # Optional table preview for CSV / XLSX files
    table_preview: dict[str, Any] | None = None
    fp = entry.get("filePath")
    if fp and Path(fp).exists() and Path(fp).suffix.lower() in {".csv", ".xlsx", ".xls"}:
        try:
            import pandas as pd

            df = pd.read_excel(fp) if Path(fp).suffix.lower() in {".xlsx", ".xls"} else pd.read_csv(fp)
            table_preview = {
                "columns": [str(c) for c in df.columns],
                "totalRows": int(len(df)),
                "rows": df.head(40).fillna("").to_dict(orient="records"),
            }
        except Exception:
            pass

    return {
        **entry,
        "sourceCode": source_code,
        "previewUrl": preview_url,
        "tablePreview": table_preview,
    }


def update_vault_item(
    workspace_dir: Path,
    item_id: str,
    *,
    title: str | None = None,
    starred: bool | None = None,
    tags: list[str] | None = None,
) -> dict[str, Any]:
    items = _read_index(workspace_dir)
    found = None
    for it in items:
        if it.get("id") == item_id:
            if title is not None and title.strip():
                it["title"] = title.strip()
            if starred is not None:
                it["starred"] = bool(starred)
            if tags is not None:
                it["tags"] = [str(t).strip() for t in tags if str(t).strip()]
            found = it
            break
    if not found:
        raise FileNotFoundError(f"未找到结果条目：{item_id}")
    _write_index(workspace_dir, items)
    return found


def delete_vault_item(workspace_dir: Path, item_id: str) -> dict[str, Any]:
    items = _read_index(workspace_dir)
    target = next((it for it in items if it.get("id") == item_id), None)
    next_items = [it for it in items if it.get("id") != item_id]
    _write_index(workspace_dir, next_items)
    if target:
        dp = target.get("dirPath")
        if dp and Path(dp).exists() and _vault_root(workspace_dir) in Path(dp).parents:
            shutil.rmtree(dp, ignore_errors=True)
    return {"ok": True, "deletedId": item_id}


def export_vault_zip(workspace_dir: Path, item_ids: list[str]) -> dict[str, Any]:
    items = _read_index(workspace_dir)
    selected = [it for it in items if it.get("id") in set(item_ids)] if item_ids else items[:10]
    if not selected:
        raise ValueError("请先选择至少一个结果条目再打包导出。")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        manifest = []
        for it in selected:
            folder = f"{it['id']}_{''.join(ch if ch.isalnum() or ch in '_-' else '_' for ch in it['title'])[:36]}"
            manifest.append({"id": it["id"], "title": it["title"], "category": it["category"], "summary": it.get("summary", ""), "createdAt": it.get("createdAt", "")})
            for fpath in it.get("files") or []:
                p = Path(fpath)
                if p.exists() and p.is_file():
                    zf.write(p, arcname=f"{folder}/{p.name}")
        zf.writestr("MANIFEST.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    buf.seek(0)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return {
        "ok": True,
        "filename": f"gis_studio_results_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip",
        "mime": "application/zip",
        "contentBase64": b64,
        "count": len(selected),
    }
