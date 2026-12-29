"""Monster hero RS Workbench — Scientific Remote Sensing Research Lab Backend.

Provides real geospatial computations for:
1. Interactive ROI Sample Digitizer (multi-band JM separability + 6-format export)
2. Public Remote Sensing & Geographic Data Hub (STAC / Sentinel-2 / Landsat / DEM / WorldCover / OSM)
3. Visual Spatial Workflow Engine (DAG topological compiler, runner, natural-language graph generator)
4. Scientific Accuracy Verification (Confusion Matrix, OA/Kappa/F1/PA/UA, Spatial Block CV vs Random CV,
   Residual Global Moran's I, and Peer-Review Reproducibility .zip Bundle).
"""

from __future__ import annotations

import base64
import datetime as _dt
import io
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import deque
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
import pyproj
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.ops import transform as shapely_transform

try:
    import rasterio
    from rasterio.features import rasterize
    from rasterio.mask import mask as rio_mask
    from rasterio.windows import from_bounds as rio_window_from_bounds
except Exception:
    rasterio = None
    rasterize = None
    rio_mask = None
    rio_window_from_bounds = None


def _resolve_layer_entry(studio: Any, layer_id_or_name: str | None) -> tuple[str | None, dict[str, Any] | None]:
    if not layer_id_or_name:
        return None, None
    key = str(layer_id_or_name).strip()
    if key in studio._layers:
        return key, studio._layers[key]
    mapped = studio._layer_id_to_name.get(key)
    if mapped and mapped in studio._layers:
        return mapped, studio._layers[mapped]
    for nm, item in studio._layers.items():
        if item.get("id") == key or nm == key:
            return nm, item
    return None, None


def _get_raster_path(studio,entry):
    if not entry:return None
    meta=studio._layer_rasters.get(entry.get('name'),{})
    path=meta.get('path') or (entry.get('raster') or {}).get('sourcePath') or entry.get('sourcePath')
    return str(path) if path and Path(path).is_file() else None


def _reproject_geom(geom: Any, src_crs: str, dst_crs: Any) -> Any:
    try:
        transformer = pyproj.Transformer.from_crs(pyproj.CRS.from_user_input(src_crs), pyproj.CRS.from_user_input(dst_crs), always_xy=True)
        return shapely_transform(transformer.transform, geom)
    except Exception as exc:
        raise ValueError("样本坐标转换失败，请检查参考影像坐标系。") from exc


# =========================================================================
# 1. INTERACTIVE ROI SAMPLE DIGITIZER: JM SEPARABILITY & 6-FORMAT EXPORT
# =========================================================================


def _bhattacharyya_jm(x1: np.ndarray, x2: np.ndarray) -> float:
    """Compute regularized multivariate Jeffries-Matusita distance in [0, 2]."""
    if x1.shape[0] < 2 or x2.shape[0] < 2:
        raise ValueError("计算 JM 距离需要各类至少两个有效像元。")
    mu1 = np.mean(x1, axis=0)
    mu2 = np.mean(x2, axis=0)
    c1 = np.cov(x1, rowvar=False)
    c2 = np.cov(x2, rowvar=False)
    if c1.ndim == 0:
        c1 = np.array([[float(c1)]])
        c2 = np.array([[float(c2)]])
    dim = c1.shape[0]
    eps = 1e-5 * np.eye(dim)
    c1 = c1 + eps
    c2 = c2 + eps
    c_avg = 0.5 * (c1 + c2)
    diff = (mu1 - mu2).reshape(-1, 1)
    try:
        inv_avg = np.linalg.pinv(c_avg)
        term1 = 0.125 * float((diff.T @ inv_avg @ diff).item())
        s_avg, logdet_avg = np.linalg.slogdet(c_avg)
        s1, logdet1 = np.linalg.slogdet(c1)
        s2, logdet2 = np.linalg.slogdet(c2)
        if s_avg > 0 and s1 > 0 and s2 > 0:
            term2 = 0.5 * (logdet_avg - 0.5 * (logdet1 + logdet2))
        else:
            term2 = 0.0
        b = max(0.0, min(40.0, term1 + max(0.0, term2)))
        jm = 2.0 * (1.0 - math.exp(-b))
        return float(round(max(0.0, min(2.0, jm)), 4))
    except np.linalg.LinAlgError as exc:
        raise ValueError('无法稳定计算 JM 距离，请检查训练样本。') from exc


