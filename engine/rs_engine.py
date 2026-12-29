"""
GIS Studio 3.0 — Real Multi-Band Remote Sensing Engine (Production Grade)
- Multi-band GeoTIFF rendering: True/False Color RGB composite, 2%-98% stretch, Single-Band pseudo-color, Discrete Categorical (LULC / Stewart & Oke 17-class LCZ)
- Real map-pixel multi-band spectral signature extraction (for Mechanism Lab live link)
- Real spectral indices (NDVI, NDWI, MNDWI, NDBI, EVI, SAVI, BSI), PCA, GLCM texture -> GeoTIFF + Full Runnable Code
- Real supervised LULC & LCZ 17-class classification from interactive ROI polygons or vector files -> Confusion Matrix, OA, Kappa, Area (km2 & %), GeoTIFF + Vectorization + Full Runnable Code
- Real sliding-window Deep Learning Semantic Segmentation & Object Detection (PyTorch U-Net / Torchvision FCN-DeepLab / custom .pth .pt .onnx) -> GeoTIFF mask + Vectorization + Full Runnable Code
- Realistic georeferenced multi-band Sentinel-2 + Population Density + ROI sample datasets generator
"""

from __future__ import annotations

import base64
import io
import json
import math
from datetime import datetime
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Polygon, mapping, shape

try:
    import rasterio
    from rasterio.features import rasterize, shapes as rio_shapes
    from rasterio.transform import from_bounds, rowcol
    from rasterio.warp import transform as warp_transform, transform_bounds
except Exception:
    rasterio = None  # type: ignore

try:
    from PIL import Image
except Exception:
    Image = None  # type: ignore

from results_vault import create_item_dir, register_vault_item

# Standard Stewart & Oke (2012) 17-class Local Climate Zone palette
LCZ_CLASSES: dict[int, tuple[str, str]] = {
    1: ("LCZ 1 紧凑高层", "#8C0000"),
    2: ("LCZ 2 紧凑中层", "#D10000"),
    3: ("LCZ 3 紧凑低层", "#FF0000"),
    4: ("LCZ 4 开阔高层", "#BF4D00"),
    5: ("LCZ 5 开阔中层", "#FF6600"),
    6: ("LCZ 6 开阔低层", "#FF9955"),
    7: ("LCZ 7 轻质低层", "#FAEE05"),
    8: ("LCZ 8 大型低层", "#BCBCBC"),
    9: ("LCZ 9 稀疏建筑", "#FFCCAA"),
    10: ("LCZ 10 重工业区", "#555555"),
    11: ("LCZ A 茂密林地", "#006A00"),
    12: ("LCZ B 稀疏林地", "#00AA00"),
    13: ("LCZ C 灌木丛", "#648525"),
    14: ("LCZ D 低矮植被", "#B9DB79"),
    15: ("LCZ E 裸岩铺装", "#1F2937"),
    16: ("LCZ F 裸土沙地", "#FBF7AE"),
    17: ("LCZ G 水体", "#3B82F6"),
}

LULC_CLASSES: dict[int, tuple[str, str]] = {
    1: ("建设用地 (Built-up)", "#E11D48"),
    2: ("林地 (Forest)", "#15803D"),
    3: ("草地/绿地 (Grass/Park)", "#65A30D"),
    4: ("耕地 (Cropland)", "#FACC15"),
    5: ("水体/湿地 (Water)", "#2563EB"),
    6: ("裸土/未利用地 (Bare Soil)", "#D97706"),
}

DEFAULT_BAND_META = [
    {"index": 1, "name": "B2_Blue", "wavelengthNm": 490},
    {"index": 2, "name": "B3_Green", "wavelengthNm": 560},
    {"index": 3, "name": "B4_Red", "wavelengthNm": 665},
    {"index": 4, "name": "B8_NIR", "wavelengthNm": 842},
    {"index": 5, "name": "B11_SWIR1", "wavelengthNm": 1610},
    {"index": 6, "name": "B10_Thermal_LST", "wavelengthNm": 10895},
]


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _stretch_channel(arr: np.ndarray, mode: str = "p2_98", nodata: float | None = None) -> tuple[np.ndarray, float, float]:
    data = np.asarray(arr, dtype=np.float32)
    mask = ~np.isfinite(data)
    if nodata is not None:
        mask = mask | np.isclose(data, nodata)
    valid = data[~mask]
    if valid.size == 0:
        return np.zeros(data.shape, dtype=np.uint8), 0.0, 1.0
    st_mode = str(mode or "p2_98").lower()
    if st_mode == "minmax":
        lo, hi = float(np.min(valid)), float(np.max(valid))
    elif st_mode in ("std2", "std3"):
        mult = 2.0 if st_mode == "std2" else 3.0
        m, s = float(np.mean(valid)), float(np.std(valid))
        lo, hi = m - mult * s, m + mult * s
    elif st_mode in ("p1_99", "p1_98"):
        lo, hi = float(np.percentile(valid, 1)), float(np.percentile(valid, 99))
    else:
        lo, hi = float(np.percentile(valid, 2)), float(np.percentile(valid, 98))
    if hi <= lo:
        hi = lo + 1e-6
    norm = np.clip((np.where(mask, lo, data) - lo) / (hi - lo), 0.0, 1.0)
    return (norm * 255.0).astype(np.uint8), round(lo, 4), round(hi, 4)


