"""Legacy analytics API and model definitions shared with the toolbox."""

from __future__ import annotations

import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from toolbox_modules import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS, PYSAL_WEIGHTS_HELPER

PROJECT_DIR = Path(os.environ.get("GIS_STUDIO_HOME") or Path(__file__).resolve().parent.parent.parent)
MODEL_OVERRIDES_DIR = PROJECT_DIR / "data" / "custom_models" / "overrides"

ANALYTICS_MODEL_CATEGORIES: list[dict[str, str]] = [
    {"id": "stats", "name": "统计与相关分析", "nameEn": "Statistics & Correlation", "color": "#38BDF8"},
    {"id": "ml", "name": "机器学习 (ML)", "nameEn": "Machine Learning", "color": "#34D399"},
]

# Shared Spatial Block Cross-Validation & Coordinate Extraction Helper injected into ML/DL/XAI models
SPATIAL_DATA_HELPER = '''
import numpy as np
import pandas as pd
import geopandas as gpd
from sklearn.model_selection import KFold, GroupKFold
from sklearn.cluster import KMeans
from sklearn.metrics import r2_score, mean_squared_error, mean_absolute_error

def _prepare_spatial_tabular(studio, params, require_target=True, min_features=1):
    """Extract clean GeoDataFrame, UTM coordinates, numeric target Y, and feature matrix X."""
    layer_name = str(params.get("layer") or "").strip()
    if not layer_name:
        raise ValueError("请先在左侧参数栏选择分析图层。")
    gdf_raw = studio.get_layer(layer_name).copy().reset_index(drop=True)
    if len(gdf_raw) < 6:
        raise ValueError(f"图层 {layer_name} 要素数量过少 ({len(gdf_raw)} < 6)，无法进行统计/机器学习建模。")
    gdf_wgs = gdf_raw.to_crs("EPSG:4326") if gdf_raw.crs else gdf_raw.set_crs("EPSG:4326")
    try:
        utm_crs = gdf_wgs.estimate_utm_crs()
        gdf_utm = gdf_wgs.to_crs(utm_crs)
    except Exception:
        gdf_utm = gdf_wgs.to_crs("EPSG:3857")

    coords = np.column_stack([gdf_utm.geometry.centroid.x.to_numpy(dtype=float), gdf_utm.geometry.centroid.y.to_numpy(dtype=float)])
    lonlat = np.column_stack([gdf_wgs.geometry.centroid.x.to_numpy(dtype=float), gdf_wgs.geometry.centroid.y.to_numpy(dtype=float)])

    num_cols = [c for c in gdf_wgs.columns if c != "geometry" and pd.api.types.is_numeric_dtype(gdf_wgs[c])]
    y_col = str(params.get("target_field") or "").strip()
    if require_target:
        if not y_col or y_col not in gdf_wgs.columns:
            if not num_cols:
                raise ValueError("当前图层缺少可用数值字段作为因变量 Y。")
            y_col = num_cols[0]

    raw_feats = params.get("feature_fields")
    if isinstance(raw_feats, str):
        feat_cols = [c.strip() for c in raw_feats.split(",") if c.strip()]
    elif isinstance(raw_feats, list):
        feat_cols = [str(c).strip() for c in raw_feats if str(c).strip()]
    else:
        feat_cols = []
    feat_cols = [c for c in feat_cols if c in gdf_wgs.columns and c != y_col and pd.api.types.is_numeric_dtype(gdf_wgs[c])]
    if not feat_cols:
        feat_cols = [c for c in num_cols if c != y_col][:8]
    if len(feat_cols) < min_features:
        raise ValueError(f"需要至少 {min_features} 个有效数值自变量特征 X（当前仅 {len(feat_cols)} 个）。")

    check_cols = ([y_col] if require_target else []) + feat_cols
    valid_mask = np.ones(len(gdf_wgs), dtype=bool)
    for c in check_cols:
        vals = pd.to_numeric(gdf_wgs[c], errors="coerce").to_numpy(dtype=float)
        valid_mask &= np.isfinite(vals)
    if int(valid_mask.sum()) < 6:
        raise ValueError("过滤缺失值后有效样本不足 6 条。")

    gdf_clean = gdf_wgs.loc[valid_mask].copy().reset_index(drop=True)
    gdf_utm_clean = gdf_utm.loc[valid_mask].copy().reset_index(drop=True)
    coords_clean = coords[valid_mask]
    lonlat_clean = lonlat[valid_mask]
    X_df = pd.DataFrame({c: pd.to_numeric(gdf_clean[c], errors="coerce").to_numpy(dtype=float) for c in feat_cols})
    y_arr = pd.to_numeric(gdf_clean[y_col], errors="coerce").to_numpy(dtype=float) if require_target else None
    return gdf_clean, gdf_utm_clean, coords_clean, lonlat_clean, X_df, y_arr, y_col, feat_cols

def _make_cv_splits(n_samples, coords, cv_strategy="spatial_block", n_splits=5, seed=42):
    """Build K-Fold or Spatial Block Cross-Validation splits."""
    k = max(2, min(int(n_splits or 5), max(2, n_samples // 3)))
    if str(cv_strategy).lower() == "spatial_block" and n_samples >= k * 2:
        km = KMeans(n_clusters=k, random_state=int(seed), n_init=10)
        groups = km.fit_predict(coords)
        if len(np.unique(groups)) >= 2:
            gkf = GroupKFold(n_splits=min(k, len(np.unique(groups))))
            return list(gkf.split(np.zeros((n_samples, 1)), groups=groups)), f"Spatial Block {min(k, len(np.unique(groups)))}-Fold"
    kf = KFold(n_splits=k, shuffle=True, random_state=int(seed))
    return list(kf.split(np.zeros((n_samples, 1)))), f"Random {k}-Fold"

def _residual_moran(gdf_utm, resid):
    """Compute Moran's I of model residuals to diagnose remaining spatial autocorrelation."""
    try:
        from libpysal import weights as lpw
        from esda.moran import Moran
        k = max(2, min(6, len(gdf_utm) - 1))
        w = lpw.KNN.from_dataframe(gdf_utm, k=k, use_index=False, silence_warnings=True)
        w.transform = "R"
        mi = Moran(np.asarray(resid, dtype=float), w, permutations=199)
        return round(float(mi.I), 4), round(float(mi.p_sim), 4)
    except Exception:
        return None, None
'''.strip()