def compute_sample_separability(studio: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Extract multi-band pixel statistics & pairwise JM separability for digitized ROI samples."""
    samples = body.get("samples") or []
    classes = body.get("classes") or []
    raster_ref = body.get("rasterLayerId")

    if not samples:
        return {
            "ok": True,
            "hasRaster": False,
            "classStats": [],
            "jmMatrix": [],
            "jmLabels": [],
            "bandNames": [],
            "balanceScore": 0.0,
            "note": "请先在地图上勾绘训练样本（点/多边形/矩形）。",
        }

    # Group geometries by classId
    cls_map: dict[int, dict[str, Any]] = {}
    for c in classes:
        cid = int(c.get("id", 1))
        cls_map[cid] = {
            "id": cid,
            "name": str(c.get("name") or f"Class_{cid}"),
            "color": str(c.get("color") or "#38BDF8"),
            "geoms": [],
            "areaKm2": 0.0,
            "pixels": [],
        }

    for feat in samples:
        props = feat.get("properties") or {}
        cid = int(props.get("classId", 1))
        if cid not in cls_map:
            cls_map[cid] = {
                "id": cid,
                "name": str(props.get("className") or f"Class_{cid}"),
                "color": str(props.get("color") or "#38BDF8"),
                "geoms": [],
                "areaKm2": 0.0,
                "pixels": [],
            }
        try:
            g = shape(feat.get("geometry"))
            cls_map[cid]["geoms"].append(g)
            # Approximate area in km2 using Web Mercator projection
            if g.geom_type in ("Polygon","MultiPolygon"):
                area,_=pyproj.Geod(ellps="WGS84").geometry_area_perimeter(g)
                cls_map[cid]["areaKm2"] += abs(float(area)) / 1e6
        except Exception:
            continue

    _, raster_entry = _resolve_layer_entry(studio, raster_ref)
    if raster_ref and not raster_entry:raise ValueError('指定的参考影像已移除。')
    if raster_entry is None:
        # Auto-pick first visible raster if not specified
        for _, item in studio._layers.items():
            if item.get("layerType") == "raster" and _get_raster_path(studio,item):
                raster_entry = item
                break

    raster_path = _get_raster_path(studio,raster_entry)
    if raster_ref and not raster_path:raise ValueError("请选择有原始数据文件的参考影像。")
    band_names: list[str] = []
    has_raster = False

    if raster_path and rasterio is not None:
        try:
            with rasterio.open(raster_path) as src:
                has_raster = True
                nb = src.count
                desc = src.descriptions or tuple(None for _ in range(nb))
                band_names = [str(desc[i] or f"B{i + 1}") for i in range(nb)]
                if not src.crs: raise ValueError("参考影像没有坐标系。")
                dst_crs=src.crs
                for cid, info in cls_map.items():
                    pts_vals: list[np.ndarray] = []
                    for g in info["geoms"]:
                        g_dst = _reproject_geom(g, "EPSG:4326", dst_crs)
                        if g_dst.geom_type == "Point":
                            r,c=src.index(g_dst.x,g_dst.y)
                            if not (0<=r<src.height and 0<=c<src.width):continue
                            vals = list(src.sample([(g_dst.x, g_dst.y)],masked=True))
                            if vals and np.any(np.ma.getmaskarray(vals[0])):continue
                            if vals:
                                arr = np.asarray(vals[0], dtype=np.float64)
                                if np.all(np.isfinite(arr)):
                                    pts_vals.append(arr.reshape(1, -1))
                        else:
                            try:
                                out_img, _ = rio_mask(src, [mapping(g_dst)], crop=True, filled=False)
                                # out_img shape: (bands, H, W)
                                valid = ~np.any(np.ma.getmaskarray(out_img), axis=0)
                                data = np.ma.getdata(out_img)[:, valid].T  # (N, bands)
                                if data.shape[0] > 0:
                                    finite = np.all(np.isfinite(data), axis=1)
                                    data = data[finite]
                                    if data.shape[0] > 800:
                                        idx = np.linspace(0, data.shape[0] - 1, 800, dtype=int)
                                        data = data[idx]
                                    if data.shape[0] > 0:
                                        pts_vals.append(data.astype(np.float64))
                            except ValueError as exc:
                                if 'do not overlap' in str(exc):continue
                                raise
                    if pts_vals:
                        info["pixels"] = np.vstack(pts_vals)
        except Exception as exc:
            raise ValueError(f'无法提取参考影像的样本值。{exc}') from exc

    active_cids = [cid for cid, info in sorted(cls_map.items()) if len(info["geoms"]) > 0]
    class_stats: list[dict[str, Any]] = []
    counts = []
    for cid in active_cids:
        info = cls_map[cid]
        pix = info["pixels"]
        pix_n = int(pix.shape[0]) if isinstance(pix, np.ndarray) and pix.ndim == 2 else 0
        mean_spec = [round(float(v), 4) for v in np.mean(pix, axis=0)] if pix_n > 0 else []
        std_spec = [round(float(v), 4) for v in np.std(pix, axis=0)] if pix_n > 0 else []
        counts.append(len(info["geoms"]))
        class_stats.append(
            {
                "classId": cid,
                "name": info["name"],
                "color": info["color"],
                "sampleCount": len(info["geoms"]),
                "pixelCount": pix_n,
                "areaKm2": round(float(info["areaKm2"]), 4),
                "meanSpectrum": mean_spec,
                "stdSpectrum": std_spec,
            }
        )

    # Class balance score (normalized Shannon entropy in [0, 100])
    balance_score = 100.0
    if len(counts) > 1 and sum(counts) > 0:
        probs = np.array(counts, dtype=float) / float(sum(counts))
        ent = -float(np.sum(probs * np.log(np.clip(probs, 1e-12, 1.0))))
        balance_score = round((ent / math.log(len(counts))) * 100.0, 1)
    elif len(counts) == 1:
        balance_score = 0.0

    # Pairwise Jeffries-Matusita Matrix
    jm_ready=has_raster and len(class_stats)>=2 and all(stat['pixelCount']>=2 for stat in class_stats)
    jm_labels = [cls_map[cid]["name"] for cid in active_cids]
    n_cls = len(active_cids)
    jm_matrix: list[list[float]] = [[0.0] * n_cls for _ in range(n_cls)]
    min_pair_jm = 2.0
    for i in range(n_cls if jm_ready else 0):
        for j in range(i + 1, n_cls):
            pi = cls_map[active_cids[i]]["pixels"]
            pj = cls_map[active_cids[j]]["pixels"]
            if isinstance(pi, np.ndarray) and pi.ndim == 2 and isinstance(pj, np.ndarray) and pj.ndim == 2:
                val = _bhattacharyya_jm(pi, pj)
            else:
                val = 0.0
            jm_matrix[i][j] = val
            jm_matrix[j][i] = val
            if val < min_pair_jm:
                min_pair_jm = val

    return {
        "ok": True,
        "hasRaster": has_raster,
        "rasterName": raster_entry.get("name") if raster_entry else None,
        "bandNames": band_names,
        "classStats": class_stats,
        "jmLabels": jm_labels if jm_ready else [],
        "jmMatrix": jm_matrix if jm_ready else [],
        "minJm": round(min_pair_jm, 4) if jm_ready else None,
        "balanceScore": balance_score,
        "note": (
            f"已基于影像「{raster_entry.get('name')}」({len(band_names)} 波段) 计算真实多波段 JM 光谱可分性。"
            if jm_ready else "至少需要两类样本，每类至少两个有效像元，未计算 JM 距离。"
            if has_raster
            else "当前工作区尚未加载栅格影像，仅统计空间样本数量与面积；加载 GeoTIFF 后可自动计算多波段 JM 光谱可分性。"
        ),
    }


def export_training_samples(studio: Any, scripts_dir: Path, load_spatial_fn: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Export digitized ROI samples to GeoPackage / GeoJSON / Shapefile / GeoTIFF Mask / COCO / YOLO."""
    samples = body.get("samples") or []
    classes = body.get("classes") or []
    fmt = str(body.get("format") or "gpkg").lower()
    out_name = str(body.get("name") or f"roi_samples_{int(time.time())}").strip()
    out_name = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in out_name) or "roi_samples"
    load_to_map = bool(body.get("loadToMap", True))
    raster_ref = body.get("rasterLayerId")

    if not samples:
        raise ValueError("当前没有可导出的训练样本，请先在地图上勾绘至少 1 个样本。")

    out_dir = scripts_dir / "samples"
    out_dir.mkdir(parents=True, exist_ok=True)

    rows = []
    geoms = []
    for idx, feat in enumerate(samples):
        props = feat.get("properties") or {}
        g = shape(feat.get("geometry"))
        geoms.append(g)
        rows.append(
            {
                "sample_id": idx + 1,
                "class_id": int(props.get("classId", 1)),
                "class_name": str(props.get("className") or f"Class_{props.get('classId', 1)}"),
                "color": str(props.get("color") or "#38BDF8"),
                "geom_mode": str(props.get("mode") or g.geom_type),
            }
        )
    gdf = gpd.GeoDataFrame(rows, geometry=geoms, crs="EPSG:4326")

    created_path: Path
    extra_msg = ""

    if fmt == "geojson":
        created_path = out_dir / f"{out_name}.geojson"
        gdf.to_file(created_path, driver="GeoJSON")
    elif fmt == "shp":
        shp_dir = out_dir / out_name
        shp_dir.mkdir(parents=True, exist_ok=True)
        created_path = shp_dir / f"{out_name}.shp"
        gdf.to_file(created_path)
    elif fmt == "geotiff_mask":
        if rasterio is None or rasterize is None:
            raise RuntimeError("当前 Python 环境缺少 rasterio，无法栅格化导出 GeoTIFF Mask。")
        _, raster_entry = _resolve_layer_entry(studio, raster_ref)
        if raster_ref and not raster_entry:raise ValueError('指定的参考影像已移除。')
        if raster_entry is None:
            for _, item in studio._layers.items():
                if item.get("layerType") == "raster" and _get_raster_path(studio,item):
                    raster_entry = item
                    break
        rpath = _get_raster_path(studio,raster_entry)
        if raster_ref and not rpath:raise ValueError("指定的参考影像不可用，请选择有效的 GeoTIFF。")
        created_path = out_dir / f"{out_name}_mask.tif"
        if rpath:
            with rasterio.open(rpath) as src:
                if not src.crs:raise ValueError("参考影像没有坐标系。")
                gdf_dst=gdf.to_crs(src.crs)
                shapes = []
                for _, row in gdf_dst.iterrows():
                    gm = row.geometry
                    shapes.append((mapping(gm), int(row["class_id"])))
                mask_arr = rasterize(
                    shapes,
                    out_shape=(src.height, src.width),
                    transform=src.transform,
                    fill=0,
                    dtype="uint8",
                )
                profile = src.profile.copy()
                if not np.any(mask_arr):raise ValueError("样本与影像没有有效重叠像元。")
                profile.update(driver="GTiff",count=1, dtype="uint8", nodata=0,compress="lzw")
                profile.pop("photometric",None)
                with rasterio.open(created_path, "w", **profile) as dst:
                    dst.write(mask_arr, 1)
                extra_msg = f"（已按参考影像「{raster_entry.get('name')}」像元格网精确对齐：{src.width}×{src.height}）"
        else:
            # Create standalone 512x512 GeoTIFF mask from sample bounds
            minx, miny, maxx, maxy = gdf.total_bounds
            pad_x = max(0.002, (maxx - minx) * 0.1)
            pad_y = max(0.002, (maxy - miny) * 0.1)
            transform = rasterio.transform.from_bounds(minx - pad_x, miny - pad_y, maxx + pad_x, maxy + pad_y, 512, 512)
            shapes = [(mapping(row.geometry.buffer(pad_x * 0.05) if row.geometry.geom_type == "Point" else row.geometry), int(row["class_id"])) for _, row in gdf.iterrows()]
            mask_arr = rasterize(shapes, out_shape=(512, 512), transform=transform, fill=0, dtype="uint8")
            with rasterio.open(
                created_path,
                "w",
                driver="GTiff",
                height=512,
                width=512,
                count=1,
                dtype="uint8",
                crs="EPSG:4326",
                transform=transform,
                nodata=0,
            ) as dst:
                dst.write(mask_arr, 1)
            extra_msg = "（无参考影像，已生成 512×512 EPSG:4326 标签掩膜）"
    elif fmt == "coco":
        created_path = out_dir / f"{out_name}_coco.json"
        minx, miny, maxx, maxy = gdf.total_bounds
        span_x = max(1e-6, maxx - minx)
        span_y = max(1e-6, maxy - miny)
        img_w, img_h = 1024, 1024
        categories = [{"id": int(c.get("id", i + 1)), "name": str(c.get("name") or f"class_{i + 1}")} for i, c in enumerate(classes)] or [
            {"id": int(cid), "name": str(nm)} for cid, nm in sorted(set(zip(gdf["class_id"], gdf["class_name"])))
        ]
        annotations = []
        for idx, row in gdf.iterrows():
            b = row.geometry.bounds
            x0 = ((b[0] - minx) / span_x) * img_w
            y0 = (1.0 - (b[3] - miny) / span_y) * img_h
            x1 = ((b[2] - minx) / span_x) * img_w
            y1 = (1.0 - (b[1] - miny) / span_y) * img_h
            bw = max(4.0, x1 - x0)
            bh = max(4.0, y1 - y0)
            seg = []
            if row.geometry.geom_type == "Polygon":
                coords = []
                for px, py in row.geometry.exterior.coords:
                    coords.extend([round(((px - minx) / span_x) * img_w, 2), round((1.0 - (py - miny) / span_y) * img_h, 2)])
                seg = [coords]
            annotations.append(
                {
                    "id": int(idx) + 1,
                    "image_id": 1,
                    "category_id": int(row["class_id"]),
                    "bbox": [round(x0, 2), round(y0, 2), round(bw, 2), round(bh, 2)],
                    "area": round(bw * bh, 2),
                    "segmentation": seg,
                    "iscrowd": 0,
                }
            )
        coco = {
            "info": {"description": "Monster hero RS Workbench Training Samples", "date_created": _dt.datetime.now().isoformat()},
            "images": [{"id": 1, "file_name": f"{out_name}.tif", "width": img_w, "height": img_h, "geo_bounds": [float(minx), float(miny), float(maxx), float(maxy)]}],
            "categories": categories,
            "annotations": annotations,
        }
        created_path.write_text(json.dumps(coco, ensure_ascii=False, indent=2), encoding="utf-8")
    elif fmt == "yolo":
        yolo_dir = out_dir / f"{out_name}_yolo"
        yolo_dir.mkdir(parents=True, exist_ok=True)
        minx, miny, maxx, maxy = gdf.total_bounds
        span_x = max(1e-6, maxx - minx)
        span_y = max(1e-6, maxy - miny)
        uniq_ids = sorted(set(int(x) for x in gdf["class_id"]))
        id_to_idx = {cid: i for i, cid in enumerate(uniq_ids)}
        lines = []
        for _, row in gdf.iterrows():
            b = row.geometry.bounds
            xc = (((b[0] + b[2]) * 0.5) - minx) / span_x
            yc = 1.0 - ((((b[1] + b[3]) * 0.5) - miny) / span_y)
            w = max(0.01, (b[2] - b[0]) / span_x)
            h = max(0.01, (b[3] - b[1]) / span_y)
            lines.append(f"{id_to_idx[int(row['class_id'])]} {xc:.6f} {yc:.6f} {w:.6f} {h:.6f}")
        created_path = yolo_dir / f"{out_name}.txt"
        created_path.write_text("\n".join(lines), encoding="utf-8")
        names_map = {int(row["class_id"]): str(row["class_name"]) for _, row in gdf.iterrows()}
        (yolo_dir / "classes.txt").write_text("\n".join(names_map.get(cid, str(cid)) for cid in uniq_ids), encoding="utf-8")
    else:
        created_path = out_dir / f"{out_name}.gpkg"
        gdf.to_file(created_path, driver="GPKG")

    layers_out = studio.all_layers()
    if load_to_map:
        if fmt in ("gpkg", "geojson", "shp", "geotiff_mask"):
            res = load_spatial_fn(str(created_path), name=out_name)
            layers_out = res.get("layers", studio.all_layers())
        else:
            studio.add_layer(gdf, name=out_name, color_by="class_id")
            layers_out = studio.all_layers()

    return {
        "ok": True,
        "format": fmt,
        "path": str(created_path),
        "count": len(gdf),
        "message": f"已成功导出 {len(gdf)} 个训练样本至 {created_path.name}{extra_msg}",
        "layers": layers_out,
    }