def render_multiband_rgb_png(
    bands_3: np.ndarray,
    stretch: str = "p2_98",
    nodata: float | None = None,
    rgb_indices: list[int] | None = None,
    gamma: float = 1.0,
    invert: bool = False,
) -> tuple[str, dict[str, Any]]:
    """Render (3, H, W) array to RGBA PNG data URL with stretch stats."""
    if Image is None:
        raise RuntimeError("Pillow is required for RGB composite rendering.")
    _, h, w = bands_3.shape
    alpha = np.full((h, w), 255, dtype=np.uint8)
    mask = ~np.isfinite(bands_3[0]) | ~np.isfinite(bands_3[1]) | ~np.isfinite(bands_3[2])
    if nodata is not None:
        mask = mask | (np.isclose(bands_3[0], nodata) & np.isclose(bands_3[1], nodata) & np.isclose(bands_3[2], nodata))
    alpha[mask] = 0

    r, r_lo, r_hi = _stretch_channel(bands_3[0], stretch, nodata)
    g, g_lo, g_hi = _stretch_channel(bands_3[1], stretch, nodata)
    b, b_lo, b_hi = _stretch_channel(bands_3[2], stretch, nodata)
    try:
        gv = float(gamma or 1.0)
    except Exception:
        gv = 1.0
    if gv > 0 and abs(gv - 1.0) > 1e-3:
        lut = np.clip(np.round(np.power(np.linspace(0, 1, 256), 1.0 / gv) * 255), 0, 255).astype(np.uint8)
        r, g, b = lut[r], lut[g], lut[b]
    if invert:
        r, g, b = 255 - r, 255 - g, 255 - b
    rgba = np.stack([r, g, b, alpha], axis=-1)

    img = Image.fromarray(rgba, mode="RGBA")
    if max(img.width, img.height) > 1024:
        img.thumbnail((1024, 1024), Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    valid_r = bands_3[0][~mask]
    hist_counts, hist_edges = np.histogram(valid_r, bins=12) if valid_r.size > 0 else (np.zeros(12), np.linspace(0, 1, 13))
    idx = rgb_indices or [3, 2, 1]
    stats = {
        "min": round(float(np.min(valid_r)), 4) if valid_r.size else 0.0,
        "max": round(float(np.max(valid_r)), 4) if valid_r.size else 1.0,
        "mean": round(float(np.mean(valid_r)), 4) if valid_r.size else 0.0,
        "std": round(float(np.std(valid_r)), 4) if valid_r.size else 0.0,
        "p02": r_lo,
        "p98": r_hi,
        "width": int(w),
        "height": int(h),
        "cmap": f"RGB({idx[0]},{idx[1]},{idx[2]}) · {stretch}",
        "renderMode": "rgb",
        "rgbBands": idx,
        "stretch": stretch,
        "legend": [
            {"value": idx[0], "label": f"R: Band {idx[0]}", "color": "#EF4444"},
            {"value": idx[1], "label": f"G: Band {idx[1]}", "color": "#22C55E"},
            {"value": idx[2], "label": f"B: Band {idx[2]}", "color": "#3B82F6"},
        ],
        "histogram": [
            {"binStart": round(float(hist_edges[i]), 3), "binEnd": round(float(hist_edges[i + 1]), 3), "count": int(hist_counts[i])}
            for i in range(len(hist_counts))
        ],
    }
    return b64, stats


def render_categorical_png(
    class_arr: np.ndarray,
    palette: dict[int, tuple[str, str]],
    nodata: int = 0,
) -> tuple[str, dict[str, Any]]:
    """Render discrete integer class map (LULC / LCZ / Segmentation) with exact categorical colors & legend."""
    if Image is None:
        raise RuntimeError("Pillow is required for categorical rendering.")
    arr = np.asarray(class_arr, dtype=np.int32)
    h, w = arr.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    unique_vals, counts = np.unique(arr[arr != nodata], return_counts=True)
    legend = []
    for cid, cnt in zip(unique_vals.tolist(), counts.tolist()):
        label, hex_c = palette.get(int(cid), (f"Class {cid}", "#94A3B8"))
        rr, gg, bb = _hex_to_rgb(hex_c)
        m = arr == cid
        rgba[m, 0] = rr
        rgba[m, 1] = gg
        rgba[m, 2] = bb
        rgba[m, 3] = 255
        legend.append({"value": int(cid), "label": label, "color": hex_c, "pixels": int(cnt)})

    img = Image.fromarray(rgba, mode="RGBA")
    if max(img.width, img.height) > 1024:
        img.thumbnail((1024, 1024), Image.Resampling.NEAREST)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    stats = {
        "min": int(unique_vals.min()) if unique_vals.size else 0,
        "max": int(unique_vals.max()) if unique_vals.size else 0,
        "mean": round(float(np.mean(arr[arr != nodata])), 3) if unique_vals.size else 0.0,
        "std": round(float(np.std(arr[arr != nodata])), 3) if unique_vals.size else 0.0,
        "p02": int(unique_vals.min()) if unique_vals.size else 0,
        "p98": int(unique_vals.max()) if unique_vals.size else 0,
        "width": int(w),
        "height": int(h),
        "cmap": "Categorical",
        "renderMode": "categorical",
        "legend": legend,
        "histogram": [
            {"binStart": float(l["value"]), "binEnd": float(l["value"] + 1), "count": int(l["pixels"])}
            for l in legend
        ],
    }
    return b64, stats


def _resolve_raster_meta(studio: Any, layer_name: str) -> tuple[str, dict[str, Any]]:
    rasters = getattr(studio, "_layer_rasters", {})
    target = (layer_name or "").strip().lower()
    for nm, meta in rasters.items():
        if nm.lower() == target or target in nm.lower():
            return nm, meta
    if not target and rasters:
        nm = next(iter(rasters.keys()))
        return nm, rasters[nm]
    raise ValueError(f"未找到已加载的遥感栅格图层：{layer_name}。请先从右侧工作区加载 GeoTIFF 影像。")


def _mask_nodata(arr: np.ndarray, nodata: Any) -> np.ndarray:
    """Replace NoData with NaN for floating computations (indices / PCA / classifiers)."""
    out = np.asarray(arr, dtype=np.float32)
    if nodata is not None:
        try:
            nd = float(nodata)
        except Exception:
            return out
        if np.isfinite(nd):
            out = np.where(np.isclose(out, nd), np.nan, out)
    return out


def _read_raster_cube(meta: dict[str, Any]) -> tuple[np.ndarray, Any, Any, list[str], float | None]:
    """Return (bands[C,H,W], transform, crs, band_names, nodata) from disk path or in-memory array.

    NoData pixels are converted to NaN in the returned cube so downstream statistics,
    spectral indices and classifiers never treat sentinel values (e.g. -9999 / 0) as data.
    """
    fpath = meta.get("path")
    if fpath and Path(fpath).exists() and rasterio is not None:
        with rasterio.open(fpath) as src:
            arr = _mask_nodata(src.read(), src.nodata)
            descs = [d or f"Band_{i + 1}" for i, d in enumerate(src.descriptions or [])]
            if len(descs) < arr.shape[0]:
                descs = [f"Band_{i + 1}" for i in range(arr.shape[0])]
            from spatial_reference import check_grid
            check_grid(src.transform, src.crs)
            return arr, src.transform, src.crs, descs, src.nodata
    arr = meta.get("array")
    if arr is None:
        raise ValueError("该栅格图层缺少原始波段数据。")
    arr_np = np.asarray(arr, dtype=np.float32)
    if arr_np.ndim == 2:
        arr_np = arr_np[None, :, :]
    arr_np = _mask_nodata(arr_np, meta.get("nodata"))
    from raster_grid import grid
    ref = grid(meta.get("bounds_4326"),meta,arr_np.shape[1:])
    descs = meta.get("band_names") or [f"Band_{i + 1}" for i in range(arr_np.shape[0])]
    return arr_np, ref.transform, ref.crs, descs, meta.get("nodata")


def restyle_raster_layer(studio: Any, params: dict[str, Any]) -> dict[str, Any]:
    """Dynamically change band combination (RGB/False-Color/Single-Band), stretch, gamma, invert, or colormap on a live raster."""
    nm, meta = _resolve_raster_meta(studio, str(params.get("layerName") or ""))
    arr, native_transform, native_crs, band_names, nodata = _read_raster_cube(meta)
    mode = str(params.get("renderMode") or ("rgb" if arr.shape[0] >= 3 else "single")).lower()
    stretch = str(params.get("stretch") or "p2_98")
    cmap = str(params.get("cmap") or "RdYlGn")
    ramp_colors = params.get("rampColors") or params.get("ramp_colors") or None
    try:
        gamma = float(params.get("gamma") if params.get("gamma") is not None else 1.0)
    except Exception:
        gamma = 1.0
    invert = bool(params.get("invert", False))

    if mode == "rgb" and arr.shape[0] >= 3:
        rgb = params.get("rgbBands") or [3, 2, 1]
        r_i = max(1, min(arr.shape[0], int(rgb[0])))
        g_i = max(1, min(arr.shape[0], int(rgb[1])))
        b_i = max(1, min(arr.shape[0], int(rgb[2])))
        sub = np.stack([arr[r_i - 1], arr[g_i - 1], arr[b_i - 1]], axis=0)
        img_b64, stats = render_multiband_rgb_png(
            sub, stretch=stretch, nodata=nodata, rgb_indices=[r_i, g_i, b_i], gamma=gamma, invert=invert
        )
        stats["bandCount"] = int(arr.shape[0])
        stats["bandNames"] = band_names
        stats["gamma"] = gamma
        stats["invert"] = invert
        stats["band"] = None
    else:
        band_idx = max(1, min(arr.shape[0], int(params.get("band") or 1)))
        from gis_engine import _render_array_to_png_b64

        img_b64, stats = _render_array_to_png_b64(
            arr[band_idx - 1],
            cmap_name=cmap,
            nodata=nodata,
            ramp_colors=ramp_colors,
            stretch=stretch,
            gamma=gamma,
            invert=invert,
        )
        stats["renderMode"] = "single"
        stats["band"] = band_idx
        stats["bandCount"] = int(arr.shape[0])
        stats["bandNames"] = band_names

    payload = studio._layers[nm]
    from spatial_reference import preview_mercator
    img_b64=preview_mercator(img_b64,native_transform,native_crs,arr.shape[1:],meta["bounds_4326"])
    payload["raster"] = {"imageUrl": img_b64, "stats": stats}
    payload["style"]["ramp"] = stats["cmap"]
    payload["style"]["rasterMode"] = mode if mode == "rgb" and arr.shape[0] >= 3 else "single"
    payload["style"]["rasterCmap"] = stats["cmap"]
    payload["style"]["rasterStretch"] = stretch
    payload["style"]["rasterGamma"] = gamma
    payload["style"]["rasterInvert"] = invert
    payload["style"]["rasterBand"] = stats.get("band") or 1
    if stats.get("rgbBands"):
        payload["style"]["rgbBands"] = stats["rgbBands"]
    studio._pending_events.append({"action": "upsert", "layer": payload})
    return {"ok": True, "layer": payload, "layers": studio.all_layers()}


def inspect_raster_pixel_spectrum(studio: Any, params: dict[str, Any]) -> dict[str, Any]:
    """Extract REAL multi-band pixel spectrum & spectral indices at clicked (lon, lat) on a loaded GeoTIFF."""
    lon = float(params.get("lon"))
    lat = float(params.get("lat"))
    nm, meta = _resolve_raster_meta(studio, str(params.get("layerName") or ""))
    arr, transform, crs, band_names, nodata = _read_raster_cube(meta)
    c, h, w = arr.shape

    x, y = lon, lat
    if crs and str(crs).upper() != "EPSG:4326" and rasterio is not None:
        xs, ys = warp_transform("EPSG:4326", crs, [lon], [lat])
        x, y = xs[0], ys[0]

    r, col = rowcol(transform, x, y)
    if r < 0 or r >= h or col < 0 or col >= w:
        raise ValueError(f"点击位置 ({lon:.5f}, {lat:.5f}) 超出影像 '{nm}' 地理范围。")

    r0, r1 = max(0, r - 1), min(h, r + 2)
    c0, c1 = max(0, col - 1), min(w, col + 2)

    bands_out = []
    vals_by_idx: dict[int, float] = {}
    for i in range(c):
        v = float(arr[i, r, col])
        patch = arr[i, r0:r1, c0:c1]
        valid = patch[np.isfinite(patch)]
        p_mean = float(np.mean(valid)) if valid.size else v
        p_std = float(np.std(valid)) if valid.size else 0.0
        if not np.isfinite(v): raise ValueError(f"第 {i+1} 波段为 NoData，请点击有数据的像元。")
        wl = next((b["wavelengthNm"] for b in DEFAULT_BAND_META if i<len(band_names) and band_names[i]==b["name"]),None)
        vals_by_idx[i + 1] = v
        bands_out.append({
            "band": i + 1,
            "name": band_names[i] if i < len(band_names) else f"Band_{i + 1}",
            "wavelengthNm": wl,
            "value": round(v, 5),
            "mean3x3": round(p_mean, 5),
            "std3x3": round(p_std, 5),
        })

    # A channel number alone is not evidence of spectral identity.
    indices = {}
    import re
    channels={}
    for i,desc in enumerate(band_names[:c]):
        for token in re.split("[^a-z0-9]+",str(desc).lower()):
            if token in {"nir","red","green","swir1"}: channels[token]=vals_by_idx[i+1]
    for name,a,b in [("NDVI","nir","red"),("NDWI","green","nir"),("NDBI","swir1","nir")]:
        if a in channels and b in channels and channels[a]+channels[b]!=0:
            indices[name]=round((channels[a]-channels[b])/(channels[a]+channels[b]),4)

    return {
        "ok": True,
        "layerName": nm,
        "lon": round(lon, 6),
        "lat": round(lat, 6),
        "row": int(r),
        "col": int(col),
        "bands": bands_out,
        "indices": indices,
    }


def compute_rs_index_or_feature(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """Compute real NDVI/NDWI/MNDWI/NDBI/EVI/BSI/PCA/GLCM on a loaded GeoTIFF, save GeoTIFF + full runnable code + Vault."""
    if rasterio is None:
        raise RuntimeError("需要安装 rasterio 才能执行多波段遥感栅格计算。")

    nm, meta = _resolve_raster_meta(studio, str(params.get("rasterLayer") or ""))
    arr, transform, crs, band_names, nodata = _read_raster_cube(meta)
    c, h, w = arr.shape
    op = str(params.get("operation") or "NDVI").upper()
    bmap = params.get("bandMap") or {}
    b_blue = max(1, min(c, int(bmap.get("blue") or 1)))
    b_green = max(1, min(c, int(bmap.get("green") or min(2, c))))
    b_red = max(1, min(c, int(bmap.get("red") or min(3, c))))
    b_nir = max(1, min(c, int(bmap.get("nir") or min(4, c))))
    b_swir = max(1, min(c, int(bmap.get("swir") or min(5, c))))
    eps = 1e-6

    BLUE = arr[b_blue - 1]
    GREEN = arr[b_green - 1]
    RED = arr[b_red - 1]
    NIR = arr[b_nir - 1]
    SWIR = arr[b_swir - 1]

    cmap = "RdYlGn"
    formula_desc = ""
    if op == "NDVI":
        out_arr = (NIR - RED) / (NIR + RED + eps)
        formula_desc = f"(B{b_nir} - B{b_red}) / (B{b_nir} + B{b_red})"
        cmap = "RdYlGn"
    elif op == "NDWI":
        out_arr = (GREEN - NIR) / (GREEN + NIR + eps)
        formula_desc = f"(B{b_green} - B{b_nir}) / (B{b_green} + B{b_nir})"
        cmap = "Blues"
    elif op == "MNDWI":
        out_arr = (GREEN - SWIR) / (GREEN + SWIR + eps)
        formula_desc = f"(B{b_green} - B{b_swir}) / (B{b_green} + B{b_swir})"
        cmap = "Blues"
    elif op == "NDBI":
        out_arr = (SWIR - NIR) / (SWIR + NIR + eps)
        formula_desc = f"(B{b_swir} - B{b_nir}) / (B{b_swir} + B{b_nir})"
        cmap = "YlOrRd"
    elif op == "EVI":
        out_arr = 2.5 * (NIR - RED) / (NIR + 6.0 * RED - 7.5 * BLUE + 1.0 + eps)
        formula_desc = f"2.5*(B{b_nir}-B{b_red})/(B{b_nir}+6*B{b_red}-7.5*B{b_blue}+1)"
        cmap = "RdYlGn"
    elif op == "BSI":
        out_arr = ((SWIR + RED) - (NIR + BLUE)) / ((SWIR + RED) + (NIR + BLUE) + eps)
        formula_desc = f"((B{b_swir}+B{b_red})-(B{b_nir}+B{b_blue}))/((B{b_swir}+B{b_red})+(B{b_nir}+B{b_blue}))"
        cmap = "YlOrRd"
    elif op == "PCA1":
        from sklearn.decomposition import PCA

        flat = arr.reshape(c, -1).T
        valid = np.all(np.isfinite(flat), axis=1)
        pca = PCA(n_components=1)
        pc1 = np.full(flat.shape[0], np.nan, dtype=np.float32)
        pc1[valid] = pca.fit_transform(flat[valid])[:, 0]
        out_arr = pc1.reshape(h, w)
        evr = round(float(pca.explained_variance_ratio_[0]) * 100.0, 2)
        formula_desc = f"PCA-1 (Explained Variance = {evr}%)"
        cmap = "Viridis"
    elif op == "TEXTURE":
        from scipy.ndimage import uniform_filter

        base = NIR if c >= 4 else arr[0]
        mean_loc = uniform_filter(base, size=5)
        sq_loc = uniform_filter(base ** 2, size=5)
        out_arr = np.sqrt(np.maximum(sq_loc - mean_loc ** 2, 0.0))
        formula_desc = "5×5 Local Spectral Std Texture"
        cmap = "Plasma"
    else:
        raise ValueError(f"不支持的遥感运算类型：{op}")

    out_arr = np.asarray(out_arr, dtype=np.float32)
    item_id, item_dir = create_item_dir(workspace_dir, prefix=f"rs_{op.lower()}")
    out_name = str(params.get("outputName") or f"{nm}_{op}")
    out_tif = item_dir / f"{out_name}.tif"

    with rasterio.open(
        out_tif,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype="float32",
        crs=crs or "EPSG:4326",
        transform=transform,
        nodata=-9999.0,
        compress="lzw",
    ) as dst:
        dst.write(np.where(np.isfinite(out_arr), out_arr, -9999.0).astype(np.float32), 1)
        dst.set_band_description(1, op)

    layer = studio.add_raster(str(out_tif), name=out_name, cmap=cmap, opacity=0.82)
    src_path_str = str(meta.get("path") or out_tif).replace("\\", "/")
    out_tif_str = str(out_tif).replace("\\", "/")

    if op == "PCA1":
        calc_block = (
            "from sklearn.decomposition import PCA\n"
            "flat = cube.reshape(cube.shape[0], -1).T\n"
            "ok = np.all(np.isfinite(flat), axis=1)\n"
            "result = np.full(flat.shape[0], np.nan, dtype=np.float32)\n"
            "if ok.any():\n"
            "    result[ok] = PCA(n_components=1, random_state=42).fit_transform(flat[ok])[:, 0]\n"
            "result = result.reshape(H, W)"
        )
    elif op == "TEXTURE":
        calc_block = (
            "from scipy.ndimage import uniform_filter\n"
            "base = cube[3] if cube.shape[0] >= 4 else cube[0]\n"
            "m = uniform_filter(base, size=5)\n"
            "result = np.sqrt(np.maximum(uniform_filter(base ** 2, size=5) - m ** 2, 0.0))"
        )
    else:
        expr_map = {
            "NDVI": "(nir - red) / (nir + red + eps)",
            "NDWI": "(green - nir) / (green + nir + eps)",
            "MNDWI": "(green - swir) / (green + swir + eps)",
            "NDBI": "(swir - nir) / (swir + nir + eps)",
            "EVI": "2.5 * (nir - red) / (nir + 6.0 * red - 7.5 * blue + 1.0 + eps)",
            "BSI": "((swir + red) - (nir + blue)) / ((swir + red) + (nir + blue) + eps)",
        }
        calc_block = f"result = {expr_map[op]}"

    full_code = f'''# ==============================================================================
# GIS Studio — 真实多波段遥感指数/特征提取 ({op})
# 输入影像: {nm} ({c} bands, {w}x{h} px)
# 公式/算法: {formula_desc}
# ==============================================================================
import numpy as np
import rasterio

src_path = r"{src_path_str}"
out_path = r"{out_tif_str}"

with rasterio.open(src_path) as src:
    profile = src.profile.copy()
    cube = src.read().astype(np.float32)
    nodata = src.nodata
    H, W = cube.shape[1], cube.shape[2]

# 统一把 NoData 转为 NaN，避免参与指数/特征计算
if nodata is not None and np.isfinite(nodata):
    cube = np.where(np.isclose(cube, float(nodata)), np.nan, cube)

def band(i):
    return cube[max(0, min(cube.shape[0] - 1, i - 1))]

blue  = band({b_blue})
green = band({b_green})
red   = band({b_red})
nir   = band({b_nir})
swir  = band({b_swir})
eps = 1e-6

{calc_block}
result = np.asarray(result, dtype=np.float32)

profile.update(count=1, dtype="float32", nodata=-9999.0, compress="lzw")
with rasterio.open(out_path, "w", **profile) as dst:
    dst.write(np.where(np.isfinite(result), result, -9999.0).astype(np.float32), 1)
    dst.set_band_description(1, "{op}")

studio.add_raster(out_path, name="{out_name}", cmap="{cmap}", opacity=0.82)
print(f"[{op}] 计算完成: min={{np.nanmin(result):.4f}}, mean={{np.nanmean(result):.4f}}, max={{np.nanmax(result):.4f}}")
'''

    rstats = layer["raster"]["stats"]
    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"{op} 遥感特征 · {nm}",
        category="rs_index",
        summary=f"{formula_desc} · mean={rstats['mean']} [{rstats['min']}, {rstats['max']}]",
        file_path=out_tif,
        layer_name=out_name,
        layer_type="raster",
        preview_data_url=layer["raster"]["imageUrl"],
        metrics={"operation": op, "formula": formula_desc, "min": rstats["min"], "mean": rstats["mean"], "max": rstats["max"], "std": rstats["std"]},
        source_code=full_code,
        tags=["RS", op, nm],
    )

    return {
        "ok": True,
        "layer": layer,
        "layers": studio.all_layers(),
        "generatedCode": full_code,
        "vaultItem": vault_entry,
    }


def run_supervised_rs_classification(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    REAL Supervised LULC & LCZ 17-Class Remote Sensing Classification:
    - Rasterizes user-drawn ROI polygons or imported ROI GeoJSON/Shapefile onto the GeoTIFF grid
    - Stacks spectral bands + optional derived indices (NDVI, NDWI, NDBI) + 5x5 local texture
    - Trains real RF / XGBoost / SVM / MLP classifier with Stratified Train/Val split
    - Computes real Confusion Matrix, Overall Accuracy (OA), Cohen's Kappa, per-class PA/UA/F1 & Area (km2 & %)
    - Optional 3x3 majority spatial filter + GeoTIFF output + rasterio.features.shapes vectorization
    - Renders discrete categorical palette onto map + 300 DPI Confusion Matrix & Area Breakdown figure + FULL runnable Python code + Results Vault
    """
    if rasterio is None:
        raise RuntimeError("需要安装 rasterio 才能执行遥感监督分类。")

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy.ndimage import generic_filter, uniform_filter
    from sklearn.metrics import cohen_kappa_score, confusion_matrix, f1_score
    from sklearn.model_selection import train_test_split

    nm, meta = _resolve_raster_meta(studio, str(params.get("rasterLayer") or ""))
    arr, transform, crs, band_names, nodata = _read_raster_cube(meta)
    c, h, w = arr.shape

    class_field = str(params.get("classField") or params.get("class_field") or "").strip()
    mode = str(params.get("mode") or "").lower()
    if mode not in ("lcz", "lulc"):
        # Infer classification scheme from the class field when caller did not specify one
        low_field = class_field.lower()
        mode = "lulc" if any(k in low_field for k in ("lulc", "landuse", "landcover", "land_use")) else "lcz"
    clf_raw = str(params.get("classifier") or params.get("model") or "rf").lower()
    clf_alias = {
        "random_forest": "rf", "randomforest": "rf", "random forests": "rf",
        "xgboost": "xgb", "gradient_boosting": "xgb",
        "extratrees": "et", "extra_trees": "et", "extra_trees_classifier": "et",
    }
    classifier_type = clf_alias.get(clf_raw, clf_raw)
    if classifier_type not in ("rf", "xgb", "svm", "mlp", "et"):
        classifier_type = "rf"
    n_estimators = max(10, min(1000, int(params.get("nEstimators") or params.get("n_estimators") or 180)))
    add_indices = bool(params.get("addIndices", params.get("add_indices", True)))
    post_filter = bool(params.get("postFilter", params.get("post_filter", True)))
    vectorize = bool(params.get("vectorize", False))
    test_ratio = max(0.1, min(0.5, float(params.get("testSize") or params.get("test_size") or 0.3)))
    random_seed = int(params.get("randomSeed") or params.get("random_seed") or 42)
    out_name = str(params.get("outputName") or params.get("output_name") or f"{nm}_{mode.upper()}_{classifier_type.upper()}")

    # Resolve ROI polygons from either inline drawn GeoJSON OR a loaded vector layer OR workspace ROI file
    roi_gdf: gpd.GeoDataFrame | None = None
    roi_geojson = params.get("roiGeojson")
    roi_layer_name = str(params.get("roiLayerName") or params.get("roi_layer") or "").strip()
    label_field = str(params.get("labelField") or params.get("label_field") or ("class_name" if mode == "lcz" else "lulc_name")).strip()

    if isinstance(roi_geojson, dict) and roi_geojson.get("features"):
        roi_gdf = gpd.GeoDataFrame.from_features(roi_geojson["features"], crs="EPSG:4326")
    elif roi_layer_name and roi_layer_name in studio._layer_gdfs:
        roi_gdf = studio._layer_gdfs[roi_layer_name].copy()
    elif params.get("roiFilePath") and Path(str(params["roiFilePath"])).exists():
        roi_gdf = gpd.read_file(str(params["roiFilePath"]))

    if roi_gdf is None or len(roi_gdf) == 0:
        raise ValueError("请先在地图上勾画 ROI 训练样本多边形，或选择一个包含类别字段的 ROI 矢量图层。")

    if roi_gdf.crs is None:
        roi_gdf = roi_gdf.set_crs("EPSG:4326")
    if crs and str(roi_gdf.crs).upper() != str(crs).upper():
        roi_gdf = roi_gdf.to_crs(crs)

    if not class_field or class_field not in roi_gdf.columns:
        candidates = [class_field] if class_field else []
        candidates += ["lulc_id", "lcz_id", "class_id", "class", "label", "code", "type", "id"]
        found = next((col for col in candidates if col and col in roi_gdf.columns), None)
        if found is None:
            non_geom = [col for col in roi_gdf.columns if col != roi_gdf.geometry.name]
            if not non_geom:
                raise ValueError(f"ROI 样本图层缺少类别字段（现有字段：{list(roi_gdf.columns)}）。")
            found = non_geom[0]
        class_field = found

    # Parse the class field: numeric class codes keep their original IDs (LCZ 1..17 / LULC 1..6);
    # textual class names are encoded to 1..N in sorted order.
    raw_col = roi_gdf[class_field]
    num_col = pd.to_numeric(raw_col, errors="coerce")
    numeric_ids = bool(num_col.notna().any()) and float(num_col.notna().mean()) >= 0.95 and bool(np.all(np.mod(num_col.dropna().to_numpy(), 1) == 0))
    roi_gdf = roi_gdf.reset_index(drop=True)
    if numeric_ids:
        cid_series = num_col.fillna(0).astype(int)
        keep = cid_series > 0
        if int(keep.sum()) == 0:
            raise ValueError(f"ROI 字段 '{class_field}' 中没有大于 0 的类别编码。")
        roi_gdf = roi_gdf[keep].reset_index(drop=True)
        roi_gdf["_cid"] = cid_series[keep].to_numpy(dtype=int)
    else:
        txt = raw_col.astype(str).str.strip()
        uniq_names = sorted(v for v in txt.unique().tolist() if v and v.lower() != "nan")
        if len(uniq_names) < 2:
            raise ValueError(f"ROI 字段 '{class_field}' 中可用的类别不足 2 类。")
        name_to_id = {label: i + 1 for i, label in enumerate(uniq_names)}
        keep = txt.isin(uniq_names)
        roi_gdf = roi_gdf[keep].reset_index(drop=True)
        roi_gdf["_cid"] = txt[keep].map(name_to_id).astype(int).to_numpy()
    if roi_gdf["_cid"].nunique() < 2:
        raise ValueError("监督分类至少需要 2 个不同类别的 ROI 训练样本。")

    # Build palette mapping (Stewart & Oke 17-class for LCZ, standard LULC, augmented by ROI names)
    base_palette = dict(LCZ_CLASSES if mode == "lcz" else LULC_CLASSES)
    fallback_colors = ["#EF4444", "#22C55E", "#3B82F6", "#F59E0B", "#8B5CF6", "#06B6D4", "#EC4899", "#84CC16"]
    for idx_u, cid in enumerate(sorted(roi_gdf["_cid"].unique().tolist())):
        custom_nm = ""
        if label_field and label_field != class_field and label_field in roi_gdf.columns:
            vals_nm = roi_gdf.loc[roi_gdf["_cid"] == cid, label_field].dropna().astype(str)
            custom_nm = vals_nm.iloc[0].strip() if len(vals_nm) else ""
        if cid not in base_palette:
            base_palette[cid] = (custom_nm or f"Class {cid}", fallback_colors[idx_u % len(fallback_colors)])
        elif custom_nm:
            base_palette[cid] = (custom_nm, base_palette[cid][1])

    # Build real multi-band feature stack: raw bands + optional spectral indices + local 5x5 texture
    feat_list = [arr[i] for i in range(c)]
    feat_names = list(band_names[:c])
    if add_indices and c >= 4:
        eps = 1e-6
        green, red, nir = arr[1], arr[2], arr[3]
        with np.errstate(divide="ignore", invalid="ignore"):
            ndvi = (nir - red) / (nir + red + eps)
            ndwi = (green - nir) / (green + nir + eps)
        feat_list.extend([ndvi, ndwi])
        feat_names.extend(["NDVI", "NDWI"])
        if c >= 5:
            swir = arr[4]
            with np.errstate(divide="ignore", invalid="ignore"):
                ndbi = (swir - nir) / (swir + nir + eps)
            feat_list.append(ndbi)
            feat_names.append("NDBI")
        # Local 5x5 spectral standard deviation texture (crucial for urban morphology / LCZ!)
        nir_median = float(np.nanmedian(nir)) if np.isfinite(nir).any() else 0.0
        nir_f = np.where(np.isfinite(nir), nir, nir_median)
        m_loc = uniform_filter(nir_f, size=5)
        tex = np.sqrt(np.maximum(uniform_filter(nir_f ** 2, size=5) - m_loc ** 2, 0.0))
        tex = np.where(np.isfinite(nir), tex, np.nan)
        feat_list.append(tex)
        feat_names.append("NIR_Tex5x5")

    feat_cube = np.stack(feat_list, axis=0)  # (F, H, W)
    n_feats = feat_cube.shape[0]

    # Rasterize ROI polygons onto raster grid + polygon-ID grid for spatial-independent validation split
    shapes_iter = [(geom, int(cid)) for geom, cid in zip(roi_gdf.geometry, roi_gdf["_cid"]) if geom is not None and not geom.is_empty]
    roi_mask = rasterize(shapes_iter, out_shape=(h, w), transform=transform, fill=0, dtype=np.int32)
    group_shapes = [(geom, int(i) + 1) for i, geom in enumerate(roi_gdf.geometry) if geom is not None and not geom.is_empty]
    group_mask = rasterize(group_shapes, out_shape=(h, w), transform=transform, fill=0, dtype=np.int32)

    valid_px = np.all(np.isfinite(feat_cube), axis=0)
    train_mask = (roi_mask > 0) & valid_px
    if int(train_mask.sum()) < 20:
        raise ValueError(f"ROI 多边形与影像重叠的有效像元过少（仅 {int(train_mask.sum())} 个像元），请确保 ROI 落在影像范围内。")

    X_labeled = feat_cube[:, train_mask].T
    y_labeled = roi_mask[train_mask]
    g_labeled = group_mask[train_mask]
    classes = sorted(int(v) for v in np.unique(y_labeled).tolist())
    if len(classes) < 2:
        raise ValueError("影像范围内仅匹配到 1 个类别的有效 ROI 像元，无法监督分类。")

    # Spatial-independent validation: hold out whole ROI polygons (GroupShuffleSplit) to avoid
    # pixel-level spatial autocorrelation inflating OA/Kappa; fall back to stratified pixels only
    # when there are too few polygons for a grouped split.
    try:
        from sklearn.model_selection import GroupShuffleSplit

        gss = GroupShuffleSplit(n_splits=1, test_size=test_ratio, random_state=random_seed)
        tr_idx, va_idx = next(gss.split(X_labeled, y_labeled, g_labeled))
        if not np.array_equal(np.unique(y_labeled[tr_idx]), np.array(classes)):
            raise ValueError("Grouped split misses classes")
        split_note = "按 ROI 图斑分组留出（空间独立）"
    except Exception:
        tr_idx, va_idx = train_test_split(
            np.arange(len(y_labeled)), test_size=test_ratio, random_state=random_seed,
            stratify=y_labeled if len(classes) > 1 else None,
        )
        split_note = "分层像元随机划分（空间自相关可能高估精度）"
    X_train, X_val = X_labeled[tr_idx], X_labeled[va_idx]
    y_train, y_val = y_labeled[tr_idx], y_labeled[va_idx]

    # Train real classifier on contiguous 0..K-1 labels then decode back to original class IDs
    classes_arr = np.array(classes, dtype=np.int32)
    y_train_enc = np.searchsorted(classes_arr, y_train)
    y_val_enc = np.searchsorted(classes_arr, y_val)

    if classifier_type == "xgb":
        import xgboost as xgb

        clf = xgb.XGBClassifier(
            n_estimators=n_estimators, max_depth=6, learning_rate=0.08,
            subsample=0.85, colsample_bytree=0.85, random_state=random_seed,
            n_jobs=2, eval_metric="mlogloss",
        )
        clf.fit(X_train, y_train_enc)
        val_pred_enc = clf.predict(X_val)
    elif classifier_type == "svm":
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler
        from sklearn.svm import SVC

        clf = make_pipeline(StandardScaler(), SVC(kernel="rbf", C=10.0, gamma="scale", random_state=random_seed))
        clf.fit(X_train, y_train_enc)
        val_pred_enc = clf.predict(X_val)
    elif classifier_type == "mlp":
        from sklearn.neural_network import MLPClassifier
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler

        clf = make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=350, random_state=random_seed))
        clf.fit(X_train, y_train_enc)
        val_pred_enc = clf.predict(X_val)
    elif classifier_type == "et":
        from sklearn.ensemble import ExtraTreesClassifier

        clf = ExtraTreesClassifier(n_estimators=n_estimators, max_depth=16, random_state=random_seed, n_jobs=-1)
        clf.fit(X_train, y_train_enc)
        val_pred_enc = clf.predict(X_val)
    else:
        from sklearn.ensemble import RandomForestClassifier

        clf = RandomForestClassifier(n_estimators=n_estimators, max_depth=16, random_state=random_seed, n_jobs=-1)
        clf.fit(X_train, y_train_enc)
        val_pred_enc = clf.predict(X_val)

    val_pred = classes_arr[np.asarray(val_pred_enc, dtype=int)]

    # Real Accuracy Assessment (Confusion Matrix, OA, Kappa, Per-class PA/UA/F1)
    cm = confusion_matrix(y_val, val_pred, labels=classes)
    oa = float(np.trace(cm) / max(1, np.sum(cm)))
    kappa = float(cohen_kappa_score(y_val, val_pred))
    f1s = f1_score(y_val, val_pred, labels=classes, average=None, zero_division=0)

    # Predict full image only on valid pixels (NoData stays 0)
    pred_map = np.zeros((h, w), dtype=np.int32)
    if valid_px.any():
        X_full = feat_cube[:, valid_px].T
        pred_map[valid_px] = classes_arr[np.asarray(clf.predict(X_full), dtype=int)]

    # Optional 3x3 majority spatial post-classification filter (preserves NoData mask)
    if post_filter:
        def _mode3(vals: np.ndarray) -> float:
            v = vals[vals > 0].astype(np.int32)
            if v.size == 0:
                return 0.0
            bc = np.bincount(v)
            return float(np.argmax(bc))

        pred_map = generic_filter(pred_map, _mode3, size=3, mode="nearest").astype(np.int32)
        pred_map[~valid_px] = 0

    # Compute real physical pixel area (km2)
    bounds_4326 = meta.get("bounds_4326") or [116.28, 39.84, 116.50, 40.00]
    mean_lat = 0.5 * (bounds_4326[1] + bounds_4326[3])
    dx_km = abs(bounds_4326[2] - bounds_4326[0]) / w * 111.32 * math.cos(math.radians(mean_lat))
    dy_km = abs(bounds_4326[3] - bounds_4326[1]) / h * 110.57
    px_area_km2 = dx_km * dy_km
    total_valid = int((pred_map > 0).sum())

    class_stats = []
    for i_c, cid in enumerate(classes):
        cname, chex = base_palette.get(cid, (f"Class {cid}", "#94A3B8"))
        row_sum = int(cm[i_c, :].sum())
        col_sum = int(cm[:, i_c].sum())
        pa = float(cm[i_c, i_c] / row_sum) if row_sum > 0 else 0.0
        ua = float(cm[i_c, i_c] / col_sum) if col_sum > 0 else 0.0
        px_cnt = int((pred_map == cid).sum())
        class_stats.append({
            "classId": int(cid),
            "className": cname,
            "color": chex,
            "pixels": px_cnt,
            "areaKm2": round(px_cnt * px_area_km2, 4),
            "percent": round(px_cnt / max(1, total_valid) * 100.0, 2),
            "pa": round(pa * 100.0, 2),
            "ua": round(ua * 100.0, 2),
            "f1": round(float(f1s[i_c]) * 100.0, 2),
        })

    # Write real georeferenced Classification GeoTIFF
    item_id, item_dir = create_item_dir(workspace_dir, prefix=f"rs_{mode}")
    out_tif = item_dir / f"{out_name}.tif"
    out_dtype = "uint8" if int(max(classes)) <= 255 else "uint16"
    with rasterio.open(
        out_tif,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype=out_dtype,
        crs=crs or "EPSG:4326",
        transform=transform,
        nodata=0,
        compress="lzw",
    ) as dst:
        dst.write(pred_map.astype(out_dtype), 1)
        dst.set_band_description(1, f"{mode.upper()}_Class")

    # Save ROI snapshot & Class Area CSV
    roi_save_path = item_dir / "training_rois.geojson"
    roi_gdf.to_crs("EPSG:4326").to_file(roi_save_path, driver="GeoJSON")
    stats_csv = item_dir / "accuracy_and_area.csv"
    pd.DataFrame(class_stats).to_csv(stats_csv, index=False, encoding="utf-8-sig")

    # Push Discrete Categorical Raster Layer to Map!
    img_b64, rstats = render_categorical_png(pred_map, base_palette, nodata=0)
    layer = studio.add_categorical_raster(
        path=str(out_tif),
        name=out_name,
        image_b64=img_b64,
        stats=rstats,
        bounds_4326=bounds_4326,
        crs=str(crs or "EPSG:4326"),
        array=pred_map,
        opacity=0.82,
    )

    extra_files = [roi_save_path, stats_csv]
    vec_layer_name = None
    if vectorize:
        vec_feats = []
        for geom_dict, val in rio_shapes(pred_map.astype(np.int32), mask=(pred_map > 0), transform=transform):
            cid = int(val)
            cname, _ = base_palette.get(cid, (f"Class {cid}", "#94A3B8"))
            vec_feats.append({"class_id": cid, "class_name": cname, "geometry": shape(geom_dict)})
        if vec_feats:
            vgdf = gpd.GeoDataFrame(vec_feats, crs=crs)
            vec_path = item_dir / f"{out_name}_vector.geojson"
            vgdf.to_file(vec_path, driver="GeoJSON")
            extra_files.append(vec_path)
            vec_layer_name = f"{out_name}_矢量"
            studio.add_layer(vgdf, name=vec_layer_name, color_by="class_id", cmap="Spectral", opacity=0.45)

    # Generate 300 DPI SCI Accuracy & Area Breakdown Figure
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.2, 4.4), facecolor="#ffffff")
    im = ax1.imshow(cm, cmap="Blues")
    short_labels = [cs["className"].split()[0] + (f" {cs['className'].split()[1]}" if len(cs["className"].split()) > 1 and mode == "lcz" else "") for cs in class_stats]
    ax1.set_xticks(range(len(classes)))
    ax1.set_yticks(range(len(classes)))
    ax1.set_xticklabels(short_labels, rotation=38, ha="right", fontsize=8)
    ax1.set_yticklabels(short_labels, fontsize=8)
    for ii in range(len(classes)):
        for jj in range(len(classes)):
            ax1.text(jj, ii, str(cm[ii, jj]), ha="center", va="center", color=("white" if cm[ii, jj] > cm.max() * 0.5 else "#0F172A"), fontsize=7.5)
    ax1.set_title(f"Confusion Matrix (OA={oa*100:.1f}%, Kappa={kappa:.3f})", fontsize=10, fontweight="bold")
    ax1.set_xlabel("Predicted Class", fontsize=9)
    ax1.set_ylabel("Reference ROI Class", fontsize=9)
    fig.colorbar(im, ax=ax1, fraction=0.045)

    y_pos = np.arange(len(class_stats))
    ax2.barh(y_pos, [cs["areaKm2"] for cs in class_stats], color=[cs["color"] for cs in class_stats], edgecolor="#334155", linewidth=0.5)
    ax2.set_yticks(y_pos)
    ax2.set_yticklabels([cs["className"] for cs in class_stats], fontsize=8.5)
    ax2.invert_yaxis()
    ax2.set_xlabel("Area (km²)", fontsize=9, fontweight="bold")
    ax2.set_title(f"{mode.upper()} Class Area Breakdown", fontsize=10, fontweight="bold")
    for yi, cs in enumerate(class_stats):
        ax2.text(cs["areaKm2"] + max(0.05, max(x["areaKm2"] for x in class_stats) * 0.015), yi, f"{cs['areaKm2']} km² ({cs['percent']}%)", va="center", fontsize=8)
    ax2.grid(True, axis="x", linestyle=":", alpha=0.45)
    fig.tight_layout()

    fig_path = item_dir / "confusion_matrix_area.png"
    fig.savefig(fig_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=220, bbox_inches="tight", facecolor="#ffffff")
    buf.seek(0)
    fig_data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    plt.close(fig)
    extra_files.append(fig_path)

    src_path_str = str(meta.get("path") or "").replace("\\", "/")
    roi_path_str = str(roi_save_path).replace("\\", "/")
    out_tif_str = str(out_tif).replace("\\", "/")

    classifier_block = {
        "xgb": (
            "import xgboost as xgb\n"
            "model = xgb.XGBClassifier(n_estimators=n_estimators, max_depth=6, learning_rate=0.08,\n"
            "                          subsample=0.85, colsample_bytree=0.85, random_state=42, n_jobs=2, eval_metric=\"mlogloss\")\n"
            "model.fit(X[tr_idx], y_enc[tr_idx])"
        ),
        "svm": (
            "from sklearn.pipeline import make_pipeline\n"
            "from sklearn.preprocessing import StandardScaler\n"
            "from sklearn.svm import SVC\n"
            "model = make_pipeline(StandardScaler(), SVC(kernel=\"rbf\", C=10.0, gamma=\"scale\", random_state=42))\n"
            "model.fit(X[tr_idx], y_enc[tr_idx])"
        ),
        "mlp": (
            "from sklearn.pipeline import make_pipeline\n"
            "from sklearn.preprocessing import StandardScaler\n"
            "from sklearn.neural_network import MLPClassifier\n"
            "model = make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=350, random_state=42))\n"
            "model.fit(X[tr_idx], y_enc[tr_idx])"
        ),
        "et": (
            "from sklearn.ensemble import ExtraTreesClassifier\n"
            "model = ExtraTreesClassifier(n_estimators=n_estimators, max_depth=16, random_state=42, n_jobs=-1)\n"
            "model.fit(X[tr_idx], y_enc[tr_idx])"
        ),
        "rf": (
            "from sklearn.ensemble import RandomForestClassifier\n"
            "model = RandomForestClassifier(n_estimators=n_estimators, max_depth=16, random_state=42, n_jobs=-1)\n"
            "model.fit(X[tr_idx], y_enc[tr_idx])"
        ),
    }[classifier_type]
    class_name_py = "{" + ", ".join(
        f"{int(cid)}: {json.dumps(base_palette.get(int(cid), (f'Class {cid}', ''))[0], ensure_ascii=False)}"
        for cid in classes
    ) + "}"

    cls_code_parts = {
        "HEADER": (
            "# ==============================================================================\n"
            f"# GIS Studio — 真实遥感监督分类脚本 ({mode.upper()} · {classifier_type.upper()})\n"
            f"# 影像: {nm} ({c} bands, {w}x{h}) | 样本多边形: {len(roi_gdf)} | 特征数: {n_feats}\n"
            f"# 实测精度 ({split_note}): OA = {oa * 100:.2f}% | Kappa = {kappa:.4f}\n"
            "# =============================================================================="
        ),
        "RASTER": src_path_str,
        "ROI": roi_path_str,
        "OUT": out_tif_str,
        "OUTNAME": out_name,
        "MODE": mode.upper(),
        "TEST_RATIO": str(test_ratio),
        "N_EST": str(n_estimators),
        "INDICES": "True" if add_indices else "False",
        "POST": "True" if post_filter else "False",
        "MODEL": classifier_block,
        "DTYPE": out_dtype,
        "CLASS_NAMES": class_name_py,
    }
    cls_code_template = r'''@@HEADER@@
import numpy as np
import pandas as pd
import geopandas as gpd
import rasterio
from rasterio.features import rasterize
from scipy.ndimage import uniform_filter, generic_filter
from sklearn.model_selection import GroupShuffleSplit, train_test_split
from sklearn.metrics import confusion_matrix, cohen_kappa_score

raster_path = r"@@RASTER@@"
roi_path    = r"@@ROI@@"
out_path    = r"@@OUT@@"
test_ratio  = @@TEST_RATIO@@
n_estimators = @@N_EST@@
use_indices = @@INDICES@@
post_filter = @@POST@@
class_names = @@CLASS_NAMES@@

# 1. 读取多波段影像并将 NoData 转为 NaN
with rasterio.open(raster_path) as src:
    cube = src.read().astype(np.float32)
    transform, crs, profile = src.transform, src.crs, src.profile.copy()
    if src.nodata is not None and np.isfinite(src.nodata):
        cube = np.where(np.isclose(cube, float(src.nodata)), np.nan, cube)
C, H, W = cube.shape

# 2. 构造光谱 + 指数 + 5x5 局部纹理特征栈
feats = [cube[i] for i in range(C)]
if use_indices and C >= 4:
    eps = 1e-6
    green, red, nir = cube[1], cube[2], cube[3]
    with np.errstate(divide="ignore", invalid="ignore"):
        feats.append((nir - red) / (nir + red + eps))
        feats.append((green - nir) / (green + nir + eps))
        if C >= 5:
            feats.append((cube[4] - nir) / (cube[4] + nir + eps))
    nir_f = np.where(np.isfinite(nir), nir, np.nanmedian(nir))
    m_loc = uniform_filter(nir_f, size=5)
    tex = np.sqrt(np.maximum(uniform_filter(nir_f ** 2, size=5) - m_loc ** 2, 0.0))
    feats.append(np.where(np.isfinite(nir), tex, np.nan))
feat_cube = np.stack(feats, axis=0)
F = feat_cube.shape[0]

# 3. ROI 样本多边形栅格化 + 按图斑分组留出验证集
rois = gpd.read_file(roi_path)
if rois.crs is None:
    rois = rois.set_crs("EPSG:4326")
if crs and str(rois.crs).upper() != str(crs).upper():
    rois = rois.to_crs(crs)
cids = pd.to_numeric(rois["_cid"], errors="coerce").fillna(0).astype(int)
keep = (cids > 0) & rois.geometry.notna() & (~rois.geometry.is_empty)
rois, cids = rois[keep].reset_index(drop=True), cids[keep].reset_index(drop=True)

roi_mask = rasterize([(g, int(v)) for g, v in zip(rois.geometry, cids)],
                     out_shape=(H, W), transform=transform, fill=0, dtype=np.int32)
grp_mask = rasterize([(g, i + 1) for i, g in enumerate(rois.geometry)],
                     out_shape=(H, W), transform=transform, fill=0, dtype=np.int32)

valid = np.all(np.isfinite(feat_cube), axis=0)
lab = (roi_mask > 0) & valid
X, y, g = feat_cube[:, lab].T, roi_mask[lab], grp_mask[lab]
classes_arr = np.array(sorted(np.unique(y).tolist()), dtype=np.int32)
y_enc = np.searchsorted(classes_arr, y)
try:
    tr_idx, va_idx = next(GroupShuffleSplit(n_splits=1, test_size=test_ratio, random_state=42).split(X, y_enc, g))
    if not np.array_equal(np.unique(y_enc[tr_idx]), np.unique(y_enc)):
        raise ValueError("grouped split misses classes")
    split_note = "按 ROI 图斑分组留出（空间独立）"
except Exception:
    tr_idx, va_idx = train_test_split(np.arange(len(y_enc)), test_size=test_ratio, random_state=42, stratify=y_enc)
    split_note = "分层像元随机划分（空间自相关可能高估精度）"

# 4. 训练分类器并评估独立验证集 (OA / Kappa / 混淆矩阵)
@@MODEL@@

y_pred = classes_arr[np.asarray(model.predict(X[va_idx]), dtype=int)]
cm = confusion_matrix(y[va_idx], y_pred, labels=classes_arr)
oa = np.trace(cm) / max(1, cm.sum())
kappa = cohen_kappa_score(y[va_idx], y_pred)
print(f"验证方式={split_note} | OA={oa*100:.2f}% | Kappa={kappa:.4f}")

# 5. 全图推理 + 可选 3x3 多数滤波 + 带地理坐标 GeoTIFF
pred = np.zeros((H, W), dtype=np.int32)
if valid.any():
    pred[valid] = classes_arr[np.asarray(model.predict(feat_cube[:, valid].T), dtype=int)]
if post_filter:
    pred = generic_filter(pred.astype(np.float32), lambda v: float(np.bincount(v[v > 0].astype(int)).argmax()) if (v > 0).any() else 0.0, size=3, mode="nearest").astype(np.int32)
    pred[~valid] = 0
profile.update(count=1, dtype="@@DTYPE@@", nodata=0, compress="lzw")
with rasterio.open(out_path, "w", **profile) as dst:
    dst.write(pred.astype("@@DTYPE@@"), 1)
studio.add_raster(out_path, name="@@OUTNAME@@", render_mode="categorical", cmap="tab20", class_names=class_names, opacity=0.82)
try:
    from rs_engine import LCZ_CLASSES  # 如需 Stewart & Oke 标准配色可手动映射
except Exception:
    pass
'''
    full_code = cls_code_template
    for token, val in cls_code_parts.items():
        full_code = full_code.replace(f"@@{token}@@", val)

    figure_obj = {
        "id": f"fig_rs_cls_{int(datetime.now().timestamp()*1000)}",
        "title": f"{mode.upper()} 混淆矩阵与面积统计 ({classifier_type.upper()} · OA={oa*100:.1f}%)",
        "category": "rs",
        "imageUrl": fig_data_url,
        "sourceCode": full_code,
        "language": "python",
        "mappedLayerName": out_name,
        "metricsSummary": f"OA={oa*100:.2f}% · Kappa={kappa:.4f} · {len(classes)} 类",
        "createdAt": datetime.now().strftime("%H:%M:%S"),
    }

    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"{mode.upper()} 遥感分类 · {nm} ({classifier_type.upper()})",
        category="rs_classify",
        summary=f"OA={oa*100:.2f}% · Kappa={kappa:.4f} · {len(classes)}类 · {len(roi_gdf)}个ROI样本",
        file_path=out_tif,
        extra_files=extra_files,
        layer_name=out_name,
        layer_type="raster",
        preview_data_url=fig_data_url,
        metrics={
            "mode": mode,
            "classifier": classifier_type,
            "oa": round(oa * 100.0, 2),
            "kappa": round(kappa, 4),
            "trainPixels": int(len(y_train)),
            "valPixels": int(len(y_val)),
            "splitNote": split_note,
            "features": feat_names,
            "classStats": class_stats,
            "confusionMatrix": cm.tolist(),
        },
        source_code=full_code,
        tags=["RS", mode.upper(), classifier_type.upper(), nm],
    )

    return {
        "ok": True,
        "mode": mode,
        "classifier": classifier_type,
        "oa": round(oa * 100.0, 2),
        "kappa": round(kappa, 4),
        "trainPixels": int(len(y_train)),
        "valPixels": int(len(y_val)),
        "splitNote": split_note,
        "features": feat_names,
        "classStats": class_stats,
        "confusionMatrix": cm.tolist(),
        "figure": figure_obj,
        "layer": layer,
        "vectorLayerName": vec_layer_name,
        "layers": studio.all_layers(),
        "generatedCode": full_code,
        "vaultItem": vault_entry,
    }


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -60.0, 60.0)))


def _build_spectral_unet(torch: Any, nn: Any, F: Any, in_ch: int, n_cls: int, ch: int = 24) -> Any:
    def block(ci: int, co: int) -> Any:
        return nn.Sequential(
            nn.Conv2d(ci, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
            nn.Conv2d(co, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
        )

    class SpectralUNet(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.enc1 = block(in_ch, ch)
            self.enc2 = block(ch, ch * 2)
            self.enc3 = block(ch * 2, ch * 4)
            self.reduce3 = nn.Sequential(nn.Conv2d(ch * 4, ch * 2, 1, bias=False), nn.BatchNorm2d(ch * 2), nn.ReLU(inplace=True))
            self.dec2 = block(ch * 4, ch * 2)
            self.reduce2 = nn.Sequential(nn.Conv2d(ch * 2, ch, 1, bias=False), nn.BatchNorm2d(ch), nn.ReLU(inplace=True))
            self.dec1 = block(ch * 2, ch)
            self.head = nn.Conv2d(ch, n_cls, 1)

        def forward(self, x: Any) -> Any:
            e1 = self.enc1(x)
            e2 = self.enc2(F.max_pool2d(e1, 2, ceil_mode=True))
            e3 = self.enc3(F.max_pool2d(e2, 2, ceil_mode=True))
            u2 = self.reduce3(F.interpolate(e3, size=e2.shape[-2:], mode="bilinear", align_corners=False))
            d2 = self.dec2(torch.cat([u2, e2], dim=1))
            u1 = self.reduce2(F.interpolate(d2, size=e1.shape[-2:], mode="bilinear", align_corners=False))
            d1 = self.dec1(torch.cat([u1, e1], dim=1))
            return self.head(d1)

    return SpectralUNet()


def run_dl_semantic_segmentation(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    REAL PyTorch / ONNX sliding-window GeoTIFF semantic segmentation & object recognition:
    - modelSource='unet_roi': trains a multi-scale SpectralUNet on ROI-labeled image tiles
      (tileSize / overlap / epochs / lr / baseChannels / batchTiles / valRatio / randomSeed),
      holds out whole ROI polygons for validation, then runs cosine-window blended
      sliding-window inference with optional flip TTA -> GeoTIFF mask + polygons + training curves.
    - modelSource='custom_weights': tiled inference with a local .onnx (NCHW logits) or
      TorchScript .pt/.pth file; if the file is a SpectralUNet state_dict, the matching network is
      rebuilt from tensor shapes and loaded automatically.
    - task='object_detect': converts connected regions into object instances with physical area,
      perimeter, compactness and bounding boxes (supports minObjectAreaM2 filtering).
    """
    if rasterio is None:
        raise RuntimeError("需要安装 rasterio 才能执行遥感深度学习语义分割。")

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    nm, meta = _resolve_raster_meta(studio, str(params.get("rasterLayer") or ""))
    arr, transform, crs, band_names, nodata = _read_raster_cube(meta)
    c, h, w = arr.shape
    valid_mask = np.all(np.isfinite(arr), axis=0)
    if int(valid_mask.sum()) < 16:
        raise ValueError("影像有效像元过少，无法进行语义分割。")

    task = str(params.get("task") or "semantic_seg").lower()
    model_source = str(params.get("modelSource") or "unet_roi").lower()
    weights_path = str(params.get("weightsPath") or "").strip()
    tile_size = max(64, min(512, int(params.get("tileSize") or 128)))
    overlap = max(0, min(tile_size - 8, int(params.get("overlap") if params.get("overlap") is not None else tile_size // 4)))
    epochs = max(4, min(80, int(params.get("epochs") or 16)))
    lr = float(params.get("lr") or 0.008)
    base_channels = max(8, min(64, int(params.get("baseChannels") or params.get("base_channels") or 24)))
    batch_tiles = max(1, min(16, int(params.get("batchTiles") or 2)))
    val_ratio = max(0.0, min(0.5, float(params.get("valRatio") or 0.25)))
    seed = int(params.get("randomSeed") or 42)
    tta_flip = bool(params.get("ttaFlip", params.get("tta_flip", True)))
    vectorize = bool(params.get("vectorize", True))
    min_obj_area = float(params.get("minObjectAreaM2") or 0.0)
    device_pref = str(params.get("device") or "auto").lower()
    device = torch.device("cuda" if (device_pref not in ("cpu", "false") and torch.cuda.is_available()) else "cpu")
    out_name = str(params.get("outputName") or params.get("output_name") or f"{nm}_{'ObjDet' if task == 'object_detect' else 'SegUNet'}")

    # Per-band z-score normalization over valid pixels only
    norm_arr = np.zeros_like(arr, dtype=np.float32)
    for bi in range(c):
        b = arr[bi]
        v = b[valid_mask]
        if v.size:
            norm_arr[bi] = np.where(valid_mask, (b - float(np.mean(v))) / (float(np.std(v)) + 1e-6), 0.0)

    loss_history: list[float] = []
    acc_history: list[float] = []
    val_loss_history: list[float] = []
    val_acc_history: list[float] = []
    eval_note = ""
    model_desc = ""
    palette: dict[int, tuple[str, str]] = {}
    class_ids: list[int] = []
    saved_pt: Path | None = None
    roi_save_path: Path | None = None
    oa: float | None = None
    miou: float | None = None
    classes_arr_pred: np.ndarray | None = None
    item_id, item_dir = create_item_dir(workspace_dir, prefix="rs_seg")

    def _predict_probs_torch(net: Any, use_c: int, n_out: int, patch: np.ndarray) -> np.ndarray:
        """patch: (C, T, T) -> probability map (n_out, T, T) with optional flip TTA."""
        x = torch.from_numpy(patch[None, :use_c]).to(device)
        with torch.no_grad():
            p = torch.softmax(net(x), dim=1)
            if tta_flip:
                p_h = torch.flip(torch.softmax(net(torch.flip(x, [3])), dim=1), [3])
                p_v = torch.flip(torch.softmax(net(torch.flip(x, [2])), dim=1), [2])
                p = (p + p_h + p_v) / 3.0
        return p[0].cpu().numpy().astype(np.float32)

    def _sliding_window(predict_tile: Any, n_out: int) -> np.ndarray:
        stride = max(4, tile_size - overlap)
        probs_acc = np.zeros((n_out, h, w), dtype=np.float32)
        w_acc = np.zeros((h, w), dtype=np.float32)
        win1d = np.maximum(0.05, np.hanning(tile_size))
        win2d = np.outer(win1d, win1d).astype(np.float32)
        for y0 in range(0, h, stride):
            for x0 in range(0, w, stride):
                y1, x1 = min(h, y0 + tile_size), min(w, x0 + tile_size)
                th, tw = y1 - y0, x1 - x0
                patch = np.zeros((c, tile_size, tile_size), dtype=np.float32)
                patch[:, :th, :tw] = norm_arr[:, y0:y1, x0:x1]
                probs = predict_tile(patch)
                wgt = win2d[:th, :tw]
                probs_acc[:, y0:y1, x0:x1] += probs[:, :th, :tw] * wgt[None]
                w_acc[y0:y1, x0:x1] += wgt
        return probs_acc / np.maximum(w_acc[None], 1e-6)

    if model_source == "custom_weights":
        if not weights_path or not Path(weights_path).exists():
            raise ValueError(f"未找到自定义权重文件：{weights_path}。请输入本机真实 .onnx / .pt / .pth 权重路径。")
        wp = Path(weights_path)
        ext = wp.suffix.lower()
        if ext == ".onnx":
            try:
                import onnxruntime as ort  # type: ignore
            except Exception as exc:
                raise RuntimeError("加载 .onnx 权重需要安装 onnxruntime（pip install onnxruntime）。") from exc
            sess = ort.InferenceSession(str(wp), providers=["CPUExecutionProvider"])
            inp = sess.get_inputs()[0]
            in_ch = inp.shape[1] if len(inp.shape) >= 2 and isinstance(inp.shape[1], int) else c
            use_c = max(1, min(c, int(in_ch)))

            def _pred_onnx(patch: np.ndarray) -> np.ndarray:
                x = patch[None, :use_c]
                out = sess.run(None, {inp.name: x.astype(np.float32)})[0]
                logits = np.asarray(out, dtype=np.float32)[0]
                if logits.ndim != 3:
                    raise ValueError("ONNX 输出需为 (N, C, H, W) 或 (N, H, W) 形状。")
                if logits.shape[0] == 1:
                    p1 = _sigmoid(logits[0])
                    return np.stack([1.0 - p1, p1], axis=0)
                return _softmax_np(logits)

            probe = _pred_onnx(np.zeros((c, tile_size, tile_size), dtype=np.float32))
            n_out = int(probe.shape[0])
            probs = _sliding_window(_pred_onnx, n_out)
            if n_out == 2:
                # 单通道二值输出：0=背景, 1=前景目标
                class_ids = [0, 1]
                palette = {0: ("Background", "#E2E8F0"), 1: ("Foreground", "#3B82F6")}
                pred_map = np.where(probs.argmax(axis=0) == 1, 1, 0).astype(np.int32)
            else:
                class_ids = list(range(1, n_out + 1))
                palette = {cid: (f"Segment {cid}", ["#3B82F6", "#EF4444", "#22C55E", "#F59E0B", "#8B5CF6", "#06B6D4"][i % 6]) for i, cid in enumerate(class_ids)}
                pred_map = (probs.argmax(axis=0) + 1).astype(np.int32)
            model_desc = f"ONNX Runtime ({wp.name} · {use_c}ch → {n_out}cls · Tile {tile_size})"
        elif ext in (".pt", ".pth"):
            net = None
            use_c = c
            n_out = 0
            try:
                loaded = torch.jit.load(str(wp), map_location=device)
                loaded.eval()
                net = loaded
                with torch.no_grad():
                    probe_out = net(torch.zeros(1, c, tile_size, tile_size, device=device))
                if isinstance(probe_out, dict) and "out" in probe_out:
                    probe_out = probe_out["out"]
                if probe_out.ndim != 4 or int(probe_out.shape[1]) < 2:
                    raise ValueError("TorchScript 模型输出需为 (N, C>=2, H, W) 类别 logits 张量。")
                n_out = int(probe_out.shape[1])
                model_desc = f"PyTorch TorchScript ({wp.name} · Tile {tile_size})"
            except Exception:
                # Try loading as a SpectralUNet state_dict: infer channels / classes / width from tensors
                try:
                    state = torch.load(str(wp), map_location=device, weights_only=True)
                except Exception as exc:
                    raise ValueError(
                        f"无法加载权重 {wp.name}：既不是有效 TorchScript，也不是可读取的 state_dict（{exc}）。"
                        " 请提供 torch.jit.trace/save 导出的 TorchScript、本工具保存的 SpectralUNet 权重，或 .onnx 模型。"
                    ) from exc
                if not isinstance(state, dict) or "enc1.0.weight" not in state or "head.weight" not in state:
                    raise ValueError(
                        f"权重 {wp.name} 的 state_dict 结构与内置 SpectralUNet 不匹配，无法重建网络。"
                        " 请改用 ONNX 或 TorchScript。"
                    )
                ch_w = int(state["enc1.0.weight"].shape[0])
                in_w = int(state["enc1.0.weight"].shape[1])
                n_cls_w = int(state["head.weight"].shape[0])
                net = _build_spectral_unet(torch, nn, F, in_w, n_cls_w, ch_w).to(device)
                net.load_state_dict(state)
                net.eval()
                use_c = min(c, in_w)
                n_out = n_cls_w if n_cls_w > 1 else 2
                model_desc = f"SpectralUNet state_dict ({wp.name} · {use_c}ch → {n_cls_w}cls · Tile {tile_size})"
            torch.manual_seed(seed)
            if n_out <= 1:
                raise ValueError("模型输出类别数不足，无法进行语义分割推理。")
            probs = _sliding_window(lambda patch: _predict_probs_torch(net, use_c, n_out, patch), n_out)
            class_ids = list(range(1, n_out + 1))
            palette = {cid: (f"Segment {cid}", ["#3B82F6", "#EF4444", "#22C55E", "#F59E0B", "#8B5CF6", "#06B6D4"][i % 6]) for i, cid in enumerate(class_ids)}
            pred_map = (probs.argmax(axis=0) + 1).astype(np.int32)
        else:
            raise ValueError("仅支持 .onnx / .pt / .pth 权重文件。")
        pred_map = np.where(valid_mask, pred_map, 0).astype(np.int32)
        eval_note = "外部权重推理（无标注验证集）"
    else:
        # Resolve ROI annotations
        roi_gdf: gpd.GeoDataFrame | None = None
        roi_geojson = params.get("roiGeojson")
        roi_layer_name = str(params.get("roiLayerName") or "").strip()
        class_field = str(params.get("classField") or "").strip()
        if isinstance(roi_geojson, dict) and roi_geojson.get("features"):
            roi_gdf = gpd.GeoDataFrame.from_features(roi_geojson["features"], crs="EPSG:4326")
        elif roi_layer_name and roi_layer_name in studio._layer_gdfs:
            roi_gdf = studio._layer_gdfs[roi_layer_name].copy()
        elif params.get("roiFilePath") and Path(str(params["roiFilePath"])).exists():
            roi_gdf = gpd.read_file(str(params["roiFilePath"]))
        if roi_gdf is None or len(roi_gdf) == 0:
            raise ValueError("语义分割训练需要 ROI 标注样本（请选择 ROI 矢量图层 / 手绘 ROI，或切换 modelSource='custom_weights' 加载 .onnx/.pt 权重）。")
        if roi_gdf.crs is None:
            roi_gdf = roi_gdf.set_crs("EPSG:4326")
        if crs and str(roi_gdf.crs).upper() != str(crs).upper():
            roi_gdf = roi_gdf.to_crs(crs)
        if not class_field or class_field not in roi_gdf.columns:
            cands = [class_field] if class_field else []
            cands += ["lcz_id", "lulc_id", "class_id", "class", "label", "code", "id"]
            class_field = next((col for col in cands if col and col in roi_gdf.columns), [c for c in roi_gdf.columns if c != roi_gdf.geometry.name][0])
        roi_gdf = roi_gdf.reset_index(drop=True)
        raw = roi_gdf[class_field]
        num = pd.to_numeric(raw, errors="coerce")
        if bool(num.notna().any()) and float(num.notna().mean()) >= 0.95 and bool(np.all(np.mod(num.dropna().to_numpy(), 1) == 0)):
            cid_vals = num.fillna(0).astype(int)
            keep = (cid_vals > 0) & roi_gdf.geometry.notna() & ~roi_gdf.geometry.is_empty
            roi_gdf = roi_gdf[keep].reset_index(drop=True)
            roi_gdf["_cid"] = cid_vals[keep].to_numpy(dtype=int)
        else:
            txt = raw.astype(str).str.strip()
            uniq = sorted(v for v in txt.unique().tolist() if v and v.lower() != "nan")
            n2i = {name: i + 1 for i, name in enumerate(uniq)}
            keep = txt.isin(uniq) & roi_gdf.geometry.notna() & ~roi_gdf.geometry.is_empty
            roi_gdf = roi_gdf[keep].reset_index(drop=True)
            roi_gdf["_cid"] = txt[keep].map(n2i).astype(int).to_numpy()
        class_ids = sorted(int(v) for v in roi_gdf["_cid"].unique().tolist())
        if len(class_ids) < 2:
            raise ValueError("语义分割至少需要 2 个不同类别的标注区域。")
        cls_to_idx = {cid: i for i, cid in enumerate(class_ids)}
        for cid in class_ids:
            palette[cid] = LCZ_CLASSES.get(cid) or LULC_CLASSES.get(cid) or (f"Class {cid}", ["#3B82F6", "#EF4444", "#22C55E", "#F59E0B", "#8B5CF6", "#06B6D4"][cls_to_idx[cid] % 6])

        label_mask = rasterize(
            [(g, cls_to_idx[int(v)]) for g, v in zip(roi_gdf.geometry, roi_gdf["_cid"]) if g is not None and not g.is_empty],
            out_shape=(h, w), transform=transform, fill=-100, dtype=np.int64,
        )
        group_mask = rasterize(
            [(g, i + 1) for i, g in enumerate(roi_gdf.geometry) if g is not None and not g.is_empty],
            out_shape=(h, w), transform=transform, fill=0, dtype=np.int32,
        )
        labeled = (label_mask >= 0) & valid_mask
        if int(labeled.sum()) < 25:
            raise ValueError("标注多边形与影像重叠的有效标注像元不足（<25 像元）。")

        # Spatial hold-out: reserve selected ROI polygons (per class, proportional to val_ratio) for validation
        val_mask = np.zeros((h, w), dtype=bool)
        if val_ratio > 0:
            rng_g = np.random.default_rng(seed)
            val_groups: set[int] = set()
            for k in range(len(class_ids)):
                grp_ids = sorted(int(v) for v in np.unique(group_mask[labeled & (label_mask == k)]).tolist())
                if len(grp_ids) >= 2:
                    n_take = max(1, int(round(len(grp_ids) * val_ratio)))
                    n_take = min(n_take, len(grp_ids) - 1)
                    pick = rng_g.choice(grp_ids, size=n_take, replace=False).tolist()
                    val_groups.update(int(v) for v in pick)
            if val_groups:
                val_mask = np.isin(group_mask, sorted(val_groups)) & labeled
        train_mask = labeled & ~val_mask
        # Guarantee every class remains represented in training; otherwise move that class back to train
        for k in range(len(class_ids)):
            if not (train_mask & (label_mask == k)).any():
                val_mask[label_mask == k] = False
                train_mask = labeled & ~val_mask
        if int(val_mask.sum()) < 20 or len(np.unique(label_mask[val_mask]).tolist()) < 2:
            val_mask = np.zeros((h, w), dtype=bool)
            eval_note = "训练集内拟合（未形成有效图斑留出集）"
        else:
            eval_note = f"按 ROI 图斑留出验证（{len(np.unique(group_mask[val_mask]).tolist())} 个验证图斑）"
        train_labels = np.where(train_mask, label_mask, -100).astype(np.int64)
        val_labels = np.where(val_mask, label_mask, -100).astype(np.int64)

        torch.manual_seed(seed)
        np.random.seed(seed)
        net = _build_spectral_unet(torch, nn, F, c, len(class_ids), base_channels).to(device)
        opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=1e-4)
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
        criterion = nn.CrossEntropyLoss(ignore_index=-100)

        # Candidate tiles containing at least one training pixel
        stride_tr = max(16, tile_size - overlap)
        tiles: list[tuple[int, int, int, int]] = []
        for y0 in range(0, h, stride_tr):
            for x0 in range(0, w, stride_tr):
                y1, x1 = min(h, y0 + tile_size), min(w, x0 + tile_size)
                if (train_labels[y0:y1, x0:x1] >= 0).any():
                    tiles.append((y0, x0, y1, x1))
        if not tiles:
            raise ValueError("训练标注未落入任何切片，请检查 ROI 与影像空间范围。")
        max_tiles_epoch = max(1, min(len(tiles), int(params.get("maxTilesPerEpoch") or 32)))
        rng = np.random.default_rng(seed)
        best_val = -1.0
        best_state = None

        for ep in range(epochs):
            net.train()
            order = rng.permutation(len(tiles))
            if len(order) > max_tiles_epoch:
                order = order[:max_tiles_epoch]
            ep_loss_w = 0.0
            ep_loss_sum = 0.0
            ep_correct = 0
            ep_total = 0
            for b0 in range(0, len(order), batch_tiles):
                keep_idx = order[b0:b0 + batch_tiles]
                xb = np.zeros((len(keep_idx), c, tile_size, tile_size), dtype=np.float32)
                yb = np.full((len(keep_idx), tile_size, tile_size), -100, dtype=np.int64)
                for j, ti in enumerate(keep_idx):
                    y0, x0, y1, x1 = tiles[int(ti)]
                    th, tw = y1 - y0, x1 - x0
                    xb[j, :, :th, :tw] = norm_arr[:, y0:y1, x0:x1]
                    yb[j, :th, :tw] = train_labels[y0:y1, x0:x1]
                xt = torch.from_numpy(xb).to(device)
                yt = torch.from_numpy(yb).to(device)
                opt.zero_grad()
                logits = net(xt)
                loss = criterion(logits, yt)
                loss.backward()
                opt.step()
                with torch.no_grad():
                    m = yt >= 0
                    n_px = int(m.sum().item())
                    ep_loss_sum += float(loss.item()) * max(1, n_px)
                    ep_loss_w += max(1, n_px)
                    ep_correct += int((logits.argmax(dim=1)[m] == yt[m]).sum().item())
                    ep_total += n_px
            sched.step()
            loss_history.append(round(ep_loss_sum / max(1, ep_loss_w), 4))
            acc_history.append(round(ep_correct / max(1, ep_total) * 100.0, 2))

            if val_mask.any():
                net.eval()
                v_loss_sum, v_batches, v_correct, v_total = 0.0, 0, 0, 0
                with torch.no_grad():
                    for y0 in range(0, h, tile_size):
                        for x0 in range(0, w, tile_size):
                            y1, x1 = min(h, y0 + tile_size), min(w, x0 + tile_size)
                            if not (val_labels[y0:y1, x0:x1] >= 0).any():
                                continue
                            th, tw = y1 - y0, x1 - x0
                            xb2 = np.zeros((1, c, tile_size, tile_size), dtype=np.float32)
                            xb2[0, :, :th, :tw] = norm_arr[:, y0:y1, x0:x1]
                            logits = net(torch.from_numpy(xb2).to(device))[:, :, :th, :tw]
                            yt2 = torch.from_numpy(val_labels[y0:y1, x0:x1][None]).to(device)
                            v_loss = criterion(logits, yt2)
                            v_loss_sum += float(v_loss.item())
                            v_batches += 1
                            m2 = yt2 >= 0
                            v_correct += int((logits.argmax(dim=1)[m2] == yt2[m2]).sum().item())
                            v_total += int(m2.sum().item())
                val_loss_history.append(round(v_loss_sum / max(1, v_batches), 4))
                val_acc = v_correct / max(1, v_total) * 100.0
                val_acc_history.append(round(val_acc, 2))
                if val_acc >= best_val:
                    best_val = val_acc
                    best_state = {k: v.detach().cpu().clone() for k, v in net.state_dict().items()}

        if best_state is not None:
            net.load_state_dict(best_state)
        net.eval()

        # Sliding-window inference with cosine window blending and optional flip TTA
        probs = _sliding_window(lambda patch: _predict_probs_torch(net, c, len(class_ids), patch), len(class_ids))
        classes_arr = np.array(class_ids, dtype=np.int32)
        pred_idx = probs.argmax(axis=0)
        pred_map = np.where(valid_mask, classes_arr[pred_idx], 0).astype(np.int32)
        classes_arr_pred = classes_arr
        model_desc = f"PyTorch SpectralUNet (3-level U-Net · {c}ch → {len(class_ids)}cls · {device.type.upper()} · Tile {tile_size})"

        saved_pt = item_dir / f"{out_name}_unet.pth"
        torch.save(net.state_dict(), saved_pt)
        roi_save_path = item_dir / "seg_training_rois.geojson"
        roi_gdf.to_crs("EPSG:4326").to_file(roi_save_path, driver="GeoJSON")

        # Real validation accuracy / mIoU on held-out ROI polygons (or clearly-labelled train fit)
        eval_mask = val_mask if val_mask.any() else train_mask
        gt_eval = label_mask[eval_mask] + 1
        pr_eval = pred_idx[eval_mask] + 1
        oa = float(np.mean(gt_eval == pr_eval)) if gt_eval.size else 0.0
        ious = []
        for k in range(1, len(class_ids) + 1):
            inter = int(((gt_eval == k) & (pr_eval == k)).sum())
            union = int(((gt_eval == k) | (pr_eval == k)).sum())
            if union > 0:
                ious.append(inter / union)
        miou = float(np.mean(ious)) if ious else 0.0

    # GeoTIFF output
    out_tif = item_dir / f"{out_name}.tif"
    with rasterio.open(
        out_tif, "w", driver="GTiff", height=h, width=w, count=1, dtype="uint8",
        crs=crs or "EPSG:4326", transform=transform, nodata=0, compress="lzw",
    ) as dst:
        dst.write(pred_map.astype(np.uint8), 1)
        dst.set_band_description(1, "Seg_Mask")

    bounds_4326 = meta.get("bounds_4326") or [116.28, 39.84, 116.50, 40.00]
    # Ensure every predicted class id has a palette entry
    for cid in sorted(int(v) for v in np.unique(pred_map).tolist() if int(v) > 0):
        if cid not in palette:
            palette[cid] = (f"Class {cid}", "#3B82F6")
    if not palette:
        palette[1] = ("Background", "#E2E8F0")
    img_b64, rstats = render_categorical_png(pred_map, palette, nodata=0)
    layer = studio.add_categorical_raster(
        path=str(out_tif), name=out_name, image_b64=img_b64, stats=rstats,
        bounds_4326=bounds_4326, crs=str(crs or "EPSG:4326"), array=pred_map, opacity=0.80,
    )

    extra_files: list[Path] = []
    if saved_pt is not None:
        extra_files.append(saved_pt)
    if roi_save_path is not None:
        extra_files.append(roi_save_path)

    # Object extraction / polygonization with physical geometry metrics
    vec_layer_name = None
    object_count = 0
    if vectorize or task == "object_detect":
        feats = []
        for geom_dict, val in rio_shapes(pred_map.astype(np.int32), mask=(pred_map > 0), transform=transform):
            g = shape(geom_dict)
            if g.is_empty:
                continue
            cid = int(val)
            cname = palette.get(cid, (f"Object_{cid}", ""))[0]
            feats.append({"class_id": cid, "class_name": cname, "geometry": g})
        if feats:
            vgdf = gpd.GeoDataFrame(feats, crs=crs or "EPSG:4326")
            utm = vgdf.estimate_utm_crs() if hasattr(vgdf, "estimate_utm_crs") else "EPSG:3857"
            v_utm = vgdf.to_crs(utm)
            vgdf["area_m2"] = v_utm.geometry.area.round(1)
            vgdf["perimeter_m"] = v_utm.geometry.length.round(1)
            vgdf["compactness"] = (4.0 * math.pi * v_utm.geometry.area / np.maximum(v_utm.geometry.length ** 2, 1e-6)).round(3)
            if min_obj_area > 0:
                vgdf = vgdf[vgdf["area_m2"] >= min_obj_area].copy().reset_index(drop=True)
            elif task == "object_detect" and len(vgdf) > 3:
                # drop the smallest 25% speckles for cleaner object instances
                cut = float(vgdf["area_m2"].quantile(0.25))
                vgdf = vgdf[vgdf["area_m2"] >= cut].copy().reset_index(drop=True)
            vgdf["obj_id"] = range(1, len(vgdf) + 1)
            object_count = int(len(vgdf))
            if object_count > 0:
                vec_path = item_dir / f"{out_name}_objects.geojson"
                vgdf.to_crs("EPSG:4326").to_file(vec_path, driver="GeoJSON")
                extra_files.append(vec_path)
                vec_layer_name = f"{out_name}_{'识别目标' if task == 'object_detect' else '分割矢量'}"
                studio.add_layer(vgdf, name=vec_layer_name, color_by="class_id", cmap="Spectral", opacity=0.45)

    # Training curves + class share figure
    fig_obj = None
    preview_url = img_b64
    classes_tbl: list[dict[str, Any]] = []
    for cid, cnt in zip(*[x.tolist() for x in np.unique(pred_map[pred_map > 0], return_counts=True)]):
        classes_tbl.append({
            "class_id": int(cid),
            "class_name": palette.get(int(cid), (f"Class {cid}", ""))[0],
            "pixels": int(cnt),
            "share_pct": round(float(cnt) / max(1, int((pred_map > 0).sum())) * 100.0, 2),
        })
    if loss_history:
        fig, ax1 = plt.subplots(figsize=(6.4, 3.9), facecolor="#ffffff")
        ep_x = list(range(1, len(loss_history) + 1))
        ax1.plot(ep_x, loss_history, "-o", color="#DC2626", markersize=3.5, lw=1.6, label="Train Loss")
        if val_loss_history:
            ax1.plot(ep_x, val_loss_history, "--s", color="#F59E0B", markersize=3.5, lw=1.4, label="Val Loss")
        ax1.set_xlabel("Epoch", fontsize=9.5, fontweight="bold")
        ax1.set_ylabel("Cross-Entropy Loss", color="#DC2626", fontsize=9.5, fontweight="bold")
        ax1.grid(True, linestyle=":", alpha=0.45)
        ax2 = ax1.twinx()
        ax2.plot(ep_x, acc_history, "-s", color="#2563EB", markersize=3.5, lw=1.6, label="Train Acc (%)")
        if val_acc_history:
            ax2.plot(ep_x, val_acc_history, "--^", color="#059669", markersize=3.5, lw=1.4, label="Val Acc (%)")
        ax2.set_ylabel("Pixel Accuracy (%)", color="#2563EB", fontsize=9.5, fontweight="bold")
        h1, l1 = ax1.get_legend_handles_labels()
        h2, l2 = ax2.get_legend_handles_labels()
        ax1.legend(h1 + h2, l1 + l2, loc="best", fontsize=8)
        ax1.set_title(f"SpectralUNet Training History ({device.type.upper()}, {eval_note})", fontsize=10, fontweight="bold")
        fig.tight_layout()
        fig_path = item_dir / "unet_training_curve.png"
        fig.savefig(fig_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=220, bbox_inches="tight", facecolor="#ffffff")
        buf.seek(0)
        preview_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        plt.close(fig)
        extra_files.append(fig_path)
        fig_obj = {
            "id": f"fig_seg_{int(datetime.now().timestamp() * 1000)}",
            "title": f"PyTorch 语义分割训练曲线 ({nm})",
            "category": "rs",
            "imageUrl": preview_url,
            "language": "python",
            "mappedLayerName": out_name,
            "metricsSummary": f"Val Acc={val_acc_history[-1] if val_acc_history else acc_history[-1]:.1f}% · Tile={tile_size}px · {eval_note}",
            "createdAt": datetime.now().strftime("%H:%M:%S"),
        }

    src_path_str = str(meta.get("path") or out_tif).replace("\\", "/")
    out_tif_str = str(out_tif).replace("\\", "/")
    class_names_py = "{" + ", ".join(f"{int(cid)}: {json.dumps(palette[cid][0], ensure_ascii=False)}" for cid in sorted(palette)) + "}"
    if model_source == "custom_weights":
        full_code = _build_dl_custom_weights_code(
            src_path_str, weights_path.replace("\\", "/"), out_tif_str, out_name,
            c, tile_size, overlap, bool(tta_flip), class_names_py, pred_map,
        )
    else:
        full_code = _build_dl_unet_code(
            nm, src_path_str, str(roi_save_path).replace("\\", "/") if roi_save_path else "", out_tif_str, out_name,
            c, tile_size, overlap, epochs, lr, base_channels, val_ratio, seed, bool(tta_flip),
            class_names_py, eval_note,
            float(oa) if oa is not None else 0.0, float(miou) if miou is not None else 0.0,
        )
    if fig_obj:
        fig_obj["sourceCode"] = full_code

    m_oa = float(oa) * 100.0 if oa is not None else None
    m_miou = float(miou) * 100.0 if miou is not None else None
    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"{'遥感目标识别' if task == 'object_detect' else '遥感语义分割'} · {nm}",
        category="rs_segment",
        summary=f"{model_desc} · {eval_note} · {object_count}个矢量化图斑",
        file_path=out_tif,
        extra_files=extra_files,
        layer_name=out_name,
        layer_type="raster",
        preview_data_url=preview_url,
        metrics={
            "task": task,
            "model": model_desc,
            "device": device.type,
            "tileSize": tile_size,
            "overlap": overlap,
            "evalNote": eval_note,
            "validOA": round(m_oa, 2) if m_oa is not None else None,
            "validMIoU": round(m_miou, 2) if m_miou is not None else None,
            "finalLoss": loss_history[-1] if loss_history else None,
            "objectCount": object_count,
        },
        source_code=full_code,
        tags=["RS", "DeepLearning", task, nm],
    )

    return {
        "ok": True,
        "task": task,
        "model": model_desc,
        "device": device.type,
        "evalNote": eval_note,
        "oa": round(m_oa, 2) if m_oa is not None else None,
        "miou": round(m_miou, 2) if m_miou is not None else None,
        "lossHistory": loss_history,
        "accHistory": acc_history,
        "valLossHistory": val_loss_history,
        "valAccHistory": val_acc_history,
        "objectCount": object_count,
        "classes": classes_tbl,
        "figure": fig_obj,
        "layer": layer,
        "vectorLayerName": vec_layer_name,
        "layers": studio.all_layers(),
        "generatedCode": full_code,
        "vaultItem": vault_entry,
    }


def _softmax_np(x: np.ndarray, axis: int = 0) -> np.ndarray:
    m = np.max(x, axis=axis, keepdims=True)
    e = np.exp(np.clip(x - m, -60.0, 60.0))
    return (e / np.sum(e, axis=axis, keepdims=True)).astype(np.float32)


def _build_dl_unet_code(
    nm: str, raster_path: str, roi_path: str, out_path: str, out_name: str,
    channels: int, tile_size: int, overlap: int, epochs: int, lr: float, base_ch: int,
    val_ratio: float, seed: int, tta: bool, class_names_py: str,
    eval_note: str, oa: float, miou: float,
) -> str:
    template = r'''# ==============================================================================
# GIS Studio — PyTorch SpectralUNet 滑窗语义分割完整脚本（训练 + 验证 + 滑窗推理）
# 影像: @@NM@@ (@@C@@ bands) | Tile=@@TILE@@ Overlap=@@OVERLAP@@ Epochs=@@EPOCHS@@ LR=@@LR@@ BaseCh=@@CH@@
# 验证方式: @@EVAL_NOTE@@ | OA=@@OA@@% | mIoU=@@MIOU@@%
# ==============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
import rasterio
from rasterio.features import rasterize
import torch
import torch.nn as nn
import torch.nn.functional as F

raster_path = r"@@RASTER@@"
roi_path    = r"@@ROI@@"
out_path    = r"@@OUT@@"
tile_size   = @@TILE@@
overlap     = @@OVERLAP@@
epochs      = @@EPOCHS@@
lr          = @@LR@@
base_ch     = @@CH@@
val_ratio   = @@VALR@@
seed        = @@SEED@@
use_tta     = @@TTA@@
class_names = @@CLASS_NAMES@@

def conv_block(ci, co):
    return nn.Sequential(
        nn.Conv2d(ci, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
        nn.Conv2d(co, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
    )

class SpectralUNet(nn.Module):
    def __init__(self, in_ch, n_cls, ch=24):
        super().__init__()
        self.enc1 = conv_block(in_ch, ch)
        self.enc2 = conv_block(ch, ch * 2)
        self.enc3 = conv_block(ch * 2, ch * 4)
        self.reduce3 = nn.Sequential(nn.Conv2d(ch * 4, ch * 2, 1, bias=False), nn.BatchNorm2d(ch * 2), nn.ReLU(inplace=True))
        self.dec2 = conv_block(ch * 4, ch * 2)
        self.reduce2 = nn.Sequential(nn.Conv2d(ch * 2, ch, 1, bias=False), nn.BatchNorm2d(ch), nn.ReLU(inplace=True))
        self.dec1 = conv_block(ch * 2, ch)
        self.head = nn.Conv2d(ch, n_cls, 1)

    def forward(self, x):
        e1 = self.enc1(x)
        e2 = self.enc2(F.max_pool2d(e1, 2, ceil_mode=True))
        e3 = self.enc3(F.max_pool2d(e2, 2, ceil_mode=True))
        u2 = self.reduce3(F.interpolate(e3, size=e2.shape[-2:], mode="bilinear", align_corners=False))
        d2 = self.dec2(torch.cat([u2, e2], dim=1))
        u1 = self.reduce2(F.interpolate(d2, size=e1.shape[-2:], mode="bilinear", align_corners=False))
        d1 = self.dec1(torch.cat([u1, e1], dim=1))
        return self.head(d1)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
torch.manual_seed(seed)
np.random.seed(seed)

# 1. 读取影像 + 按有效像元做波段 z-score 标准化
with rasterio.open(raster_path) as src:
    cube = src.read().astype(np.float32)
    transform, crs, profile = src.transform, src.crs, src.profile.copy()
    if src.nodata is not None and np.isfinite(src.nodata):
        cube = np.where(np.isclose(cube, float(src.nodata)), np.nan, cube)
C, H, W = cube.shape
valid_mask = np.all(np.isfinite(cube), axis=0)
norm = np.zeros_like(cube, dtype=np.float32)
for b in range(C):
    v = cube[b][valid_mask]
    norm[b] = np.where(valid_mask, (cube[b] - float(v.mean())) / (float(v.std()) + 1e-6), 0.0)

# 2. ROI 栅格化 + 按多边形分组留出验证集
rois = gpd.read_file(roi_path)
if rois.crs is None:
    rois = rois.set_crs("EPSG:4326")
if crs and str(rois.crs).upper() != str(crs).upper():
    rois = rois.to_crs(crs)
raw = rois["_cid"]
cids = pd.to_numeric(raw, errors="coerce")
if cids.isna().all():
    txt = raw.astype(str).str.strip()
    uniq = sorted(v for v in txt.unique() if v and v.lower() != "nan")
    name_to_id = {v: i + 1 for i, v in enumerate(uniq)}
    cids = txt.map(name_to_id)
cids = cids.fillna(0).astype(int)
keep = (cids > 0) & rois.geometry.notna() & (~rois.geometry.is_empty)
rois, cids = rois[keep].reset_index(drop=True), cids[keep].reset_index(drop=True)
classes = sorted(cids.unique().tolist())
c2i = {c: i for i, c in enumerate(classes)}
classes_arr = np.array(classes, dtype=np.int32)
label_mask = rasterize([(g, c2i[int(v)]) for g, v in zip(rois.geometry, cids)],
                       out_shape=(H, W), transform=transform, fill=-100, dtype=np.int64)
grp_mask = rasterize([(g, i + 1) for i, g in enumerate(rois.geometry)],
                     out_shape=(H, W), transform=transform, fill=0, dtype=np.int32)
labeled = (label_mask >= 0) & valid_mask
val_mask = np.zeros((H, W), dtype=bool)
if val_ratio > 0:
    rng_g = np.random.default_rng(seed)
    val_groups = set()
    for k in range(len(classes)):
        gs = sorted(int(v) for v in np.unique(grp_mask[labeled & (label_mask == k)]).tolist())
        if len(gs) >= 2:
            n_take = min(max(1, int(round(len(gs) * val_ratio))), len(gs) - 1)
            val_groups.update(int(v) for v in rng_g.choice(gs, size=n_take, replace=False).tolist())
    if val_groups:
        val_mask = np.isin(grp_mask, sorted(val_groups)) & labeled
train_mask = labeled & ~val_mask
for k in range(len(classes)):
    if not (train_mask & (label_mask == k)).any():
        val_mask[label_mask == k] = False
        train_mask = labeled & ~val_mask
train_labels = np.where(train_mask, label_mask, -100).astype(np.int64)
val_labels = np.where(val_mask, label_mask, -100).astype(np.int64)

# 3. 切片训练（每轮随机抽取含标注像元的切片，按标注像元加权损失）
net = SpectralUNet(C, len(classes), base_ch).to(device)
opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=1e-4)
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
criterion = nn.CrossEntropyLoss(ignore_index=-100)
stride_tr = max(16, tile_size - overlap)
tiles = []
for y0 in range(0, H, stride_tr):
    for x0 in range(0, W, stride_tr):
        y1, x1 = min(H, y0 + tile_size), min(W, x0 + tile_size)
        if (train_labels[y0:y1, x0:x1] >= 0).any():
            tiles.append((y0, x0, y1, x1))
rng = np.random.default_rng(seed)
max_tiles = min(len(tiles), 32)
for ep in range(epochs):
    net.train()
    order = rng.permutation(len(tiles))[:max_tiles]
    for ti in order:
        y0, x0, y1, x1 = tiles[ti]
        th, tw = y1 - y0, x1 - x0
        xb = torch.zeros(1, C, tile_size, tile_size, device=device)
        xb[0, :, :th, :tw] = torch.from_numpy(norm[:, y0:y1, x0:x1]).to(device)
        yb = torch.full((1, tile_size, tile_size), -100, dtype=torch.long, device=device)
        yb[0, :th, :tw] = torch.from_numpy(train_labels[y0:y1, x0:x1]).to(device)
        opt.zero_grad()
        loss = criterion(net(xb), yb)
        loss.backward()
        opt.step()
    sched.step()
    if (ep + 1) % 4 == 0 or ep == epochs - 1:
        print(f"epoch {ep + 1}/{epochs} loss={float(loss.item()):.4f}")

# 4. 滑窗推理（余弦窗加权拼接 + 可选水平/垂直翻转 TTA）
net.eval()
stride = max(4, tile_size - overlap)
win1d = np.maximum(0.05, np.hanning(tile_size))
win2d = np.outer(win1d, win1d).astype(np.float32)
prob_acc = np.zeros((len(classes), H, W), dtype=np.float32)
w_acc = np.zeros((H, W), dtype=np.float32)
with torch.no_grad():
    for y0 in range(0, H, stride):
        for x0 in range(0, W, stride):
            y1, x1 = min(H, y0 + tile_size), min(W, x0 + tile_size)
            th, tw = y1 - y0, x1 - x0
            xb = np.zeros((1, C, tile_size, tile_size), dtype=np.float32)
            xb[0, :, :th, :tw] = norm[:, y0:y1, x0:x1]
            xt = torch.from_numpy(xb).to(device)
            p = torch.softmax(net(xt), dim=1)
            if use_tta:
                p_h = torch.flip(torch.softmax(net(torch.flip(xt, [3])), dim=1), [3])
                p_v = torch.flip(torch.softmax(net(torch.flip(xt, [2])), dim=1), [2])
                p = (p + p_h + p_v) / 3.0
            wgt = win2d[:th, :tw]
            prob_acc[:, y0:y1, x0:x1] += p[0, :, :th, :tw].cpu().numpy() * wgt[None]
            w_acc[y0:y1, x0:x1] += wgt
prob_mean = prob_acc / np.maximum(w_acc[None], 1e-6)
pred = np.where(valid_mask, classes_arr[prob_mean.argmax(axis=0)], 0).astype("uint8")

# 5. 验证集精度（留出图斑）与 GeoTIFF 写出
if val_mask.any():
    gt_v = label_mask[val_mask] + 1
    pr_v = prob_mean.argmax(axis=0)[val_mask] + 1
    oa = float(np.mean(gt_v == pr_v))
    ious = []
    for k in range(1, len(classes) + 1):
        inter = int(((gt_v == k) & (pr_v == k)).sum())
        union = int(((gt_v == k) | (pr_v == k)).sum())
        if union > 0:
            ious.append(inter / union)
    print(f"留出验证 OA={oa*100:.2f}% | mIoU={np.mean(ious)*100 if ious else 0:.2f}%")
profile.update(count=1, dtype="uint8", nodata=0, compress="lzw")
with rasterio.open(out_path, "w", **profile) as dst:
    dst.write(pred, 1)
    dst.set_band_description(1, "Seg_Mask")
studio.add_raster(out_path, name="@@OUTNAME@@", render_mode="categorical", cmap="tab10", class_names=class_names, opacity=0.82)
print(f"[语义分割完成] 输出={out_path}")
'''
    reps = {
        "NM": nm, "C": str(channels), "TILE": str(tile_size), "OVERLAP": str(overlap),
        "EPOCHS": str(epochs), "LR": str(lr), "CH": str(base_ch), "VALR": str(val_ratio),
        "SEED": str(seed), "TTA": "True" if tta else "False", "EVAL_NOTE": eval_note,
        "OA": f"{oa * 100:.2f}", "MIOU": f"{miou * 100:.2f}", "RASTER": raster_path, "ROI": roi_path,
        "OUT": out_path, "CLASS_NAMES": class_names_py, "OUTNAME": out_name,
    }
    code = template
    for k, v in reps.items():
        code = code.replace(f"@@{k}@@", v)
    return code


def _build_dl_custom_weights_code(
    raster_path: str, weights_path: str, out_path: str, out_name: str,
    channels: int, tile_size: int, overlap: int, tta: bool, class_names_py: str, pred_map: np.ndarray,
) -> str:
    template = r'''# ==============================================================================
# GIS Studio — 自定义权重 (.onnx / TorchScript / SpectralUNet state_dict) 滑窗语义分割推理脚本
# 影像: @@RASTER@@ (@@C@@ bands) | 权重: @@WEIGHTS@@ | Tile=@@TILE@@ Overlap=@@OVERLAP@@
# ==============================================================================
import numpy as np
import rasterio
import torch
import torch.nn as nn
import torch.nn.functional as F

raster_path  = r"@@RASTER@@"
weights_path = r"@@WEIGHTS@@"
out_path     = r"@@OUT@@"
tile_size    = @@TILE@@
overlap      = @@OVERLAP@@
use_tta      = @@TTA@@
class_names  = @@CLASS_NAMES@@

with rasterio.open(raster_path) as src:
    cube = src.read().astype(np.float32)
    transform, crs, profile = src.transform, src.crs, src.profile.copy()
    if src.nodata is not None and np.isfinite(src.nodata):
        cube = np.where(np.isclose(cube, float(src.nodata)), np.nan, cube)
C, H, W = cube.shape
valid_mask = np.all(np.isfinite(cube), axis=0)
norm = np.zeros_like(cube, dtype=np.float32)
for b in range(C):
    v = cube[b][valid_mask]
    norm[b] = np.where(valid_mask, (cube[b] - float(v.mean())) / (float(v.std()) + 1e-6), 0.0)

ext = weights_path.lower().rsplit(".", 1)[-1]
stride = max(4, tile_size - overlap)
win1d = np.maximum(0.05, np.hanning(tile_size))
win2d = np.outer(win1d, win1d).astype(np.float32)

if ext == "onnx":
    import onnxruntime as ort
    sess = ort.InferenceSession(weights_path, providers=["CPUExecutionProvider"])
    inp = sess.get_inputs()[0]
    use_c = min(C, int(inp.shape[1])) if isinstance(inp.shape[1], int) else C

    def tile_probs(patch):
        out = sess.run(None, {inp.name: patch[None, :use_c].astype(np.float32)})[0][0]
        if out.shape[0] == 1:
            p1 = 1.0 / (1.0 + np.exp(-np.clip(out[0], -60, 60)))
            return np.stack([1.0 - p1, p1], axis=0)
        m = out.max(axis=0, keepdims=True)
        e = np.exp(out - m)
        return (e / e.sum(axis=0, keepdims=True)).astype(np.float32)
else:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    def conv_block(ci, co):
        return nn.Sequential(
            nn.Conv2d(ci, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
            nn.Conv2d(co, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True),
        )

    class SpectralUNet(nn.Module):
        def __init__(self, in_ch, n_cls, ch=24):
            super().__init__()
            self.enc1 = conv_block(in_ch, ch)
            self.enc2 = conv_block(ch, ch * 2)
            self.enc3 = conv_block(ch * 2, ch * 4)
            self.reduce3 = nn.Sequential(nn.Conv2d(ch * 4, ch * 2, 1, bias=False), nn.BatchNorm2d(ch * 2), nn.ReLU(inplace=True))
            self.dec2 = conv_block(ch * 4, ch * 2)
            self.reduce2 = nn.Sequential(nn.Conv2d(ch * 2, ch, 1, bias=False), nn.BatchNorm2d(ch), nn.ReLU(inplace=True))
            self.dec1 = conv_block(ch * 2, ch)
            self.head = nn.Conv2d(ch, n_cls, 1)
        def forward(self, x):
            e1 = self.enc1(x)
            e2 = self.enc2(F.max_pool2d(e1, 2, ceil_mode=True))
            e3 = self.enc3(F.max_pool2d(e2, 2, ceil_mode=True))
            u2 = self.reduce3(F.interpolate(e3, size=e2.shape[-2:], mode="bilinear", align_corners=False))
            d2 = self.dec2(torch.cat([u2, e2], dim=1))
            u1 = self.reduce2(F.interpolate(d2, size=e1.shape[-2:], mode="bilinear", align_corners=False))
            d1 = self.dec1(torch.cat([u1, e1], dim=1))
            return self.head(d1)

    try:
        net = torch.jit.load(weights_path, map_location=device)
        use_c = C
    except Exception:
        state = torch.load(weights_path, map_location=device, weights_only=True)
        in_w = int(state["enc1.0.weight"].shape[1])
        ch_w = int(state["enc1.0.weight"].shape[0])
        n_w = int(state["head.weight"].shape[0])
        net = SpectralUNet(in_w, n_w, ch_w).to(device)
        net.load_state_dict(state)
        use_c = min(C, in_w)
    net.eval()

    @torch.no_grad()
    def tile_probs(patch):
        x = torch.from_numpy(patch[None, :use_c]).to(device)
        p = torch.softmax(net(x), dim=1)
        if use_tta:
            p = (p + torch.flip(torch.softmax(net(torch.flip(x, [3])), dim=1), [3])
                   + torch.flip(torch.softmax(net(torch.flip(x, [2])), dim=1), [2])) / 3.0
        return p[0].cpu().numpy().astype(np.float32)

probe = tile_probs(np.zeros((C, tile_size, tile_size), dtype=np.float32))
n_out = probe.shape[0]
prob_acc = np.zeros((n_out, H, W), dtype=np.float32)
w_acc = np.zeros((H, W), dtype=np.float32)
for y0 in range(0, H, stride):
    for x0 in range(0, W, stride):
        y1, x1 = min(H, y0 + tile_size), min(W, x0 + tile_size)
        th, tw = y1 - y0, x1 - x0
        patch = np.zeros((C, tile_size, tile_size), dtype=np.float32)
        patch[:, :th, :tw] = norm[:, y0:y1, x0:x1]
        pr = tile_probs(patch)[:, :th, :tw]
        wgt = win2d[:th, :tw]
        prob_acc[:, y0:y1, x0:x1] += pr * wgt[None]
        w_acc[y0:y1, x0:x1] += wgt
prob_mean = prob_acc / np.maximum(w_acc[None], 1e-6)
if n_out == 2:
    pred = np.where(valid_mask, (prob_mean.argmax(axis=0) == 1).astype(np.uint8), 0)
else:
    pred = np.where(valid_mask, prob_mean.argmax(axis=0) + 1, 0).astype(np.uint8)

profile.update(count=1, dtype="uint8", nodata=0, compress="lzw")
with rasterio.open(out_path, "w", **profile) as dst:
    dst.write(pred, 1)
    dst.set_band_description(1, "Seg_Mask")
studio.add_raster(out_path, name="@@OUTNAME@@", render_mode="categorical", cmap="tab10", class_names=class_names, opacity=0.82)
print(f"[自定义权重推理完成] 输出={out_path}")
'''
    reps = {
        "RASTER": raster_path, "WEIGHTS": weights_path, "OUT": out_path, "OUTNAME": out_name,
        "C": str(channels), "TILE": str(tile_size), "OVERLAP": str(overlap),
        "TTA": "True" if tta else "False", "CLASS_NAMES": class_names_py,
    }
    code = template
    for k, v in reps.items():
        code = code.replace(f"@@{k}@@", v)
    return code


def run_rule_based_rs_segmentation(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    Spectral-index + texture-aware rule-based remote sensing semantic extraction:
    - Supports target classes: vegetation (NDVI), water (MNDWI / NDWI) and built-up (NDBI + BSI).
    - Configurable band mapping, Gaussian pre-smoothing, threshold strategy (Otsu / percentile / manual),
      morphological open/close kernel (suppresses salt-and-pepper noise), min-pixel patch filter,
      polygon vectorization with physical area / perimeter / compactness statistics.
    - Outputs a georeferenced binary mask GeoTIFF (1 = target, 0 = background), polygon layer,
      score histogram figure with threshold and class-area table.
    """
    if rasterio is None:
        raise RuntimeError("需要安装 rasterio 才能执行语义提取。")
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy.ndimage import gaussian_filter, binary_opening, binary_closing, label as nd_label, binary_fill_holes

    nm, meta = _resolve_raster_meta(studio, str(params.get("rasterLayer") or params.get("layerName") or ""))
    arr, bounds, meta = studio.get_raster_array(nm, band=1)
    stack = meta.get("stack")
    if stack is None or stack.ndim != 3:
        raise ValueError("需要多波段遥感影像（至少 4 个波段：蓝/绿/红/近红外）。")
    nb, h, w = stack.shape
    if nb < 4:
        raise ValueError(f"光谱语义提取至少需要 4 个波段（当前 {nb} 个），请加载蓝/绿/红/近红外多光谱影像。")

    def _band(key: str, default: int) -> np.ndarray:
        idx = int(params.get(key) or default)
        if idx < 1 or idx > nb:
            raise ValueError(f"波段号 {idx} 超出影像波段数 {nb}（参数 {key}）。")
        return stack[idx - 1].astype(np.float64)

    blue = _band("b_blue", 1)
    green = _band("b_green", 2)
    red = _band("b_red", 3)
    nir = _band("b_nir", 4)
    swir1 = _band("b_swir1", 5) if nb >= 5 else None
    eps = 1e-8

    target_raw = str(params.get("target_class") or params.get("target") or "vegetation").lower()
    with np.errstate(divide="ignore", invalid="ignore"):
        if target_raw in ("vegetation", "veg", "forest", "green"):
            target = "vegetation"
            label = "植被 / 绿地 (Vegetation)"
            score = (nir - red) / (nir + red + eps)
            score_name = "NDVI"
        elif target_raw in ("water", "waterbody", "wetland"):
            target = "water"
            label = "地表水体 (Water)"
            if swir1 is not None:
                score = (green - swir1) / (green + swir1 + eps)
                score_name = "MNDWI"
            else:
                score = (green - nir) / (green + nir + eps)
                score_name = "NDWI"
        elif target_raw in ("builtup", "built_up", "urban", "building"):
            target = "builtup"
            label = "不透水面 / 建筑群 (Built-up)"
            if swir1 is not None:
                ndbi = (swir1 - nir) / (swir1 + nir + eps)
                bsi = ((swir1 + red) - (nir + blue)) / ((swir1 + red) + (nir + blue) + eps)
                score = 0.65 * ndbi + 0.35 * bsi
                score_name = "0.65·NDBI + 0.35·BSI"
            else:
                score = (red - nir) / (red + nir + eps)
                score_name = "Built-up Index (R-NIR)/(R+NIR)"
        else:
            raise ValueError(f"不支持的目标地物类型：{target_raw}（可选 vegetation / water / builtup）。")

    valid = np.isfinite(score) & np.isfinite(nir) & np.isfinite(red)
    if int(valid.sum()) < 16:
        raise ValueError("影像有效像元不足，无法进行目标提取。")

    smooth_sigma = max(0.0, min(5.0, float(params.get("smooth_sigma") or 0.0)))
    filled = np.where(valid, score, float(np.nanmedian(score[valid])))
    if smooth_sigma > 0:
        filled = gaussian_filter(filled, sigma=smooth_sigma)
    score_s = np.where(valid, filled, np.nan)
    vals = filled[valid]

    th_mode = str(params.get("threshold_method") or "otsu").lower()
    bias = float(params.get("threshold_bias") or 0.0)
    if th_mode == "percentile":
        pct = max(1.0, min(99.0, float(params.get("threshold_value") or 75.0)))
        thr = float(np.percentile(vals, pct))
        thr_desc = f"P{pct:g}"
    elif th_mode == "manual":
        thr = float(params.get("threshold_value") or 0.0)
        thr_desc = "manual"
    else:
        # Otsu threshold on clipped score histogram (256 bins between P2 and P98)
        lo, hi = float(np.percentile(vals, 2)), float(np.percentile(vals, 98))
        thr = float(np.median(vals))
        if hi > lo:
            clipped = np.clip(vals, lo, hi)
            hist, edges = np.histogram(clipped, bins=256, range=(lo, hi))
            hist = hist.astype(np.float64)
            centers = 0.5 * (edges[:-1] + edges[1:])
            w0 = np.cumsum(hist)
            w1 = w0[-1] - w0
            m0 = np.cumsum(hist * centers) / np.maximum(w0, 1e-9)
            mt = np.sum(hist * centers)
            m1 = (mt - np.cumsum(hist * centers)) / np.maximum(w1, 1e-9)
            between = w0[:-1] * w1[:-1] * (m0[:-1] - m1[:-1]) ** 2
            thr = float(centers[int(np.argmax(between))])
        thr_desc = "Otsu"
    thr = thr + bias

    mask = (filled >= thr) & valid
    mk = max(1, int(params.get("morph_size") or 3))
    if mk % 2 == 0:
        mk += 1
    if mk >= 3:
        struct = np.ones((mk, mk), dtype=bool)
        mask = binary_closing(mask, structure=struct)
        mask = binary_opening(mask, structure=struct)
    if bool(params.get("fill_holes", True)):
        mask = binary_fill_holes(mask)
    mask &= valid

    min_px = max(1, int(params.get("min_pixels") or params.get("minPixels") or 12))
    comp, n_comp = nd_label(mask)
    patch_count = 0
    if n_comp > 0:
        sizes = np.bincount(comp.ravel())
        keep_ids = np.where(sizes >= min_px)[0]
        keep_ids = keep_ids[keep_ids > 0]
        mask = np.isin(comp, keep_ids)
        patch_count = int(len(keep_ids))
    if not mask.any():
        raise ValueError("当前阈值/参数下未提取到目标地物，请调整阈值策略、阈值或最小图斑像元数。")

    # Output GeoTIFF + categorical raster layer
    item_id, item_dir = create_item_dir(workspace_dir, prefix=f"rs_sem_{target}")
    out_name = str(params.get("output_name") or params.get("outputName") or f"SemSeg_{target}")
    out_tif = item_dir / f"{out_name}.tif"
    out_int = np.where(mask, 1, 0).astype(np.uint8)
    tf = meta["transform"]
    with rasterio.open(
        out_tif, "w", driver="GTiff", height=h, width=w, count=1, dtype="uint8",
        crs=meta["crs"], transform=tf, nodata=0, compress="lzw",
    ) as dst:
        dst.write(out_int, 1)
        dst.set_band_description(1, f"{target}_mask")
    layer = studio.add_raster(
        str(out_tif), name=out_name, render_mode="categorical",
        cmap="tab10", class_names={1: label}, opacity=0.82,
    )

    # Vectorize target patches
    vec_layer_name = None
    vec_gdf = None
    extra_files: list[Path] = []
    if bool(params.get("vectorize", True)):
        feats = []
        for geom_dict, val in rio_shapes(out_int, mask=(out_int > 0), transform=tf):
            g = shape(geom_dict)
            if g.is_empty or g.area <= 0:
                continue
            feats.append({"class_id": 1, "class_name": label, "geometry": g})
        if feats:
            vec_gdf = gpd.GeoDataFrame(feats, crs=meta["crs"])
            try:
                utm = vec_gdf.estimate_utm_crs()
                v_utm = vec_gdf.to_crs(utm)
                vec_gdf["area_m2"] = v_utm.geometry.area.round(1)
                vec_gdf["perimeter_m"] = v_utm.geometry.length.round(1)
                vec_gdf["compactness"] = (
                    4.0 * math.pi * v_utm.geometry.area / np.maximum(v_utm.geometry.length ** 2, 1e-6)
                ).round(3)
            except Exception:
                vec_gdf["area_m2"] = np.nan
            vec_gdf["patch_id"] = range(1, len(vec_gdf) + 1)
            vec_path = item_dir / f"{out_name}_polygons.geojson"
            vec_gdf.to_file(vec_path, driver="GeoJSON")
            extra_files.append(vec_path)
            vec_layer_name = f"{out_name}_矢量"
            studio.add_layer(vec_gdf, name=vec_layer_name, color_by="area_m2", cmap="YlOrRd", opacity=0.55)
            patch_count = int(len(vec_gdf))

    valid_px = int(valid.sum())
    target_px = int(mask.sum())
    share_valid = target_px / max(1, valid_px) * 100.0
    share_all = target_px / max(1, h * w) * 100.0

    # Figure: score histogram with threshold + extraction preview
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 3.9), facecolor="#FFFFFF")
    ax1.hist(vals, bins=48, color="#4C72B0", alpha=0.82, edgecolor="#FFFFFF", lw=0.4)
    ax1.axvline(thr, color="#DC2626", ls="--", lw=1.6, label=f"{thr_desc} threshold = {thr:.4f}")
    ax1.set_xlabel(f"{score_name} score")
    ax1.set_ylabel("Pixel Count")
    ax1.set_title(f"{score_name} Distribution ({thr_desc} thr={thr:.3f})", fontsize=10, fontweight="bold")
    ax1.grid(True, ls="--", alpha=0.5)
    ax1.legend(fontsize=8)
    preview = np.where(valid, score_s, np.nan)
    im = ax2.imshow(preview, cmap="RdYlGn" if target == "vegetation" else ("Blues" if target == "water" else "YlOrRd"))
    ax2.contour(mask.astype(float), levels=[0.5], colors=["#111827"], linewidths=0.8)
    ax2.set_title(f"{target.upper()} Extraction (area share={share_valid:.1f}%, patches={patch_count})", fontsize=10, fontweight="bold")
    ax2.axis("off")
    fig.colorbar(im, ax=ax2, fraction=0.046, pad=0.03, label=score_name)
    fig.tight_layout()
    _buf = io.BytesIO()
    fig.savefig(_buf, format="png", dpi=150, bbox_inches="tight", facecolor="#FFFFFF")
    fig_url = "data:image/png;base64," + base64.b64encode(_buf.getvalue()).decode("ascii")
    fig_path = item_dir / f"{out_name}_semantic_extraction.png"
    fig.savefig(fig_path, dpi=220, bbox_inches="tight", facecolor="#FFFFFF")
    plt.close(fig)
    extra_files.append(fig_path)

    rows = [
        {"Class": label, "Pixels": target_px, "Share_Valid_Pct": round(share_valid, 2)},
        {"Class": "Background / Other", "Pixels": valid_px - target_px, "Share_Valid_Pct": round(100.0 - share_valid, 2)},
        {"Class": "NoData / Invalid", "Pixels": h * w - valid_px, "Share_Valid_Pct": round((h * w - valid_px) / max(1, h * w) * 100.0, 2)},
    ]
    figure_obj = {
        "id": f"fig_sem_{int(datetime.now().timestamp() * 1000)}",
        "title": f"{label} 光谱特征提取图 ({score_name})",
        "category": "rs",
        "imageUrl": fig_url,
        "language": "python",
        "mappedLayerName": out_name,
        "metricsSummary": f"{score_name} | {thr_desc} thr={thr:.3f} | 占比={share_valid:.1f}% | 图斑={patch_count}",
        "createdAt": datetime.now().strftime("%H:%M:%S"),
    }

    if target == "vegetation":
        formula_line = "score = (nir - red) / (nir + red + eps)"
    elif target == "water":
        formula_line = "score = (green - swir1) / (green + swir1 + eps) if swir1 is not None else (green - nir) / (green + nir + eps)"
    else:
        formula_line = "score = (0.65 * (swir1 - nir) / (swir1 + nir + eps) + 0.35 * ((swir1 + red) - (nir + blue)) / ((swir1 + red) + (nir + blue) + eps)) if swir1 is not None else (red - nir) / (red + nir + eps)"

    full_code = f'''# ==============================================================================
# GIS Studio — 光谱指数语义提取：{label}（{score_name} + {thr_desc} 阈值 + 形态学后处理）
# 影像: {nm} ({nb} bands, {w}x{h}) | 阈值={thr:.5f} | 形态学核={mk} | 最小图斑={min_px} px
# ==============================================================================
import numpy as np
import rasterio
from rasterio.transform import from_bounds
from scipy.ndimage import gaussian_filter, binary_opening, binary_closing, binary_fill_holes, label as nd_label

src_path = r"{str(meta.get('path') or out_tif).replace(chr(92), '/')}"
out_path = r"{str(out_tif).replace(chr(92), '/')}"

with rasterio.open(src_path) as src:
    cube = src.read().astype(np.float64)
    profile = src.profile.copy()
    bounds = src.bounds
    if src.nodata is not None and np.isfinite(src.nodata):
        cube = np.where(np.isclose(cube, float(src.nodata)), np.nan, cube)
H, W = cube.shape[1], cube.shape[2]
def band(i):
    return cube[max(0, min(cube.shape[0] - 1, i - 1))]
blue, green, red, nir = band({int(params.get('b_blue') or 1)}), band({int(params.get('b_green') or 2)}), band({int(params.get('b_red') or 3)}), band({int(params.get('b_nir') or 4)})
swir1 = band({int(params.get('b_swir1') or 5)}) if cube.shape[0] >= 5 else None
eps = 1e-8
with np.errstate(divide="ignore", invalid="ignore"):
    {formula_line}
valid = np.isfinite(score)
filled = np.where(valid, score, float(np.nanmedian(score[valid])))
if {smooth_sigma} > 0:
    filled = gaussian_filter(filled, sigma={smooth_sigma})
mask = (filled >= {thr:.6f}) & valid
mk = {mk}
if mk >= 3:
    struct = np.ones((mk, mk), dtype=bool)
    mask = binary_closing(mask, structure=struct)
    mask = binary_opening(mask, structure=struct)
{('mask = binary_fill_holes(mask) & valid' if bool(params.get('fill_holes', True)) else 'mask = mask & valid')}
comp, n_comp = nd_label(mask)
if n_comp > 0:
    sizes = np.bincount(comp.ravel())
    keep = np.where(sizes >= {min_px})[0]
    keep = keep[keep > 0]
    mask = np.isin(comp, keep)
out = mask.astype(np.uint8)
profile.update(count=1, dtype="uint8", nodata=0, compress="lzw")
with rasterio.open(out_path, "w", **profile) as dst:
    dst.write(out, 1)
print(f"提取完成: 目标像元={{int(out.sum())}}, 占比={{out.mean()*100:.2f}}%")
studio.add_raster(out_path, name="{out_name}", render_mode="categorical", cmap="tab10", class_names={{1: "{label}"}}, opacity=0.82)
'''

    extra_files.append(fig_path)
    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"光谱语义提取 · {label} · {nm}",
        category="rs_segment",
        summary=f"{score_name} | {thr_desc} thr={thr:.4f} | 占比={share_valid:.2f}% | 图斑={patch_count}",
        file_path=out_tif,
        extra_files=extra_files,
        layer_name=out_name,
        layer_type="raster",
        preview_data_url=fig_url,
        metrics={
            "target": target, "index": score_name, "thresholdMode": th_mode,
            "threshold": round(thr, 5), "shareValidPct": round(share_valid, 2),
            "patches": patch_count, "minPixels": min_px,
        },
        source_code=full_code,
        tags=["RS", "SemanticSeg", target, nm],
    )

    return {
        "ok": True,
        "target": target,
        "index": score_name,
        "threshold": round(thr, 5),
        "thresholdMethod": th_mode,
        "layer": layer,
        "layerName": out_name,
        "objectCount": patch_count,
        "vectorLayerName": vec_layer_name,
        "sharePct": round(share_valid, 2),
        "rows": rows,
        "figure": figure_obj,
        "generatedCode": full_code,
        "vaultItem": vault_entry,
    }
