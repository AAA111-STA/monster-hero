"""GIS Studio — Local Python Geospatial Analysis Engine (Phase 1–3 Full Backend)."""

from __future__ import annotations

import base64
import concurrent.futures
import glob
import io
import json
import math
import threading
import os
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.request
import uuid
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse, parse_qs

import geopandas as gpd
import numpy as np
import pandas as pd
import pyproj
from spatial_reference import spatial_crs, crs_info, check_grid, define_raster, table_crs, geojson_crs, preview_mercator
import shapely
from shapely.geometry import LineString, MultiPoint, MultiPolygon, Point, Polygon, box, mapping

try:
    import rasterio
    from rasterio.warp import transform_bounds
except Exception:
    rasterio = None
    transform_bounds = None

try:
    from PIL import Image
except Exception:
    Image = None

try:
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib import colormaps as mpl_colormaps
    import matplotlib.pyplot as plt
except Exception:
    matplotlib = None
    mpl_colormaps = None
    plt = None

PROJECT_DIR = Path(os.environ.get("GIS_STUDIO_HOME") or Path(__file__).resolve().parent.parent)
ENGINE_TOKEN = os.environ.get("GIS_STUDIO_ENGINE_TOKEN", "").strip()
DEFAULT_SCRIPTS_DIR = PROJECT_DIR / "scripts"
SCRIPTS_DIR = DEFAULT_SCRIPTS_DIR
UPLOADS_DIR = PROJECT_DIR / "data_uploads"
ENV_STATE_FILE = PROJECT_DIR / ".studio_env.json"
SCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

_ENV_CACHE: dict[str, Any] | None = None
_ACTIVE_PYTHON_PATH: str = str(Path(sys.executable).resolve())
_ACTIVE_R_PATH: str = ""


def _load_env_selection() -> None:
    global _ACTIVE_PYTHON_PATH, _ACTIVE_R_PATH, SCRIPTS_DIR
    try:
        if ENV_STATE_FILE.exists():
            data = json.loads(ENV_STATE_FILE.read_text(encoding="utf-8"))
            py = str(data.get("activePythonPath") or "").strip()
            rp = str(data.get("activeRPath") or "").strip()
            ws = str(data.get("workspaceDir") or "").strip()
            if py and Path(py).exists():
                _ACTIVE_PYTHON_PATH = str(Path(py).resolve())
            if rp and Path(rp).exists():
                _ACTIVE_R_PATH = str(Path(rp).resolve())
            if ws and Path(ws).is_dir():
                SCRIPTS_DIR = Path(ws).resolve()
    except Exception:
        pass


_workspace_lock = threading.RLock()
_cell_running = threading.Event()


def _atomic_write(target: Path, payload: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, path = tempfile.mkstemp(dir=target.parent, prefix=".studio-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(path, target)
    finally:
        Path(path).unlink(missing_ok=True)


def _save_env_selection() -> None:
    data = {"activePythonPath": _ACTIVE_PYTHON_PATH, "activeRPath": _ACTIVE_R_PATH,
            "workspaceDir": str(SCRIPTS_DIR)}
    _atomic_write(ENV_STATE_FILE, json.dumps(data, ensure_ascii=False, indent=2).encode())


def get_workspace_info() -> dict[str, Any]:
    return {
        "path": str(SCRIPTS_DIR),
        "name": SCRIPTS_DIR.name or str(SCRIPTS_DIR),
        "isDefault": SCRIPTS_DIR.resolve() == DEFAULT_SCRIPTS_DIR.resolve(),
        "defaultPath": str(DEFAULT_SCRIPTS_DIR),
    }


def set_workspace_dir(folder_path: str | None) -> dict[str, Any]:
    global SCRIPTS_DIR
    target = Path(folder_path).resolve() if folder_path and folder_path.strip() else DEFAULT_SCRIPTS_DIR
    if not target.is_dir():
        raise FileNotFoundError(f"Workspace folder not found: {target}")
    with _workspace_lock:
        if target != SCRIPTS_DIR:
            old = SCRIPTS_DIR
            SCRIPTS_DIR = target
            try:
                files = list_scripts_disk()
                _save_env_selection()
            except Exception:
                SCRIPTS_DIR = old
                raise
            jupyter_mgr.shutdown()
            jupyter_mgr.workspace_dir = target
            kernel.reset()
            _LAST_JUPYTER_MAP_HINT.clear()
            restore_project()
        else:
            files = list_scripts_disk()
        return {**get_workspace_info(), "scripts": files, "layers": kernel.studio.all_layers(),
                "warnings": list(project_warnings), "ui": project_state, **project_metadata()}


_load_env_selection()

DEFAULT_PALETTE = [
    "#3B82F6",  # Cobalt Steel
    "#10B981",  # Emerald
    "#F59E0B",  # Amber
    "#8B5CF6",  # Slate Violet
    "#06B6D4",  # Cyan
    "#EC4899",  # Rose
    "#84CC16",  # Lime
    "#F97316",  # Orange
]


def _sanitize_value(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, (bool, str, int)):
        return val
    if isinstance(val, float):
        return None if (math.isnan(val) or math.isinf(val)) else round(val, 6)
    if isinstance(val, (np.integer,)):
        return int(val)
    if isinstance(val, (np.floating,)):
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, 6)
    if isinstance(val, (np.bool_,)):
        return bool(val)
    if isinstance(val, (pd.Timestamp,)):
        return val.isoformat()
    try:
        if pd.isna(val):
            return None
    except Exception:
        pass
    return str(val)


def _detect_geom_kind(gdf: gpd.GeoDataFrame) -> str:
    types = set(gdf.geometry.dropna().geom_type.tolist())
    if not types:
        return "mixed"
    if types <= {"Point", "MultiPoint"}:
        return "point"
    if types <= {"LineString", "MultiLineString"}:
        return "line"
    if types <= {"Polygon", "MultiPolygon"}:
        return "polygon"
    return "mixed"


def _rgba_hex(rgba: tuple[float, float, float, float]) -> str:
    return "#{:02x}{:02x}{:02x}".format(
        int(max(0, min(255, round(rgba[0] * 255)))),
        int(max(0, min(255, round(rgba[1] * 255)))),
        int(max(0, min(255, round(rgba[2] * 255)))),
    )


def _parse_class_names(class_names: Any) -> dict[int, str]:
    out: dict[int, str] = {}
    if isinstance(class_names, dict):
        for ck, cv in class_names.items():
            try:
                out[int(ck)] = str(cv)
            except Exception:
                continue
    elif isinstance(class_names, (list, tuple)):
        out = {i + 1: str(v) for i, v in enumerate(class_names)}
    return out


def _build_class_palette(class_ids: list[int], names_map: dict[int, str], cmap_name: str) -> dict[int, tuple[str, str]]:
    """Build {class_id: (label, hex_color)} from a named matplotlib colormap."""
    ids = sorted(int(v) for v in class_ids)
    n_plot = max(1, len(ids))
    colors: list[str] = []
    try:
        import matplotlib

        cm_obj = matplotlib.colormaps.get_cmap(str(cmap_name or "tab10"))
        listed = getattr(cm_obj, "colors", None)
        if listed:
            colors = [matplotlib.colors.to_hex(listed[i % len(listed)]) for i in range(n_plot)]
        else:
            colors = [matplotlib.colors.to_hex(cm_obj(i / max(1, n_plot - 1))) for i in range(n_plot)]
    except Exception:
        colors = []
    fallback = ["#3B82F6", "#EF4444", "#10B981", "#F59E0B", "#8B5CF6", "#06B6D4", "#EC4899", "#84CC16", "#F97316", "#6366F1"]
    palette: dict[int, tuple[str, str]] = {}
    for idx_i, cid in enumerate(ids):
        col = colors[idx_i] if idx_i < len(colors) else fallback[idx_i % len(fallback)]
        palette[int(cid)] = (names_map.get(int(cid), f"Class {cid}"), str(col))
    if not palette:
        palette[1] = ("Class 1", "#3B82F6")
    return palette


def _parse_hex_rgb(color: str) -> tuple[int, int, int] | None:
    try:
        h = str(color or "").strip().lstrip("#")
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        if len(h) < 6:
            return None
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except Exception:
        return None


def _build_ramp_lut(colors: list[Any], n: int = 256) -> np.ndarray | None:
    """Build an (n, 4) uint8 RGBA lookup table by linear interpolation of custom color stops."""
    stops: list[tuple[int, int, int]] = []
    for c in colors or []:
        if isinstance(c, (list, tuple)) and len(c) >= 3:
            try:
                stops.append((int(c[0]), int(c[1]), int(c[2])))
                continue
            except Exception:
                pass
        rgb = _parse_hex_rgb(str(c))
        if rgb:
            stops.append(rgb)
    if not stops:
        return None
    if len(stops) == 1:
        stops = [stops[0], stops[0]]
    positions = np.linspace(0.0, 1.0, len(stops))
    xs = np.linspace(0.0, 1.0, n)
    lut = np.zeros((n, 4), dtype=np.uint8)
    for ch in range(3):
        vals = np.array([s[ch] for s in stops], dtype=np.float64)
        lut[:, ch] = np.clip(np.round(np.interp(xs, positions, vals)), 0, 255).astype(np.uint8)
    lut[:, 3] = 255
    return lut


def _render_array_to_png_b64(
    arr: np.ndarray,
    cmap_name: str = "RdYlGn",
    vmin: float | None = None,
    vmax: float | None = None,
    nodata: float | None = None,
    ramp_colors: list[Any] | None = None,
    stretch: str = "p2_98",
    gamma: float = 1.0,
    invert: bool = False,
) -> tuple[str, dict[str, Any]]:
    data = np.asarray(arr, dtype=np.float64)
    if data.ndim == 3:
        data = data[0]
    mask = ~np.isfinite(data)
    if nodata is not None and np.isfinite(nodata):
        mask = mask | np.isclose(data, float(nodata))

    valid = data[~mask]
    if valid.size == 0:
        raise ValueError("Raster contains no valid finite pixels.")

    if vmin is not None and vmax is not None:
        lo, hi = float(vmin), float(vmax)
    else:
        st_mode = str(stretch or "p2_98").lower()
        if st_mode == "minmax":
            lo, hi = float(np.min(valid)), float(np.max(valid))
        elif st_mode in ("std2", "std3"):
            mult = 2.0 if st_mode == "std2" else 3.0
            m, s = float(np.mean(valid)), float(np.std(valid))
            lo, hi = m - mult * s, m + mult * s
        elif st_mode in ("p1_99", "p1_98"):
            lo, hi = float(np.nanpercentile(valid, 1)), float(np.nanpercentile(valid, 99))
        else:
            lo, hi = float(np.nanpercentile(valid, 2)), float(np.nanpercentile(valid, 98))
    if hi <= lo:
        hi = lo + 1e-6

    norm = np.clip((data - lo) / (hi - lo), 0.0, 1.0)
    try:
        g = float(gamma or 1.0)
    except Exception:
        g = 1.0
    if g > 0 and abs(g - 1.0) > 1e-3:
        norm = np.power(norm, 1.0 / g)
    if invert:
        norm = 1.0 - norm
    norm = np.where(mask, 0.0, norm)

    cmap = None
    lut = _build_ramp_lut(ramp_colors) if ramp_colors else None
    use_name = str(cmap_name or "RdYlGn")
    if lut is None and mpl_colormaps is not None:
        try:
            cmap = mpl_colormaps.get_cmap(use_name)
        except Exception:
            cmap = mpl_colormaps.get_cmap("viridis")

    if lut is not None:
        idx = np.clip((norm * 255.0).astype(np.int32), 0, 255)
        rgba = lut[idx].astype(np.uint8)
        legend_stops = [
            {
                "value": round(lo + (hi - lo) * t, 4),
                "color": "#{:02X}{:02X}{:02X}".format(*[int(v) for v in lut[min(255, max(0, int(round((255.0 - t * 255.0) if invert else (t * 255.0)))))]][:3]),
            }
            for t in (0.0, 0.25, 0.5, 0.75, 1.0)
        ]
    elif cmap is not None:
        rgba = (cmap(norm) * 255).astype(np.uint8)
        legend_stops = [
            {
                "value": round(lo + (hi - lo) * t, 4),
                "color": _rgba_hex(cmap(t)),
            }
            for t in (0.0, 0.25, 0.5, 0.75, 1.0)
        ]
    else:
        gv = (norm * 255).astype(np.uint8)
        rgba = np.stack([gv, gv, gv, np.full_like(gv, 255)], axis=-1)
        legend_stops = [
            {"value": round(lo, 4), "color": "#111827"},
            {"value": round((lo + hi) / 2, 4), "color": "#64748B"},
            {"value": round(hi, 4), "color": "#F8FAFC"},
        ]

    rgba[mask, 3] = 0

    if Image is None:
        raise RuntimeError("Pillow (PIL) is required for raster PNG encoding.")

    img = Image.fromarray(rgba, mode="RGBA")
    # Cap preview resolution cleanly for snappy WebGL texture upload
    max_dim = 1024
    if max(img.width, img.height) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.BILINEAR)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    hist_counts, hist_edges = np.histogram(valid, bins=12)
    stats = {
        "min": round(float(np.min(valid)), 4),
        "max": round(float(np.max(valid)), 4),
        "mean": round(float(np.mean(valid)), 4),
        "std": round(float(np.std(valid)), 4),
        "p02": round(lo, 4),
        "p98": round(hi, 4),
        "width": int(data.shape[1]),
        "height": int(data.shape[0]),
        "cmap": cmap_name,
        "stretch": str(stretch or "p2_98"),
        "gamma": float(gamma if gamma else 1.0),
        "invert": bool(invert),
        "legend": legend_stops,
        "histogram": [
            {"binStart": round(float(hist_edges[i]), 3), "binEnd": round(float(hist_edges[i + 1]), 3), "count": int(hist_counts[i])}
            for i in range(len(hist_counts))
        ],
    }
    return b64, stats