# =========================================================================
# 2. PUBLIC REMOTE SENSING & GEOGRAPHIC DATA HUB (STAC / DEM / OSM)
# =========================================================================

_STAC_COLLECTIONS = {
    "sentinel2": {
        "endpoint": "https://earth-search.aws.element84.com/v1/search",
        "collection": "sentinel-2-l2a",
        "label": "Sentinel-2 L2A (10m 多光谱地表反射率)",
        "assetKey": "visual",
    },
    "landsat": {
        "endpoint": "https://earth-search.aws.element84.com/v1/search",
        "collection": "landsat-c2-l2",
        "label": "Landsat Collection 2 L2 (30m 长时序多光谱+热红外)",
        "assetKey": "red",
    },
    "cop_dem": {
        "endpoint": "https://earth-search.aws.element84.com/v1/search",
        "collection": "cop-dem-glo-30",
        "label": "Copernicus GLO-30 DEM (30m 全球数字高程模型)",
        "assetKey": "data",
    },
    "worldcover": {
        "endpoint": "https://planetarycomputer.microsoft.com/api/stac/v1/search",
        "collection": "esa-worldcover",
        "label": "ESA WorldCover 10m 全球土地覆盖产品",
        "assetKey": "map",
    },
}


def _http_json_post(url: str, payload: dict[str, Any], timeout: float = 10.0) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "MonsterHero-RS-Workbench/0.2"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _build_stac_python_script(source: str, bbox: list[float], start_date: str, end_date: str, max_cloud: float) -> str:
    cfg = _STAC_COLLECTIONS.get(source, _STAC_COLLECTIONS["sentinel2"])
    return f'''"""Monster hero 遥感工作台 — 公开遥感数据自动检索与裁剪下载脚本"""
import json
import urllib.request
from pathlib import Path
import rasterio
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds

STAC_URL = "{cfg['endpoint']}"
COLLECTION = "{cfg['collection']}"
BBOX = {bbox}  # [west, south, east, north]
DATETIME = "{start_date}T00:00:00Z/{end_date}T23:59:59Z"

payload = {{
    "collections": [COLLECTION],
    "bbox": BBOX,
    "limit": 8,
}}
if COLLECTION in ("sentinel-2-l2a", "landsat-c2-l2"):
    payload["datetime"] = DATETIME
    payload["query"] = {{"eo:cloud_cover": {{"lte": {int(max_cloud)}}}}}

req = urllib.request.Request(
    STAC_URL,
    data=json.dumps(payload).encode("utf-8"),
    headers={{"Content-Type": "application/json"}},
    method="POST",
)
with urllib.request.urlopen(req, timeout=20) as resp:
    items = json.loads(resp.read().decode("utf-8")).get("features", [])

print(f"检索到 {{len(items)}} 景 {{COLLECTION}} 影像")
if items:
    item = items[0]
    asset = item["assets"].get("{cfg['assetKey']}") or next(iter(item["assets"].values()))
    href = asset["href"]
    print("正在按研究区 ROI 在线窗口裁剪 COG:", href)
    with rasterio.open(href) as src:
        rb = transform_bounds("EPSG:4326", src.crs, *BBOX)
        win = from_bounds(*rb, src.transform).round_offsets().round_lengths()
        data = src.read(window=win)
        prof = src.profile.copy()
        prof.update(height=data.shape[1], width=data.shape[2], transform=src.window_transform(win))
        out = Path("public_data") / f"{{item['id']}}_clip.tif"
        out.parent.mkdir(parents=True, exist_ok=True)
        with rasterio.open(out, "w", **prof) as dst:
            dst.write(data)
        print("已保存裁剪影像:", out.resolve())
        studio.add_raster(str(out), name=out.stem)
'''


