"""
GIS Studio 3.0 — Upgradable Toolbox Registry, Runner & Layer Quick-Stats Engine.

Supports:
  - 50+ built-in tools across 5 categories (`toolbox_catalog_data.py`)
  - Persistent user code overrides (`data/custom_tools/overrides/<tool_id>.py`)
  - Persistent user & AI-agent-created custom tools (`data/custom_tools/custom_tools.json`)
  - Dynamic `PARAMS` injection & standalone script rendering
  - Structured analytics payload capture for the Analytics Results floating window
  - Interactive Vector & Raster quick descriptive statistics for the Quick Layer Stats window
"""

from __future__ import annotations

import os
import base64
import io
import json
import math
import re
import time
import traceback
import uuid
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

import sys
import re
from types import ModuleType
import analytics_tools as models
from toolbox_catalog_data import BUILTIN_TOOLS, TOOLBOX_CATEGORIES as BASE_CATEGORIES
import projection_tools
BUILTIN_TOOLS = [*BUILTIN_TOOLS,*projection_tools.TOOLS]
TOOLBOX_CATEGORIES = [*BASE_CATEGORIES, projection_tools.CATEGORY, models.CATEGORY]

import crs_catalog
import pprint
import toolbox_rules

PROJECT_DIR = Path(os.environ.get("GIS_STUDIO_HOME") or Path(__file__).resolve().parent.parent)
CUSTOM_TOOLS_DIR = PROJECT_DIR / "data" / "custom_tools"
OVERRIDES_DIR = CUSTOM_TOOLS_DIR / "overrides"
CUSTOM_TOOLS_FILE = CUSTOM_TOOLS_DIR / "custom_tools.json"

VALID_CATEGORY_IDS = {c["id"] for c in TOOLBOX_CATEGORIES}


def _ensure_dirs() -> None:
    CUSTOM_TOOLS_DIR.mkdir(parents=True, exist_ok=True)
    OVERRIDES_DIR.mkdir(parents=True, exist_ok=True)


def _safe_id(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw or "").strip()).strip("_").lower()
    return cleaned or f"custom_{uuid.uuid4().hex[:6]}"