class StudioBridge:
    """User-facing helper object injected as `studio` inside the Python kernel."""

    def __init__(self) -> None:
        self._layers: dict[str, dict[str, Any]] = {}
        self._layer_gdfs: dict[str, gpd.GeoDataFrame] = {}
        self._layer_tables: dict[str, pd.DataFrame] = {}
        self._layer_rasters: dict[str, dict[str, Any]] = {}
        self._layer_id_to_name: dict[str, str] = {}
        self._gee_recipes: dict[str, dict] = {}
        self._color_idx = 0
        self._pending_events: list[dict[str, Any]] = []
        self._map_view_hint: dict[str, Any] | None = None
        self._pending_analytics: dict[str, Any] | None = None

    def _next_color(self) -> str:
        c = DEFAULT_PALETTE[self._color_idx % len(DEFAULT_PALETTE)]
        self._color_idx += 1
        return c

    def add_layer(
        self,
        data: Any,
        name: str | None = None,
        color: str | None = None,
        opacity: float = 0.45,
        stroke_width: float = 2.0,
        crs: str | None = None,
        color_by: str | None = None,
        cmap: str = "Viridis",
    ) -> dict[str, Any]:
        """Convert GeoDataFrame / GeoSeries / Shapely geometry / GeoJSON dict into a live map layer."""
        gdf = self._coerce_to_gdf(data, crs=crs)
        layer_name = (name or f"Layer_{len(self._layers) + 1}").strip()
        if layer_name in getattr(self,"_protected_inputs",()):
            raise ValueError(f"图层 {layer_name} 已存在，请给结果指定新名称。")
        existing = self._layers.get(layer_name)
        layer_id = existing["id"] if existing else f"lyr_{uuid.uuid4().hex[:8]}"
        layer_color = color or (existing["style"]["color"] if existing else self._next_color())

        if gdf.crs is None:
            raise ValueError("矢量数据没有坐标系。请先指定真实源 CRS，再加载图层。")
        ref = spatial_crs(gdf.crs)
        orig_crs = ref.to_string()
        render_gdf = gdf if ref.equals(pyproj.CRS(4326),ignore_axis_order=True) else gdf.to_crs("EPSG:4326")
        render_gdf = render_gdf[render_gdf.geometry.notna() & ~render_gdf.geometry.is_empty]
        bounds = None
        if len(render_gdf):
            coords = shapely.get_coordinates(render_gdf.geometry)
            if not np.isfinite(coords).all() or np.any(np.abs(coords[:, 1]) > 90.000001) or np.any(np.abs(coords[:, 0])>180.000001):
                raise ValueError("坐标转换后出现无效经纬度，请检查源坐标系与几何。")
            bounds = [round(float(x), 6) for x in render_gdf.total_bounds]

        non_geom_cols = [c for c in render_gdf.columns if c != render_gdf.geometry.name]

        numeric_cols: list[str] = []
        col_stats: dict[str, dict[str, float]] = {}
        for col in non_geom_cols:
            if pd.api.types.is_numeric_dtype(render_gdf[col]):
                s = pd.to_numeric(render_gdf[col], errors="coerce").dropna()
                if len(s) > 0:
                    numeric_cols.append(str(col))
                    col_stats[str(col)] = {
                        "min": round(float(s.min()), 4),
                        "max": round(float(s.max()), 4),
                        "mean": round(float(s.mean()), 4),
                        "std": round(float(s.std(ddof=0)), 4),
                    }

        features = []
        rows = []
        # Avoid creating a pandas Series per feature. Geometry columns can be renamed.
        columns = [str(c) for c in non_geom_cols]
        values = render_gdf[[render_gdf.geometry.name, *non_geom_cols]].itertuples(index=False, name=None)
        for idx, row in enumerate(values):
            props = {key: _sanitize_value(val) for key, val in zip(columns, row[1:])}
            props["_fid"] = idx
            features.append({"type": "Feature", "id": idx, "properties": props, "geometry": mapping(row[0])})
            if idx < 2500:
                rows.append(props.copy())

        geom_kind = _detect_geom_kind(render_gdf)
        payload = {
            "id": layer_id,
            "name": layer_name,
            "layerType": "vector",
            "visible": True,
            "geomType": geom_kind,
            "crs": orig_crs,
            "spatialReference": crs_info(ref,"defined" if crs else "dataset",bounds),
            "featureCount": len(features),
            "bounds": bounds,
            "columns": [str(c) for c in non_geom_cols],
            "numericColumns": numeric_cols,
            "columnStats": col_stats,
            "rows": rows,
            "style": {
                "color": layer_color,
                "opacity": float(opacity),
                "strokeWidth": float(stroke_width),
                "mode": "graduated" if (color_by and color_by in numeric_cols) else "solid",
                "field": color_by if (color_by and color_by in numeric_cols) else (numeric_cols[0] if numeric_cols else None),
                "ramp": cmap if cmap else "Viridis",
                "method": "quantile",
                "classes": 5,
            },
            "geojson": {
                "type": "FeatureCollection",
                "features": features,
            },
        }

        self._layers[layer_name] = payload
        self._layer_gdfs[layer_name] = gdf
        self._layer_id_to_name[layer_id] = layer_name
        self._pending_events.append({"action": "upsert", "layer": payload})
        return payload

    def add_table_layer(
        self,
        data: pd.DataFrame,
        name: str | None = None,
    ) -> dict[str, Any]:
        """Register a pure attribute table (CSV/XLSX without coordinates) for modeling + attribute viewing."""
        df = data.copy().reset_index(drop=True)
        layer_name = (name or f"Table_{len(self._layers) + 1}").strip()
        if layer_name in getattr(self,"_protected_inputs",()):
            raise ValueError(f"图层 {layer_name} 已存在，请给结果指定新名称。")
        existing = self._layers.get(layer_name)
        layer_id = existing["id"] if existing else f"lyr_{uuid.uuid4().hex[:8]}"
        layer_color = existing["style"]["color"] if existing else self._next_color()
        cols = [str(c) for c in df.columns]
        numeric_cols: list[str] = []
        col_stats: dict[str, dict[str, float]] = {}
        for col in df.columns:
            if pd.api.types.is_numeric_dtype(df[col]):
                s = pd.to_numeric(df[col], errors="coerce").dropna()
                if len(s) > 0:
                    numeric_cols.append(str(col))
                    col_stats[str(col)] = {
                        "min": round(float(s.min()), 4),
                        "max": round(float(s.max()), 4),
                        "mean": round(float(s.mean()), 4),
                        "std": round(float(s.std(ddof=0)), 4),
                    }
        rows = []
        for idx, row in df.head(2500).iterrows():
            rows.append({"_fid": int(idx), **{str(c): _sanitize_value(row[c]) for c in df.columns}})
        payload = {
            "id": layer_id,
            "name": layer_name,
            "layerType": "table",
            "visible": False,
            "geomType": "table",
            "crs": "属性表（无空间坐标）",
            "featureCount": int(len(df)),
            "bounds": None,
            "columns": cols,
            "numericColumns": numeric_cols,
            "columnStats": col_stats,
            "rows": rows,
            "style": {
                "color": layer_color,
                "opacity": 0.0,
                "strokeWidth": 0,
                "mode": "solid",
                "field": numeric_cols[0] if numeric_cols else None,
                "ramp": "Viridis",
                "method": "quantile",
                "classes": 5,
            },
            "geojson": {"type": "FeatureCollection", "features": []},
        }
        self._layers[layer_name] = payload
        self._layer_tables[layer_name] = df.copy()
        self._layer_id_to_name[layer_id] = layer_name
        self._pending_events.append({"action": "upsert", "layer": payload})
        return payload

    def add_raster(
        self,
        source: Any,
        name: str | None = None,
        bounds: list[float] | tuple[float, float, float, float] | None = None,
        cmap: str = "RdYlGn",
        opacity: float = 0.82,
        vmin: float | None = None,
        vmax: float | None = None,
        band: int | None = None,
        rgb_bands: list[int] | None = None,
        stretch: str = "p2_98",
        crs: str = "EPSG:4326",
        render_mode: str | None = None,
        class_names: dict[int, str] | list[str] | None = None,
    ) -> dict[str, Any]:
        """Render a GeoTIFF file path (multi-band RGB composite or single-band pseudo-color) or 2D/3D NumPy array."""
        orig_crs = crs
        nodata = None
        src_path_str: str | None = None
        band_count = 1
        band_names: list[str] = ["Band_1"]
        arr_full: np.ndarray | None = None
        grid_transform = None

        if isinstance(source, (str, Path)):
            if rasterio is None:
                raise RuntimeError("rasterio is required to read GeoTIFF files.")
            p = Path(source)
            if not p.exists():
                raise FileNotFoundError(f"Raster file not found: {source}")
            src_path_str = str(p)
            with rasterio.open(p) as src:
                band_count = int(src.count)
                band_names = [d or f"Band_{i + 1}" for i, d in enumerate(src.descriptions or [])]
                if len(band_names) < band_count:
                    band_names = [f"Band_{i + 1}" for i in range(band_count)]
                nodata = src.nodata
                if not src.crs:
                    raise ValueError("栅格缺少坐标系，请指定真实源 CRS 后导入。")
                check_grid(src.transform, src.crs)
                orig_crs = str(src.crs)
                native_shape = (src.height,src.width)
                scale = max(src.width, src.height) / 2048
                preview = ({"out_shape": (max(1, int(src.height / scale)), max(1, int(src.width / scale)))} if scale > 1 else {})
                grid_transform = list(src.transform)[:6]
                b = src.bounds
                if src.crs and str(src.crs).upper() != "EPSG:4326" and transform_bounds is not None:
                    w, s, e, n = transform_bounds(src.crs, "EPSG:4326", b.left, b.bottom, b.right, b.top)
                else:
                    w, s, e, n = b.left, b.bottom, b.right, b.top
                bounds_4326 = [float(w),float(s),float(e),float(n)]

                file_cat = str(render_mode or "").lower() == "categorical" or class_names is not None
                if file_cat:
                    from rs_engine import render_categorical_png

                    names_map = _parse_class_names(class_names)
                    raw = src.read(1, masked=True, out_dtype="float64", **preview).filled(np.nan)
                    zero_is_class = 0 in names_map
                    valid = np.isfinite(raw)
                    cls_arr = np.rint(np.where(valid,raw,-9999 if zero_is_class else 0)).astype(np.int32)
                    uniq_ids = sorted(int(v) for v in np.unique(cls_arr[valid]) if zero_is_class or int(v)!=0)
                    all_ids = sorted(set(uniq_ids) | {k for k in names_map if (zero_is_class or k > 0)})
                    palette = _build_class_palette(all_ids, names_map, str(cmap or "tab10"))
                    img_b64, rstats = render_categorical_png(cls_arr, palette, nodata=(-9999 if zero_is_class else 0))
                    rstats["renderMode"] = "categorical"
                    rstats["bandCount"] = 1
                    rstats["bandNames"] = ["Class_ID"]
                    band_count = 1
                    band_names = ["Class_ID"]
                    nodata = None if zero_is_class else 0
                else:
                    use_rgb = (rgb_bands is not None and band_count >= 3) or (band is None and band_count >= 3)
                    if use_rgb:
                        chosen_rgb = rgb_bands if (rgb_bands and len(rgb_bands) == 3) else [3, 2, 1]
                        chosen_rgb = [max(1, min(band_count, int(i))) for i in chosen_rgb]
                        arr_3 = np.stack([src.read(i, **preview).astype(np.float32) for i in chosen_rgb], axis=0)
                        from rs_engine import render_multiband_rgb_png

                        img_b64, rstats = render_multiband_rgb_png(arr_3, stretch=stretch, nodata=nodata, rgb_indices=chosen_rgb)
                    else:
                        b_use = max(1, min(band_count, int(band or 1)))
                        arr = src.read(b_use, **preview)
                        img_b64, rstats = _render_array_to_png_b64(arr, cmap_name=cmap, vmin=vmin, vmax=vmax, nodata=nodata)
                        rstats["renderMode"] = "single"
                        rstats["band"] = b_use
                if preview:
                    rstats.update(width=src.width, height=src.height, sampledPreview=True)
            layer_name = (name or p.stem).strip()
        else:
            arr_np = np.asarray(source)
            if bounds is None or len(bounds) != 4:
                raise ValueError("Passing a NumPy array to studio.add_raster requires bounds=[west, south, east, north] in the provided CRS or a GridBounds reference.")
            bounds_4326 = [float(x) for x in bounds]
            from raster_grid import GridBounds
            native_shape = arr_np.shape[-2:]
            if isinstance(bounds, GridBounds):
                orig_crs = bounds.crs
                matrix = bounds.scaled(native_shape)
            else:
                from rasterio.transform import from_bounds
                matrix = from_bounds(*bounds, native_shape[1], native_shape[0])
            check_grid(matrix, orig_crs)
            grid_transform = list(matrix)[:6]
            from rasterio.transform import array_bounds
            bounds_4326 = list(transform_bounds(orig_crs,"EPSG:4326",*array_bounds(*native_shape,matrix)))
            layer_name = (name or f"Raster_{len(self._layers) + 1}").strip()
            arr_full = arr_np
            cat_mode = str(render_mode or "").lower() == "categorical" or class_names is not None
            if cat_mode:
                # Discrete class raster (LULC / LCZ / segmentation / change mask): exact categorical palette + legend.
                from rs_engine import render_categorical_png

                arr2d = arr_np[0] if arr_np.ndim == 3 else arr_np
                cls_arr = np.rint(np.nan_to_num(arr2d, nan=0.0)).astype(np.int32)
                names_map = _parse_class_names(class_names)
                # 0 is normally the NoData/background code, unless the caller explicitly names class 0
                zero_is_class = 0 in names_map
                if zero_is_class:
                    cls_arr[~np.isfinite(arr2d)] = -9999
                uniq_ids = sorted(int(v) for v in np.unique(cls_arr[np.isfinite(arr2d)]) if (zero_is_class or int(v) != 0))
                all_ids = sorted(set(uniq_ids) | {k for k in names_map if (zero_is_class or k > 0)})
                palette = _build_class_palette(all_ids, names_map, str(cmap or "tab10"))
                img_b64, rstats = render_categorical_png(cls_arr, palette, nodata=(-9999 if zero_is_class else 0))
                rstats["renderMode"] = "categorical"
                rstats["bandCount"] = 1
                rstats["bandNames"] = ["Class_ID"]
                band_count = 1
                band_names = ["Class_ID"]
                nodata = None if zero_is_class else 0
                arr_full = np.where(np.isfinite(arr2d), cls_arr.astype(float), np.nan)
            elif arr_np.ndim == 3 and arr_np.shape[0] >= 3 and band is None:
                band_count = int(arr_np.shape[0])
                band_names = [f"Band_{i + 1}" for i in range(band_count)]
                chosen_rgb = rgb_bands if (rgb_bands and len(rgb_bands) == 3) else [3, 2, 1]
                from rs_engine import render_multiband_rgb_png

                arr_3 = np.stack([arr_np[i - 1] for i in chosen_rgb], axis=0)
                img_b64, rstats = render_multiband_rgb_png(arr_3, stretch=stretch, nodata=nodata, rgb_indices=chosen_rgb)
            else:
                if arr_np.ndim == 3:
                    band_count = len(arr_np)
                    band_names = [f"Band_{i+1}" for i in range(band_count)]
                arr2d = arr_np[0] if arr_np.ndim == 3 else arr_np
                img_b64, rstats = _render_array_to_png_b64(arr2d, cmap_name=cmap, vmin=vmin, vmax=vmax, nodata=nodata)
                rstats["renderMode"] = "single"
                rstats["band"] = 1

        reference = crs_info(orig_crs, "dataset" if src_path_str else "grid", bounds_4326)
        img_b64 = preview_mercator(img_b64,grid_transform,orig_crs,native_shape,bounds_4326)
        rstats["bandCount"] = band_count
        rstats["bandNames"] = band_names

        if layer_name in getattr(self,"_protected_inputs",()):
            raise ValueError(f"图层 {layer_name} 已存在，请给结果指定新名称。")
        existing = self._layers.get(layer_name)
        layer_id = existing["id"] if existing else f"rst_{uuid.uuid4().hex[:8]}"

        payload = {
            "id": layer_id,
            "name": layer_name,
            "layerType": "raster",
            "visible": True,
            "geomType": "raster",
            "crs": orig_crs,
            "spatialReference":reference,
            "featureCount": rstats["width"] * rstats["height"],
            "bounds": bounds_4326,
            "columns": ["Metric", "Value"],
            "numericColumns": [],
            "columnStats": {},
            "rows": [
                {"_fid": 0, "Metric": "Dimensions", "Value": f"{rstats['width']} x {rstats['height']} px"},
                {"_fid": 1, "Metric": "Bands", "Value": f"{band_count} ({', '.join(band_names[:6])})"},
                {"_fid": 2, "Metric": "Render Mode", "Value": rstats.get("cmap", cmap)},
                {"_fid": 3, "Metric": "Min / Max", "Value": f"{rstats['min']} / {rstats['max']}"},
                {"_fid": 4, "Metric": "Mean ± Std", "Value": f"{rstats['mean']} ± {rstats['std']}"},
                {"_fid": 5, "Metric": "P02 / P98", "Value": f"{rstats['p02']} / {rstats['p98']}"},
            ],
            "style": {
                "color": rstats["legend"][-1]["color"] if rstats.get("legend") else "#10B981",
                "opacity": float(opacity),
                "strokeWidth": 1.0,
                "mode": "raster",
                "ramp": rstats.get("cmap", cmap),
                "method": "quantile",
                "classes": 5,
            },
            "raster": {
                "imageUrl": img_b64,
                "stats": rstats,
            },
        }
        self._layers[layer_name] = payload
        self._layer_rasters[layer_name] = {
            "path": src_path_str,
            "array": arr_full,
            "transform": grid_transform,
            "shape": list(native_shape),
            "bounds_4326": bounds_4326,
            "crs": orig_crs,
            "band_count": band_count,
            "band_names": band_names,
            "nodata": nodata,
        }
        self._layer_id_to_name[layer_id] = layer_name
        self._pending_events.append({"action": "upsert", "layer": payload})
        return payload

    def add_categorical_raster(
        self,
        path: str,
        name: str,
        image_b64: str,
        stats: dict[str, Any],
        bounds_4326: list[float],
        crs: str = "EPSG:4326",
        array: np.ndarray | None = None,
        opacity: float = 0.82,
    ) -> dict[str, Any]:
        """Push a discrete categorical classification/segmentation GeoTIFF with class palette legend."""
        layer_name = name.strip()
        if layer_name in getattr(self,"_protected_inputs",()):
            raise ValueError(f"图层 {layer_name} 已存在，请给结果指定新名称。")
        existing = self._layers.get(layer_name)
        layer_id = existing["id"] if existing else f"rst_{uuid.uuid4().hex[:8]}"
        stats["bandCount"] = 1
        stats["bandNames"] = ["Class_ID"]
        with rasterio.open(path) as classified:
            check_grid(classified.transform,classified.crs)
            crs = str(classified.crs)
            matrix = list(classified.transform)[:6]
            shape = (classified.height,classified.width)
            bounds_4326 = list(transform_bounds(crs,"EPSG:4326",*classified.bounds))
        reference=crs_info(crs,"grid",bounds_4326)
        image_b64=preview_mercator(image_b64,matrix,crs,shape,bounds_4326)
        payload = {
            "id": layer_id,
            "name": layer_name,
            "layerType": "raster",
            "visible": True,
            "geomType": "raster",
            "crs": crs,
            "spatialReference":reference,
            "featureCount": stats["width"] * stats["height"],
            "bounds": bounds_4326,
            "columns": ["Class", "Pixels"],
            "numericColumns": [],
            "columnStats": {},
            "rows": [
                {"_fid": i, "Class": l.get("label", l["value"]), "Pixels": l.get("pixels", 0)}
                for i, l in enumerate(stats.get("legend") or [])
            ],
            "style": {
                "color": stats["legend"][0]["color"] if stats.get("legend") else "#3B82F6",
                "opacity": float(opacity),
                "strokeWidth": 1.0,
                "mode": "raster",
                "ramp": "Categorical",
                "method": "quantile",
                "classes": len(stats.get("legend") or []),
            },
            "raster": {
                "imageUrl": image_b64,
                "stats": stats,
            },
        }
        self._layers[layer_name] = payload
        self._layer_rasters[layer_name] = {
            "path": path,
            "array": array,
            "transform": matrix,
            "shape": list(shape),
            "bounds_4326": bounds_4326,
            "crs": crs,
            "band_count": 1,
            "band_names": ["Class_ID"],
            "nodata": 0,
        }
        self._layer_id_to_name[layer_id] = layer_name
        self._pending_events.append({"action": "upsert", "layer": payload})
        return payload

    def add_tile_layer(
        self,
        tile_url: str,
        name: str = "Tile_Layer",
        opacity: float = 0.85,
        bounds: list[float] | None = None,
    ) -> dict[str, Any]:
        """Push an XYZ raster tile stream (e.g. GEE or custom WMTS/XYZ) onto the MapLibre canvas."""
        layer_name = (name or "Tile_Layer").strip()
        layer_id = self._layers[layer_name]["id"] if layer_name in self._layers else f"lyr_{uuid.uuid4().hex[:8]}"
        payload = {
            "id": layer_id,
            "name": layer_name,
            "layerType": "tile",
            "visible": True,
            "geomType": "tile",
            "crs": "EPSG:3857",
            "featureCount": 1,
            "bounds": bounds,
            "columns": [],
            "numericColumns": [],
            "rows": [],
            "tileUrl": tile_url,
            "style": {
                "color": "#10B981",
                "opacity": float(opacity),
                "strokeWidth": 1.0,
                "mode": "tile",
            },
        }
        self._layers[layer_name] = payload
        self._layer_id_to_name[layer_id] = layer_name
        self._pending_events.append({"action": "upsert", "layer": payload})
        return payload

    def add_ee_layer(
        self,
        ee_object: Any,
        vis_params: dict[str, Any] | None = None,
        name: str = "GEE_Layer",
        opacity: float = 0.85,
    ) -> dict[str, Any]:
        """Render a Google Earth Engine ee.Image / ee.ImageCollection / ee.FeatureCollection directly as live XYZ tiles."""
        import ee  # type: ignore

        obj = ee_object
        if isinstance(obj, ee.ImageCollection):
            obj = obj.mosaic()
        elif isinstance(obj, ee.FeatureCollection):
            obj = ee.Image().paint(obj, 0, 2)
        map_id = obj.getMapId(vis_params or {})
        tile_url = map_id["tile_fetcher"].url_format
        return self.add_tile_layer(tile_url, name=name, opacity=opacity)

    def get_layer(self, name: str) -> gpd.GeoDataFrame:
        resolved = self._layer_id_to_name.get(name, name)
        if resolved in self._layer_gdfs:
            return self._layer_gdfs[resolved].copy()
        if resolved in self._layer_tables:
            df = self._layer_tables[resolved].copy().reset_index(drop=True)
            gdf = gpd.GeoDataFrame(df, geometry=[None] * len(df), crs="EPSG:4326")
            gdf.attrs["table_only"] = True
            return gdf
        # Fallback: if a raster layer is referenced (e.g., for fishnet extent), return its 4326 bounding box polygon
        if resolved in self._layer_rasters:
            b = self._layer_rasters[resolved].get("bounds_4326")
            if b and len(b) == 4:
                return gpd.GeoDataFrame({"name": [resolved]}, geometry=[box(b[0], b[1], b[2], b[3])], crs="EPSG:4326")
        raise KeyError(f"Vector layer '{name}' not found. Available: {list(self._layer_gdfs.keys())}")

    def get_raster_array(self, name: str, band: int = 1) -> tuple[np.ndarray, list[float], dict[str, Any]]:
        """Return (2d_array, bounds_4326, meta_dict) for a loaded raster layer (by name or layer ID)."""
        resolved = self._layer_id_to_name.get(name, name)
        if resolved not in self._layer_rasters:
            raise KeyError(f"Raster layer '{name}' not found. Available: {list(self._layer_rasters.keys())}")
        rmeta = self._layer_rasters[resolved]
        bounds = list(rmeta.get("bounds_4326") or [0, 0, 1, 1])
        src_path = rmeta.get("path")
        arr_cached = rmeta.get("array")
        nodata = rmeta.get("nodata")
        stack: np.ndarray | None = None
        arr2d: np.ndarray | None = None

        from raster_grid import grid
        grid_info = dict(rmeta)
        if src_path and Path(src_path).exists() and rasterio is not None:
            with rasterio.open(src_path) as src:
                if not src.crs:
                    raise ValueError("分析栅格需要有效的源坐标系，请先定义投影。")
                grid_info.update(crs=str(src.crs), transform=list(src.transform)[:6])
                stack = src.read(masked=True, out_dtype="float64").filled(np.nan)
        elif arr_cached is not None:
            stack = np.asarray(arr_cached, dtype=np.float64)
            if stack.ndim == 2:
                stack = stack[None,:,:]
        else:
            raise RuntimeError(f"栅格 {resolved} 文件不存在，无法读取数据。")
        if not 1 <= int(band) <= len(stack) or float(band)!=int(band):
            raise ValueError(f"{resolved} 只有 {len(stack)} 个波段，无法读取波段 {band}")
        if not src_path and nodata is not None and np.isfinite(nodata):
            stack = np.where(stack==float(nodata),np.nan,stack)
        arr2d = stack[int(band)-1]
        bounds=grid(bounds,grid_info,arr2d.shape)
        meta = {
            "name": resolved,
            "path": src_path,
            "crs": bounds.crs,
            "transform": bounds.transform,
            "bandCount": int(rmeta.get("band_count") or (stack.shape[0] if stack is not None else 1)),
            "bandNames": list(rmeta.get("band_names") or []),
            "nodata": nodata,
            "stack": stack,
        }
        return arr2d, bounds, meta

    def load_analysis_table(self, layer_name: str = "", table_path: str = "") -> pd.DataFrame:
        """Load analysis DataFrame from a loaded vector layer OR a workspace CSV/XLSX table."""
        tp = str(table_path or "").strip()
        ln = str(layer_name or "").strip()
        if tp and ln:
            raise ValueError("只能使用一个数据源，请清空表格路径或图层。")
        if tp:
            p = Path(tp)
            if not p.is_absolute():
                p = SCRIPTS_DIR / tp
            if not p.exists():
                raise FileNotFoundError(f"Table file not found: {tp}")
            ext = p.suffix.lower()
            if ext not in {".xlsx", ".xls", ".csv", ".tsv"}:
                raise ValueError("表格格式须为 CSV、TSV、XLS 或 XLSX。")
            df = pd.read_excel(p) if ext in {".xlsx", ".xls"} else pd.read_csv(p, sep="\t" if ext==".tsv" else ",")
            df.columns = df.columns.map(str)
            return df
        if ln:
            if ln in self._layer_tables:
                return self._layer_tables[ln].copy()
            gdf = self.get_layer(ln)
            return pd.DataFrame(gdf.drop(columns=[gdf.geometry.name], errors="ignore"))
        if self._layer_gdfs:
            first_name = next(iter(self._layer_gdfs.keys()))
            gdf = self._layer_gdfs[first_name].copy()
            return pd.DataFrame(gdf.drop(columns=[gdf.geometry.name], errors="ignore"))
        raise ValueError("请指定已加载的矢量图层，或提供工作区 CSV/XLSX 表格路径。")

    def emit_analytics(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Store & normalize structured analytics output (KPIs, native figures, table, map sync fields) for the Analytics Results floating window."""
        norm = dict(payload or {})
        raw_figs = norm.get("figures") or []
        norm_figs: list[dict[str, Any]] = []
        for idx, f in enumerate(raw_figs, 1):
            if isinstance(f, dict):
                url = f.get("dataUrl") or f.get("imageUrl") or ""
                if url:
                    norm_figs.append({
                        "title": str(f.get("title") or f"图表 {idx}"),
                        "dataUrl": str(url),
                        **({"caption": str(f["caption"])} if f.get("caption") else {}),
                    })
            elif isinstance(f, str) and f:
                norm_figs.append({"title": f"图表 {idx}", "dataUrl": f})
        norm["figures"] = norm_figs

        raw_mfs = norm.get("mapFields") or []
        norm_mfs: list[dict[str, Any]] = []
        for mf in raw_mfs:
            if isinstance(mf, str) and mf.strip():
                norm_mfs.append({"field": mf.strip(), "label": mf.strip()})
            elif isinstance(mf, dict) and mf.get("field"):
                norm_mfs.append({
                    "field": str(mf["field"]),
                    "label": str(mf.get("label") or mf["field"]),
                    **({"ramp": str(mf["ramp"])} if mf.get("ramp") else {}),
                    **({"mode": str(mf["mode"])} if mf.get("mode") else {}),
                })
        norm["mapFields"] = norm_mfs
        self._pending_analytics = norm
        return norm

    def pop_analytics(self) -> dict[str, Any] | None:
        out = self._pending_analytics
        self._pending_analytics = None
        return out

    def get_gdf_by_id(self, layer_id: str) -> tuple[str, gpd.GeoDataFrame]:
        name = self._layer_id_to_name.get(layer_id)
        if not name or name not in self._layer_gdfs:
            raise KeyError(f"Vector layer id '{layer_id}' not found.")
        return name, self._layer_gdfs[name]

    def list_layers(self) -> list[str]:
        return list(self._layers.keys())

    def clear_layers(self) -> None:
        self._gee_recipes.clear()
        getattr(self,'_gee_registry',{}).clear()
        self._layers.clear()
        self._layer_gdfs.clear()
        self._layer_tables.clear()
        self._layer_rasters.clear()
        self._layer_id_to_name.clear()
        self._color_idx = 0
        self._pending_events.append({"action": "clear"})

    def drain_events(self) -> list[dict[str, Any]]:
        events = list(self._pending_events)
        self._pending_events.clear()
        return events

    def reorder_layers(self, ordered_ids: list[str]) -> list[dict[str, Any]]:
        new_map: dict[str, dict[str, Any]] = {}
        id_to_name = {v["id"]: k for k, v in self._layers.items()}
        for lid in ordered_ids:
            nm = id_to_name.get(lid) or (lid if lid in self._layers else None)
            if nm and nm in self._layers:
                new_map[nm] = self._layers[nm]
        for nm, v in self._layers.items():
            if nm not in new_map:
                new_map[nm] = v
        self._layers = new_map
        return self.all_layers()

    def remove_layer(self, key_or_id: str) -> list[dict[str, Any]]:
        nm = self._layer_id_to_name.get(key_or_id) or (key_or_id if key_or_id in self._layers else None)
        if nm:
            self._gee_recipes.pop(nm,None)
            getattr(self,'_gee_registry',{}).pop(nm,None)
            layer = self._layers.pop(nm, None)
            self._layer_gdfs.pop(nm, None)
            self._layer_tables.pop(nm, None)
            self._layer_rasters.pop(nm, None)
            if layer:
                self._layer_id_to_name.pop(layer["id"], None)
                self._pending_events.append({"action": "remove", "layerId": layer["id"], "name": nm})
        return self.all_layers()

    def rename_layer(self, layer_id: str, new_name: str) -> list[dict[str, Any]]:
        clean = str(new_name or "").strip()
        old_nm = self._layer_id_to_name.get(layer_id) or (layer_id if layer_id in self._layers else None)
        if clean and old_nm and old_nm in self._layers and clean != old_nm:
            if clean in self._layers:
                raise ValueError("图层名称已存在")
            payload = self._layers.pop(old_nm)
            payload["name"] = clean
            self._layers[clean] = payload
            if old_nm in self._layer_gdfs:
                self._layer_gdfs[clean] = self._layer_gdfs.pop(old_nm)
            if old_nm in self._layer_tables:
                self._layer_tables[clean] = self._layer_tables.pop(old_nm)
            if old_nm in self._layer_rasters:
                self._layer_rasters[clean] = self._layer_rasters.pop(old_nm)
            for registry in (self._gee_recipes, getattr(self, "_gee_registry", {})):
                if old_nm in registry:
                    registry[clean] = registry.pop(old_nm)
            self._layer_id_to_name[payload["id"]] = clean
        return self.all_layers()

    def all_layers(self) -> list[dict[str, Any]]:
        return list(self._layers.values())

    def _coerce_to_gdf(self, data: Any, crs: str | None = None) -> gpd.GeoDataFrame:
        if crs:
            crs=spatial_crs(crs)
            if getattr(data,'crs',None) and not crs.equals(spatial_crs(data.crs),ignore_axis_order=True):
                raise ValueError("源坐标系与数据定义冲突。如需转换坐标，请使用 to_crs。")
        if isinstance(data, gpd.GeoDataFrame):
            gdf = data.copy()
            if crs and gdf.crs is None:
                gdf = gdf.set_crs(crs)
            return gdf
        if isinstance(data, gpd.GeoSeries):
            return gpd.GeoDataFrame({"id": range(len(data))}, geometry=data, crs=data.crs or crs)
        if isinstance(data, shapely.Geometry):
            return gpd.GeoDataFrame({"id": [0]}, geometry=[data], crs=crs)
        if isinstance(data, list) and data and isinstance(data[0], shapely.Geometry):
            return gpd.GeoDataFrame({"id": range(len(data))}, geometry=data, crs=crs)
        if isinstance(data, dict) and data.get("type") == "FeatureCollection":
            return gpd.GeoDataFrame.from_features(data.get("features", []), crs=geojson_crs(data,crs))
        if isinstance(data, dict) and data.get("type") == "Feature":
            return gpd.GeoDataFrame.from_features([data], crs=geojson_crs(data,crs))
        if isinstance(data, (str, Path)):
            p = Path(data)
            if p.exists():
                return self._coerce_to_gdf(gpd.read_file(p),crs)
        raise TypeError(f"Unsupported layer type: {type(data).__name__}.")


class GeeMapShim:
    """
    Production geemap / GEE Code Editor compatible `Map` object inside the Python kernel.
    Works identically in .py scripts, .ipynb Jupyter Notebook cells, and Agent / GEE MCP tool calls!
    """

    def __init__(self, studio: StudioBridge) -> None:
        self._studio = studio
        self._ee_objects: dict[str, dict[str, Any]] = {}
        self._studio._gee_registry = self._ee_objects
        self.user_roi: Any = None
        self.user_roi_geojson: dict[str, Any] | None = None
        self._gee_touched = False

    def _ensure_ee_proxy(self) -> None:
        try:
            from geoai_rs_ext import _read_gee_config
            cfg = _read_gee_config()
            if cfg.get("proxy"):
                os.environ.setdefault("HTTP_PROXY", cfg["proxy"])
                os.environ.setdefault("HTTPS_PROXY", cfg["proxy"])
        except Exception:
            pass

    def addLayer(
        self,
        ee_object: Any,
        vis_params: dict[str, Any] | None = None,
        name: str = "GEE_Layer",
        shown: bool = True,
        opacity: float = 0.85,
    ) -> dict[str, Any]:
        self._ensure_ee_proxy()
        self._gee_touched = True
        # An EE overlay may update itself but must never replace a local dataset.
        if name in self._studio._layers and not self._studio._layers[name].get("geeLayer"):
            name = name + " (GEE)"
            while name in self._studio._layers and not self._studio._layers[name].get("geeLayer"):
                name += "_"
        lyr = self._studio.add_ee_layer(ee_object, vis_params or {}, name=name, opacity=opacity)
        lyr["visible"] = bool(shown)
        lyr["geeLayer"] = True
        self._studio._gee_recipes.pop(lyr["name"],None)
        self._ee_objects[lyr["name"]] = {"object": ee_object, "vis": vis_params or {}, "layerId": lyr["id"]}
        return lyr

    add_layer = addLayer

    def centerObject(self, ee_object: Any, zoom: int = 11) -> None:
        self._gee_touched = True
        try:
            geometry = ee_object.geometry() if hasattr(ee_object, "geometry") else ee_object
            bounds = geometry.bounds().coordinates().getInfo()[0]
            xs = [p[0] for p in bounds]
            ys = [p[1] for p in bounds]
            hint = dict(self._studio._map_view_hint or {})
            hint.pop("center",None)
            hint.update({"bounds": [min(xs), min(ys), max(xs), max(ys)], "zoom": int(zoom), "geeUsed": True})
            self._studio._map_view_hint = hint
        except Exception as exc:
            raise ValueError(f"地图定位失败：{exc}") from exc

    center_object = centerObject

    def setCenter(self, lon: float, lat: float, zoom: int = 11) -> None:
        self._gee_touched = True
        hint = dict(self._studio._map_view_hint or {})
        hint.update({"center": [float(lon), float(lat)], "zoom": int(zoom), "geeUsed": True})
        hint.pop("bounds", None)
        self._studio._map_view_hint = hint

    set_center = setCenter

    def add_basemap(self, basemap_name: str = "HYBRID") -> None:
        self._gee_touched = True
        hint = self._studio._map_view_hint or {}
        hint["basemap"] = str(basemap_name).upper()
        hint["geeUsed"] = True
        self._studio._map_view_hint = hint

    def clear_layers(self) -> None:
        for meta in list(self._ee_objects.values()):
            layer_id = meta["layerId"]
            if any(l["id"] == layer_id and l.get("geeLayer") for l in self._studio.all_layers()):
                self._studio.remove_layer(layer_id)
        self._ee_objects.clear()
        self._gee_touched = True

    def exportImage(self, ee_image: Any, region: Any = None, name: str = "GEE_Export", scale: int = 30) -> str:
        """Download a clipped GEE ee.Image directly to local workspace GeoTIFF, push to map & archive to Results Vault."""
        import urllib.request
        from results_vault import create_item_dir, register_vault_item

        self._ensure_ee_proxy()
        import ee
        if isinstance(ee_image, ee.ImageCollection):
            ee_image = ee_image.mosaic()
        if not isinstance(ee_image, ee.Image):
            raise ValueError("GeoTIFF 仅支持导出影像或影像集合")
        if not math.isfinite(scale) or scale <= 0:
            raise ValueError("导出比例必须大于 0")
        roi_obj = region if region is not None else self.user_roi
        if roi_obj is None:
            raise ValueError("exportImage 需要 region 参数，或先在 GEE 地图上绘制研究区 ROI。")
        img = ee_image.clip(roi_obj)
        url = img.getDownloadURL({"region": roi_obj, "scale": float(scale), "format": "GEO_TIFF"})
        item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="gee_tif")
        safe = "".join(ch if ch.isalnum() or ch in "_-" else "_" for ch in name) or "gee_export"
        out_tif = item_dir / f"{safe}.tif"
        urllib.request.urlretrieve(url, out_tif)
        export_name = name + " (GeoTIFF)"
        i = 1
        while export_name in self._studio._layers:
            i += 1
            export_name = f"{name} (GeoTIFF {i})"
        lyr = self._studio.add_raster(str(out_tif), name=export_name, opacity=0.85)
        register_vault_item(
            SCRIPTS_DIR,
            item_id=item_id,
            title=f"GEE 导出 GeoTIFF · {name}",
            category="rs_index",
            summary=f"GEE 裁剪导出 · scale={scale}m · {out_tif.name}",
            file_path=out_tif,
            layer_name=lyr["name"],
            layer_type="raster",
            preview_data_url=lyr["raster"]["imageUrl"] if lyr.get("raster") else None,
            source_code=f"# GEE Export\n# Layer: {name} (scale={scale}m)\nstudio.add_raster(r'{str(out_tif).replace(chr(92), '/')}', name='{name}')\n",
            tags=["GEE", "GeoTIFF", name],
        )
        return str(out_tif)

    def __repr__(self) -> str:
        gee_names = list(self._ee_objects.keys())
        return f"<GIS Studio GEE Interactive Map · {len(gee_names)} GEE layers synced: {gee_names}>"


def _install_geemap_shim(gee_map_instance: GeeMapShim) -> None:
    """
    Preserve 100% original installed `geemap` Python library!
    If real `geemap` is installed, gently hook Map.addLayer / centerObject / setCenter / add_basemap
    so original geemap code (geemap.Map(), geemap.ee_export_image(), geemap.zonal_stats(), etc.)
    works unmodified AND live-pushes every GEE layer onto the GIS Studio GEE Map canvas!
    """
    import importlib.util
    import types

    if importlib.util.find_spec("geemap") is not None:
        try:
            import geemap  # type: ignore

            if not getattr(geemap, "_gis_studio_hooked", False):
                _orig_cls = geemap.Map

                class _StudioSyncedGeemap(_orig_cls):  # type: ignore
                    def addLayer(self, ee_object, vis_params=None, name="Layer", shown=True, opacity=1.0):
                        gee_map_instance.addLayer(ee_object, vis_params or {}, name=name, shown=shown, opacity=opacity)
                        try:
                            return super().addLayer(ee_object, vis_params, name, shown, opacity)
                        except Exception:
                            return None

                    add_layer = addLayer

                    def centerObject(self, ee_object, zoom=11):
                        try:
                            gee_map_instance.centerObject(ee_object, zoom=zoom)
                        except Exception:
                            pass
                        try:
                            return super().centerObject(ee_object, zoom=zoom)
                        except Exception:
                            return None

                    center_object = centerObject

                    def setCenter(self, lon, lat, zoom=11):
                        try:
                            gee_map_instance.setCenter(lon, lat, zoom=zoom)
                        except Exception:
                            pass
                        try:
                            return super().setCenter(lon, lat, zoom=zoom)
                        except Exception:
                            return None

                    set_center = setCenter

                    def add_basemap(self, basemap="HYBRID", show=True, **kwargs):
                        try:
                            gee_map_instance.add_basemap(basemap)
                        except Exception:
                            pass
                        try:
                            return super().add_basemap(basemap, show=show, **kwargs)
                        except Exception:
                            return None

                    @property
                    def user_roi(self):
                        return gee_map_instance.user_roi or getattr(super(), "user_roi", None)

                geemap.Map = _StudioSyncedGeemap
                geemap._gis_studio_hooked = True
        except Exception:
            pass
        return

    if "geemap" not in sys.modules:
        mod = types.ModuleType("geemap")
        mod.Map = lambda *args, **kwargs: gee_map_instance  # type: ignore
        mod.ee_export_image = lambda ee_object, filename="gee_export.tif", scale=30, region=None, **kw: gee_map_instance.exportImage(ee_object, region=region, name=Path(filename).stem, scale=scale)  # type: ignore
        sys.modules["geemap"] = mod


class KernelState:
    def __init__(self) -> None:
        self.studio = StudioBridge()
        self.gee_map = GeeMapShim(self.studio)
        self.namespace: dict[str, Any] = {}
        self.reset()

    def reset(self) -> None:
        self.studio.clear_layers()
        self.studio.drain_events()
        self.gee_map._ee_objects.clear()
        self.gee_map.user_roi = self.gee_map.user_roi_geojson = None
        self.gee_map._gee_touched = False
        _install_geemap_shim(self.gee_map)
        self.namespace = {
            "__name__": "__gis_studio__",
            "gpd": gpd,
            "pd": pd,
            "np": np,
            "shapely": shapely,
            "pyproj": pyproj,
            "rasterio": rasterio,
            "Point": Point,
            "LineString": LineString,
            "Polygon": Polygon,
            "MultiPoint": MultiPoint,
            "MultiPolygon": MultiPolygon,
            "box": box,
            "studio": self.studio,
            "Map": self.gee_map,
        }


kernel = KernelState()

from jupyter_kernel_manager import JupyterKernelSessionManager

jupyter_mgr = JupyterKernelSessionManager(
    SCRIPTS_DIR,
    engine_port=int(os.environ.get("GIS_STUDIO_ENGINE_PORT", "18765")),
)
_LAST_JUPYTER_MAP_HINT: dict[str, Any] = {}
import project_session
from studio_jobs import Jobs
jobs = Jobs()
project_state = {}
project_warnings = []
project_revision = "missing"


def project_metadata():
    return {"revision": project_revision, "activeJob": jobs.info() if jobs.busy() else None,
            "canRestoreReset": project_session.location(PROJECT_DIR, SCRIPTS_DIR).with_suffix(".before-reset").is_file()}


def restore_project():
    global project_state, project_warnings, project_revision
    target = project_session.location(PROJECT_DIR, SCRIPTS_DIR)
    project_revision = project_session.revision(target)
    try:
        project_state, project_warnings = project_session.restore(PROJECT_DIR, SCRIPTS_DIR, kernel)
    except Exception as exc:
        kernel.reset()
        project_state, project_warnings = {}, [f"读取工程失败，原始快照已保留。{exc}"]
        previous = target.with_suffix(".previous")
        if previous.is_file():
            try:
                project_state, warnings = project_session.restore(PROJECT_DIR, SCRIPTS_DIR, kernel, source=previous)
                project_warnings.extend(["已恢复上一次成功保存的副本，请核对后再保存。", *warnings])
            except Exception as fallback:
                kernel.reset()
                project_warnings.append(f"备用快照也无法恢复。{fallback}")


def check_revision(body):
    if body.get("revision", project_revision) != project_revision:
        raise ValueError("工程已由其他窗口保存。请保留未保存内容并刷新页面。")


def save_project(body):
    import copy
    global project_state, project_revision
    check_revision(body)
    if project_warnings and not body.get("confirm"):
        raise ValueError("工程恢复不完整，暂停自动覆盖原有快照。")
    ui = body.get("ui", {})
    studio = kernel.studio
    if (body.get("sessionOnly") and not project_warnings and not body.get("confirm")
            and project_revision != "missing" and ui.get("layers") == project_state.get("layers")
            and [l["id"] for l in studio._layers.values()] == [l["id"] for l in ui.get("layers", [])]):
        if ui == project_state:
            return {"ok":True, "revision":project_revision}
        project_revision = project_session.save_session(project_session.location(PROJECT_DIR, SCRIPTS_DIR),
                                                       ui, project_revision)
        project_state = ui
        return {"ok":True, "revision":project_revision}
    staged = copy.copy(studio)
    staged._layers = {name: dict(layer) for name, layer in studio._layers.items()}
    for item in ui.get("layers", []):
        name = staged._layer_id_to_name.get(item.get("id"))
        if name and name in staged._layers:
            staged._layers[name].update({k:item[k] for k in ("visible","style") if k in item})
    staged.reorder_layers([l["id"] for l in ui.get("layers",[])])
    project_revision = project_session.dump(PROJECT_DIR, SCRIPTS_DIR, staged, ui,
        expected=project_revision, keep_previous=bool(project_warnings))
    studio._layers = staged._layers
    project_state = ui
    project_warnings.clear()
    return {"ok":True, "revision":project_revision}


def reset_with_checkpoint(body):
    check_revision(body)
    if project_warnings:
        raise ValueError("当前工程未完整恢复，请先核对并保存。")
    if kernel.studio._layers:
        project_session.dump(PROJECT_DIR, SCRIPTS_DIR, kernel.studio, project_state,
                             expected=project_revision, checkpoint=True)
    kernel.reset()
    return {"ok": True, "layers": [], **project_metadata()}


def restore_reset(body):
    from types import SimpleNamespace
    check_revision(body)
    if kernel.studio._layers:
        raise ValueError("当前已有图层，为避免覆盖，请先移除新图层。")
    source = project_session.location(PROJECT_DIR, SCRIPTS_DIR).with_suffix(".before-reset")
    if not source.is_file():
        raise ValueError("当前工程没有重置前的快照。")
    staged = SimpleNamespace(studio=StudioBridge(), namespace={})
    ui, warnings = project_session.restore(PROJECT_DIR, SCRIPTS_DIR, staged, source=source)
    if warnings or not staged.studio._layers:
        raise ValueError("重置前的图层无法完整恢复。" + " ".join(warnings))
    kernel.studio.__dict__.update(staged.studio.__dict__)
    kernel.studio._gee_registry = kernel.gee_map._ee_objects
    for key, value in staged.namespace.items():
        kernel.namespace.setdefault(key, value)
    return {"ok": True, "layers": kernel.studio.all_layers(), "activeLayer": ui.get("activeLayer")}


def reconnect_project_tiles(body):
    # Cloud initialization and getMapId may take a long time. Commit only if this
    # exact layer still belongs to the current project after the network calls.
    studio = kernel.studio
    with _workspace_lock:
        root = SCRIPTS_DIR
        if body.get("workspace") != str(root):
            raise ValueError("工程已切换")
        pending = list(studio._gee_recipes.items())
    if pending:
        from geoai_rs_ext import initialize_gee
        from ee import deserializer
        initialize_gee()
    failures = []
    for name, recipe in pending:
        try:
            obj = deserializer.fromCloudApiJSON(recipe["item"])
            vis = recipe.get("vis", {})
            temp = StudioBridge().add_ee_layer(obj, vis, name)
            with _workspace_lock:
                if root != SCRIPTS_DIR or jobs.busy() or studio._gee_recipes.get(name) is not recipe:
                    continue
                layer = studio._layers[name]
                layer["tileUrl"] = temp["tileUrl"]
                layer.pop("pendingTile", None)
                studio._gee_registry[name] = {"object":obj, "vis":vis, "layerId":layer["id"]}
                del studio._gee_recipes[name]
        except Exception:
            failures.append(name)
    with _workspace_lock:
        if root != SCRIPTS_DIR:
            raise ValueError("工程已切换")
        return {"layers":studio.all_layers(), "failed":failures}


def _classify_python_env(exe_path: Path) -> tuple[str, str]:
    p_str = str(exe_path)
    low = p_str.lower()
    parent = exe_path.parent
    if "envs" in [part.lower() for part in exe_path.parts]:
        try:
            parts = list(exe_path.parts)
            idx = [part.lower() for part in parts].index("envs")
            if idx + 1 < len(parts):
                env_name = parts[idx + 1]
                kind = "arcgis" if "arcgis" in low else "conda"
                return kind, env_name
        except Exception:
            pass
    if "anaconda" in low or "anconda" in low or "miniconda" in low or "mambaforge" in low or (parent / "conda-meta").exists():
        return "anaconda", "base"
    if "arcgis" in low:
        return "arcgis", parent.name or "ArcGIS"
    if "qgis" in low:
        return "qgis", "QGIS"
    if (parent.parent / "pyvenv.cfg").exists() or (parent / "pyvenv.cfg").exists():
        return "venv", parent.parent.name if parent.name.lower() in {"scripts", "bin"} else parent.name
    return "system", parent.name or "Python"


def _probe_python_exe(exe_path_str: str) -> dict[str, Any] | None:
    p = Path(exe_path_str)
    if not p.exists() or not p.is_file():
        return None
    low = str(p).lower()
    if "windowsapps" in low:
        return None
    kind, env_name = _classify_python_env(p)
    is_default = str(p.resolve()).lower() == str(Path(sys.executable).resolve()).lower()
    if is_default:
        return {
            "id": str(p.resolve()),
            "path": str(p.resolve()),
            "version": sys.version.split()[0],
            "kind": kind,
            "envName": env_name,
            "displayName": f"Python {sys.version.split()[0]} ({env_name})",
            "isEngineDefault": True,
            "hasGeopandas": True,
            "hasJupyter": shutil.which("jupyter") is not None or (p.parent / "Scripts" / "jupyter.exe").exists() or (p.parent / "bin" / "jupyter").exists(),
            "hasMatplotlib": matplotlib is not None,
        }

    probe_code = (
        "import sys, json; "
        "v = sys.version.split()[0]; "
        "def has(m):\n"
        "  try:\n"
        "    __import__(m); return True\n"
        "  except Exception:\n"
        "    return False\n"
        "print(json.dumps({'version': v, 'geopandas': has('geopandas'), 'jupyter': has('ipykernel') or has('jupyter'), 'matplotlib': has('matplotlib')}))"
    )
    version = "unknown"
    has_gpd = False
    has_jup = False
    has_mpl = False
    try:
        res = subprocess.run(
            [str(p), "-c", probe_code],
            capture_output=True,
            text=True,
            timeout=2.5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if res.returncode == 0 and res.stdout.strip():
            info = json.loads(res.stdout.strip().splitlines()[-1])
            version = str(info.get("version") or "unknown")
            has_gpd = bool(info.get("geopandas"))
            has_jup = bool(info.get("jupyter"))
            has_mpl = bool(info.get("matplotlib"))
        else:
            v_res = subprocess.run(
                [str(p), "--version"],
                capture_output=True,
                text=True,
                timeout=2.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            txt = (v_res.stdout or v_res.stderr or "").strip()
            if txt:
                version = txt.replace("Python", "").strip().split()[0]
    except Exception:
        pass
    if not has_jup:
        has_jup = (p.parent / "Scripts" / "jupyter.exe").exists() or (p.parent / "Scripts" / "jupyter-notebook.exe").exists() or (p.parent / "bin" / "jupyter").exists()
    return {
        "id": str(p.resolve()),
        "path": str(p.resolve()),
        "version": version,
        "kind": kind,
        "envName": env_name,
        "displayName": f"Python {version} ({env_name})",
        "isEngineDefault": False,
        "hasGeopandas": has_gpd,
        "hasJupyter": has_jup,
        "hasMatplotlib": has_mpl,
    }


def _discover_jupyter_kernelspecs() -> list[dict[str, Any]]:
    specs: dict[str, dict[str, Any]] = {}
    # 1. Try jupyter kernelspec list --json
    jup_candidates = []
    if shutil.which("jupyter"):
        jup_candidates.append(shutil.which("jupyter"))
    for default_jup in (Path(sys.executable).parent / "Scripts" / "jupyter.exe", Path(sys.executable).parent / "bin" / "jupyter"):
        if default_jup.exists():
            jup_candidates.append(str(default_jup))
            break
    for jup in jup_candidates:
        try:
            res = subprocess.run(
                [jup, "kernelspec", "list", "--json"],
                capture_output=True,
                text=True,
                timeout=3.5,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if res.returncode == 0 and res.stdout.strip():
                data = json.loads(res.stdout)
                for kname, kobj in (data.get("kernelspecs") or {}).items():
                    sp = kobj.get("spec") or {}
                    argv = sp.get("argv") or []
                    py_path = str(argv[0]) if argv and str(argv[0]) else ""
                    specs[kname] = {
                        "name": kname,
                        "displayName": sp.get("display_name") or kname,
                        "language": sp.get("language") or "python",
                        "pythonPath": py_path,
                        "resourceDir": kobj.get("resource_dir") or "",
                    }
                break
        except Exception:
            pass

    # 2. Direct scan of standard Jupyter kernel directories as fallback/supplement
    appdata = os.environ.get("APPDATA", "")
    kernel_roots = [
        Path(appdata) / "jupyter" / "kernels",
        Path.home() / "Library" / "Jupyter" / "kernels",
        Path("/usr/local/share/jupyter/kernels"),
        Path("/opt/homebrew/share/jupyter/kernels"),
        Path("D:/Jupyter_Kernels/share/jupyter/kernels"),
        Path(os.environ.get("PROGRAMDATA", "C:/ProgramData")) / "jupyter" / "kernels",
    ]
    for root in kernel_roots:
        if not root.exists():
            continue
        for kj in root.glob("*/kernel.json"):
            kname = kj.parent.name
            if kname in specs:
                continue
            try:
                sp = json.loads(kj.read_text(encoding="utf-8"))
                argv = sp.get("argv") or []
                py_path = str(argv[0]) if argv and str(argv[0]) else ""
                specs[kname] = {
                    "name": kname,
                    "displayName": sp.get("display_name") or kname,
                    "language": sp.get("language") or "python",
                    "pythonPath": py_path,
                    "resourceDir": str(kj.parent),
                }
            except Exception:
                pass
    return list(specs.values())


def _probe_r_exe(r_path_str: str) -> dict[str, Any] | None:
    p = Path(r_path_str)
    if not p.exists() or not p.is_file():
        return None
    version = "unknown"
    pkgs: list[str] = []
    try:
        res = subprocess.run(
            [
                str(p),
                "-e",
                "cat(paste0('VER:', R.version$major, '.', R.version$minor, '\\n')); "
                "p <- rownames(installed.packages()); "
                "cat(paste0('PKGS:', paste(intersect(p, c('sf','terra','raster','ggplot2','spdep','dplyr','jsonlite')), collapse=','), '\\n'))",
            ],
            capture_output=True,
            text=True,
            timeout=4.5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        for line in (res.stdout or "").splitlines():
            if line.startswith("VER:"):
                version = line[4:].strip()
            elif line.startswith("PKGS:"):
                pkgs = [x.strip() for x in line[5:].split(",") if x.strip()]
    except Exception:
        pass
    return {
        "id": str(p.resolve()),
        "path": str(p.resolve()),
        "version": version,
        "displayName": f"R {version} ({p.parent.parent.name})",
        "packages": pkgs,
        "hasSf": "sf" in pkgs,
        "hasTerra": "terra" in pkgs,
        "hasGgplot2": "ggplot2" in pkgs,
    }


def discover_environments(force_refresh: bool = False) -> dict[str, Any]:
    global _ENV_CACHE, _ACTIVE_R_PATH
    if _ENV_CACHE is not None and not force_refresh:
        return {
            **_ENV_CACHE,
            "activePythonPath": _ACTIVE_PYTHON_PATH,
            "activeRPath": _ACTIVE_R_PATH,
        }

    py_candidates: list[str] = [str(Path(sys.executable).resolve())]
    seen_py: set[str] = set()

    def add_py(path_like: str | Path) -> None:
        try:
            p = Path(str(path_like).strip().strip('"'))
            if p.exists() and p.is_file() and p.name.lower() in {"python.exe", "python3", "python"}:
                key = str(p.resolve()).lower()
                if "windowsapps" not in key and key not in seen_py:
                    seen_py.add(key)
                    py_candidates.append(str(p.resolve()))
        except Exception:
            pass

    add_py(sys.executable)

    # 1. PATH interpreters (POSIX) and Windows launcher/where discovery
    if os.name != "nt":
        for name in ("python3", "python"):
            found = shutil.which(name)
            if found:
                add_py(found)
    for cmd in (["where.exe", "python"], ["py", "-0p"]):
        try:
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=3.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            for line in (res.stdout or "").splitlines():
                line = line.strip()
                if not line:
                    continue
                if "python.exe" in line.lower():
                    idx = line.lower().find(":\\")
                    if idx > 0:
                        add_py(line[idx - 1:].strip())
                    else:
                        add_py(line)
        except Exception:
            pass

    # 2. Jupyter Kernelspecs (also reveals Anaconda / Conda / custom envs!)
    kernelspecs = _discover_jupyter_kernelspecs()
    for ks in kernelspecs:
        if ks.get("pythonPath"):
            add_py(ks["pythonPath"])

    # 3. Conda environments.txt + common Anaconda / Miniconda / ArcGIS / Python roots
    home = Path.home()
    local_app = Path(os.environ.get("LOCALAPPDATA", str(home / "AppData" / "Local")))
    conda_env_txt = home / ".conda" / "environments.txt"
    if conda_env_txt.exists():
        for line in conda_env_txt.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = line.strip()
            if line:
                add_py(Path(line) / "python.exe")

    conda_roots = [
        home / "anaconda3",
        home / "miniconda3",
        home / "miniforge3",
        home / "opt" / "anaconda3",
        home / "opt" / "miniconda3",
        home / "opt" / "miniforge3",
        Path("/opt/anaconda3"),
        Path("/opt/miniconda3"),
        Path("/opt/homebrew"),
        Path("/usr/local"),
        Path("C:/ProgramData/anaconda3"),
        Path("C:/ProgramData/miniconda3"),
        Path("D:/anaconda3"),
        Path("D:/miniconda3"),
        Path("E:/anaconda3"),
        Path("F:/anaconda3"),
    ]
    # Universal Windows Registry discovery for Python / Conda / ArcGIS Pro (works regardless of drive/folder!)
    try:
        import winreg  # type: ignore

        for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            for subkey in (r"Software\Python\PythonCore", r"Software\Python\ContinuumAnalytics"):
                try:
                    with winreg.OpenKey(hive, subkey) as k:
                        idx = 0
                        while True:
                            try:
                                ver = winreg.EnumKey(k, idx)
                                idx += 1
                                with winreg.OpenKey(k, f"{ver}\\InstallPath") as ip:
                                    val, _ = winreg.QueryValueEx(ip, "")
                                    if val:
                                        add_py(Path(val) / "python.exe")
                                        conda_roots.append(Path(val))
                            except OSError:
                                break
                except OSError:
                    pass
            try:
                with winreg.OpenKey(hive, r"Software\ESRI\ArcGISPro") as ak:
                    inst, _ = winreg.QueryValueEx(ak, "InstallDir")
                    if inst:
                        add_py(Path(inst) / "bin" / "Python" / "envs" / "arcgispro-py3" / "python.exe")
            except OSError:
                pass
    except Exception:
        pass

    for base_scan in [local_app / "Programs" / "Python", Path("C:/Program Files/ArcGIS/Pro/bin/Python")]:
        if base_scan.exists():
            add_py(base_scan / "python.exe")
            for child in base_scan.iterdir():
                if not child.is_dir():
                    continue
                low = child.name.lower()
                if any(tok in low for tok in ("conda", "python", "arcgis", "qgis", "venv", "mamba")):
                    add_py(child / "python.exe")
                    conda_roots.append(child)
                    for sub in child.glob("*/python.exe"):
                        add_py(sub)

    for croot in conda_roots:
        if croot.exists():
            for rel in ("python.exe", "bin/python3", "bin/python"):
                add_py(croot / rel)
            envs_dir = croot / "envs"
            if envs_dir.exists():
                for pattern in ("*/python.exe", "*/bin/python3", "*/bin/python"):
                    for env_py in envs_dir.glob(pattern):
                        add_py(env_py)

    # Probe all Python interpreters in parallel
    python_envs: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(_probe_python_exe, p) for p in py_candidates]
        for fut in futs:
            item = fut.result()
            if item:
                # Attach matching Jupyter kernelspecs
                k_matches = [
                    ks["displayName"]
                    for ks in kernelspecs
                    if ks.get("pythonPath") and Path(ks["pythonPath"]).resolve() == Path(item["path"]).resolve()
                ]
                item["jupyterKernels"] = k_matches
                python_envs.append(item)

    # Deduplicate by resolved path preserving engine default first
    dedup_py: dict[str, dict[str, Any]] = {}
    for item in python_envs:
        k = item["path"].lower()
        if k not in dedup_py:
            dedup_py[k] = item
    sorted_py = sorted(
        dedup_py.values(),
        key=lambda x: (0 if x["isEngineDefault"] else 1, 0 if x["kind"] in {"anaconda", "conda"} else 1, x["displayName"]),
    )

    # 4. Discover R interpreters (Rscript.exe)
    r_candidates: list[str] = []
    seen_r: set[str] = set()

    def add_r(path_like: str | Path) -> None:
        try:
            p = Path(str(path_like).strip().strip('"'))
            if p.exists() and p.is_file() and p.name.lower() in {"rscript.exe", "rscript"}:
                key = str(p.resolve()).lower()
                if key not in seen_r:
                    seen_r.add(key)
                    r_candidates.append(str(p.resolve()))
        except Exception:
            pass

    for rname in ("Rscript", "rscript"):
        if shutil.which(rname):
            add_r(shutil.which(rname) or "")
    # Universal Windows Registry discovery for R (HKLM/HKCU\Software\R-core\R)
    try:
        import winreg  # type: ignore

        for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                with winreg.OpenKey(hive, r"Software\R-core\R") as rk:
                    try:
                        val, _ = winreg.QueryValueEx(rk, "InstallPath")
                        if val:
                            add_r(Path(val) / "bin" / "Rscript.exe")
                            add_r(Path(val) / "bin" / "x64" / "Rscript.exe")
                    except OSError:
                        pass
                    idx = 0
                    while True:
                        try:
                            ver = winreg.EnumKey(rk, idx)
                            idx += 1
                            with winreg.OpenKey(rk, ver) as vk:
                                val, _ = winreg.QueryValueEx(vk, "InstallPath")
                                if val:
                                    add_r(Path(val) / "bin" / "Rscript.exe")
                                    add_r(Path(val) / "bin" / "x64" / "Rscript.exe")
                        except OSError:
                            break
            except OSError:
                pass
    except Exception:
        pass
    for pat in [
        "/usr/local/bin/Rscript",
        "/opt/homebrew/bin/Rscript",
        "/Library/Frameworks/R.framework/Resources/bin/Rscript",
        "C:/Program Files/R/*/bin/Rscript.exe",
        "C:/Program Files/R/*/bin/x64/Rscript.exe",
        "D:/Program Files/R/*/bin/Rscript.exe",
        "D:/R/*/bin/Rscript.exe",
        "E:/R/*/bin/Rscript.exe",
        "F:/R/*/bin/Rscript.exe",
    ]:
        for match in glob.glob(pat):
            add_r(match)

    r_envs: list[dict[str, Any]] = []
    for rp in r_candidates:
        info = _probe_r_exe(rp)
        if info:
            r_envs.append(info)

    if not _ACTIVE_R_PATH and r_envs:
        _ACTIVE_R_PATH = r_envs[0]["path"]
        _save_env_selection()

    _ENV_CACHE = {
        "pythonEnvironments": sorted_py,
        "jupyterKernels": kernelspecs,
        "rEnvironments": r_envs,
        "jupyterAvailable": len(kernelspecs) > 0 or any(p.get("hasJupyter") for p in sorted_py),
        "rAvailable": len(r_envs) > 0,
    }
    return {
        **_ENV_CACHE,
        "activePythonPath": _ACTIVE_PYTHON_PATH,
        "activeRPath": _ACTIVE_R_PATH,
    }


def select_environment(python_path: str | None = None, r_path: str | None = None) -> dict[str, Any]:
    global _ACTIVE_PYTHON_PATH, _ACTIVE_R_PATH
    if python_path:
        p = Path(python_path)
        if not p.exists():
            raise FileNotFoundError(f"Python interpreter not found: {python_path}")
        _ACTIVE_PYTHON_PATH = str(p.resolve())
    if r_path:
        rp = Path(r_path)
        if not rp.exists():
            raise FileNotFoundError(f"Rscript not found: {r_path}")
        _ACTIVE_R_PATH = str(rp.resolve())
    _save_env_selection()
    return discover_environments(force_refresh=False)


def _capture_inprocess_matplotlib_images() -> list[str]:
    images: list[str] = []
    if plt is None:
        return images
    try:
        for num in list(plt.get_fignums()):
            fig = plt.figure(num)
            buf = io.BytesIO()
            fig.savefig(buf, format="png", dpi=144, bbox_inches="tight")
            images.append("data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))
        plt.close("all")
    except Exception:
        pass
    return images


def _execute_external_python(code: str, python_exe: str) -> dict[str, Any]:
    """Execute Python code in a user-selected external Anaconda/Conda/System interpreter
    while bridging `studio.add_layer(...)` and matplotlib figures back to GIS Studio."""
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="gis_ext_py_") as td:
        td_path = Path(td)
        layers_dir = td_path / "layers"
        plots_dir = td_path / "plots"
        layers_dir.mkdir(parents=True, exist_ok=True)
        plots_dir.mkdir(parents=True, exist_ok=True)
        user_script = td_path / "user_code.py"
        user_script.write_text(code, encoding="utf-8")

        runner_code = f"""
import os, sys, json, glob, traceback
os.environ["MPLBACKEND"] = "Agg"
_LAYERS_DIR = r"{layers_dir}"
_PLOTS_DIR = r"{plots_dir}"
_CLEAR_FLAG = os.path.join(_LAYERS_DIR, "_clear.flag")
_layer_idx = 0

class _ExtStudio:
    def clear_layers(self):
        with open(_CLEAR_FLAG, "w", encoding="utf-8") as f:
            f.write("1")
    def add_layer(self, data, name="Layer", color=None, opacity=0.45, stroke_width=1.8, crs=None, **kwargs):
        global _layer_idx
        _layer_idx += 1
        meta = {{"name": name, "color": color, "opacity": opacity, "stroke_width": stroke_width}}
        out_geo = os.path.join(_LAYERS_DIR, f"{{_layer_idx:03d}}.geojson")
        out_meta = os.path.join(_LAYERS_DIR, f"{{_layer_idx:03d}}.json")
        if hasattr(data, "to_crs") and hasattr(data, "to_file"):
            g = data.to_crs("EPSG:4326") if getattr(data, "crs", None) is not None else data
            g.to_file(out_geo, driver="GeoJSON")
        elif isinstance(data, dict):
            with open(out_geo, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
        else:
            raise TypeError(f"Unsupported layer object in external interpreter: {{type(data)}}")
        with open(out_meta, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False)
        return meta

studio = _ExtStudio()
_ns = {{"__name__": "__gis_studio__", "studio": studio}}
try:
    import numpy as np; _ns["np"] = np
except Exception: pass
try:
    import pandas as pd; _ns["pd"] = pd
except Exception: pass
try:
    import geopandas as gpd; _ns["gpd"] = gpd
except Exception: pass

_ok = True
try:
    with open(r"{user_script}", "r", encoding="utf-8") as _f:
        _src = _f.read()
    exec(compile(_src, "<gis_studio_external>", "exec"), _ns, _ns)
except Exception:
    _ok = False
    traceback.print_exc()

try:
    import matplotlib.pyplot as _plt
    for _i, _num in enumerate(_plt.get_fignums(), 1):
        _fig = _plt.figure(_num)
        _fig.savefig(os.path.join(_PLOTS_DIR, f"plot_{{_i:03d}}.png"), dpi=144, bbox_inches="tight")
    _plt.close("all")
except Exception:
    pass
sys.exit(0 if _ok else 1)
"""
        runner_path = td_path / "runner.py"
        runner_path.write_text(runner_code, encoding="utf-8")

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        res = subprocess.run(
            [python_exe, str(runner_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            cwd=str(PROJECT_DIR),
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        if (layers_dir / "_clear.flag").exists():
            kernel.studio.clear_layers()
        for gj in sorted(layers_dir.glob("*.geojson")):
            meta_file = gj.with_suffix(".json")
            meta = json.loads(meta_file.read_text(encoding="utf-8")) if meta_file.exists() else {}
            try:
                gdf = gpd.read_file(gj)
                kernel.studio.add_layer(
                    gdf,
                    name=meta.get("name") or gj.stem,
                    color=meta.get("color"),
                    opacity=float(meta.get("opacity", 0.45)),
                    stroke_width=float(meta.get("stroke_width", 1.8)),
                )
            except Exception:
                pass

        images: list[str] = []
        for png in sorted(plots_dir.glob("*.png")):
            b64 = base64.b64encode(png.read_bytes()).decode("ascii")
            images.append("data:image/png;base64," + b64)

        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        events = kernel.studio.drain_events()
        ok = res.returncode == 0
        return {
            "ok": ok,
            "stdout": res.stdout or "",
            "stderr": res.stderr or "",
            "error": (res.stderr or "Execution failed") if not ok else None,
            "elapsedMs": elapsed_ms,
            "events": events,
            "images": images,
            "layers": kernel.studio.all_layers(),
            "interpreter": python_exe,
        }


def execute_r_code(code: str, r_path: str | None = None) -> dict[str, Any]:
    """Execute R spatial analysis script with local Rscript.exe, auto-capturing ggplot2/base plots and sf layers."""
    envs = discover_environments(force_refresh=False)
    r_exe = r_path or _ACTIVE_R_PATH or (envs["rEnvironments"][0]["path"] if envs["rEnvironments"] else "")
    if not r_exe or not Path(r_exe).exists():
        raise RuntimeError("No local Rscript.exe installation found. Please install R and refresh environments.")

    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="gis_r_") as td:
        td_path = Path(td)
        layers_dir = td_path / "layers"
        plots_dir = td_path / "plots"
        layers_dir.mkdir(parents=True, exist_ok=True)
        plots_dir.mkdir(parents=True, exist_ok=True)
        layers_dir_r = str(layers_dir).replace("\\", "/")
        plots_dir_r = str(plots_dir).replace("\\", "/")

        user_r_path = td_path / "user_analysis.R"
        user_r_path.write_text(code, encoding="utf-8")
        user_r_str = str(user_r_path).replace("\\", "/")

        preamble = f"""
options(encoding = "UTF-8")
.studio_layer_idx <- 0L
studio_clear_layers <- function() {{
  writeLines("1", "{layers_dir_r}/_clear.flag")
}}
studio_push_layer <- function(obj, name = "R Spatial Layer", color = "#10B981", opacity = 0.5) {{
  .studio_layer_idx <<- .studio_layer_idx + 1L
  idx_str <- sprintf("%03d", .studio_layer_idx)
  geo_path <- paste0("{layers_dir_r}/", idx_str, ".geojson")
  meta_path <- paste0("{layers_dir_r}/", idx_str, ".json")
  if (requireNamespace("sf", quietly = TRUE) && inherits(obj, "sf")) {{
    if (!is.na(sf::st_crs(obj))) obj <- sf::st_transform(obj, 4326)
    sf::st_write(obj, geo_path, driver = "GeoJSON", delete_dsn = TRUE, quiet = TRUE)
  }} else {{
    stop("studio_push_layer() expects an sf object.")
  }}
  meta_txt <- sprintf('{{"name":"%s","color":"%s","opacity":%s}}', gsub('"', '', name), color, opacity)
  writeLines(meta_txt, meta_path, useBytes = TRUE)
  invisible(geo_path)
}}
png(filename = "{plots_dir_r}/plot_%03d.png", width = 1080, height = 660, res = 144, bg = "white")
tryCatch(
  source("{user_r_str}", encoding = "UTF-8", local = globalenv(), echo = FALSE),
  finally = {{
    try(dev.off(), silent = TRUE)
    try({{
      objs <- setdiff(ls(envir = globalenv()), c("studio_clear_layers", "studio_push_layer"))
      ws_lines <- character(0)
      for (nm in objs) {{
        val <- get(nm, envir = globalenv())
        cls <- paste(class(val), collapse = "/")
        dm <- dim(val)
        sz <- if (!is.null(dm)) paste(dm, collapse = "x") else as.character(length(val))
        prev <- tryCatch(paste(capture.output(str(val, max.level = 1, vec.len = 2))[1], collapse = " "), error = function(e) "")
        ws_lines <- c(ws_lines, paste(nm, cls, sz, substr(prev, 1, 100), sep = "\\t"))
      }}
      writeLines(ws_lines, "{layers_dir_r}/_r_workspace.tsv", useBytes = TRUE)
    }}, silent = TRUE)
  }}
)
"""
        script_path = td_path / "runner.R"
        script_path.write_text(preamble, encoding="utf-8")

        env = os.environ.copy()
        res = subprocess.run(
            [r_exe, "--vanilla", str(script_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            cwd=str(PROJECT_DIR),
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        if (layers_dir / "_clear.flag").exists():
            kernel.studio.clear_layers()
        for gj in sorted(layers_dir.glob("*.geojson")):
            meta_file = gj.with_suffix(".json")
            meta = json.loads(meta_file.read_text(encoding="utf-8")) if meta_file.exists() else {}
            try:
                gdf = gpd.read_file(gj)
                kernel.studio.add_layer(
                    gdf,
                    name=meta.get("name") or gj.stem,
                    color=meta.get("color") or "#10B981",
                    opacity=float(meta.get("opacity", 0.5)),
                )
            except Exception:
                pass

        images: list[str] = []
        for png in sorted(plots_dir.glob("*.png")):
            if png.stat().st_size > 1200:
                b64 = base64.b64encode(png.read_bytes()).decode("ascii")
                images.append("data:image/png;base64," + b64)

        workspace_vars: list[dict[str, str]] = []
        ws_file = layers_dir / "_r_workspace.tsv"
        if ws_file.exists():
            for ln in ws_file.read_text(encoding="utf-8", errors="ignore").splitlines():
                parts = ln.split("\t")
                if len(parts) >= 3 and parts[0]:
                    workspace_vars.append(
                        {
                            "name": parts[0],
                            "type": parts[1],
                            "size": parts[2],
                            "preview": parts[3] if len(parts) > 3 else "",
                        }
                    )

        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        events = kernel.studio.drain_events()
        ok = res.returncode == 0
        return {
            "ok": ok,
            "stdout": res.stdout or "",
            "stderr": res.stderr or "",
            "error": (res.stderr or "R execution failed") if not ok else None,
            "elapsedMs": elapsed_ms,
            "events": events,
            "images": images,
            "workspace": workspace_vars,
            "layers": kernel.studio.all_layers(),
            "interpreter": r_exe,
        }


def list_python_variables() -> list[dict[str, str]]:
    skip = {
        "__name__", "__builtins__", "gpd", "pd", "np", "shapely", "pyproj", "rasterio",
        "Point", "LineString", "Polygon", "MultiPoint", "MultiPolygon", "box", "studio", "plt",
    }
    out: list[dict[str, str]] = []
    for k, v in kernel.namespace.items():
        if k.startswith("_") or k in skip or callable(v):
            continue
        tname = type(v).__name__
        if tname == "module":
            continue
        size = ""
        preview = ""
        try:
            if hasattr(v, "shape"):
                size = str(getattr(v, "shape"))
            elif hasattr(v, "__len__"):
                size = f"len={len(v)}"
            if isinstance(v, (gpd.GeoDataFrame, pd.DataFrame)):
                cols = list(v.columns)[:4]
                preview = f"cols: {', '.join(map(str, cols))}"
            elif isinstance(v, np.ndarray):
                preview = f"dtype={v.dtype}, min={np.nanmin(v):.3g}, max={np.nanmax(v):.3g}" if v.size else "empty"
            else:
                preview = repr(v)[:90]
        except Exception:
            preview = tname
        out.append({"name": k, "type": tname, "size": size, "preview": preview})
    return sorted(out, key=lambda x: x["name"])


def get_health() -> dict[str, Any]:
    return {
        "status": "ok",
        "python": sys.version.split()[0],
        "geopandas": getattr(gpd, "__version__", "unknown"),
        "shapely": getattr(shapely, "__version__", "unknown"),
        "pyproj": getattr(pyproj, "__version__", "unknown"),
        "rasterio": getattr(rasterio, "__version__", None) if rasterio else None,
        "layerCount": len(kernel.studio.all_layers()),
        "activePythonPath": _ACTIVE_PYTHON_PATH,
        "activeRPath": _ACTIVE_R_PATH,
    }


def execute_code(code: str, reset: bool = False, python_path: str | None = None) -> dict[str, Any]:
    target_py = str(Path(python_path).resolve()) if python_path and Path(python_path).exists() else _ACTIVE_PYTHON_PATH
    default_py = str(Path(sys.executable).resolve())
    if target_py.lower() != default_py.lower() and Path(target_py).exists():
        if reset:
            kernel.reset()
        return _execute_external_python(code, target_py)

    if reset:
        kernel.reset()
    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    t0 = time.perf_counter()
    ok = True
    error_msg = None

    try:
        kernel.namespace["SCRIPTS_DIR"] = SCRIPTS_DIR
        kernel.gee_map._ensure_ee_proxy()
        kernel.gee_map._gee_touched = False
        kernel.studio._map_view_hint = None
        if plt is not None:
            kernel.namespace.setdefault("plt", plt)
        import ast

        with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
            tree = ast.parse(code, "<gis_studio_script>", "exec")
            if tree.body and isinstance(tree.body[-1], ast.Expr):
                last_expr = tree.body.pop()
                if tree.body:
                    exec(compile(tree, "<gis_studio_script>", "exec"), kernel.namespace, kernel.namespace)
                val = eval(compile(ast.Expression(last_expr.value), "<gis_studio_script>", "eval"), kernel.namespace, kernel.namespace)
                if val is not None:
                    print(repr(val))
            else:
                exec(compile(tree, "<gis_studio_script>", "exec"), kernel.namespace, kernel.namespace)
    except Exception:
        ok = False
        error_msg = traceback.format_exc()

    images = _capture_inprocess_matplotlib_images()
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
    events = kernel.studio.drain_events()
    view_hint = kernel.studio._map_view_hint
    if kernel.gee_map._gee_touched and view_hint is None:
        view_hint = {"geeUsed": True}
    kernel.studio._map_view_hint = None
    return {
        "ok": ok,
        "stdout": stdout_buf.getvalue(),
        "stderr": stderr_buf.getvalue(),
        "error": error_msg,
        "elapsedMs": elapsed_ms,
        "events": events,
        "images": images,
        "layers": kernel.studio.all_layers(),
        "mapViewHint": view_hint,
        "interpreter": default_py,
    }


_LON_KEYS = {"lon", "lng", "long", "longitude", "x", "经度", "东经", "x坐标", "xcoord", "easting","pointx","longitudedeg", "londeg"}
_LAT_KEYS = {"lat", "latitude", "y", "纬度", "北纬", "y坐标", "ycoord", "northing","pointy","latitudedeg", "latdeg"}


def _norm_col_key(col: Any) -> str:
    s = str(col).strip().lower()
    s = s.replace("（", "(").replace("）", ")")
    for token in (" ", "_", "-", "(", ")", "°", "[", "]", "：", ":"):
        s = s.replace(token, "")
    return s


def _read_table_file_any(path: Path) -> pd.DataFrame:
    ext = path.suffix.lower()
    if ext in {".xlsx", ".xls"}:
        df = pd.read_excel(path, sheet_name=0)
    else:
        df = None
        for enc in ("utf-8-sig", "gbk", "gb18030", "utf-8"):
            try:
                df = pd.read_csv(path, encoding=enc)
                break
            except Exception:
                continue
        if df is None:
            df = pd.read_csv(path, sep=None, engine="python")
        if len(df.columns) == 1:
            try:
                df_alt = pd.read_csv(path, sep=None, engine="python")
                if len(df_alt.columns) > 1:
                    df = df_alt
            except Exception:
                pass
    df = df.copy()
    df.columns = [str(c).strip() for c in df.columns]
    df = df.dropna(axis=0, how="all").dropna(axis=1, how="all")
    df = df.replace(r"^\s*$", np.nan, regex=True).reset_index(drop=True)
    for col in list(df.columns):
        if df[col].dtype == object or str(df[col].dtype) == "string":
            raw_nonnull = int(df[col].notna().sum())
            converted = pd.to_numeric(df[col], errors="coerce")
            if raw_nonnull > 0 and int(converted.notna().sum()) >= max(1, int(raw_nonnull * 0.9)):
                df[col] = converted
    return df


def _detect_coord_columns(df: pd.DataFrame) -> tuple[str | None, str | None]:
    lon_col = lat_col = None
    for c in df.columns:
        key = _norm_col_key(c)
        if lon_col is None and key in _LON_KEYS:
            lon_col = c
        if lat_col is None and key in _LAT_KEYS:
            lat_col = c
    return lon_col, lat_col


def load_spatial_file(path_str: str, name: str | None = None, sub_layer: str | None = None, source_crs: str | None = None) -> dict[str, Any]:
    p = Path(path_str)
    if not p.exists():
        raise FileNotFoundError(f"File not found: {path_str}")
    t0 = time.perf_counter()
    ext = p.suffix.lower()
    layer_name = name or (f"{p.stem}:{sub_layer}" if sub_layer else p.stem)
    original_name = layer_name
    n = 1
    while layer_name in kernel.studio._layers:
        n += 1
        layer_name = f"{original_name}_{n}"
    var_name = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in layer_name)
    if var_name and var_name[0].isdigit():
        var_name = f"lyr_{var_name}"

    if ext in {".tif", ".tiff", ".img"}:
        original=p
        if source_crs:
            p=define_raster(p,source_crs,UPLOADS_DIR)
        layer = kernel.studio.add_raster(p, name=layer_name, cmap="RdYlGn")
        if original!=p:
            layer["spatialReference"]["origin"]="defined"
        if var_name:
            kernel.namespace[var_name] = str(p)
        kernel.studio.drain_events()
        return {
            "ok": True,
            "layer": layer,
            "layers": kernel.studio.all_layers(),
            "variableName": var_name,
            "elapsedMs": round((time.perf_counter() - t0) * 1000, 1),
        }

    if ext == ".zip":
        extract_dir = UPLOADS_DIR / f"shp_{uuid.uuid4().hex[:8]}"
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(p, "r") as zf:
            zf.extractall(extract_dir)
        shps = list(extract_dir.rglob("*.shp"))
        if not shps:
            raise ValueError("ZIP archive does not contain a .shp shapefile.")
        gdf = gpd.read_file(shps[0])
    elif ext in {".kmz"}:
        extract_dir = UPLOADS_DIR / f"kmz_{uuid.uuid4().hex[:8]}"
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(p, "r") as zf:
            zf.extractall(extract_dir)
        kmls = list(extract_dir.rglob("*.kml"))
        if not kmls:
            raise ValueError("KMZ archive does not contain a .kml file.")
        gdf = gpd.read_file(kmls[0])
    elif ext in {".csv", ".xlsx", ".xls"}:
        df = _read_table_file_any(p)
        if len(df) == 0:
            raise ValueError("表格文件为空或无法读取到有效数据行。")
        lon_col, lat_col = _detect_coord_columns(df)
        if lon_col and lat_col and source_crs!='table':
            use = df.copy()
            use[lon_col] = pd.to_numeric(use[lon_col], errors="coerce")
            use[lat_col] = pd.to_numeric(use[lat_col], errors="coerce")
            use = use.dropna(subset=[lon_col, lat_col]).reset_index(drop=True)
            if len(use) == 0:
                raise ValueError(f"坐标列 {lon_col}/{lat_col} 没有可用的数值。")
            if not np.isfinite(use[[lon_col,lat_col]].values).all():
                raise ValueError("坐标列有无效数值，请检查原始数据。")
            crs_txt, provenance = table_crs(use,source_crs,lon_col,lat_col)
            if crs_txt.is_geographic and (float(use[lon_col].abs().max()) > 180 or float(use[lat_col].abs().max()) > 90):
                raise ValueError("坐标超出经纬度范围，请选择真实的源坐标系（例如 EPSG 编号）后重试。")
            gdf = gpd.GeoDataFrame(use, geometry=gpd.points_from_xy(use[lon_col], use[lat_col]), crs=crs_txt)
        else:
            layer = kernel.studio.add_table_layer(df, name=layer_name)
            if var_name:
                kernel.namespace[var_name] = df
            kernel.studio.drain_events()
            return {
                "ok": True,
                "layer": layer,
                "layers": kernel.studio.all_layers(),
                "variableName": var_name,
                "elapsedMs": round((time.perf_counter() - t0) * 1000, 1),
                "dataKind": "table",
                "message": "已作为纯属性数据表导入，可直接用于数据分析建模（空间交叉验证会自动跳过）。",
            }
    elif sub_layer:
        gdf = gpd.read_file(p, layer=sub_layer)
    else:
        gdf = gpd.read_file(p)

    if ext not in {".csv",".xlsx",".xls"}:
        provenance="dataset"
        if source_crs:
            source=spatial_crs(source_crs)
            if gdf.crs is None:
                gdf=gdf.set_crs(source)
                provenance="defined"
            elif not source.equals(spatial_crs(gdf.crs), ignore_axis_order=True):
                raise ValueError("提供的源坐标系与文件已有定义不一致，请先核对投影。")
    layer = kernel.studio.add_layer(gdf, name=layer_name)
    layer["spatialReference"]["origin"]=provenance
    if var_name:
        kernel.namespace[var_name] = gdf
    kernel.studio.drain_events()
    return {
        "ok": True,
        "layer": layer,
        "layers": kernel.studio.all_layers(),
        "variableName": var_name,
        "elapsedMs": round((time.perf_counter() - t0) * 1000, 1),
    }


def _list_container_layers(path: Path) -> list[str]:
    try:
        import pyogrio
        info = pyogrio.list_layers(str(path))
        return [str(row[0]) for row in info]
    except Exception:
        pass
    try:
        import fiona
        return [str(x) for x in fiona.listlayers(str(path))]
    except Exception:
        return []


def scan_workspace_catalog(root_override: str | None = None) -> dict[str, Any]:
    """Scan active workspace directory recursively for GIS spatial datasets (ArcCatalog style)."""
    root = Path(root_override).resolve() if root_override and Path(root_override).is_dir() else SCRIPTS_DIR.resolve()
    skip_dirs = {"node_modules", ".git", "__pycache__", "dist", "build", "agent-runtime", ".venv", "venv", "data_uploads"}
    vector_exts = {".shp", ".geojson", ".gpkg", ".kml", ".zip"}
    raster_exts = {".tif", ".tiff", ".img"}
    table_exts = {".csv", ".xlsx", ".xls"}
    total_count = 0

    def walk_dir(folder: Path, depth: int) -> list[dict[str, Any]]:
        nonlocal total_count
        if depth > 4:
            return []
        nodes: list[dict[str, Any]] = []
        try:
            entries = sorted(folder.iterdir(), key=lambda x: (0 if x.is_dir() else 1, x.name.lower()))
        except Exception:
            return []
        for ent in entries:
            if ent.name.startswith("."):
                continue
            if ent.is_dir():
                if ent.name in skip_dirs:
                    continue
                if ent.suffix.lower() == ".gdb":
                    sub_layers = _list_container_layers(ent)
                    children = [
                        {
                            "name": lyr,
                            "path": str(ent),
                            "subLayer": lyr,
                            "kind": "vector",
                            "ext": ".gdb",
                            "size": 0,
                        }
                        for lyr in sub_layers
                    ]
                    total_count += max(1, len(children))
                    nodes.append(
                        {
                            "name": ent.name,
                            "path": str(ent),
                            "kind": "gdb",
                            "ext": ".gdb",
                            "size": 0,
                            "children": children,
                        }
                    )
                    continue
                sub_nodes = walk_dir(ent, depth + 1)
                if sub_nodes:
                    nodes.append(
                        {
                            "name": ent.name,
                            "path": str(ent),
                            "kind": "folder",
                            "ext": "",
                            "size": 0,
                            "children": sub_nodes,
                        }
                    )
                continue

            ext = ent.suffix.lower()
            kind = None
            if ext in vector_exts:
                kind = "vector"
            elif ext in raster_exts:
                kind = "raster"
            elif ext in table_exts:
                kind = "table"
            if not kind:
                continue
            total_count += 1
            item: dict[str, Any] = {
                "name": ent.name,
                "path": str(ent),
                "kind": kind,
                "ext": ext,
                "size": ent.stat().st_size,
            }
            if ext == ".gpkg":
                sub_layers = _list_container_layers(ent)
                if len(sub_layers) > 1:
                    item["children"] = [
                        {
                            "name": lyr,
                            "path": str(ent),
                            "subLayer": lyr,
                            "kind": "vector",
                            "ext": ".gpkg",
                            "size": 0,
                        }
                        for lyr in sub_layers
                    ]
            nodes.append(item)
        return nodes

    tree = walk_dir(root, 0)
    return {
        "root": str(root),
        "name": root.name or str(root),
        "totalDatasets": total_count,
        "tree": tree,
    }


def upload_spatial_payload(filename: str, content_b64: str, source_crs: str | None = None) -> dict[str, Any]:
    safe_name = Path(filename).name
    if not safe_name:
        raise ValueError("Invalid filename")
    raw = base64.b64decode(content_b64)
    target = UPLOADS_DIR / f"{uuid.uuid4().hex[:6]}_{safe_name}"
    target.write_bytes(raw)
    try:
        return load_spatial_file(str(target), name=Path(safe_name).stem, source_crs=source_crs)
    except Exception:
        target.unlink(missing_ok=True)
        raise


def export_vector_layer(layer_id: str, fmt: str = "geojson") -> dict[str, Any]:
    name, gdf = kernel.studio.get_gdf_by_id(layer_id)
    safe = "".join(ch if ch.isalnum() or ch in {"_", "-"} else "_" for ch in name) or "layer"
    fmt = fmt.lower()
    if fmt == "geojson":
        out_gdf = gdf.to_crs("EPSG:4326") if gdf.crs is not None else gdf
        txt = out_gdf.to_json()
        return {
            "filename": f"{safe}.geojson",
            "mime": "application/geo+json",
            "contentBase64": base64.b64encode(txt.encode("utf-8")).decode("ascii"),
        }
    if fmt == "gpkg":
        with tempfile.TemporaryDirectory() as td:
            out_path = Path(td) / f"{safe}.gpkg"
            gdf.to_file(out_path, driver="GPKG")
            raw = out_path.read_bytes()
        return {
            "filename": f"{safe}.gpkg",
            "mime": "application/geopackage+sqlite3",
            "contentBase64": base64.b64encode(raw).decode("ascii"),
        }
    raise ValueError(f"Unsupported export format: {fmt}")


def _script_kind(name: str) -> str:
    low = name.lower()
    if low.endswith(".ipynb"):
        return "notebook"
    if low.endswith(".r"):
        return "r"
    return "python"


_ALLOWED_CODE_EXTS = {
    ".py", ".ipynb", ".r", ".md", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
    ".json", ".yaml", ".yml", ".toml", ".sql", ".css", ".scss", ".less", ".html", ".htm", ".vue",
    ".c", ".cpp", ".cc", ".h", ".hpp", ".java", ".go", ".rs",
    ".sh", ".bash", ".ps1", ".bat", ".cmd", ".xml", ".txt", ".cfg", ".ini",
    ".xlsx", ".xls", ".pdf", ".docx", ".pptx",
}


def _coder_kind(rel_posix: str) -> str | None:
    low = rel_posix.lower()
    if low.startswith(".trae/"):
        return "trae"
    if low.startswith(".qoder/"):
        return "qoder"
    if low == "agents.md" or low.endswith("/agents.md") or low.startswith(".codex/"):
        return "codex"
    if low == "claude.md" or low.endswith("/claude.md") or low.startswith(".claude/"):
        return "claude"
    if low.startswith(".agents/"):
        return "antigravity"
    return None


def _file_kind_ext(rel_posix: str) -> str:
    low = rel_posix.lower()
    if low.endswith(".ipynb"):
        return "notebook"
    if low.endswith(".r"):
        return "r"
    if low.endswith(".py"):
        return "python"
    if low.endswith(".md"):
        return "markdown"
    if low.endswith((".ts", ".tsx")):
        return "typescript"
    if low.endswith((".js", ".jsx")):
        return "javascript"
    if low.endswith(".json"):
        return "json"
    if low.endswith((".yaml", ".yml")):
        return "yaml"
    if low.endswith(".sql"):
        return "sql"
    if low.endswith(".css"):
        return "css"
    if low.endswith(".html") or low.endswith(".htm") or low.endswith(".vue"):
        return "html"
    if low.endswith((".c", ".cpp", ".cc", ".h", ".hpp")):
        return "cpp"
    if low.endswith(".java"):
        return "java"
    if low.endswith(".go"):
        return "go"
    if low.endswith(".rs"):
        return "rust"
    if low.endswith((".sh", ".bash", ".ps1", ".bat", ".cmd")):
        return "shell"
    if low.endswith((".xlsx", ".xls")):
        return "excel"
    if low.endswith(".pdf"):
        return "pdf"
    if low.endswith(".docx"):
        return "word"
    if low.endswith(".pptx"):
        return "ppt"
    return "plaintext"


def _resolve_workspace_relpath(raw_name: str) -> tuple[str, Path]:
    rel = str(raw_name or "").strip().replace("\\", "/").lstrip("/")
    parts = [p for p in rel.split("/") if p and p != "."]
    if not parts or any(p == ".." or ":" in p or p.rstrip(" .") != p for p in parts) or parts[0].lower() == ".gis_studio_backups":
        raise ValueError(f"非法文件路径：{raw_name}")
    rel_posix = "/".join(parts)
    root = SCRIPTS_DIR.resolve()
    target = (root / Path(*parts)).resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise ValueError(f"路径超出工作区根目录：{raw_name}") from exc
    return rel_posix, target


def _build_template_content(rel_posix: str, template_id: str | None = None) -> str:
    low = rel_posix.lower()
    if low.endswith(".ipynb"):
        return json.dumps(
            {
                "nbformat": 4,
                "nbformat_minor": 5,
                "metadata": {
                    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                    "language_info": {"name": "python"},
                },
                "cells": [
                    {
                        "cell_type": "code",
                        "id": "code_1",
                        "execution_count": None,
                        "metadata": {},
                        "outputs": [],
                        "source": [],
                    }
                ],
            },
            ensure_ascii=False,
            indent=2,
        )
    # All newly created code / text / rule files start completely blank (VS Code behavior)
    return ""


def list_scripts_disk() -> list[dict[str, Any]]:
    SCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
    root = SCRIPTS_DIR.resolve()
    out: list[dict[str, Any]] = []
    skip_dirs = {"node_modules", ".git", "__pycache__", ".ipynb_checkpoints", "sample_data", "results_vault", "dist", "build", ".venv", "venv"}
    for cur_dir, dirnames, filenames in os.walk(root):
        cur_p = Path(cur_dir)
        rel_dir = cur_p.relative_to(root)
        # Keep hidden AI coder dirs (.trae, .qoder, .claude, .codex, .agents), skip other hidden/heavy dirs
        kept = []
        for d in sorted(dirnames):
            dl = d.lower()
            if dl in skip_dirs:
                continue
            if d.startswith(".") and dl not in {".trae", ".qoder", ".claude", ".codex", ".agents"}:
                continue
            if len(rel_dir.parts) >= 3:
                continue
            kept.append(d)
        dirnames[:] = kept
        for fn in sorted(filenames):
            fp = cur_p / fn
            if not fp.is_file():
                continue
            if fp.suffix.lower() not in _ALLOWED_CODE_EXTS:
                continue
            rel_posix = fp.relative_to(root).as_posix()
            ck = _coder_kind(rel_posix)
            out.append({
                "name": rel_posix,
                "path": str(fp),
                "size": fp.stat().st_size,
                "kind": _file_kind_ext(rel_posix),
                "coderKind": ck,
            })
    out.sort(key=lambda item: (0 if item.get("coderKind") else 1, item["name"].lower()))
    return out


def read_script_disk(name: str) -> str:
    rel_posix, target = _resolve_workspace_relpath(name)
    if not target.exists():
        raise FileNotFoundError(f"File not found: {rel_posix}")
    return target.read_text(encoding="utf-8", errors="replace")


MAX_WORKSPACE_BINARY_MB = 120
_BACKUP_ROOT_NAME = ".gis_studio_backups"


def _workspace_backup_file(rel_posix: str, target: Path) -> bool:
    if not target.exists():
        return False
    import hashlib
    root = SCRIPTS_DIR.resolve()
    folder = root / _BACKUP_ROOT_NAME / (hashlib.sha256(rel_posix.encode()).hexdigest()[:16] + "-" + target.name[:64])
    folder.resolve().relative_to(root)
    folder.mkdir(parents=True, exist_ok=True)
    backup = folder / f"{time.time_ns()}-{uuid.uuid4().hex[:6]}{target.suffix}"
    try:
        shutil.copy2(target, backup)
        if backup.stat().st_size != target.stat().st_size:
            raise IOError("备份不完整")
    except Exception as exc:
        backup.unlink(missing_ok=True)
        raise IOError(f"备份失败，已保留原文件。{exc}") from exc
    for old in sorted(folder.glob("*-*"), key=lambda x: x.name)[:-10]:
        if old.stem.split("-")[0].isdigit() and old.is_file():
            try:
                old.unlink()
            except OSError:
                pass
    return True


def _revision(target: Path) -> str:
    if not target.exists():
        return "missing"
    st = target.stat()
    return f"{st.st_mtime_ns}-{st.st_size}-{st.st_ino}"


def _save_file(rel: str, target: Path, raw: bytes, expected: str | None = None) -> dict:
    with _workspace_lock:
        if expected and expected != _revision(target):
            raise ValueError("文件已在其他窗口修改，请保留当前内容并重新打开或另存。")
        backed = _workspace_backup_file(rel, target)
        _atomic_write(target, raw)
        return {"ok": True, "name": rel, "size": len(raw), "backedUp": backed, "revision": _revision(target)}


def read_workspace_binary(name: str) -> dict[str, Any]:
    rel_posix, target = _resolve_workspace_relpath(name)
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"File not found: {rel_posix}")
    size_mb = target.stat().st_size / (1024 * 1024)
    if size_mb > MAX_WORKSPACE_BINARY_MB:
        raise ValueError(f"文件过大（{size_mb:.1f} MB），超过当前编辑器上限 {MAX_WORKSPACE_BINARY_MB} MB。")
    raw = target.read_bytes()
    return {
        "revision": _revision(target),
        "ok": True,
        "name": rel_posix,
        "path": str(target),
        "size": len(raw),
        "contentBase64": base64.b64encode(raw).decode("ascii"),
    }


def save_workspace_binary(name: str, content_b64: str, expected: str | None = None) -> dict[str, Any]:
    rel_posix, target = _resolve_workspace_relpath(name)
    raw = base64.b64decode(content_b64 or "", validate=True)
    if not raw:
        raise ValueError("拒绝用空文件覆盖文档")
    size_mb = len(raw) / (1024 * 1024)
    if size_mb > MAX_WORKSPACE_BINARY_MB:
        raise ValueError(f"文件过大（{size_mb:.1f} MB），超过保存上限 {MAX_WORKSPACE_BINARY_MB} MB。")
    return _save_file(rel_posix, target, raw, expected)


def save_script_disk(name: str, content: str, expected: str | None = None) -> dict[str, Any]:
    rel, target = _resolve_workspace_relpath(name)
    return {**_save_file(rel, target, content.encode(), expected), "kind": _file_kind_ext(rel), "coderKind": _coder_kind(rel)}


def create_script_disk(name: str, content: str | None = None, template_id: str | None = None) -> dict[str, Any]:
    raw = str(name or "").strip() or f"analysis_{int(time.time()) % 10000}.py"
    if "." not in Path(raw.replace("\\", "/")).name:
        raw += ".py"
    rel_posix, target = _resolve_workspace_relpath(raw)
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        text = content if (content is not None and str(content) != "") else _build_template_content(rel_posix, template_id)
        _atomic_write(target, text.encode())
    return {
        "ok": True,
        "name": rel_posix,
        "content": target.read_text(encoding="utf-8", errors="replace"),
        "kind": _file_kind_ext(rel_posix),
        "coderKind": _coder_kind(rel_posix),
    }


def delete_script_disk(name: str) -> dict[str, Any]:
    rel_posix, target = _resolve_workspace_relpath(name)
    if target.exists() and target.is_file():
        _workspace_backup_file(rel_posix, target)
        target.unlink()
    return {"ok": True, "name": rel_posix}


def open_in_external_editor(editor: str = "auto", rel_file: str | None = None) -> dict[str, Any]:
    """Open current workspace (and optional file) in locally installed Trae, Qoder, or VS Code."""
    local_app = Path(os.environ.get("LOCALAPPDATA", ""))
    prog_files = Path(os.environ.get("ProgramFiles", "C:/Program Files"))
    candidates: dict[str, list[str]] = {
        "trae": [
            shutil.which("trae") or "",
            str(local_app / "Programs" / "Trae" / "Trae.exe"),
            str(local_app / "Programs" / "Trae CN" / "Trae CN.exe"),
            str(prog_files / "Trae" / "Trae.exe"),
        ],
        "qoder": [
            shutil.which("qoder") or "",
            str(local_app / "Programs" / "Qoder" / "Qoder.exe"),
            str(prog_files / "Qoder" / "Qoder.exe"),
        ],
        "code": [
            shutil.which("code") or "",
            str(local_app / "Programs" / "Microsoft VS Code" / "Code.exe"),
            str(prog_files / "Microsoft VS Code" / "Code.exe"),
        ],
    }
    req = str(editor or "auto").lower().strip()
    order = [req] if req in candidates else ["trae", "qoder", "code"]
    exe_path = ""
    chosen = ""
    for ed in order:
        for c in candidates[ed]:
            if c and Path(c).exists():
                exe_path = c
                chosen = ed
                break
        if exe_path:
            break
    if not exe_path:
        return {"ok": False, "message": f"未在本机探测到 {req.upper()} 安装路径，请确认已安装 Trae / Qoder / VS Code。"}

    args = [exe_path, str(SCRIPTS_DIR.resolve())]
    if rel_file:
        try:
            _, target = _resolve_workspace_relpath(rel_file)
            if target.exists():
                args.append(str(target))
        except Exception:
            pass
    try:
        subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "editor": chosen, "path": exe_path, "message": f"已在 {chosen.upper()} 中打开工作区"}
    except Exception as exc:
        return {"ok": False, "message": f"启动 {chosen.upper()} 失败：{exc}"}


def proxy_ai_chat(body: dict[str, Any]) -> dict[str, Any]:
    base_url = str(body.get("baseUrl", "")).strip().rstrip("/")
    api_key = str(body.get("apiKey", "")).strip()
    model = str(body.get("model", "")).strip() or "gpt-4o-mini"
    messages = body.get("messages", [])
    if not base_url:
        raise ValueError("Missing AI API Base URL (e.g. https://api.openai.com/v1 or http://127.0.0.1:11434/v1)")

    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    req_body = json.dumps(
        {
            "model": model,
            "messages": messages,
            "temperature": 0.2,
        }
    ).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(endpoint, data=req_body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"]
        return {"ok": True, "content": content, "model": data.get("model", model)}
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:400]
        raise RuntimeError(f"AI API HTTP {e.code}: {detail}") from e
    except Exception as e:
        raise RuntimeError(f"AI request failed: {e}") from e


def _allowed_cors_origin(origin: str) -> str:
    if not origin:
        return ""
    low = origin.strip().lower()
    if low in {"http://wails.localhost", "https://wails.localhost", "wails://wails"}:
        return origin
    if low in {"http://localhost:5280", "http://127.0.0.1:5280"}:
        return origin
    return ""


class EngineHandler(BaseHTTPRequestHandler):
    def _send_json(self, code: int, payload: Any) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        origin = self.headers.get("Origin", "")
        allow = _allowed_cors_origin(origin)
        if allow:
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-GIS-Token, X-GIS-Workspace")
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _check_token(self, path: str) -> bool:
        origin = self.headers.get("Origin")
        if origin and not _allowed_cors_origin(origin):
            # Avoid a Windows connection reset from closing on a small unread POST body.
            if self.command == "POST":
                length = self.headers.get("Content-Length", "0")
                if length.isdigit() and len(length) <= 5 and int(length) <= 65536:
                    self.connection.settimeout(1)
                    try:
                        self.rfile.read(int(length))
                    except OSError:
                        pass
            self._send_json(403, {"error": "不允许此来源访问本机工作台。"})
            return False
        if not ENGINE_TOKEN:
            return True
        got = self.headers.get("X-GIS-Token", "")
        if got == ENGINE_TOKEN:
            return True
        self._send_json(401, {"error": "Unauthorized local engine request (missing or invalid token)."})
        return False

    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and not _allowed_cors_origin(origin):
            self._send_json(403, {"error": "Origin not allowed"})
            return
        self._send_json(200, {"ok": True})

    def do_DELETE(self) -> None:
        try:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_token(path):
                return
            if path.startswith("/toolbox/custom/"):
                from toolbox_registry import delete_custom_tool
                tid = unquote(path[len("/toolbox/custom/"):]).strip("/")
                self._send_json(200, delete_custom_tool(tid))
            elif path.startswith("/remote/ssh/hosts/"):
                from remote_explorer import delete_ssh_host
                alias = unquote(path[len("/remote/ssh/hosts/"):]).strip("/")
                self._send_json(200, delete_ssh_host(alias))
            else:
                self._send_json(404, {"error": "Not found"})
        except KeyError as exc:
            self._send_json(404, {"error": str(exc)})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def do_GET(self) -> None:
        try:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_token(path):
                return
            qs = parse_qs(parsed.query)
            if path == "/session":
                self._send_json(200, {"ok": True})
            elif path == "/health":
                self._send_json(200, get_health())
            elif path == "/project":
                with _workspace_lock:
                    self._send_json(200, {"layers":kernel.studio.all_layers(),"ui":project_state,"warnings":project_warnings,"workspace":str(SCRIPTS_DIR), **project_metadata()})
            elif path == "/jobs/status":
                self._send_json(200, jobs.info(qs.get("id",[""])[0]))
            elif path == "/environments":
                force = qs.get("refresh", ["0"])[0] in {"1", "true", "yes"}
                self._send_json(200, discover_environments(force_refresh=force))
            elif path == "/variables":
                self._send_json(200, {"variables": list_python_variables()})
            elif path == "/workspace":
                self._send_json(200, get_workspace_info())
            elif path == "/catalog":
                self._send_json(200, scan_workspace_catalog(qs.get("root", [None])[0]))
            elif path == "/layers":
                self._send_json(200, {"layers": kernel.studio.all_layers()})
            elif path.startswith("/layers/") and path.endswith("/quick-stats"):
                from toolbox_registry import compute_layer_quick_stats
                lid = unquote(path[len("/layers/") : -len("/quick-stats")]).strip("/")
                fld = qs.get("field", [None])[0]
                y_fld = qs.get("yField", [None])[0]
                bnd = int(qs.get("band", ["1"])[0] or "1")
                bns = int(qs.get("bins", ["16"])[0] or "16")
                self._send_json(200, compute_layer_quick_stats(kernel.studio, lid, field=fld, y_field=y_fld, band=bnd, bins=bns))
            elif path.startswith("/layers/") and path.endswith("/mh-analytics"):
                from mh_analytics.adapter import build_layer_mh_spec
                lid = unquote(path[len("/layers/") : -len("/mh-analytics")]).strip("/")
                mode = qs.get("mode", ["auto"])[0] or "auto"
                fld = qs.get("field", [None])[0]
                y_fld = qs.get("yField", [None])[0]
                g_fld = qs.get("groupField", [None])[0]
                flds_raw = qs.get("fields", [""])[0]
                flds = [x.strip() for x in flds_raw.split(",") if x.strip()] if flds_raw else None
                bnd = int(qs.get("band", ["1"])[0] or "1")
                bns = int(qs.get("bins", ["24"])[0] or "24")
                dk = qs.get("dataKind", ["auto"])[0] or "auto"
                wh = qs.get("where", [""])[0] or ""
                self._send_json(
                    200,
                    build_layer_mh_spec(
                        kernel.studio,
                        lid,
                        mode=mode,
                        field=fld,
                        y_field=y_fld,
                        group_field=g_fld,
                        fields=flds,
                        band=bnd,
                        bins=bns,
                        data_kind=dk,
                        where=wh,
                    ),
                )
            elif path == "/toolbox/catalog":
                from toolbox_registry import list_toolbox_catalog
                self._send_json(200, list_toolbox_catalog())
            elif path == "/crs/catalog":
                # ArcGIS Pro 原生坐标系目录（离线条目：WKID/名称/路径/类型/投影/单位）
                from crs_catalog import catalog_payload
                self._send_json(200, catalog_payload())
            elif path == "/crs/resolve":
                from crs_catalog import arcgis_ref_to_label, resolve_crs_value
                raw_val = qs.get("value", [""])[0]
                resolved = resolve_crs_value(raw_val)
                self._send_json(200, {
                    "ok": True,
                    "input": raw_val,
                    "label": arcgis_ref_to_label(raw_val),
                    "resolved": str(resolved),
                })
            elif path == "/cartography/shares":
                from carto_stats import class_shares
                self._send_json(200, class_shares(kernel.studio, qs.get("layer", [""])[0],
                                                 qs.get("field", [""])[0], int(qs.get("band", [1])[0])))
            elif path == "/analytics/models":
                from analytics_hub import list_analytics_models
                self._send_json(200, list_analytics_models())
            elif path == "/remote/ssh/hosts":
                from remote_explorer import list_ssh_hosts
                self._send_json(200, list_ssh_hosts())
            elif path == "/remote/ssh/config-raw":
                from remote_explorer import read_ssh_config_raw
                self._send_json(200, read_ssh_config_raw())
            elif path == "/remote/wsl/distros":
                from remote_explorer import list_wsl_distros
                self._send_json(200, list_wsl_distros())
            elif path == "/gee/status":
                from geoai_rs_ext import get_gee_status
                self._send_json(200, get_gee_status())
            elif path.startswith("/tiles/baidu/"):
                parts = path.strip("/").split("/")
                if len(parts) == 6:
                    _, _, style_b, z_s, x_s, y_s = parts
                    from geoai_rs_ext import fetch_baidu_tile_for_xyz
                    raw_tile, mime = fetch_baidu_tile_for_xyz(style_b, int(z_s), int(x_s), int(y_s.split(".")[0]))
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(raw_tile)))
                    self.send_header("Access-Control-Allow-Origin", _allowed_cors_origin(self.headers.get("Origin", "")))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(raw_tile)
                    return
                self._send_json(400, {"error": "Invalid Baidu tile URL"})
            elif path == "/vault/items":
                from results_vault import list_vault_items
                cat = qs.get("category", [""])[0]
                q = qs.get("q", [""])[0]
                self._send_json(200, {"ok": True, "items": list_vault_items(SCRIPTS_DIR, cat, q)})
            elif path == "/vault/item":
                from results_vault import get_vault_item_detail
                iid = qs.get("id", [""])[0]
                self._send_json(200, {"ok": True, "item": get_vault_item_detail(SCRIPTS_DIR, iid)})
            elif path == "/scripts":
                self._send_json(200, {"scripts": list_scripts_disk()})
            elif path == "/jupyter/kernels":
                self._send_json(200, jupyter_mgr.status())
            elif path == "/jupyter/kernel/variables":
                self._send_json(200, {"ok": True, "variables": jupyter_mgr.inspect_variables()})
            elif path.startswith("/scripts/"):
                name = unquote(path[len("/scripts/"):])
                self._send_json(200, {"name": name, "content": read_script_disk(name), "revision": _revision(_resolve_workspace_relpath(name)[1])})
            else:
                self._send_json(404, {"error": "Not found"})
        except FileNotFoundError as exc:
            self._send_json(404, {"error": str(exc)})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_POST(self) -> None:
        post_path = urlparse(self.path).path
        if not self._check_token(post_path):
            return
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        try:
            if not isinstance(body, dict):
                raise ValueError("请求应为对象")
            # Notebook callbacks must be able to enter the engine while their cell runs.
            mutation = self.path.startswith(("/layers/", "/analysis/", "/rs/", "/vault/")) or self.path in {
                "/workspace", "/execute", "/execute-r", "/reset", "/load-file", "/upload-layer",
                "/toolbox/run", "/analytics/models/run", "/workflow/run", "/project/restore-reset",
                "/notebook/execute-cell", "/gee/publish", "/gee/run", "/gee/export-geotiff",
                "/gee/sync-roi", "/gee/update-vis", "/samples/export", "/datahub/fetch"}
            scoped = mutation or self.path.startswith(("/scripts/", "/workspace/file/", "/project/")) or self.path in {
                "/map/projection", "/jobs/start", "/export-layer", "/export/office", "/accuracy/repro-bundle"}
            if scoped or self.path == "/jupyter/kernel/execute":
                with _workspace_lock:
                    for root in (body.get("workspace"), unquote(self.headers.get("X-GIS-Workspace", ""))):
                        if root and Path(root).resolve() != SCRIPTS_DIR.resolve():
                            return self._send_json(409, {"error":"工作区已切换，已阻止跨项目读写。请刷新页面。"})
                    if jobs.busy() and (mutation or self.path in {"/project/save", "/jupyter/kernel/execute"}):
                        return self._send_json(409, {"error":"当前工程有任务运行中，请先取消或等待完成。"})
                    if self.path in {"/jobs/start","/workspace","/reset","/project/restore-reset"} and _cell_running.is_set():
                        return self._send_json(409, {"error":"请先结束当前 Notebook 单元。"})
                    if self.path != "/jupyter/kernel/execute":
                        return self._dispatch(body)
                    if _cell_running.is_set():
                        return self._send_json(409, {"error":"当前有单元正在执行。"})
                    _cell_running.set()
                try:
                    return self._dispatch(body)
                finally:
                    _cell_running.clear()
            return self._dispatch(body)
        except FileNotFoundError as exc:
            self._send_json(404, {"error": str(exc)})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def _dispatch(self, body: dict) -> None:
        try:
            if self.path == "/jobs/cancel":
                self._send_json(200,jobs.cancel(body.get("id")))
            elif self.path == "/jobs/start":
                with _workspace_lock:
                    self._send_json(200,jobs.start(kernel,SCRIPTS_DIR,body.get("kind"),body.get("payload")))
            elif self.path == "/project/save":
                if not body.get("revision") or not body.get("workspace"):
                    return self._send_json(409, {"error":"工程版本信息缺失，请重新打开工作台。"})
                self._send_json(200,save_project(body))
            elif self.path == "/execute":
                self._send_json(
                    200,
                    execute_code(
                        str(body.get("code", "")),
                        bool(body.get("reset", False)),
                        body.get("pythonPath"),
                    ),
                )
            elif self.path == "/execute-r":
                self._send_json(200, execute_r_code(str(body.get("code", "")), body.get("rPath")))
            elif self.path == "/jupyter/kernel/start":
                jupyter_mgr.workspace_dir = SCRIPTS_DIR
                self._send_json(
                    200,
                    jupyter_mgr.start_kernel(
                        kernel_name=body.get("kernelName"),
                        python_path=body.get("pythonPath"),
                    ),
                )
            elif self.path == "/jupyter/kernel/execute":
                jupyter_mgr.workspace_dir = SCRIPTS_DIR
                _LAST_JUPYTER_MAP_HINT.clear()
                res = jupyter_mgr.execute_cell(
                    code=str(body.get("code", "")),
                    kernel_name=body.get("kernelName"),
                    python_path=body.get("pythonPath"),
                )
                res["layers"] = kernel.studio.all_layers()
                if _LAST_JUPYTER_MAP_HINT:
                    res["mapViewHint"] = dict(_LAST_JUPYTER_MAP_HINT)
                self._send_json(200, res)
            elif self.path == "/jupyter/kernel/interrupt":
                self._send_json(200, jupyter_mgr.interrupt())
            elif self.path == "/jupyter/kernel/restart":
                self._send_json(200, jupyter_mgr.restart())
            elif self.path == "/jupyter/kernel/shutdown":
                self._send_json(200, jupyter_mgr.shutdown())
            elif self.path == "/gee/map-hint":
                for k in ("center", "zoom", "bounds", "basemap", "geeUsed"):
                    if k in body and body[k] is not None:
                        _LAST_JUPYTER_MAP_HINT[k] = body[k]
                self._send_json(200, {"ok": True})
            elif self.path == "/notebook/execute-cell":
                lang = str(body.get("language", "python")).lower()
                if lang == "r":
                    self._send_json(200, execute_r_code(str(body.get("code", "")), body.get("rPath")))
                else:
                    self._send_json(
                        200,
                        execute_code(
                            str(body.get("code", "")),
                            bool(body.get("reset", False)),
                            body.get("pythonPath"),
                        ),
                    )
            elif self.path == "/environments/select":
                self._send_json(200, select_environment(body.get("pythonPath"), body.get("rPath")))
            elif self.path == "/workspace":
                self._send_json(200, set_workspace_dir(body.get("path")))
            elif self.path == "/reset":
                self._send_json(200, reset_with_checkpoint(body))
            elif self.path == "/project/restore-reset":
                self._send_json(200, restore_reset(body))
            elif self.path == "/map/projection":
                from projected_map import projected_scene
                self._send_json(200,projected_scene(kernel.studio,body))
            elif self.path == "/load-file":
                self._send_json(
                    200,
                    load_spatial_file(str(body.get("path", "")), body.get("name"), body.get("subLayer"), body.get("sourceCrs")),
                )
            elif self.path == "/layers/reorder":
                ids = body.get("order") or []
                self._send_json(200, {"ok": True, "layers": kernel.studio.reorder_layers([str(x) for x in ids])})
            elif self.path == "/layers/remove":
                self._send_json(200, {"ok": True, "layers": kernel.studio.remove_layer(str(body.get("layerId", "")))})
            elif self.path == "/layers/rename":
                self._send_json(
                    200,
                    {"ok": True, "layers": kernel.studio.rename_layer(str(body.get("layerId", "")), str(body.get("name", "")))},
                )
            elif self.path == "/upload-layer":
                self._send_json(200, upload_spatial_payload(str(body.get("filename", "")), str(body.get("contentBase64", "")), body.get("sourceCrs")))
            elif self.path == "/export-layer":
                self._send_json(200, export_vector_layer(str(body.get("layerId", "")), str(body.get("format", "geojson"))))
            elif self.path == "/scripts/save":
                self._send_json(200, save_script_disk(str(body.get("name", "")), str(body.get("content", "")), body.get("revision")))
            elif self.path == "/workspace/file/read-binary":
                self._send_json(200, read_workspace_binary(str(body.get("name", ""))))
            elif self.path == "/workspace/file/save-binary":
                self._send_json(200, save_workspace_binary(str(body.get("name", "")), str(body.get("contentBase64", "")), body.get("revision")))
            elif self.path == "/scripts/create":
                self._send_json(
                    200,
                    create_script_disk(
                        str(body.get("name", "")),
                        body.get("content"),
                        body.get("template"),
                    ),
                )
            elif self.path == "/scripts/delete":
                self._send_json(200, delete_script_disk(str(body.get("name", ""))))
            elif self.path == "/workspace/open-external-editor":
                self._send_json(200, open_in_external_editor(str(body.get("editor") or "auto"), body.get("file")))
            elif self.path == "/ai-chat":
                self._send_json(200, proxy_ai_chat(body))
            elif self.path == "/gee/reconnect":
                self._send_json(200, reconnect_project_tiles(body))
            elif self.path == "/gee/publish":
                if jobs.busy():
                    raise ValueError("请等待当前分析任务结束")
                from geoai_rs_ext import initialize_gee
                from ee import deserializer
                ee = initialize_gee()
                entry = body["entry"]
                if entry.get("function") == "addSerializedLayer":
                    obj = deserializer.fromCloudApiJSON(entry["item"])
                elif entry.get("function") == "addLayer":
                    obj = ee.FeatureCollection(json.loads(entry["item"]))
                else:
                    raise ValueError("请选择可序列化的 geeViz 影像或矢量图层")
                if isinstance(obj,(ee.Geometry,ee.Feature)):
                    obj=ee.FeatureCollection([ee.Feature(obj)])
                viz = entry.get("viz") or {}
                if isinstance(viz,str):
                    viz = json.loads(viz)
                vis = {k:v for k,v in viz.items() if k in ("bands","min","max","gain","bias","gamma","palette","forceRgbOutput")}
                layer = kernel.gee_map.addLayer(obj,vis,name=str(entry.get("name") or "geeViz"),
                    shown=str(entry.get("visible")).lower()!="false",opacity=float(viz.get("opacity",1)))
                self._send_json(200,{"ok":True,"layerName":layer["name"],"layerId":layer["id"]})
            elif self.path == "/gee/run":
                if jobs.busy():
                    raise ValueError("请等待当前分析任务结束")
                code = str(body.get("code", "")).strip()
                if not code:
                    raise ValueError("请填写 GEE Python 代码")
                self._send_json(200, execute_code(code, python_path=sys.executable))
            elif self.path == "/gee/config":
                from geoai_rs_ext import save_gee_config
                self._send_json(200, save_gee_config(body.get("project"), body.get("proxy")))
            elif self.path == "/gee/authenticate":
                from geoai_rs_ext import launch_gee_authenticate
                self._send_json(200, launch_gee_authenticate(body.get("project"), body.get("proxy"), bool(body.get("force"))))
            elif self.path == "/gee/test-connection":
                from geoai_rs_ext import test_gee_connection
                self._send_json(200, test_gee_connection(body.get("project"), body.get("proxy")))
            elif self.path == "/gee/build-script":
                from geoai_rs_ext import build_gee_python_script
                self._send_json(200, {"ok": True, "code": build_gee_python_script(body)})
            elif self.path == "/gee/sync-roi":
                geom_type = str(body.get("type") or "Polygon")
                coords = body.get("coordinates") or []
                var_name = str(body.get("varName") or "roi").strip() or "roi"
                if geom_type not in {"Point","MultiPoint","LineString","MultiLineString","Polygon","MultiPolygon"} or not var_name.isidentifier():
                    raise ValueError("无效的 ROI 类型或变量名")
                kernel.gee_map.user_roi = kernel.gee_map.user_roi_geojson = None
                for key in (var_name, "roi","geometry"):
                    kernel.namespace.pop(key,None)
                from geoai_rs_ext import initialize_gee
                ee = initialize_gee()
                ee_geom = getattr(ee.Geometry, geom_type)(coords)
                kernel.gee_map.user_roi_geojson = {"type": geom_type,"coordinates":coords}
                kernel.gee_map.user_roi = ee_geom
                for key in (var_name,"roi","geometry"):
                    kernel.namespace[key] = ee_geom
                self._send_json(200, {"ok": True, "varName": var_name, "code": f"{var_name} = ee.Geometry.{geom_type}({json.dumps(coords)})\n", "syncedToKernel": True})
            elif self.path == "/gee/inspect-point":
                lon = float(body.get("lon"))
                lat = float(body.get("lat"))
                scale = float(body.get("scale",30))
                if not math.isfinite(scale) or scale<1:
                    raise ValueError("比例不得小于 1 米")
                if not (-180<=lon<=180 and -90<=lat<=90):
                    raise ValueError("经纬度无效")
                kernel.gee_map._ensure_ee_proxy()
                results: dict[str, Any] = {}
                if kernel.gee_map._ee_objects:
                    import ee  # type: ignore

                    pt = ee.Geometry.Point([lon, lat])
                    for lname, meta in list(kernel.gee_map._ee_objects.items()):
                        try:
                            obj = meta["object"]
                            if isinstance(obj, ee.ImageCollection):
                                obj = obj.mosaic()
                            if isinstance(obj, ee.Image):
                                vals = obj.reduceRegion(ee.Reducer.first(), pt, scale).getInfo()
                                results[lname] = vals
                        except Exception as exc_i:
                            results[lname] = {"error": str(exc_i)[:180]}
                self._send_json(200, {"ok": True, "lon": round(lon, 6), "lat": round(lat, 6), "layers": results})
            elif self.path == "/gee/inspect-asset":
                asset_id = str(body.get("assetId") or "").strip()
                if not asset_id:
                    raise ValueError("请提供 GEE Asset / Dataset ID。")
                from geoai_rs_ext import initialize_gee
                ee = initialize_gee()
                info = ee.data.getAsset(asset_id)
                self._send_json(200, {"ok": True, "asset": info})
            elif self.path == "/gee/export-geotiff":
                lname = str(body.get("layerName") or "")
                scale = float(body.get("scale",30))
                if not math.isfinite(scale) or scale<1:
                    raise ValueError("比例不得小于 1 米")
                bounds = body.get("bounds")
                if lname not in kernel.gee_map._ee_objects:
                    raise ValueError(f"未找到活跃的 GEE 影像对象：{lname}（当前可用：{list(kernel.gee_map._ee_objects.keys())}）")
                import ee  # type: ignore

                if bounds is not None:
                    if not isinstance(bounds,list) or len(bounds)!=4:
                        raise ValueError("导出范围需要西、南、东、北四个经纬度值")
                    bounds=list(map(float,bounds))
                    if not (-180<=bounds[0]<bounds[2]<=180 and -90<=bounds[1]<bounds[3]<=90):
                        raise ValueError("导出范围坐标无效")
                region = ee.Geometry.Rectangle(bounds) if bounds is not None else kernel.gee_map.user_roi
                out_path = kernel.gee_map.exportImage(kernel.gee_map._ee_objects[lname]["object"], region=region, name=lname, scale=scale)
                self._send_json(200, {"ok": True, "path": out_path, "layers": kernel.studio.all_layers()})
            elif self.path == "/gee/update-vis":
                lname = str(body.get("layerName") or "")
                vis = body.get("visParams") or {}
                if lname not in kernel.gee_map._ee_objects:
                    raise ValueError(f"未找到活跃的 GEE 图层：{lname}")
                meta = kernel.gee_map._ee_objects[lname]
                lyr = kernel.gee_map.addLayer(meta["object"], vis, name=lname, opacity=kernel.studio._layers.get(lname, {}).get("style", {}).get("opacity", 0.85))
                self._send_json(200, {"ok": True, "layer": lyr, "layers": kernel.studio.all_layers()})
            elif self.path == "/gee/js-to-py":
                js_code = str(body.get("code") or "")
                if not js_code.strip():
                    raise ValueError("请输入 GEE JavaScript 代码。")
                try:
                    from geemap.conversion import js_snippet_to_py  # type: ignore

                    py_lines = js_snippet_to_py(js_code, add_new_cell=False, import_ee=True, import_geemap=True, show_map=True)
                    py_code = "".join(py_lines) if isinstance(py_lines, list) else str(py_lines)
                except Exception as exc_c:
                    raise RuntimeError(f"geemap JS→Python 转换失败：{exc_c}") from exc_c
                self._send_json(200, {"ok": True, "code": py_code})
            elif self.path == "/analysis/add-tile-layer":
                tile_url = str(body.get("tileUrl") or "").strip()
                if not tile_url:
                    raise ValueError("请提供有效的 XYZ/WMS 瓦片 URL 模板。")
                lyr = kernel.studio.add_tile_layer(tile_url, name=str(body.get("name") or "Custom_Tile_Layer"), opacity=float(body.get("opacity") or 0.85))
                if body.get("gee"):
                    _LAST_JUPYTER_MAP_HINT["geeUsed"] = True
                self._send_json(200, {"ok": True, "layer": lyr, "layers": kernel.studio.all_layers()})
            elif self.path == "/analysis/render-3d":
                from geoai_rs_ext import render_3d_thematic
                self._send_json(200, render_3d_thematic(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/analysis/fishnet":
                from geoai_rs_ext import fishnet_zonal_extract
                self._send_json(200, fishnet_zonal_extract(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/analysis/inspect-table":
                from geoai_rs_ext import inspect_table_payload
                self._send_json(200, inspect_table_payload(body))
            elif self.path == "/analysis/ml-shap":
                from geoai_rs_ext import run_ml_shap_workflow
                self._send_json(200, run_ml_shap_workflow(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/rs/raster-style":
                from rs_engine import restyle_raster_layer
                self._send_json(200, restyle_raster_layer(kernel.studio, body))
            elif self.path == "/rs/pixel-spectrum":
                from rs_engine import inspect_raster_pixel_spectrum
                self._send_json(200, inspect_raster_pixel_spectrum(kernel.studio, body))
            elif self.path == "/rs/compute-index":
                from rs_engine import compute_rs_index_or_feature
                self._send_json(200, compute_rs_index_or_feature(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/rs/classify":
                from rs_engine import run_supervised_rs_classification
                self._send_json(200, run_supervised_rs_classification(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/rs/segment":
                from rs_engine import run_dl_semantic_segmentation
                self._send_json(200, run_dl_semantic_segmentation(kernel.studio, SCRIPTS_DIR, body))
            elif self.path == "/vault/save":
                from results_vault import register_vault_item
                entry = register_vault_item(
                    SCRIPTS_DIR,
                    title=str(body.get("title") or "未命名成果"),
                    category=str(body.get("category") or "figure"),
                    summary=str(body.get("summary") or ""),
                    file_path=body.get("filePath"),
                    layer_name=body.get("layerName"),
                    layer_type=body.get("layerType"),
                    preview_data_url=body.get("previewDataUrl"),
                    metrics=body.get("metrics"),
                    source_code=body.get("sourceCode"),
                    language=str(body.get("language") or "python"),
                    tags=body.get("tags") or [],
                )
                self._send_json(200, {"ok": True, "item": entry})
            elif self.path == "/vault/update":
                from results_vault import update_vault_item
                entry = update_vault_item(
                    SCRIPTS_DIR,
                    str(body.get("id") or ""),
                    title=body.get("title"),
                    starred=body.get("starred"),
                    tags=body.get("tags"),
                )
                self._send_json(200, {"ok": True, "item": entry})
            elif self.path == "/vault/delete":
                from results_vault import delete_vault_item
                self._send_json(200, delete_vault_item(SCRIPTS_DIR, str(body.get("id") or "")))
            elif self.path == "/vault/load-to-map":
                from results_vault import get_vault_item_detail
                item = get_vault_item_detail(SCRIPTS_DIR, str(body.get("id") or ""))
                fp = item.get("filePath") or ""
                if not fp or not Path(fp).exists():
                    raise FileNotFoundError("该结果条目的空间文件不存在或不是空间图层。")
                res = load_spatial_file(fp, name=item.get("layerName") or item.get("title"))
                self._send_json(200, res)
            elif self.path == "/vault/export-zip":
                from results_vault import export_vault_zip
                self._send_json(200, export_vault_zip(SCRIPTS_DIR, body.get("ids") or []))
            elif self.path == "/toolbox/table-fields":
                frame = kernel.studio.load_analysis_table("", body.get("path", ""))
                self._send_json(200, {"columns": list(map(str, frame.columns)),
                                      "numericColumns": list(map(str, frame.select_dtypes(include="number").columns))})
            elif self.path == "/toolbox/render-code":
                from toolbox_registry import render_tool_code
                self._send_json(200, render_tool_code(str(body.get("toolId") or ""), body.get("params"), body.get("code")))
            elif self.path == "/toolbox/run":
                from toolbox_registry import run_toolbox_tool
                self._send_json(200, run_toolbox_tool(kernel, SCRIPTS_DIR, body))
            elif self.path == "/toolbox/save-override":
                from toolbox_registry import save_tool_override
                self._send_json(200, save_tool_override(str(body.get("toolId") or ""), str(body.get("code") or ""), str(body.get("updatedBy") or "user")))
            elif self.path == "/toolbox/reset-override":
                from toolbox_registry import reset_tool_override
                self._send_json(200, reset_tool_override(str(body.get("toolId") or "")))
            elif self.path == "/toolbox/custom/save":
                from toolbox_registry import save_custom_tool
                self._send_json(200, save_custom_tool(body))
            elif self.path == "/toolbox/custom/delete":
                from toolbox_registry import delete_custom_tool
                self._send_json(200, delete_custom_tool(str(body.get("toolId") or body.get("id") or "")))
            elif self.path == "/mh-analytics/export":
                from mh_analytics.adapter import export_mh_figure_b64
                self._send_json(200, export_mh_figure_b64(body))
            elif self.path == "/analytics/models/run":
                from analytics_hub import run_analytics_model
                self._send_json(200, run_analytics_model(kernel, SCRIPTS_DIR, body))
            elif self.path == "/analytics/models/save-override":
                from analytics_hub import save_analytics_model_override
                self._send_json(200, save_analytics_model_override(str(body.get("modelId") or ""), str(body.get("code") or "")))
            elif self.path == "/analytics/models/reset-override":
                from analytics_hub import reset_analytics_model_override
                self._send_json(200, reset_analytics_model_override(str(body.get("modelId") or "")))
            elif self.path == "/remote/ssh/hosts":
                from remote_explorer import upsert_ssh_host
                self._send_json(200, upsert_ssh_host(body))
            elif self.path == "/remote/ssh/config-raw":
                from remote_explorer import save_ssh_config_raw
                self._send_json(200, save_ssh_config_raw(str(body.get("content") or "")))
            elif self.path == "/remote/ssh/probe":
                from remote_explorer import probe_ssh_host
                self._send_json(200, probe_ssh_host(str(body.get("alias") or "")))
            elif self.path == "/remote/ssh/ls":
                from remote_explorer import list_ssh_dir
                self._send_json(200, list_ssh_dir(str(body.get("alias") or ""), str(body.get("path") or "~")))
            elif self.path == "/remote/ssh/exec":
                from remote_explorer import exec_ssh_command
                self._send_json(200, exec_ssh_command(str(body.get("alias") or ""), str(body.get("command") or ""), body.get("cwd")))
            elif self.path == "/remote/ssh/run-script":
                from remote_explorer import run_script_on_ssh
                self._send_json(
                    200,
                    run_script_on_ssh(
                        str(body.get("alias") or ""),
                        str(body.get("scriptName") or "remote_job.py"),
                        str(body.get("content") or ""),
                        str(body.get("pythonBin") or "python3"),
                        str(body.get("remoteDir") or "~/gis_studio_runs"),
                    ),
                )
            elif self.path == "/remote/wsl/action":
                from remote_explorer import wsl_action
                self._send_json(200, wsl_action(str(body.get("distro") or ""), str(body.get("action") or "probe"), str(body.get("path") or "~")))
            elif self.path == "/remote/wsl/exec":
                from remote_explorer import exec_wsl_command
                self._send_json(200, exec_wsl_command(str(body.get("distro") or ""), str(body.get("command") or ""), body.get("cwd")))
            elif self.path == "/remote/wsl/run-script":
                from remote_explorer import run_script_in_wsl
                self._send_json(
                    200,
                    run_script_in_wsl(
                        str(body.get("distro") or ""),
                        str(body.get("scriptName") or "wsl_job.py"),
                        str(body.get("content") or ""),
                        str(body.get("pythonBin") or "python3"),
                    ),
                )
            elif self.path == "/export/office":
                from geoai_rs_ext import export_office_document
                self._send_json(200, export_office_document(kernel.studio, body))
            elif self.path == "/samples/separability":
                from rs_research_lab import compute_sample_separability
                self._send_json(200, compute_sample_separability(kernel.studio, body))
            elif self.path == "/samples/export":
                from rs_research_lab import export_training_samples
                self._send_json(200, export_training_samples(kernel.studio, SCRIPTS_DIR, load_spatial_file, body))
            elif self.path == "/datahub/search":
                from rs_research_lab import search_public_datasets
                self._send_json(200, search_public_datasets(body))
            elif self.path == "/datahub/fetch":
                from rs_research_lab import fetch_public_dataset
                self._send_json(200, fetch_public_dataset(kernel.studio, SCRIPTS_DIR, load_spatial_file, body))
            elif self.path == "/workflow/compile":
                from rs_research_lab import compile_workflow_python
                self._send_json(200, compile_workflow_python(body))
            elif self.path == "/workflow/run":
                from rs_research_lab import run_workflow_pipeline
                self._send_json(200, run_workflow_pipeline(kernel, SCRIPTS_DIR, body))
            elif self.path == "/workflow/ai-generate":
                from rs_research_lab import ai_generate_workflow
                self._send_json(200, ai_generate_workflow(body))
            elif self.path == "/accuracy/confusion":
                from rs_research_lab import compute_confusion_accuracy
                self._send_json(200, compute_confusion_accuracy(kernel.studio, body))
            elif self.path == "/accuracy/spatial-cv":
                from rs_research_lab import compute_spatial_cv_diagnostics
                self._send_json(200, compute_spatial_cv_diagnostics(kernel.studio, body))
            elif self.path == "/accuracy/repro-bundle":
                from rs_research_lab import export_reproducibility_bundle
                self._send_json(200, export_reproducibility_bundle(kernel.studio, SCRIPTS_DIR, body))
            else:
                self._send_json(404, {"error": "Not found"})
        except FileNotFoundError as exc:
            self._send_json(404, {"error": str(exc)})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})


if __name__ == "__main__":
    restore_project()
    port = int(os.environ.get("GIS_STUDIO_ENGINE_PORT", "18765"))
    server = ThreadingHTTPServer(("127.0.0.1", port), EngineHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