def search_public_datasets(body: dict[str, Any]) -> dict[str, Any]:
    """Search public STAC remote sensing catalogs or prepare OSM Overpass extraction."""
    source = str(body.get("source") or "sentinel2").lower()
    bbox = body.get("bbox") or [116.25, 39.82, 116.52, 40.00]
    bbox = [round(float(x), 5) for x in bbox[:4]]
    start_date = str(body.get("startDate") or "2024-01-01")
    end_date = str(body.get("endDate") or _dt.date.today().isoformat())
    max_cloud = float(body.get("maxCloud") if body.get("maxCloud") is not None else 20)
    limit = max(1, min(20, int(body.get("limit") or 10)))

    if source == "osm":
        cat = str(body.get("osmCategory") or "building")
        cat_labels = {
            "building": "建筑物轮廓 (building=*)",
            "highway": "城市道路网 (highway=*)",
            "water": "水系与湖泊 (natural=water / waterway=*)",
            "landuse": "土地利用地块 (landuse=*)",
            "green": "公园绿地与林地 (leisure=park / landuse=forest)",
        }
        return {
            "ok": True,
            "online": True,
            "source": "osm",
            "items": [
                {
                    "id": f"osm_{cat}_{bbox[0]}_{bbox[1]}",
                    "title": f"OpenStreetMap · {cat_labels.get(cat, cat)}",
                    "datetime": _dt.date.today().isoformat(),
                    "cloudCover": None,
                    "collection": "osm-overpass",
                    "bbox": bbox,
                    "thumbnail": None,
                    "assetUrl": "overpass",
                    "osmCategory": cat,
                    "bands": ["GeoJSON 矢量要素 + OSM 属性标签"],
                    "geometry": mapping(box(*bbox)),
                }
            ],
            "pythonScript": f'"""通过 Overpass API 抓取研究区 OSM {cat} 矢量"""\n# 点击界面「拉取并加载图层」可直接入图\nBBOX = {bbox}\n',
            "message": "已就绪：点击「按研究区拉取并加载」即可实时下载该区域的 OSM 矢量要素。",
        }

    if source == "sample_pack":
        raise ValueError("请选择真实数据源。")
    cfg = _STAC_COLLECTIONS.get(source, _STAC_COLLECTIONS["sentinel2"])
    stac_payload: dict[str, Any] = {
        "collections": [cfg["collection"]],
        "bbox": bbox,
        "limit": limit,
    }
    if source in ("sentinel2", "landsat"):
        stac_payload["datetime"] = f"{start_date}T00:00:00Z/{end_date}T23:59:59Z"
        stac_payload["query"] = {"eo:cloud_cover": {"lte": max_cloud}}

    py_script = _build_stac_python_script(source, bbox, start_date, end_date, max_cloud)

    try:
        res = _http_json_post(cfg["endpoint"], stac_payload, timeout=10.0)
        features = res.get("features") or []
        items = []
        for ft in features:
            props = ft.get("properties") or {}
            assets = ft.get("assets") or {}
            thumb = (assets.get("thumbnail") or assets.get("rendered_preview") or {}).get("href")
            main_asset = (assets.get(cfg["assetKey"]) or assets.get("visual") or assets.get("data") or assets.get("map") or {}).get("href")
            band_keys = [k for k, v in assets.items() if isinstance(v, dict) and ("image/tiff" in str(v.get("type", "")) or k in ("red", "green", "blue", "nir", "swir16", "visual", "data", "map"))][:8]
            items.append(
                {
                    "id": str(ft.get("id") or "scene"),
                    "title": str(ft.get("id") or cfg["label"]),
                    "datetime": str(props.get("datetime") or "")[:10],
                    "cloudCover": round(float(props["eo:cloud_cover"]), 2) if props.get("eo:cloud_cover") is not None else None,
                    "collection": cfg["collection"],
                    "bbox": ft.get("bbox") or bbox,
                    "thumbnail": thumb,
                    "assetUrl": main_asset,
                    "bands": band_keys,
                    "geometry": ft.get("geometry") or mapping(box(*bbox)),
                }
            )
        return {
            "ok": True,
            "online": True,
            "source": source,
            "collectionLabel": cfg["label"],
            "items": items,
            "pythonScript": py_script,
            "message": f"在线 STAC 检索成功：在当前研究区找到 {len(items)} 景 {cfg['label']}。",
        }
    except Exception as exc:
        return {
            "ok": True,
            "online": False,
            "source": source,
            "collectionLabel": cfg["label"],
            "items": [],
            "pythonScript": py_script,
            "message": f"当前网络暂无法直连公共 STAC 服务器（{type(exc).__name__}）。已为你生成标准 Python 下载脚本。",
        }