def _load_custom_tools() -> list[dict[str, Any]]:
    _ensure_dirs()
    if not CUSTOM_TOOLS_FILE.exists():
        return []
    try:
        data = json.loads(CUSTOM_TOOLS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [x for x in data if isinstance(x, dict) and x.get("id")]
    except Exception:
        pass
    return []


def _save_custom_tools(items: list[dict[str, Any]]) -> None:
    _ensure_dirs()
    CUSTOM_TOOLS_FILE.write_text(
        json.dumps(items, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _override_path(tool_id: str) -> Path:
    _ensure_dirs()
    return OVERRIDES_DIR / f"{_safe_id(tool_id)}.py"


def _read_override(tool_id: str) -> tuple[str | None, str | None]:
    p = _override_path(tool_id)
    if p.exists():
        try:
            code = p.read_text(encoding="utf-8")
            mtime = datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")
            return code, mtime
        except Exception:
            pass
    return None, None


def _hydrate_tool(raw: dict[str, Any], is_custom: bool) -> dict[str, Any]:
    tid = str(raw["id"])
    if tid in models.GENERAL:
        raw = dict(raw, category="data_analysis", name=models.GENERAL[tid], subcategory="描述与诊断")
    if tid=="da_ols":
        raw = dict(raw, name="空间残差诊断 · OLS 残差 Moran’s I")
    default_code = str(raw.get("defaultCode") or raw.get("code") or "")
    override_code, override_mtime = (None, None) if is_custom else _read_override(tid)
    active_code = override_code if override_code is not None else default_code
    return {
        "id": tid,
        "category": raw.get("category") if raw.get("category") in VALID_CATEGORY_IDS else "geoai_cv",
        "subcategory": str(raw.get("subcategory") or ("自定义工具" if is_custom else "通用分析")),
        "name": str(raw.get("name") or tid),
        "nameEn": str(raw.get("nameEn") or tid),
        "desc": str(raw.get("desc") or ""),
        "paramsSchema": toolbox_rules.describe(tid, raw.get("paramsSchema") or []),
        "code": active_code,
        "defaultCode": default_code,
        "isCustom": is_custom,
        "isUpgraded": bool(override_code is not None),
        "author": str(raw.get("author") or ("GIS Studio" if not is_custom else "User / Agent")),
        "updatedAt": override_mtime or raw.get("updatedAt") or raw.get("createdAt") or None,
    }


def list_toolbox_catalog() -> dict[str, Any]:
    tools: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for t in BUILTIN_TOOLS:
        if t["id"] in models.HIDDEN:
            seen_ids.add(t["id"])
            continue
        h = _hydrate_tool(t, is_custom=False)
        tools.append(h)
        seen_ids.add(h["id"])
    for model in models.hub.list_analytics_models()["models"]:
        item=models.model_tool(model)
        tools.append(item)
        seen_ids.add(item["id"])
    custom_raw = _load_custom_tools()
    custom_count = 0
    for ct in custom_raw:
        cid = str(ct.get("id") or "")
        if not cid or cid in seen_ids:
            continue
        h = _hydrate_tool(ct, is_custom=True)
        tools.append(h)
        seen_ids.add(cid)
        custom_count += 1
    upgraded_count = sum(1 for t in tools if t["isUpgraded"])
    cat_counts: dict[str, int] = {c["id"]: 0 for c in TOOLBOX_CATEGORIES}
    for t in tools:
        cat_counts[t["category"]] = cat_counts.get(t["category"], 0) + 1
    categories = [{**c, "count": cat_counts.get(c["id"], 0)} for c in TOOLBOX_CATEGORIES]
    return {
        "ok": True,
        "categories": categories,
        "tools": tools,
        "totalCount": len(tools),
        "customCount": custom_count,
        "upgradedCount": upgraded_count,
    }


def get_tool_by_id(tool_id: str) -> dict[str, Any]:
    tid = str(tool_id or "").strip()
    for t in BUILTIN_TOOLS:
        if t["id"] == tid:
            return _hydrate_tool(t, is_custom=False)
    if tid.startswith("model_"):
        try:
            return models.model_tool(models.hub.get_analytics_model(tid[6:]))
        except KeyError:
            pass
    for ct in _load_custom_tools():
        if ct.get("id") == tid:
            return _hydrate_tool(ct, is_custom=True)
    raise KeyError(f"未找到分析工具：{tid}")


def _coerce_params(schema: list[dict[str, Any]], raw_params: dict[str, Any] | None) -> dict[str, Any]:
    incoming = raw_params if isinstance(raw_params, dict) else {}
    resolved: dict[str, Any] = {}
    for spec in schema:
        key = str(spec.get("key") or "")
        if not key:
            continue
        ptype = str(spec.get("type") or "text")
        val = incoming.get(key, spec.get("default"))
        if val is None and "default" in spec:
            val = spec["default"]
        if ptype == "number":
            if val is None or val == "":
                if spec.get("required"):
                    resolved[key] = None
                    continue
                val = spec.get("default", 0)
            try:
                f = float(val)
                val = int(f) if (f.is_integer() and isinstance(spec.get("default"), int)) else f
            except (ValueError,TypeError):
                raise ValueError(f"{spec.get('label',key)} 需要有效数字")
        elif ptype == "boolean":
            if isinstance(val, str):
                val = val.strip().lower() in {"1", "true", "yes", "on"}
            else:
                val = bool(val)
        elif ptype == "fields_multi":
            if isinstance(val, str):
                val = [x.strip() for x in val.split(",") if x.strip()]
            elif isinstance(val, list):
                val = [str(x).strip() for x in val if str(x).strip()]
            else:
                val = []
        else:
            val = "" if val is None else val
        # ArcGIS Pro 原生坐标系选择值（ARCGIS:<wkid>）统一解析为 pyproj/rasterio 可消费的 EPSG 或 WKT
        if isinstance(val, str) and crs_catalog.is_arcgis_ref(val):
            try:
                val = crs_catalog.resolve_crs_value(val)
            except Exception:
                pass
        resolved[key] = val
    # Preserve any extra user-supplied keys
    for k, v in incoming.items():
        if k not in resolved:
            resolved[k] = v
    return resolved


def render_tool_code(tool_id: str, params: dict[str, Any] | None = None, code_override: str | None = None) -> dict[str, Any]:
    tool = get_tool_by_id(tool_id)
    resolved = _coerce_params(tool["paramsSchema"], params)
    body = code_override if (code_override is not None and str(code_override).strip()) else tool["code"]
    future = re.findall(r"^from __future__ import .*?$", body, re.MULTILINE)
    replay = re.sub(r"^from __future__ import .*?$", "", body, flags=re.MULTILINE)
    header = "".join(line+"\n" for line in future) + (
        f"# GIS Studio 3.0 分析工具：{tool['name']} ({tool['id']})\n"
        f"# 分类：{tool['category']} / {tool['subcategory']}\n"
        f"PARAMS = {pprint.pformat(resolved,sort_dicts=False)}\n\n"
    )
    if "modelId" in tool:
        header = f"# GIS-STUDIO-MODEL {tool_id}\n" + header
        header += (
            "# 为脚本编辑器中的数据类注册模块，并保留 SVG 文本。\n"
            "import sys, types, matplotlib as mpl\n"
            "if __name__ not in sys.modules:\n"
            "    sys.modules[__name__] = types.ModuleType(__name__)\n"
            "mpl.rcParams['svg.fonttype'] = 'none'\n"
            "# GIS-STUDIO-SOURCE\n"
        )
    return {
        "ok": True,
        "toolId": tool["id"],
        "toolName": tool["name"],
        "params": resolved,
        "code": header + replay.strip() + "\n",
        "bodyCode": body,
    }


def save_tool_override(tool_id: str, code: str, updated_by: str = "user") -> dict[str, Any]:
    tid = str(tool_id or "").strip()
    if not str(code or "").strip():
        raise ValueError("源码不能为空。")
    # Check if custom tool first
    customs = _load_custom_tools()
    for ct in customs:
        if ct.get("id") == tid:
            ct["defaultCode"] = str(code)
            ct["code"] = str(code)
            ct["updatedAt"] = datetime.now().isoformat(timespec="seconds")
            if updated_by:
                ct["author"] = ct.get("author") or updated_by
            _save_custom_tools(customs)
            return {"ok": True, "tool": _hydrate_tool(ct, is_custom=True), "catalog": list_toolbox_catalog()}

    # Otherwise builtin tool override
    tool = get_tool_by_id(tid)
    if "modelId" in tool:
        models.hub.save_analytics_model_override(tool["modelId"],code)
        return dict(ok=True,tool=get_tool_by_id(tid),catalog=list_toolbox_catalog())
    p = _override_path(tid)
    p.write_text(str(code), encoding="utf-8")
    return {"ok": True, "tool": get_tool_by_id(tool["id"]), "catalog": list_toolbox_catalog()}


def reset_tool_override(tool_id: str) -> dict[str, Any]:
    tid = str(tool_id or "").strip()
    tool = get_tool_by_id(tid)
    if tool["isCustom"]:
        return {"ok": True, "tool": tool, "message": "自定义工具无内置默认版本。", "catalog": list_toolbox_catalog()}
    if "modelId" in tool:
        models.hub.reset_analytics_model_override(tool["modelId"])
        return dict(ok=True,tool=get_tool_by_id(tid),catalog=list_toolbox_catalog())
    p = _override_path(tid)
    if p.exists():
        p.unlink()
    return {"ok": True, "tool": get_tool_by_id(tid), "catalog": list_toolbox_catalog()}


def save_custom_tool(tool_def: dict[str, Any]) -> dict[str, Any]:
    name = str(tool_def.get("name") or "").strip()
    if not name:
        raise ValueError("工具名称 (name) 不能为空。")
    code = str(tool_def.get("code") or tool_def.get("defaultCode") or "").strip()
    if not code:
        raise ValueError("工具源码 (code) 不能为空。")
    category = str(tool_def.get("category") or "geoai_cv").strip()
    if category not in VALID_CATEGORY_IDS:
        category = "geoai_cv"
    subcategory = str(tool_def.get("subcategory") or "自定义 / AI 工具").strip()
    desc = str(tool_def.get("desc") or tool_def.get("description") or "").strip()
    name_en = str(tool_def.get("nameEn") or name).strip()
    author = str(tool_def.get("author") or "User").strip()

    raw_schema = tool_def.get("paramsSchema")
    schema: list[dict[str, Any]] = []
    if isinstance(raw_schema, list):
        for item in raw_schema:
            if isinstance(item, dict) and item.get("key"):
                schema.append(
                    {
                        "key": str(item["key"]).strip(),
                        "label": str(item.get("label") or item["key"]).strip(),
                        "type": str(item.get("type") or "text").strip(),
                        **({k: v for k, v in item.items() if k not in {"key", "label", "type"}}),
                    }
                )

    builtin_ids = {t["id"] for t in BUILTIN_TOOLS}
    req_id = str(tool_def.get("id") or "").strip()
    if req_id:
        tid = _safe_id(req_id)
        if tid in builtin_ids:
            tid = f"custom_{tid}_{uuid.uuid4().hex[:4]}"
    else:
        slug = _safe_id(name_en or name)[:24]
        tid = f"custom_{slug}_{uuid.uuid4().hex[:4]}"

    now = datetime.now().isoformat(timespec="seconds")
    customs = _load_custom_tools()
    entry = {
        "id": tid,
        "category": category,
        "subcategory": subcategory,
        "name": name,
        "nameEn": name_en,
        "desc": desc,
        "paramsSchema": schema,
        "defaultCode": code,
        "author": author,
        "createdAt": now,
        "updatedAt": now,
    }
    replaced = False
    for i, existing in enumerate(customs):
        if existing.get("id") == tid:
            entry["createdAt"] = existing.get("createdAt") or now
            customs[i] = entry
            replaced = True
            break
    if not replaced:
        customs.append(entry)
    _save_custom_tools(customs)
    return {
        "ok": True,
        "tool": _hydrate_tool(entry, is_custom=True),
        "catalog": list_toolbox_catalog(),
    }


def delete_custom_tool(tool_id: str) -> dict[str, Any]:
    tid = str(tool_id or "").strip()
    customs = _load_custom_tools()
    new_list = [ct for ct in customs if ct.get("id") != tid]
    if len(new_list) == len(customs):
        raise KeyError(f"自定义工具不存在或为内置工具（不可删除）：{tid}")
    _save_custom_tools(new_list)
    if "modelId" in tool:
        models.hub.reset_analytics_model_override(tool["modelId"])
        return dict(ok=True,tool=get_tool_by_id(tid),catalog=list_toolbox_catalog())
    p = _override_path(tid)
    if p.exists():
        p.unlink()
    return {"ok": True, "deletedId": tid, "catalog": list_toolbox_catalog()}


def _capture_plt_figs() -> list[str]:
    images: list[str] = []
    try:
        import matplotlib.pyplot as plt

        for num in list(plt.get_fignums()):
            fig = plt.figure(num)
            buf = io.BytesIO()
            with plt.rc_context({"svg.fonttype":"none"}):
                fig.savefig(buf, format="svg", dpi=180, bbox_inches="tight")
            images.append("data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))
        plt.close("all")
    except Exception:
        pass
    return images


def run_toolbox_tool(kernel: Any, scripts_dir: Path, payload: dict[str, Any]) -> dict[str, Any]:
    tool_id = str(payload.get("toolId") or "").strip()
    tool = get_tool_by_id(tool_id)
    raw_params = payload.get("params") if isinstance(payload.get("params"), dict) else {}
    code_override = payload.get("code")
    if payload.get("replay") and "modelId" in tool:
        raw_params, code_override = models.read_script(str(code_override),kernel.studio)
    rendered = render_tool_code(tool_id, raw_params, code_override=code_override)
    resolved_params = rendered["params"]
    body_code = rendered["bodyCode"]
    full_code = rendered["code"]

    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    t0 = time.perf_counter()
    ok = True
    error_msg = None

    before = set(kernel.studio._layers)
    output_path = None
    kernel.studio.pop_analytics()
    kernel.studio._map_view_hint = None
    kernel.gee_map._gee_touched = False

    exec_ns = kernel.namespace
    module_name = "_studio_" + tool_id
    if "modelId" in tool:
        module=ModuleType(module_name)
        sys.modules[module_name]=module
        exec_ns=module.__dict__
        exec_ns.update(kernel.namespace)
        exec_ns["__name__"]=module_name
    exec_ns["PARAMS"] = resolved_params
    exec_ns["SCRIPTS_DIR"] = scripts_dir
    try:
        import matplotlib.pyplot as plt
        exec_ns.setdefault("plt", plt)
    except Exception:
        pass

    try:
        with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
            models.check(tool,resolved_params,kernel.studio)
            toolbox_rules.validate(tool,resolved_params,kernel.studio)
            if "modelId" in tool:
                full_code = render_tool_code(tool_id, resolved_params, code_override)["code"]
            kernel.studio._protected_inputs = before
            try:
                with plt.rc_context({"svg.fonttype":"none"}):
                    exec(compile(body_code, f"<toolbox:{tool_id}>", "exec"), exec_ns, exec_ns)
            finally:
                del kernel.studio._protected_inputs
    except Exception:
        ok = False
        error_msg = traceback.format_exc()

    finally:
        if "modelId" in tool:
            sys.modules.pop(module_name,None)
    loose_images = _capture_plt_figs()
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
    events = kernel.studio.drain_events()
    analytics = kernel.studio.pop_analytics()

    env = payload.get("environment") or {}
    if ok and env.get("export"):
        try:
            from toolbox_output import export_run
            output_path = export_run(scripts_dir, kernel.studio, before, tool_id, resolved_params, analytics, env.get("prefix"))
        except Exception:
            ok = False
            error_msg = traceback.format_exc()
    if not ok:
        analytics,loose_images,events=None,[],[]
    if analytics is not None:
        analytics.setdefault("toolId", tool["id"])
        analytics.setdefault("toolName", tool["name"])
        analytics.setdefault("title", tool["name"])
        analytics["sourceCode"] = full_code
        if loose_images:
            figs = list(analytics.get("figures") or [])
            for idx, img in enumerate(loose_images, 1):
                figs.append({"title": f"附加图表 {idx}", "dataUrl": img})
            analytics["figures"] = figs
    elif loose_images:
        analytics = {
            "toolId": tool["id"],
            "toolName": tool["name"],
            "title": tool["name"],
            "metrics": [{"label": "耗时", "value": f"{elapsed_ms} ms"}],
            "figures": [{"title": f"分析图表 {i}", "dataUrl": img} for i, img in enumerate(loose_images, 1)],
            "table": {"columns": [], "rows": []},
            "sourceCode": full_code,
        }

    view_hint = kernel.studio._map_view_hint
    if kernel.gee_map._gee_touched and view_hint is None:
        view_hint = {"geeUsed": True}
    kernel.studio._map_view_hint = None

    return {
        "ok": ok,
        "toolId": tool["id"],
        "toolName": tool["name"],
        "params": resolved_params,
        "sourceCode": full_code,
        "stdout": stdout_buf.getvalue(),
        "stderr": stderr_buf.getvalue(),
        "error": error_msg,
        "elapsedMs": elapsed_ms,
        "events": events,
        "images": loose_images,
        "analytics": analytics,
        "outputPath": output_path,
        "layers": kernel.studio.all_layers() if ok else None,
        "mapViewHint": view_hint,
    }


def _safe_float(v: Any, digits: int = 4) -> float | None:
    try:
        f = float(v)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, digits)
    except Exception:
        return None


def compute_layer_quick_stats(
    studio: Any,
    layer_id_or_name: str,
    field: str | None = None,
    y_field: str | None = None,
    band: int = 1,
    bins: int = 16,
) -> dict[str, Any]:
    """Compute live interactive descriptive statistics & chart series for ANY loaded Vector or Raster layer."""
    name = studio._layer_id_to_name.get(layer_id_or_name) or (
        layer_id_or_name if layer_id_or_name in studio._layers else None
    )
    if not name or name not in studio._layers:
        raise KeyError(f"未找到图层：{layer_id_or_name}")

    layer_meta = studio._layers[name]
    layer_type = layer_meta.get("layerType", "vector")
    bins = max(5, min(50, int(bins or 16)))

    # ---------------- VECTOR LAYER ----------------
    if layer_type == "vector" and name in studio._layer_gdfs:
        gdf = studio._layer_gdfs[name]
        non_geom = [str(c) for c in gdf.columns if c != gdf.geometry.name]
        numeric_fields: list[str] = []
        categorical_fields: list[str] = []
        for c in non_geom:
            if pd.api.types.is_numeric_dtype(gdf[c]):
                if pd.to_numeric(gdf[c], errors="coerce").dropna().shape[0] > 0:
                    numeric_fields.append(c)
            else:
                categorical_fields.append(c)

        active_field = field if (field and field in non_geom) else (
            numeric_fields[0] if numeric_fields else (categorical_fields[0] if categorical_fields else None)
        )
        total_rows = int(len(gdf))
        result: dict[str, Any] = {
            "ok": True,
            "layerId": layer_meta["id"],
            "layerName": name,
            "layerType": "vector",
            "geomType": layer_meta.get("geomType", "mixed"),
            "crs": layer_meta.get("crs", "EPSG:4326"),
            "featureCount": total_rows,
            "numericFields": numeric_fields,
            "categoricalFields": categorical_fields,
            "allFields": non_geom,
            "activeField": active_field,
            "bins": bins,
        }

        if not active_field:
            result["fieldKind"] = "none"
            result["message"] = "该矢量图层不含可统计属性字段。"
            return result

        if active_field in numeric_fields:
            raw_s = pd.to_numeric(gdf[active_field], errors="coerce")
            valid = raw_s.dropna().to_numpy(dtype=np.float64)
            valid = valid[np.isfinite(valid)]
            missing = int(total_rows - valid.size)
            if valid.size == 0:
                result["fieldKind"] = "numeric"
                result["message"] = f"字段 {active_field} 无有效数值。"
                return result

            q25, med, q75 = np.percentile(valid, [25, 50, 75])
            p02, p98 = np.percentile(valid, [2, 98])
            iqr = float(q75 - q25)
            w_low = float(np.min(valid[valid >= q25 - 1.5 * iqr])) if np.any(valid >= q25 - 1.5 * iqr) else float(np.min(valid))
            w_high = float(np.max(valid[valid <= q75 + 1.5 * iqr])) if np.any(valid <= q75 + 1.5 * iqr) else float(np.max(valid))
            outliers = valid[(valid < w_low) | (valid > w_high)]
            mean_v = float(np.mean(valid))
            std_v = float(np.std(valid, ddof=1)) if valid.size > 1 else 0.0
            skew_v = float(pd.Series(valid).skew()) if valid.size > 2 else 0.0
            kurt_v = float(pd.Series(valid).kurt()) if valid.size > 3 else 0.0

            counts, edges = np.histogram(valid, bins=bins)
            cum = np.cumsum(counts) / max(1, valid.size) * 100.0
            histogram = [
                {
                    "binStart": _safe_float(edges[i], 4),
                    "binEnd": _safe_float(edges[i + 1], 4),
                    "count": int(counts[i]),
                    "pct": round(float(counts[i]) / max(1, valid.size) * 100.0, 2),
                    "cumPct": round(float(cum[i]), 2),
                }
                for i in range(len(counts))
            ]

            result["fieldKind"] = "numeric"
            result["summary"] = {
                "count": int(valid.size),
                "missing": missing,
                "sum": _safe_float(np.sum(valid), 4),
                "mean": _safe_float(mean_v, 4),
                "median": _safe_float(med, 4),
                "std": _safe_float(std_v, 4),
                "min": _safe_float(np.min(valid), 4),
                "max": _safe_float(np.max(valid), 4),
                "q25": _safe_float(q25, 4),
                "q75": _safe_float(q75, 4),
                "p02": _safe_float(p02, 4),
                "p98": _safe_float(p98, 4),
                "skew": _safe_float(skew_v, 4),
                "kurtosis": _safe_float(kurt_v, 4),
            }
            result["boxplot"] = {
                "min": _safe_float(np.min(valid), 4),
                "whiskerLow": _safe_float(w_low, 4),
                "q1": _safe_float(q25, 4),
                "median": _safe_float(med, 4),
                "q3": _safe_float(q75, 4),
                "whiskerHigh": _safe_float(w_high, 4),
                "max": _safe_float(np.max(valid), 4),
                "outlierCount": int(outliers.size),
                "outliers": [_safe_float(v, 4) for v in outliers[:60]],
            }
            result["histogram"] = histogram

            # Optional 2-field scatter + linear fit
            if y_field and y_field in numeric_fields and y_field != active_field:
                sub = pd.DataFrame({
                    "x": pd.to_numeric(gdf[active_field], errors="coerce"),
                    "y": pd.to_numeric(gdf[y_field], errors="coerce"),
                }).dropna()
                sub = sub[np.isfinite(sub["x"]) & np.isfinite(sub["y"])]
                if len(sub) >= 3:
                    xv = sub["x"].to_numpy(dtype=np.float64)
                    yv = sub["y"].to_numpy(dtype=np.float64)
                    slope, intercept = np.polyfit(xv, yv, 1)
                    r = float(np.corrcoef(xv, yv)[0, 1]) if (np.std(xv) > 0 and np.std(yv) > 0) else 0.0
                    p_val = None
                    try:
                        from scipy.stats import pearsonr
                        _, p_val = pearsonr(xv, yv)
                    except Exception:
                        pass
                    step = max(1, len(xv) // 450)
                    pts = [
                        {"x": _safe_float(xv[i], 4), "y": _safe_float(yv[i], 4)}
                        for i in range(0, len(xv), step)
                    ]
                    result["scatter"] = {
                        "xField": active_field,
                        "yField": y_field,
                        "n": int(len(xv)),
                        "slope": _safe_float(slope, 5),
                        "intercept": _safe_float(intercept, 5),
                        "r": _safe_float(r, 4),
                        "r2": _safe_float(r * r, 4),
                        "pValue": _safe_float(p_val, 6) if p_val is not None else None,
                        "points": pts,
                    }
        else:
            s = gdf[active_field].astype("string").fillna("(空值)")
            vc = s.value_counts(dropna=False)
            top = vc.head(15)
            cats = [
                {
                    "label": str(k),
                    "count": int(v),
                    "pct": round(float(v) / max(1, total_rows) * 100.0, 2),
                }
                for k, v in top.items()
            ]
            if len(vc) > 15:
                other_cnt = int(vc.iloc[15:].sum())
                cats.append({
                    "label": f"其他 ({len(vc) - 15} 类)",
                    "count": other_cnt,
                    "pct": round(float(other_cnt) / max(1, total_rows) * 100.0, 2),
                })
            probs = (vc.to_numpy(dtype=np.float64) / max(1, total_rows))
            entropy = float(-np.sum(probs * np.log2(np.clip(probs, 1e-12, 1.0))))
            result["fieldKind"] = "categorical"
            result["summary"] = {
                "count": total_rows,
                "missing": int(gdf[active_field].isna().sum()),
                "uniqueCount": int(vc.shape[0]),
                "mode": str(vc.index[0]) if len(vc) else "",
                "modeCount": int(vc.iloc[0]) if len(vc) else 0,
                "modePct": round(float(vc.iloc[0]) / max(1, total_rows) * 100.0, 2) if len(vc) else 0.0,
                "entropy": round(entropy, 4),
            }
            result["categories"] = cats

        return result

    # ---------------- RASTER LAYER ----------------
    if layer_type == "raster" and name in studio._layer_rasters:
        rmeta = studio._layer_rasters[name]
        band_count = int(rmeta.get("band_count") or 1)
        band_names = list(rmeta.get("band_names") or [f"Band_{i + 1}" for i in range(band_count)])
        active_band = max(1, min(band_count, int(band or 1)))
        arr2d, _bounds, info = studio.get_raster_array(name, band=active_band)
        nodata = info.get("nodata")
        data = np.asarray(arr2d, dtype=np.float64)
        mask = ~np.isfinite(data)
        if nodata is not None and np.isfinite(nodata):
            mask = mask | np.isclose(data, float(nodata))
        valid = data[~mask]
        total_px = int(data.size)
        valid_px = int(valid.size)
        nodata_px = int(total_px - valid_px)

        if valid_px == 0:
            return {
                "ok": True,
                "layerId": layer_meta["id"],
                "layerName": name,
                "layerType": "raster",
                "bandCount": band_count,
                "bandNames": band_names,
                "activeBand": active_band,
                "message": "该栅格波段无有效像元。",
            }

        # Check discrete / classified raster
        sample_check = valid if valid.size <= 200000 else valid[:: max(1, valid.size // 200000)]
        is_int_like = bool(np.all(np.isclose(sample_check, np.round(sample_check))))
        uniq_vals = np.unique(np.round(sample_check).astype(np.int64)) if is_int_like else np.array([])
        is_discrete = bool(is_int_like and 1 <= uniq_vals.size <= 24)

        q25, med, q75 = np.percentile(valid, [25, 50, 75])
        p02, p98 = np.percentile(valid, [2, 98])
        counts, edges = np.histogram(valid, bins=bins)
        cum = np.cumsum(counts) / max(1, valid_px) * 100.0
        histogram = [
            {
                "binStart": _safe_float(edges[i], 4),
                "binEnd": _safe_float(edges[i + 1], 4),
                "count": int(counts[i]),
                "pct": round(float(counts[i]) / max(1, valid_px) * 100.0, 2),
                "cumPct": round(float(cum[i]), 2),
            }
            for i in range(len(counts))
        ]

        categories: list[dict[str, Any]] = []
        if is_discrete:
            legend_lookup: dict[str, dict[str, Any]] = {}
            for l_item in ((layer_meta.get("raster") or {}).get("stats") or {}).get("legend") or []:
                legend_lookup[str(l_item.get("value"))] = l_item
            vals_all, cnts_all = np.unique(np.round(valid).astype(np.int64), return_counts=True)
            order = np.argsort(-cnts_all)
            palette = ["#38BDF8", "#10B981", "#F59E0B", "#A78BFA", "#EC4899", "#22C55E", "#F97316", "#06B6D4"]
            for idx_k, pos in enumerate(order[:24]):
                v_int = int(vals_all[pos])
                c_int = int(cnts_all[pos])
                leg = legend_lookup.get(str(v_int), {})
                categories.append({
                    "value": v_int,
                    "label": str(leg.get("label") or f"Class {v_int}"),
                    "color": str(leg.get("color") or palette[idx_k % len(palette)]),
                    "count": c_int,
                    "pct": round(float(c_int) / max(1, valid_px) * 100.0, 2),
                })

        return {
            "ok": True,
            "layerId": layer_meta["id"],
            "layerName": name,
            "layerType": "raster",
            "crs": layer_meta.get("crs", "EPSG:4326"),
            "width": int(data.shape[1]),
            "height": int(data.shape[0]),
            "bandCount": band_count,
            "bandNames": band_names,
            "activeBand": active_band,
            "bins": bins,
            "isCategorical": is_discrete,
            "summary": {
                "totalPixels": total_px,
                "validPixels": valid_px,
                "nodataPixels": nodata_px,
                "validPct": round(float(valid_px) / max(1, total_px) * 100.0, 2),
                "min": _safe_float(np.min(valid), 4),
                "max": _safe_float(np.max(valid), 4),
                "mean": _safe_float(np.mean(valid), 4),
                "median": _safe_float(med, 4),
                "std": _safe_float(np.std(valid), 4),
                "q25": _safe_float(q25, 4),
                "q75": _safe_float(q75, 4),
                "p02": _safe_float(p02, 4),
                "p98": _safe_float(p98, 4),
            },
            "histogram": histogram,
            "categories": categories,
        }

    return {
        "ok": True,
        "layerId": layer_meta["id"],
        "layerName": name,
        "layerType": layer_type,
        "message": "在线瓦片图层 (XYZ/GEE) 暂不支持本地像元全量直方图统计；可先导出 GeoTIFF 后进行统计。",
    }