CV_COMMON_PARAMS: list[dict[str, Any]] = [
    {
        "key": "cv_strategy",
        "label": "交叉验证策略 (CV Strategy)",
        "type": "select",
        "group": "验证与空间特征",
        "default": "spatial_block",
        "options": [
            {"value": "spatial_block", "label": "空间块状交叉验证 (Spatial Block CV · 防空间泄漏)"},
            {"value": "kfold", "label": "随机 K 折交叉验证 (Random K-Fold)"},
        ],
    },
    {"key": "n_splits", "label": "交叉验证折数 (K-Folds)", "type": "number", "group": "验证与空间特征", "default": 5, "min": 2, "max": 10, "step": 1},
    {"key": "include_coords", "label": "纳入空间坐标特征 (Lon/Lat)", "type": "boolean", "group": "验证与空间特征", "default": True},
    {"key": "random_seed", "label": "随机种子 (Seed)", "type": "number", "group": "验证与空间特征", "advanced": True, "default": 42, "min": 0, "step": 1},
]

from .models_stats_ml import STATS_AND_ML_MODELS

BUILTIN_ANALYTICS_MODELS: list[dict[str, Any]] = [
    *STATS_AND_ML_MODELS,
]


def _safe_id(raw: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw or "").strip()).strip("_").lower()


def _override_file(model_id: str) -> Path:
    MODEL_OVERRIDES_DIR.mkdir(parents=True, exist_ok=True)
    return MODEL_OVERRIDES_DIR / f"{_safe_id(model_id)}.py"


def _read_override(model_id: str) -> tuple[str | None, str | None]:
    p = _override_file(model_id)
    if p.exists():
        try:
            return p.read_text(encoding="utf-8"), datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")
        except Exception:
            pass
    return None, None


def _hydrate_model(raw: dict[str, Any]) -> dict[str, Any]:
    mid = str(raw["id"])
    default_code = str(raw.get("defaultCode") or "")
    ov_code, ov_mtime = _read_override(mid)
    return {
        "id": mid,
        "category": str(raw["category"]),
        "badge": str(raw.get("badge") or ""),
        "name": str(raw["name"]),
        "nameEn": str(raw.get("nameEn") or mid),
        "tagline": str(raw.get("tagline") or ""),
        "tags": list(raw.get("tags") or []),
        "accent": str(raw.get("accent") or "#38BDF8"),
        "iconKey": str(raw.get("iconKey") or "sparkles"),
        "supportsTarget": bool(raw.get("supportsTarget", True)),
        "minFeatures": int(raw.get("minFeatures", 1)),
        "paramsSchema": list(raw.get("paramsSchema") or []),
        "code": ov_code if ov_code is not None else default_code,
        "defaultCode": default_code,
        "isUpgraded": ov_code is not None,
        "updatedAt": ov_mtime,
    }


def list_analytics_models() -> dict[str, Any]:
    models = [_hydrate_model(m) for m in BUILTIN_ANALYTICS_MODELS]
    counts: dict[str, int] = {c["id"]: 0 for c in ANALYTICS_MODEL_CATEGORIES}
    for m in models:
        counts[m["category"]] = counts.get(m["category"], 0) + 1
    cats = [{**c, "count": counts.get(c["id"], 0)} for c in ANALYTICS_MODEL_CATEGORIES]
    return {"ok": True, "categories": cats, "models": models, "totalCount": len(models)}


def get_analytics_model(model_id: str) -> dict[str, Any]:
    mid = str(model_id or "").strip()
    for m in BUILTIN_ANALYTICS_MODELS:
        if m["id"] == mid:
            return _hydrate_model(m)
    raise KeyError(f"未找到数据分析模型：{mid}")


def save_analytics_model_override(model_id: str, code: str) -> dict[str, Any]:
    m = get_analytics_model(model_id)
    if not str(code or "").strip():
        raise ValueError("模型源码不能为空。")
    _override_file(m["id"]).write_text(str(code), encoding="utf-8")
    return {"ok": True, "model": get_analytics_model(m["id"])}


def reset_analytics_model_override(model_id: str) -> dict[str, Any]:
    m = get_analytics_model(model_id)
    p = _override_file(m["id"])
    if p.exists():
        p.unlink()
    return {"ok": True, "model": get_analytics_model(m["id"])}


def run_analytics_model(kernel: Any, scripts_dir: Path, payload: dict[str, Any]) -> dict[str, Any]:
    """Legacy jobs share the same validation, output protection and execution path."""
    from toolbox_registry import run_toolbox_tool

    model = get_analytics_model(str(payload.get("modelId") or "").strip())
    result = run_toolbox_tool(kernel, scripts_dir, {**payload, "toolId": "model_" + model["id"]})
    return {**result, "modelId": model["id"], "modelName": model["name"]}