def fetch_public_dataset(studio: Any, scripts_dir: Path, load_spatial_fn: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Download/clip a public dataset (OSM Overpass vector, STAC COG clip, footprint, or offline pack) and load onto map."""
    source = str(body.get("source") or "osm").lower()
    bbox = [float(x) for x in (body.get("bbox") or [116.34, 39.88, 116.44, 39.95])[:4]]
    pub_dir = scripts_dir / "public_data"
    pub_dir.mkdir(parents=True, exist_ok=True)

    if source == "sample_pack":
        raise ValueError("请选择真实数据源。")
    if source == "osm":
        cat = str(body.get("osmCategory") or "building")
        # Clamp huge bboxes so Overpass remains fast (< ~0.12 deg span)
        w, s, e, n = bbox
        cx, cy = (w + e) / 2.0, (s + n) / 2.0
        half_x = min(0.06, max(0.005, (e - w) / 2.0))
        half_y = min(0.05, max(0.005, (n - s) / 2.0))
        s, w, n, e = cy - half_y, cx - half_x, cy + half_y, cx + half_x
        filter_ql = {
            "building": f'way["building"]({s},{w},{n},{e});',
            "highway": f'way["highway"]({s},{w},{n},{e});',
            "water": f'way["natural"="water"]({s},{w},{n},{e});way["waterway"]({s},{w},{n},{e});',
            "landuse": f'way["landuse"]({s},{w},{n},{e});',
            "green": f'way["leisure"="park"]({s},{w},{n},{e});way["landuse"="forest"]({s},{w},{n},{e});',
        }.get(cat, f'way["building"]({s},{w},{n},{e});')
        ql = f"[out:json][timeout:18];({filter_ql});out body geom;"
        endpoints = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
        data = None
        last_err = ""
        for ep in endpoints:
            try:
                req = urllib.request.Request(
                    ep,
                    data=urllib.parse.urlencode({"data": ql}).encode("utf-8"),
                    headers={"User-Agent": "MonsterHero-RS-Workbench/0.2"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=20.0) as resp:
                    data = json.loads(resp.read().decode("utf-8", errors="replace"))
                    break
            except Exception as exc:
                last_err = str(exc)
        if not data:
            raise RuntimeError(f"无法连接 Overpass API 拉取 OSM 数据（{last_err}）。请检查网络代理。")
        rows = []
        geoms = []
        for el in (data.get("elements") or [])[:1500]:
            geom_pts = el.get("geometry") or []
            if len(geom_pts) < 2:
                continue
            coords = [(p["lon"], p["lat"]) for p in geom_pts if "lon" in p and "lat" in p]
            if len(coords) < 2:
                continue
            is_closed = len(coords) >= 4 and coords[0] == coords[-1] and cat != "highway"
            g = Polygon(coords) if is_closed else LineString(coords)
            if not g.is_valid:
                g = g.buffer(0)
            tags = el.get("tags") or {}
            rows.append(
                {
                    "osm_id": int(el.get("id", 0)),
                    "category": cat,
                    "name": str(tags.get("name") or tags.get("name:zh") or ""),
                    "type": str(tags.get(cat) or tags.get("natural") or tags.get("leisure") or tags.get("waterway") or cat),
                }
            )
            geoms.append(g)
        if not geoms:
            raise ValueError("当前视窗研究区内未检索到该类 OSM 要素，请适当缩放或更换研究区。")
        gdf = gpd.GeoDataFrame(rows, geometry=geoms, crs="EPSG:4326")
        out_path = pub_dir / f"osm_{cat}_{int(time.time())}.geojson"
        gdf.to_file(out_path, driver="GeoJSON")
        res = load_spatial_fn(str(out_path), name=f"OSM_{cat}_{len(gdf)}")
        return {
            "ok": True,
            "path": str(out_path),
            "count": len(gdf),
            "message": f"已实时拉取 {len(gdf)} 个 OSM {cat} 要素并加载至工作区！",
            "layers": res.get("layers", studio.all_layers()),
        }

    # STAC item: either load footprint only or clip remote COG raster
    mode = str(body.get("mode") or "clip")
    scene_id = str(body.get("sceneId") or f"{source}_{int(time.time())}")
    clean_id = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in scene_id)[:48]
    asset_url = str(body.get("assetUrl") or "")
    footprint_geom = body.get("geometry")

    if mode == "footprint" or not asset_url or rasterio is None or rio_window_from_bounds is None:
        g = shape(footprint_geom) if footprint_geom else box(*bbox)
        gdf = gpd.GeoDataFrame(
            [{"scene_id": scene_id, "source": source, "datetime": str(body.get("datetime") or ""), "cloud": body.get("cloudCover")}],
            geometry=[g],
            crs="EPSG:4326",
        )
        out_path = pub_dir / f"{clean_id}_footprint.geojson"
        gdf.to_file(out_path, driver="GeoJSON")
        res = load_spatial_fn(str(out_path), name=f"{clean_id}_边界")
        return {
            "ok": True,
            "path": str(out_path),
            "message": f"已将影像「{scene_id}」空间覆盖范围加载至地图。",
            "layers": res.get("layers", studio.all_layers()),
        }

    # Attempt real Cloud-Optimized GeoTIFF window clip
    try:
        from rasterio.warp import transform_bounds as rio_tb

        with rasterio.Env(GDAL_HTTP_TIMEOUT="15", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
            with rasterio.open(asset_url) as src:
                rb = rio_tb("EPSG:4326", src.crs, *bbox) if src.crs else tuple(bbox)
                win = rio_window_from_bounds(*rb, src.transform).round_offsets().round_lengths()
                # Cap clipped window size to keep interactive fetch crisp (< 1024px)
                max_dim = max(int(win.width), int(win.height), 1)
                scale_down = max(1, math.ceil(max_dim / 768))
                out_h = max(1, int(win.height) // scale_down)
                out_w = max(1, int(win.width) // scale_down)
                data = src.read(window=win, out_shape=(src.count, out_h, out_w))
                win_tf = src.window_transform(win)
                scaled_tf = win_tf * win_tf.scale(win.width / float(out_w), win.height / float(out_h))
                prof = src.profile.copy()
                prof.update(driver="GTiff", height=out_h, width=out_w, transform=scaled_tf)
                out_path = pub_dir / f"{clean_id}_clip.tif"
                with rasterio.open(out_path, "w", **prof) as dst:
                    dst.write(data)
        res = load_spatial_fn(str(out_path), name=f"{clean_id}_ROI")
        return {
            "ok": True,
            "path": str(out_path),
            "message": f"已按研究区在线裁剪并加载云端 COG 影像：{out_path.name}",
            "layers": res.get("layers", studio.all_layers()),
        }
    except Exception as exc:
        # Graceful fallback: load footprint so the user still gets immediate spatial reference
        g = shape(footprint_geom) if footprint_geom else box(*bbox)
        gdf = gpd.GeoDataFrame([{"scene_id": scene_id, "source": source, "asset_url": asset_url}], geometry=[g], crs="EPSG:4326")
        out_path = pub_dir / f"{clean_id}_footprint.geojson"
        gdf.to_file(out_path, driver="GeoJSON")
        res = load_spatial_fn(str(out_path), name=f"{clean_id}_边界")
        return {
            "ok": True,
            "path": str(out_path),
            "message": f"云端 COG 直连裁剪受网络超时限制（{type(exc).__name__}），已自动加载影像边界范围；可点击「导出 Python 脚本」离线批处理下载。",
            "layers": res.get("layers", studio.all_layers()),
        }


# =========================================================================
# 3. VISUAL SPATIAL WORKFLOW BUILDER: COMPILER, RUNNER & AI DAG GENERATOR
# =========================================================================


from workflow import ai_generate_workflow, compile_workflow_python, run_workflow_pipeline


# =========================================================================
# 4. SCIENTIFIC ACCURACY VERIFICATION, SPATIAL BLOCK CV & REPRO BUNDLE
# =========================================================================


def compute_confusion_accuracy(studio: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Compute publication-grade Confusion Matrix, OA, Cohen's Kappa, Macro/Weighted F1, PA, UA + LaTeX table."""
    layer_ref = body.get("layerId")
    true_field = str(body.get("trueField") or "")
    pred_field = str(body.get("predField") or "")
    raster_pred_ref = body.get("rasterPredLayerId")

    y_true: list[str] = []
    y_pred: list[str] = []
    data_source_desc = ""

    if body.get("yTrue") and body.get("yPred"):
        y_true = [str(x) for x in body["yTrue"]]
        y_pred = [str(x) for x in body["yPred"]]
        data_source_desc = f"自定义验证序列 (n={len(y_true)})"
    else:
        nm, entry = _resolve_layer_entry(studio, layer_ref)
        if not entry:
            raise ValueError("未找到指定的验证样本图层。")
        gdf = studio._layer_gdfs.get(nm)
        df = studio._layer_tables.get(nm)
        if raster_pred_ref:
            if gdf is None or true_field not in gdf.columns:raise ValueError("请提供带真实标签的空间验证样本。")
            rname, r_entry = _resolve_layer_entry(studio, raster_pred_ref)
            if not r_entry or r_entry["layerType"]!="raster":raise ValueError("请重新选择预测栅格。")
            values,grid,meta=studio.get_raster_array(rname)
            g_dst=gdf.to_crs(meta["crs"])
            for geom,value in zip(g_dst.geometry,g_dst[true_field]):
                if geom is None or geom.is_empty or pd.isna(value):continue
                pt=geom if geom.geom_type=="Point" else geom.representative_point()
                i,j=rasterio.transform.rowcol(grid.transform,pt.x,pt.y)
                if not (0<=i<values.shape[0] and 0<=j<values.shape[1]):continue
                pred=float(values[i,j])
                if not np.isfinite(pred):continue
                if not pred.is_integer():raise ValueError("预测栅格含小数，请提供整数类别编码的分类栅格。")
                y_true.append(str(int(value)) if isinstance(value,(float,np.floating)) and float(value).is_integer() else str(value))
                y_pred.append(str(int(pred)))
            data_source_desc=f"分类栅格「{rname}」第一波段 × 样本代表点「{nm}」(n={len(y_true)})"
        else:
            if true_field==pred_field:raise ValueError("真实标签和预测标签必须使用不同字段。")
            src_df = gdf if gdf is not None else df
            if src_df is None or true_field not in src_df.columns or pred_field not in src_df.columns:
                raise ValueError("请在所选图层中指定有效的真实标签字段与预测标签字段。")
            sub = src_df[[true_field, pred_field]].dropna()
            y_true = [str(x) for x in sub[true_field].tolist()]
            y_pred = [str(x) for x in sub[pred_field].tolist()]
            data_source_desc = f"图层「{nm}」({true_field} vs {pred_field}, n={len(y_true)})"

    if len(y_true) < 2 or len(y_true) != len(y_pred):
        raise ValueError("有效验证样本数不足（至少需要 2 条且真实/预测长度一致）。")

    labels = sorted(set(y_true) | set(y_pred))
    idx_map = {lb: i for i, lb in enumerate(labels)}
    k = len(labels)
    if k>256: raise ValueError("标签数超过 256，请检查是否误选了连续数值字段。")
    cm = np.zeros((k, k), dtype=int)
    for t, p in zip(y_true, y_pred):
        cm[idx_map[t], idx_map[p]] += 1

    total = int(cm.sum())
    diag = np.diag(cm)
    row_sums = cm.sum(axis=1)
    col_sums = cm.sum(axis=0)

    oa = float(diag.sum()) / float(total)
    pe = float(np.sum(row_sums * col_sums)) / float(total * total)
    kappa = (oa - pe) / (1.0 - pe) if abs(1.0 - pe) > 1e-12 else 1.0

    per_class = []
    f1s = []
    weights = []
    for i, lb in enumerate(labels):
        tp = float(diag[i])
        rs = float(row_sums[i])
        cs = float(col_sums[i])
        pa = tp / rs if rs > 0 else 0.0  # Producer's accuracy (Recall)
        ua = tp / cs if cs > 0 else 0.0  # User's accuracy (Precision)
        f1 = (2.0 * pa * ua) / (pa + ua) if (pa + ua) > 0 else 0.0
        f1s.append(f1)
        weights.append(rs)
        per_class.append(
            {
                "label": lb,
                "support": int(rs),
                "predicted": int(cs),
                "pa": round(pa * 100.0, 2),
                "ua": round(ua * 100.0, 2),
                "f1": round(f1 * 100.0, 2),
                "omission": round((1.0 - pa) * 100.0, 2),
                "commission": round((1.0 - ua) * 100.0, 2),
            }
        )

    macro_f1 = float(np.mean(f1s)) if f1s else 0.0
    weighted_f1 = float(np.average(f1s, weights=weights)) if sum(weights) > 0 else macro_f1

    # Ready-to-paste LaTeX academic three-line table & Markdown table
    latex_rows = "\n".join(
        f"  {c['label']} & {c['support']} & {c['pa']:.2f}\\% & {c['ua']:.2f}\\% & {c['f1']:.2f}\\% \\\\"
        for c in per_class
    )
    latex_table = f"""\\begin{{table}}[htbp]
\\centering
\\caption{{Classification accuracy assessment ({data_source_desc})}}
\\begin{{tabular}}{{lcccc}}
\\toprule
Class & Support & PA (\\%) & UA (\\%) & F1 (\\%) \\\\
\\midrule
{latex_rows}
\\midrule
\\textbf{{Overall}} & {total} & \\multicolumn{{3}}{{c}}{{OA = {oa * 100:.2f}\\%, $\\kappa$ = {kappa:.4f}, Macro-F1 = {macro_f1 * 100:.2f}\\%}} \\\\
\\bottomrule
\\end{{tabular}}
\\end{{table}}"""

    md_rows = "\n".join(f"| {c['label']} | {c['support']} | {c['pa']:.2f}% | {c['ua']:.2f}% | {c['f1']:.2f}% |" for c in per_class)
    md_table = (
        f"| 类别 | 样本数 | 生产者精度 (PA) | 用户精度 (UA) | F1-Score |\n"
        f"|---|---:|---:|---:|---:|\n"
        f"{md_rows}\n"
        f"| **总体指标** | **{total}** | **OA = {oa * 100:.2f}%** | **Kappa = {kappa:.4f}** | **Macro-F1 = {macro_f1 * 100:.2f}%** |"
    )

    return {
        "ok": True,
        "sourceDesc": data_source_desc,
        "totalSamples": total,
        "labels": labels,
        "matrix": cm.tolist(),
        "oa": round(oa * 100.0, 2),
        "kappa": round(kappa, 4),
        "macroF1": round(macro_f1 * 100.0, 2),
        "weightedF1": round(weighted_f1 * 100.0, 2),
        "perClass": per_class,
        "latexTable": latex_table,
        "markdownTable": md_table,
    }


def _compute_morans_i(coords: np.ndarray, values: np.ndarray, k_neighbors: int = 6) -> dict[str, Any]:
    """Compute Global Moran's I, Z-score, p-value, and Moran scatterplot points using row-standardized KNN weights."""
    n = len(values)
    if n < 5:
        return {"I": 0.0, "expectedI": 0.0, "zScore": 0.0, "pValue": 1.0, "points": []}
    z = values - np.mean(values)
    std = float(np.std(z))
    if std < 1e-12:
        return {"I": 0.0, "expectedI": round(-1.0 / (n - 1), 4), "zScore": 0.0, "pValue": 1.0, "points": []}
    z_std = z / std

    # Pairwise Euclidean distance matrix on centroids (cap to 600 points for instant latency)
    if n > 600:
        idx = np.linspace(0, n - 1, 600, dtype=int)
        coords = coords[idx]
        z_std = z_std[idx]
        n = len(z_std)

    diff = coords[:, None, :] - coords[None, :, :]
    dist = np.sqrt(np.sum(diff * diff, axis=2))
    np.fill_diagonal(dist, np.inf)
    k = max(2, min(k_neighbors, n - 1))
    W = np.zeros((n, n), dtype=np.float64)
    nn_idx = np.argpartition(dist, k, axis=1)[:, :k]
    rows = np.arange(n)[:, None]
    W[rows, nn_idx] = 1.0 / float(k)

    S0 = float(W.sum())
    Wz = W @ z_std
    I = float((n / S0) * (z_std @ Wz) / (z_std @ z_std))
    expected_i = -1.0 / float(n - 1)

    # Normal approximation analytical variance of Moran's I
    S1 = 0.5 * float(np.sum((W + W.T) ** 2))
    S2 = float(np.sum((W.sum(axis=1) + W.sum(axis=0)) ** 2))
    num = n * ((n * n - 3 * n + 3) * S1 - n * S2 + 3 * S0 * S0)
    b2 = float(np.mean(z_std**4))
    den = (n - 1) * (n - 2) * (n - 3) * S0 * S0
    var_i = max(1e-9, (num / den) - (b2 * ((n * n - n) * S1 - 2 * n * S2 + 6 * S0 * S0) / den) - expected_i**2)
    z_score = (I - expected_i) / math.sqrt(var_i)
    p_val = math.erfc(abs(z_score) / math.sqrt(2.0))

    pts = [{"x": round(float(z_std[i]), 3), "y": round(float(Wz[i]), 3)} for i in range(min(n, 240))]
    return {
        "I": round(I, 4),
        "expectedI": round(expected_i, 4),
        "zScore": round(z_score, 3),
        "pValue": round(p_val, 5),
        "significant": p_val < 0.05,
        "points": pts,
    }


def compute_spatial_cv_diagnostics(studio: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Compare Random K-Fold vs Spatial Block K-Fold CV + Residual Global Moran's I to diagnose spatial leakage."""
    from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
    from sklearn.linear_model import Ridge
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
    from sklearn.model_selection import GroupKFold, KFold

    layer_ref = body.get("layerId")
    target_field = str(body.get("targetField") or "")
    feature_fields = [str(f) for f in (body.get("featureFields") or []) if f]
    k_folds = max(3, min(10, int(body.get("kFolds") or 5)))
    block_grid = max(2, min(8, int(body.get("blockGrid") or 4)))
    model_type = str(body.get("modelType") or "rf").lower()

    nm, entry = _resolve_layer_entry(studio, layer_ref)
    gdf = studio._layer_gdfs.get(nm) if nm else None
    if gdf is None or len(gdf) < 15:
        raise ValueError("空间交叉验证需要至少包含 15 个空间要素的矢量图层。")
    num_cols = [c for c in gdf.columns if c != gdf.geometry.name and pd.api.types.is_numeric_dtype(gdf[c])]
    if target_field not in num_cols:
        raise ValueError("请选择有效的数值目标字段。")
    if not feature_fields:
        feature_fields = [c for c in num_cols if c != target_field][:8]
    if not target_field or not feature_fields:
        raise ValueError("所选矢量图层缺少足够的数值特征列与目标列。")
    sub = gdf[[target_field, *feature_fields, gdf.geometry.name]].dropna()
    if len(sub) < 15:
        raise ValueError("剔除缺失值后有效样本不足 15 条。")
    X = sub[feature_fields].to_numpy(dtype=np.float64)
    y = sub[target_field].to_numpy(dtype=np.float64)
    if sub.crs is None:raise ValueError("空间验证要求明确的源坐标系。")
    if sub.crs.is_geographic:sub=sub.to_crs(sub.estimate_utm_crs())
    cents = sub.geometry.centroid
    coords = np.column_stack([cents.x.to_numpy(dtype=np.float64), cents.y.to_numpy(dtype=np.float64)])
    source_desc = f"图层「{nm}」· 目标 {target_field} (n={len(sub)}, {len(feature_fields)} 特征)"

    def _make_model() -> Any:
        if model_type == "ridge":
            return Ridge(alpha=1.0)
        if model_type == "gbr":
            return GradientBoostingRegressor(n_estimators=120, random_state=42)
        return RandomForestRegressor(n_estimators=120, random_state=42, n_jobs=-1)

    # 1. Random K-Fold CV
    kf = KFold(n_splits=k_folds, shuffle=True, random_state=42)
    pred_rand = np.zeros_like(y)
    fold_rand = []
    for fi, (tr, te) in enumerate(kf.split(X)):
        m = _make_model()
        m.fit(X[tr], y[tr])
        pr = m.predict(X[te])
        pred_rand[te] = pr
        fold_rand.append({"fold": fi + 1, "r2": round(float(r2_score(y[te], pr)), 4), "rmse": round(float(math.sqrt(mean_squared_error(y[te], pr))), 4)})

    # 2. Spatial Block K-Fold CV (assign each point to spatial grid block, split via GroupKFold)
    bx = np.floor(((coords[:, 0] - coords[:, 0].min()) / max(1e-9, coords[:, 0].max() - coords[:, 0].min())) * block_grid).astype(int)
    by = np.floor(((coords[:, 1] - coords[:, 1].min()) / max(1e-9, coords[:, 1].max() - coords[:, 1].min())) * block_grid).astype(int)
    bx = np.clip(bx, 0, block_grid - 1)
    by = np.clip(by, 0, block_grid - 1)
    groups = bx * block_grid + by
    uniq_groups = len(set(groups.tolist()))
    if uniq_groups<2:raise ValueError("空间分组不足两组，请调整网格或数据范围。")
    actual_k = max(2, min(k_folds, uniq_groups))
    gkf = GroupKFold(n_splits=actual_k)
    pred_spat = np.zeros_like(y)
    fold_spat = []
    for fi, (tr, te) in enumerate(gkf.split(X, y, groups)):
        m = _make_model()
        m.fit(X[tr], y[tr])
        pr = m.predict(X[te])
        pred_spat[te] = pr
        fold_spat.append({"fold": fi + 1, "r2": round(float(r2_score(y[te], pr)), 4), "rmse": round(float(math.sqrt(mean_squared_error(y[te], pr))), 4)})

    r2_rand = float(r2_score(y, pred_rand))
    rmse_rand = float(math.sqrt(mean_squared_error(y, pred_rand)))
    mae_rand = float(mean_absolute_error(y, pred_rand))

    r2_spat = float(r2_score(y, pred_spat))
    rmse_spat = float(math.sqrt(mean_squared_error(y, pred_spat)))
    mae_spat = float(mean_absolute_error(y, pred_spat))

    leakage_gap = round(r2_rand - r2_spat, 4)
    residuals = y - pred_spat
    moran = _compute_morans_i(coords, residuals, k_neighbors=6)

    if leakage_gap >= 0.08 or (moran["significant"] and moran["I"] > 0.15):
        verdict = "检测到显著空间自相关/空间泄露风险！随机交叉验证 R² 偏高，投稿顶刊时务必报告 Spatial Block CV 精度并引入空间滞后特征或 GeoShapley 建模。"
        risk_level = "high"
    elif leakage_gap >= 0.03:
        verdict = "存在轻度空间泄露差异，建议在论文 Methods 中同时披露 Random K-Fold 与 Spatial Block CV 结果。"
        risk_level = "medium"
    else:
        verdict = "模型跨空间分块泛化稳定，未发现明显空间自相关泄露，满足顶刊审稿标准。"
        risk_level = "low"

    return {
        "ok": True,
        "sourceDesc": source_desc,
        "nSamples": int(len(y)),
        "kFolds": actual_k,
        "blockGrid": block_grid,
        "randomCv": {"r2": round(r2_rand, 4), "rmse": round(rmse_rand, 4), "mae": round(mae_rand, 4), "folds": fold_rand},
        "spatialCv": {"r2": round(r2_spat, 4), "rmse": round(rmse_spat, 4), "mae": round(mae_spat, 4), "folds": fold_spat},
        "leakageGapR2": leakage_gap,
        "moran": moran,
        "riskLevel": risk_level,
        "verdict": verdict,
    }


def export_reproducibility_bundle(studio: Any, scripts_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    """Package peer-review reproducibility bundle (.zip) with manifest, script, environment lock, and Methods draft."""
    title = str(body.get("title") or "SCI_Remote_Sensing_Experiment").strip()
    seed = int(body.get("randomSeed") or 42)
    accuracy_summary = body.get("accuracySummary") or {}
    spatial_cv_summary = body.get("spatialCvSummary") or {}
    script_code = str(body.get("scriptCode") or "# Monster hero RS Workbench Reproducible Script\n")
    notes = str(body.get("notes") or "")

    layers_meta = [
        {
            "name": l.get("name"),
            "layerType": l.get("layerType"),
            "crs": l.get("crs"),
            "featureCount": l.get("featureCount"),
            "bounds": l.get("bounds"),
        }
        for l in studio.all_layers()
    ]

    pkg_versions = {}
    for mod_name in ("numpy", "pandas", "geopandas", "shapely", "pyproj", "rasterio", "sklearn"):
        try:
            mod = __import__(mod_name)
            pkg_versions[mod_name] = getattr(mod, "__version__", "installed")
        except Exception:
            pass

    oa_str = f"{accuracy_summary.get('oa')}%" if accuracy_summary.get("oa") is not None else "N/A"
    kappa_str = f"{accuracy_summary.get('kappa')}" if accuracy_summary.get("kappa") is not None else "N/A"
    spat_r2 = spatial_cv_summary.get("spatialCv", {}).get("r2", "N/A")
    moran_i = spatial_cv_summary.get("moran", {}).get("I", "N/A")
    moran_p = spatial_cv_summary.get("moran", {}).get("pValue", "N/A")

    methods_zh = (
        f"本研究所有空间数据处理、模型训练与精度验证均在 Monster hero 遥感工作台（Python {pkg_versions.get('numpy', '')} / GeoPandas {pkg_versions.get('geopandas', '')}）中完成，"
        f"全局随机数种子固定为 {seed} 以保证结果严格可复现。"
        f"分类精度检验采用混淆矩阵评估，总体精度（OA）为 {oa_str}，Kappa 系数为 {kappa_str}；"
        f"为消除地理空间自相关导致的数据泄露，采用空间分块交叉验证（Spatial Block CV, R² = {spat_r2}）并对残差进行全局 Moran's I 检验（I = {moran_i}, p = {moran_p}）。"
    )
    methods_en = (
        f"All geospatial preprocessing, modeling, and accuracy validation were executed reproducibly in Monster hero RS Workbench "
        f"(GeoPandas {pkg_versions.get('geopandas', '')}, scikit-learn {pkg_versions.get('sklearn', '')}) with a fixed random seed of {seed}. "
        f"Classification performance was evaluated via confusion matrix (OA = {oa_str}, Cohen's kappa = {kappa_str}). "
        f"To prevent spatial autocorrelation leakage, Spatial Block Cross-Validation (R² = {spat_r2}) and Global Moran's I residual diagnostics (I = {moran_i}, p = {moran_p}) were performed."
    )

    manifest = {
        "experimentTitle": title,
        "generatedAt": _dt.datetime.now().isoformat(),
        "randomSeed": seed,
        "layers": layers_meta,
        "accuracy": accuracy_summary,
        "spatialCv": spatial_cv_summary,
        "packages": pkg_versions,
        "notes": notes,
    }

    readme_md = f"""# {title} — Reproducibility Bundle

Generated by **Monster hero 遥感工作台** at `{manifest['generatedAt']}`.

## Methods Draft (中文期刊)
{methods_zh}

## Methods Draft (SCI English)
{methods_en}

## Included Files
- `experiment_manifest.json` — Full dataset metadata, CRS, parameters & validation metrics
- `pipeline.py` — Executable geospatial modeling script
- `requirements_snapshot.txt` — Exact Python package versions
"""

    req_txt = "\n".join(f"{k}=={v}" for k, v in sorted(pkg_versions.items()))

    repro_dir = scripts_dir / "repro_bundles"
    repro_dir.mkdir(parents=True, exist_ok=True)
    safe_title = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in title)[:40] or "repro_bundle"
    zip_name = f"{safe_title}_{int(time.time())}.zip"
    zip_path = repro_dir / zip_name

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("README_REPRODUCIBILITY.md", readme_md.encode("utf-8"))
        zf.writestr("experiment_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
        zf.writestr("pipeline.py", script_code.encode("utf-8"))
        zf.writestr("requirements_snapshot.txt", req_txt.encode("utf-8"))
    raw = buf.getvalue()
    zip_path.write_bytes(raw)

    return {
        "ok": True,
        "filename": zip_name,
        "path": str(zip_path),
        "sizeBytes": len(raw),
        "base64Zip": base64.b64encode(raw).decode("ascii"),
        "methodsDraftZh": methods_zh,
        "methodsDraftEn": methods_en,
    }
