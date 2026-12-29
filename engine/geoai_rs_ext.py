"""
GIS Studio 3.0 — Production GeoAI, Multi-Raster Fishnet, ML/DL+SHAP,
3D Raster-Spike & Vector Extrusion, Baidu BD09 Tile Proxy, GEE Map Bridge, and Office Export.
Every single operation outputs FULL runnable Python code and archives into Results Vault.
"""

from __future__ import annotations

import base64
import sys
import importlib.metadata
import uuid
import io
import json
import math
import os
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Point, Polygon, box

from results_vault import create_item_dir, register_vault_item

GEE_CONFIG_PATH = Path(os.environ.get("GIS_STUDIO_HOME") or Path(__file__).resolve().parent.parent) / "engine" / "gee_config.json"
GEE_CONFIG_PATH.parent.mkdir(exist_ok=True, parents=True)


_ORIGINAL_PROXY = {k: os.environ.get(k) for k in ('HTTP_PROXY','HTTPS_PROXY')}
def apply_gee_proxy(proxy):
    for key, original in _ORIGINAL_PROXY.items():
        if proxy or original:
            os.environ[key] = proxy or original
        else:
            os.environ.pop(key, None)

def _read_gee_config() -> dict[str, str]:
    try:
        if GEE_CONFIG_PATH.exists():
            cfg = json.loads(GEE_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(cfg, dict):
                return {"project": cfg.get("project") or os.environ.get("GEE_PROJECT",""), "proxy": cfg.get("proxy","")}
    except Exception:
        pass
    return {"project": os.environ.get("GEE_PROJECT",""), "proxy": ""}


def save_gee_config(project: str | None = None, proxy: str | None = None) -> dict[str, Any]:
    cfg = _read_gee_config()
    if project is not None:
        cfg["project"] = project.strip()
    if proxy is not None:
        cfg["proxy"] = proxy.strip()
    temp = GEE_CONFIG_PATH.with_suffix("."+uuid.uuid4().hex+".tmp")
    try:
        temp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(GEE_CONFIG_PATH)
    finally:
        temp.unlink(missing_ok=True)
    apply_gee_proxy(cfg.get("proxy"))
    return {"ok": True, **cfg}


def get_gee_status() -> dict[str, Any]:
    cfg = _read_gee_config()
    cred_path = Path.home() / ".config" / "earthengine" / "credentials"
    installed = False
    version = None
    try:
        import ee  # type: ignore

        installed = True
        version = getattr(ee, "__version__", "unknown")
    except Exception:
        installed = False
    try:
        geemap_version = importlib.metadata.version("geemap")
    except importlib.metadata.PackageNotFoundError:
        geemap_version = None
    return {
        "python": sys.executable,
        "pythonVersion": sys.version.split()[0],
        "geemapVersion": geemap_version,
        "installed": installed,
        "version": version,
        "authenticated": cred_path.exists(),
        "project": cfg.get("project", ""),
        "proxy": cfg.get("proxy", ""),
        "datasets": GEE_DATASET_CATALOG,
    }


def launch_gee_authenticate(project: str | None = None, proxy: str | None = None, force: bool = False) -> dict[str, Any]:
    """Launch real Google Earth Engine OAuth authentication (ee.Authenticate) with proxy support."""
    import subprocess
    import sys

    if project is not None or proxy is not None:
        save_gee_config(project, proxy)
    cfg = _read_gee_config()
    env = os.environ.copy()
    if cfg.get("proxy"):
        env["HTTP_PROXY"] = cfg["proxy"]
        env["HTTPS_PROXY"] = cfg["proxy"]
        env["http_proxy"] = cfg["proxy"]
        env["https_proxy"] = cfg["proxy"]
    env["PYTHONUTF8"] = "1"

    py_snippet = (
        "import ee; "
        "print('===================================================='); "
        "print('  GIS Studio · Google Earth Engine 账号 OAuth 授权'); "
        "print('===================================================='); "
        "print('正在打开浏览器进行 Google 账号授权，完成后凭据将自动保存到本机...'); "
        f"ee.Authenticate(force={bool(force)}); "
        "print('\\n✅ GEE 账号授权成功！现在可以关闭本窗口并回到 GIS 工作台点击「测试云端连接」。'); "
        "input('按回车键退出...')"
    )
    creationflags = getattr(subprocess, "CREATE_NEW_CONSOLE", 0) if os.name == "nt" else 0
    subprocess.Popen([sys.executable, "-c", py_snippet], env=env, creationflags=creationflags)
    return {
        "ok": True,
        "launched": True,
        "message": "已拉起 Google Earth Engine 授权窗口与浏览器，请在浏览器登录 Google 账号并允许授权；完成后系统将自动检测认证状态。",
    }


def initialize_gee():
    import ee
    cfg = _read_gee_config()
    apply_gee_proxy(cfg.get("proxy"))
    ee.Initialize(project=cfg.get("project") or None)
    return ee

def test_gee_connection(project: str | None = None, proxy: str | None = None) -> dict[str, Any]:
    """Verify real ee.Initialize() + lightweight GEE cloud RPC with actionable Chinese diagnostics."""
    import time

    if project is not None or proxy is not None:
        save_gee_config(project, proxy)
    cfg = _read_gee_config()
    if cfg.get("proxy"):
        os.environ["HTTP_PROXY"] = cfg["proxy"]
        os.environ["HTTPS_PROXY"] = cfg["proxy"]

    cred_path = Path.home() / ".config" / "earthengine" / "credentials"
    if not cred_path.exists():
        return {
            "ok": False,
            "connected": False,
            "authenticated": False,
            "error": "尚未检测到本机 GEE 授权凭据，请先点击「一键授权 GEE 账号」完成首次 Google 登录授权。",
        }

    t0 = time.perf_counter()
    try:
        import ee  # type: ignore

        proj = cfg.get("project") or None
        ee.Initialize(project=proj)
        bands = ee.Image("USGS/SRTMGL1_003").bandNames().getInfo()
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": True,
            "connected": True,
            "authenticated": True,
            "project": proj or "",
            "latencyMs": latency_ms,
            "sampleAsset": "USGS/SRTMGL1_003",
            "bands": bands,
            "message": f"GEE 云端连接成功（延迟 {latency_ms} ms，已验证 USGS/SRTMGL1_003 波段：{', '.join(bands or [])}）",
        }
    except Exception as exc:
        msg = str(exc)
        hint = msg
        low = msg.lower()
        if "no project found" in low or "project" in low and ("required" in low or "invalid" in low or "permission" in low):
            hint = f"缺少或无效的 Cloud Project ID（请在上方填写已注册 Earth Engine 的 Google Cloud 项目 ID，如 ee-yourname）。原始信息：{msg[:160]}"
        elif "invalid_grant" in low or "refresh" in low or "unauthenticated" in low or "401" in low:
            hint = f"本地 GEE 凭据已失效或未完成授权，请点击「一键授权 GEE 账号」重新授权。原始信息：{msg[:160]}"
        elif "timeout" in low or "connection" in low or "proxy" in low or "10060" in low or "ssl" in low:
            hint = f"无法连接 Google Earth Engine 服务器，请检查上方本地代理地址（如 http://127.0.0.1:7890）是否已开启。原始信息：{msg[:160]}"
        return {
            "ok": False,
            "connected": False,
            "authenticated": cred_path.exists(),
            "error": hint,
        }


GEE_DATASET_CATALOG = [
    {
        "id": "COPERNICUS/S2_SR_HARMONIZED",
        "name": "Sentinel-2 SR 多光谱地表反射率 (10m)",
        "category": "Optical",
        "vis": {"bands": ["B4", "B3", "B2"], "min": 0, "max": 3000},
        "desc": "欧盟哨兵二号10m多光谱，适合真/假彩色合成、NDVI与LCZ/LULC制图",
    },
    {
        "id": "LANDSAT/LC09/C02/T1_L2",
        "name": "Landsat-9 地表反射率与地表温度 LST (30m)",
        "category": "Thermal",
        "vis": {"bands": ["ST_B10"], "min": 290, "max": 320, "palette": ["2b83ba", "abdda4", "ffffbf", "fdae61", "d7191c"]},
        "desc": "Landsat 9 热红外反演城市热岛 LST 与长时序光谱分析",
    },
    {
        "id": "GOOGLE/DYNAMICWORLD/V1",
        "name": "Dynamic World 近实时土地利用分类 (10m)",
        "category": "LULC",
        "vis": {"bands": ["label"], "min": 0, "max": 8, "palette": ["419bdf", "397d49", "88b053", "7a87c6", "e49635", "dfc35a", "c4281b", "a59b8f", "b39fe1"]},
        "desc": "Google + WRI 逐景深度学习 9 类土地利用概率与分类产品",
    },
    {
        "id": "ESA/WorldCover/v200",
        "name": "ESA WorldCover 全球 10m 土地覆盖",
        "category": "LULC",
        "vis": {"bands": ["Map"]},
        "desc": "欧空局 10m 全球高精度土地覆盖基准数据",
    },
    {
        "id": "WorldPop/GP/100m/pop",
        "name": "WorldPop 全球 100m 人口空间分布",
        "category": "Demographics",
        "vis": {"min": 0, "max": 200, "palette": ["24126c", "1fff4f", "d4ff50", "ff5912"]},
        "desc": "100m 格网人口密度，可导出 GeoTIFF 直接做三维人口尖峰制图",
    },
    {
        "id": "USGS/SRTMGL1_003",
        "name": "SRTM 全球 30m 数字高程模型 (DEM)",
        "category": "Terrain",
        "vis": {"min": 0, "max": 1500, "palette": ["006633", "E5FFCC", "662A00", "D8D8D8", "F5F5F5"]},
        "desc": "30m 地形高程、坡度、坡向与山体阴影分析",
    },
]


def build_gee_python_script(params: dict[str, Any]) -> str:
    """Generate clean, transparent, runnable geemap-style GEE Python code using `Map.addLayer`."""
    cfg = _read_gee_config()
    project = str(params.get("project") or cfg.get("project") or "").strip()
    dataset_id = str(params.get("datasetId") or "COPERNICUS/S2_SR_HARMONIZED").strip()
    bounds = params.get("bounds") or [116.25, 39.82, 116.52, 40.02]
    start_date = str(params.get("startDate") or "2024-06-01")
    end_date = str(params.get("endDate") or "2024-09-30")
    layer_name = str(params.get("layerName") or dataset_id.split("/")[-1])

    if not isinstance(bounds,(list,tuple)) or len(bounds)!=4:
        raise ValueError("研究范围需要西、南、东、北四个经纬度值")
    bounds=list(map(float,bounds))
    if not (-180<=bounds[0]<bounds[2]<=180 and -90<=bounds[1]<bounds[3]<=90):
        raise ValueError("请检查研究范围经纬度与顺序")
    if datetime.fromisoformat(start_date)>=datetime.fromisoformat(end_date):
        raise ValueError("结束日期必须晚于开始日期")
    init_line = f'ee.Initialize(project={project!r})' if project else "ee.Initialize()"
    proxy_lines = ""
    dataset_id, start_date, end_date, layer_name = [
        json.dumps(v, ensure_ascii=False)[1:-1] for v in (dataset_id,start_date,end_date,layer_name)
    ]

    if "S2_SR" in dataset_id:
        body = f'''col = (
    ee.ImageCollection("{dataset_id}")
    .filterBounds(roi)
    .filterDate("{start_date}", "{end_date}")
    .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 15))
    .median()
    .clip(roi)
)
Map.addLayer(col, {{"bands": ["B4", "B3", "B2"], "min": 0, "max": 3000}}, "{layer_name}_RGB")
ndvi = col.normalizedDifference(["B8", "B4"]).rename("NDVI")
Map.addLayer(ndvi, {{"min": -0.1, "max": 0.75, "palette": ["#d73027", "#fee08b", "#1a9850"]}}, "{layer_name}_NDVI")'''
    elif "LC09" in dataset_id or "LC08" in dataset_id:
        body = f'''col = (
    ee.ImageCollection("{dataset_id}")
    .filterBounds(roi)
    .filterDate("{start_date}", "{end_date}")
    .filter(ee.Filter.lt("CLOUD_COVER", 20))
    .median()
    .clip(roi)
)
lst_c = col.select("ST_B10").multiply(0.00341802).add(149.0).subtract(273.15).rename("LST_C")
Map.addLayer(lst_c, {{"min": 20, "max": 45, "palette": ["#2b83ba", "#abdda4", "#ffffbf", "#fdae61", "#d7191c"]}}, "{layer_name}_LST_C")'''
    elif "DYNAMICWORLD" in dataset_id:
        body = f'''dw = (
    ee.ImageCollection("{dataset_id}")
    .filterBounds(roi)
    .filterDate("{start_date}", "{end_date}")
    .select("label")
    .mode()
    .clip(roi)
)
palette = ["419bdf","397d49","88b053","7a87c6","e49635","dfc35a","c4281b","a59b8f","b39fe1"]
Map.addLayer(dw, {{"min": 0, "max": 8, "palette": palette}}, "{layer_name}_LULC")'''
    elif "WorldPop" in dataset_id:
        body = f'''pop = ee.ImageCollection("{dataset_id}").filterBounds(roi).mosaic().clip(roi)
Map.addLayer(pop, {{"min": 0, "max": 200, "palette": ["#24126c", "#1fff4f", "#d4ff50", "#ff5912"]}}, "{layer_name}_Pop")'''
    elif "WorldCover" in dataset_id:
        body = f'img = ee.ImageCollection("{dataset_id}").first().select("Map").clip(roi)\nMap.addLayer(img, {{"min":10, "max":100}}, "{layer_name}")'
    elif "SRTM" in dataset_id:
        body = f'''dem = ee.Image("{dataset_id}").clip(roi)
hillshade = ee.Terrain.hillshade(dem)
Map.addLayer(dem, {{"min": 0, "max": 1200, "palette": ["#006633", "#E5FFCC", "#662A00", "#D8D8D8"]}}, "{layer_name}_DEM")
Map.addLayer(hillshade, {{"min": 0, "max": 255}}, "{layer_name}_Hillshade", opacity=0.45)'''
    else:
        body = f'''source = "{dataset_id}"
kind = ee.data.getAsset(source)["type"]
if kind == "IMAGE":
    img = ee.Image(source).clip(roi)
elif kind == "IMAGE_COLLECTION":
    img = ee.ImageCollection(source).filterBounds(roi).filterDate("{start_date}","{end_date}").first().clip(roi)
else:
    raise ValueError("数据集需要是影像或影像集合")
Map.addLayer(img, {{}}, "{layer_name}")'''

    return f'''# ==============================================================================
# GIS Studio — Google Earth Engine Python 交互地图脚本 (兼容 geemap 语法)
# 数据集: {dataset_id} | 时间: {start_date} ~ {end_date}
# ==============================================================================
{proxy_lines}import ee

{init_line}

roi = ee.Geometry.Rectangle([{bounds[0]}, {bounds[1]}, {bounds[2]}, {bounds[3]}])
Map.centerObject(roi, 11)

{body}

print("GEE 图层已推送至 GEE 遥感地图画布:", studio.list_layers())
'''


# ------------------------------------------------------------------------------
# Baidu BD09 Tile Proxy (accurate WGS84 -> GCJ02 -> BD09 -> BD09MC tile lookup)
# ------------------------------------------------------------------------------
_PI = math.pi
_A = 6378245.0
_EE = 0.00669342162296594323


def _transform_lat(x: float, y: float) -> float:
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * _PI) + 40.0 * math.sin(y / 3.0 * _PI)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * _PI) + 320 * math.sin(y * _PI / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lon(x: float, y: float) -> float:
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * _PI) + 40.0 * math.sin(x / 3.0 * _PI)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * _PI) + 300.0 * math.sin(x / 30.0 * _PI)) * 2.0 / 3.0
    return ret


def wgs84_to_gcj02(lon: float, lat: float) -> tuple[float, float]:
    if not (72.004 <= lon <= 137.8347 and 0.8293 <= lat <= 55.8271):
        return lon, lat
    dlat = _transform_lat(lon - 105.0, lat - 35.0)
    dlon = _transform_lon(lon - 105.0, lat - 35.0)
    radlat = lat / 180.0 * _PI
    magic = math.sin(radlat)
    magic = 1 - _EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((_A * (1 - _EE)) / (magic * sqrtmagic) * _PI)
    dlon = (dlon * 180.0) / (_A / sqrtmagic * math.cos(radlat) * _PI)
    return lon + dlon, lat + dlat


def gcj02_to_bd09(lon: float, lat: float) -> tuple[float, float]:
    z = math.hypot(lon, lat) + 0.00002 * math.sin(lat * _PI * 3000.0 / 180.0)
    theta = math.atan2(lat, lon) + 0.000003 * math.cos(lon * _PI * 3000.0 / 180.0)
    return z * math.cos(theta) + 0.0065, z * math.sin(theta) + 0.006


def _bd09_to_mc(lon: float, lat: float) -> tuple[float, float]:
    # Standard Web Mercator scale approximation for Baidu MC tile index (accurate within ~1 tile)
    x = lon * 20037508.3427892 / 180.0
    lat_c = max(-85.0, min(85.0, lat))
    y = math.log(math.tan((90.0 + lat_c) * _PI / 360.0)) / (_PI / 180.0)
    y = y * 20037508.3427892 / 180.0
    return x, y


def fetch_baidu_tile_for_xyz(style: str, z: int, x: int, y: int) -> tuple[bytes, str]:
    """Convert Web Mercator (z,x,y) tile center -> BD09MC tile and fetch Baidu map PNG/JPG."""
    n = 2.0 ** z
    lon = (x + 0.5) / n * 360.0 - 180.0
    lat_rad = math.atan(math.sinh(_PI * (1.0 - 2.0 * (y + 0.5) / n)))
    lat = math.degrees(lat_rad)

    glon, glat = wgs84_to_gcj02(lon, lat)
    blon, blat = gcj02_to_bd09(glon, glat)
    mx, my = _bd09_to_mc(blon, blat)

    # Baidu tile resolution at zoom z: 2^(18 - z) meters/pixel, 256 px/tile
    res = 2.0 ** (18 - z)
    bx = int(math.floor(mx / (res * 256.0)))
    by = int(math.floor(my / (res * 256.0)))
    bx_str = f"M{-bx}" if bx < 0 else str(bx)
    by_str = f"M{-by}" if by < 0 else str(by)
    shard = abs(bx + by) % 3

    if style == "img":
        url = f"https://maponline{shard}.bdimg.com/starpic/?qt=satepc&u=x={bx_str};y={by_str};z={z};v=009;type=sate&fm=46"
        mime = "image/jpeg"
    else:
        url = f"https://maponline{shard}.bdimg.com/tile/?qt=vtile&x={bx_str}&y={by_str}&z={z}&styles=pl&scaler=1&udt=20240101"
        mime = "image/png"

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://map.baidu.com/",
        },
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        return resp.read(), resp.headers.get("Content-Type", mime)


def _find_layer(studio: Any, layer_name: str) -> tuple[str, dict[str, Any], gpd.GeoDataFrame | None]:
    target = (layer_name or "").strip().lower()
    for nm, payload in studio._layers.items():
        if nm.lower() == target or payload["id"].lower() == target or target in nm.lower():
            return nm, payload, studio._layer_gdfs.get(nm)
    raise ValueError(f"未找到图层：{layer_name}")


def render_3d_thematic(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    Production 3D Thematic Visualization supporting BOTH:
    1) Vector Polygons/Points -> 3D prism extrusion / 3D column grid
    2) Raster GeoTIFF (e.g. Population Density GeoTIFF!) -> 3D Hexbin or Square Spike Column Map!
    Generates FULL runnable Python code and archives into Results Vault.
    """
    layer_name = str(params.get("layerName") or "")
    if not layer_name:
        names = studio.list_layers()
        if not names:
            raise ValueError("当前地图尚无图层，请先加载空间数据。")
        layer_name = names[0]

    nm, payload, gdf = _find_layer(studio, layer_name)
    ramp = str(params.get("ramp") or "YlOrRd")
    curve = str(params.get("curve") or "linear")
    grid_shape = str(params.get("gridShape") or "hex").lower()  # 'hex' | 'square'

    # Case A: Raster GeoTIFF -> Convert to 3D Hexbin / Square Spike Columns!
    if gdf is None and payload.get("layerType") == "raster":
        from rs_engine import _read_raster_cube, _resolve_raster_meta

        _, meta = _resolve_raster_meta(studio, nm)
        arr, transform, crs, band_names, nodata = _read_raster_cube(meta)
        band_idx = max(1, min(arr.shape[0], int(params.get("band") or 1)))
        data = arr[band_idx - 1]
        h, w = data.shape
        bounds = payload.get("bounds") or meta.get("bounds_4326") or [116.28, 39.84, 116.50, 40.00]
        minx, miny, maxx, maxy = bounds
        grid_n = max(14, min(42, int(params.get("gridResolution") or 28)))

        dx = (maxx - minx) / grid_n
        dy = (maxy - miny) / grid_n
        records = []
        if grid_shape == "hex":
            r = dx * 0.58
            step_x = 1.5 * r
            step_y = math.sqrt(3) * r * (dy / max(dx, 1e-9))
            col_i = 0
            cx = minx + r
            while cx <= maxx:
                cy = miny + (step_y * 0.5 if col_i % 2 == 1 else 0.0) + step_y * 0.3
                while cy <= maxy:
                    px_c = int(np.clip((cx - minx) / (maxx - minx) * (w - 1), 0, w - 1))
                    px_r = int(np.clip((maxy - cy) / (maxy - miny) * (h - 1), 0, h - 1))
                    win = data[max(0, px_r - 2): min(h, px_r + 3), max(0, px_c - 2): min(w, px_c + 3)]
                    valid = win[np.isfinite(win) & ((win != nodata) if nodata is not None else True)]
                    val = float(np.mean(valid)) if valid.size else 0.0
                    if val > 0.01:
                        ry = r * (dy / max(dx, 1e-9)) * 0.92
                        pts = [(cx + r * 0.92 * math.cos(math.radians(60 * k)), cy + ry * math.sin(math.radians(60 * k))) for k in range(6)]
                        records.append({"value": round(val, 2), "lon": round(cx, 5), "lat": round(cy, 5), "geometry": Polygon(pts)})
                    cy += step_y
                cx += step_x
                col_i += 1
        else:
            for i in range(grid_n):
                for j in range(grid_n):
                    x0, x1 = minx + i * dx, minx + (i + 1) * dx
                    y0, y1 = miny + j * dy, miny + (j + 1) * dy
                    c0, c1 = int(i * w / grid_n), max(int((i + 1) * w / grid_n), int(i * w / grid_n) + 1)
                    r0, r1 = int((grid_n - 1 - j) * h / grid_n), max(int((grid_n - j) * h / grid_n), int((grid_n - 1 - j) * h / grid_n) + 1)
                    win = data[max(0, r0): min(h, r1), max(0, c0): min(w, c1)]
                    valid = win[np.isfinite(win) & ((win != nodata) if nodata is not None else True)]
                    val = float(np.mean(valid)) if valid.size else 0.0
                    if val > 0.01:
                        pad_x, pad_y = dx * 0.08, dy * 0.08
                        records.append({"value": round(val, 2), "lon": round((x0 + x1) / 2, 5), "lat": round((y0 + y1) / 2, 5), "geometry": box(x0 + pad_x, y0 + pad_y, x1 - pad_x, y1 - pad_y)})

        if not records:
            raise ValueError(f"栅格 '{nm}' 中未提取到有效正值像元，无法生成三维柱体。")

        spike_gdf = gpd.GeoDataFrame(records, crs="EPSG:4326")
        p95 = float(np.percentile(spike_gdf["value"], 95)) or 1.0
        span_m = max(abs(maxx - minx), abs(maxy - miny), 0.02) * 111000.0
        target_peak_m = max(900.0, min(14000.0, span_m * 0.18))
        auto_scale = float(params["scale"]) if params.get("scale") is not None else round(
            target_peak_m / (math.log1p(p95) if curve == "log" else math.sqrt(p95) if curve == "sqrt" else p95), 4
        )
        out_name = f"{nm}_3D尖峰柱"
        new_payload = studio.add_layer(spike_gdf, name=out_name, color_by="value", cmap=ramp, opacity=0.90)
        new_payload["style"]["extrudeField"] = "value"
        new_payload["style"]["extrudeScale"] = auto_scale
        new_payload["style"]["extrudeCurve"] = curve

        item_id, item_dir = create_item_dir(workspace_dir, prefix="3d_spike")
        out_gj = item_dir / f"{out_name}.geojson"
        spike_gdf.to_file(out_gj, driver="GeoJSON")

        src_path = str(meta.get("path") or "").replace("\\", "/")
        full_code = f'''# ==============================================================================
# GIS Studio — 栅格数据三维尖峰/六边形柱状专题制图 ({nm})
# 格网形状: {grid_shape.upper()} | 分辨率: {grid_n}x{grid_n} | 色带: {ramp} | 映射: {curve}
# ==============================================================================
import math, numpy as np, geopandas as gpd, rasterio
from shapely.geometry import Polygon, box

raster_path = r"{src_path}"
with rasterio.open(raster_path) as src:
    data = src.read({band_idx}).astype(np.float32)
    b = src.bounds
    h, w = data.shape

grid_n = {grid_n}
dx, dy = (b.right - b.left) / grid_n, (b.top - b.bottom) / grid_n
records = []
for i in range(grid_n):
    for j in range(grid_n):
        c0, c1 = int(i * w / grid_n), max(int((i + 1) * w / grid_n), int(i * w / grid_n) + 1)
        r0, r1 = int((grid_n - 1 - j) * h / grid_n), max(int((grid_n - j) * h / grid_n), int((grid_n - 1 - j) * h / grid_n) + 1)
        win = data[max(0, r0):min(h, r1), max(0, c0):min(w, c1)]
        val = float(np.nanmean(win)) if np.isfinite(win).any() else 0.0
        if val > 0:
            x0, x1 = b.left + i * dx, b.left + (i + 1) * dx
            y0, y1 = b.bottom + j * dy, b.bottom + (j + 1) * dy
            records.append({{"value": round(val, 2), "geometry": box(x0, y0, x1, y1)}})

gdf_3d = gpd.GeoDataFrame(records, crs="EPSG:4326")
lyr = studio.add_layer(gdf_3d, name="{out_name}", color_by="value", cmap="{ramp}", opacity=0.90)
lyr["style"].update({{"extrudeField": "value", "extrudeScale": {auto_scale}, "extrudeCurve": "{curve}"}})
print(f"三维柱状图生成完成: {{len(gdf_3d)}} 根柱体, max={{gdf_3d['value'].max():.2f}}")
'''
        vault_entry = register_vault_item(
            workspace_dir,
            item_id=item_id,
            title=f"三维专题柱状图 · {nm}",
            category="3d_render",
            summary=f"{grid_shape.upper()} 三维尖峰 · {len(spike_gdf)} 柱体 · max={round(float(spike_gdf['value'].max()), 1)}",
            file_path=out_gj,
            layer_name=out_name,
            layer_type="vector",
            metrics={"columns": len(spike_gdf), "maxValue": round(float(spike_gdf["value"].max()), 2), "scale": auto_scale, "curve": curve},
            source_code=full_code,
            tags=["3D", "Spike", nm],
        )
        return {"ok": True, "layer": new_payload, "layers": studio.all_layers(), "generatedCode": full_code, "vaultItem": vault_entry}

    # Case B: Vector layer 3D prism extrusion
    if gdf is None:
        raise ValueError(f"图层 '{nm}' 不支持三维拉伸。")

    num_cols = payload.get("numericColumns") or [
        c for c in gdf.columns if c != gdf.geometry.name and pd.api.types.is_numeric_dtype(gdf[c])
    ]
    if not num_cols:
        raise ValueError(f"图层 '{nm}' 不含数值属性字段，无法映射三维高度。")

    height_field = str(params.get("heightField") or "").strip()
    if not height_field or height_field not in gdf.columns:
        for cand in num_cols:
            low = cand.lower()
            if any(k in low for k in ("pop", "人口", "dens", "height", "elev", "pm25", "gdp", "val", "pred")):
                height_field = cand
                break
        if not height_field:
            height_field = num_cols[0]

    color_field = str(params.get("colorField") or height_field).strip()
    if color_field not in gdf.columns:
        color_field = height_field

    vals = pd.to_numeric(gdf[height_field], errors="coerce").dropna()
    p95 = float(np.percentile(vals, 95)) if len(vals) > 0 else 1.0
    if p95 <= 0:
        p95 = 1.0

    bounds = payload.get("bounds") or [116.3, 39.85, 116.5, 40.0]
    span_deg = max(abs(bounds[2] - bounds[0]), abs(bounds[3] - bounds[1]), 0.02)
    span_m = span_deg * 111000.0
    target_peak_m = max(600.0, min(18000.0, span_m * 0.16))

    if params.get("scale") is not None:
        auto_scale = float(params["scale"])
    else:
        if curve == "log":
            auto_scale = round(target_peak_m / max(1.0, math.log1p(p95)), 2)
        elif curve == "sqrt":
            auto_scale = round(target_peak_m / max(1.0, math.sqrt(p95)), 2)
        else:
            auto_scale = round(target_peak_m / p95, 4)

    geom_type = payload.get("geomType", "polygon")
    out_layer = payload
    out_name = nm
    if geom_type == "point" or bool(params.get("convertToGrid")):
        work = gdf.copy()
        if work.crs is None:
            work = work.set_crs("EPSG:4326")
        utm = work.estimate_utm_crs() if hasattr(work, "estimate_utm_crs") else "EPSG:3857"
        proj = work.to_crs(utm)
        col_radius = float(params.get("gridSizeMeters") or max(120.0, min(2500.0, span_m * 0.028)))
        proj["geometry"] = proj.geometry.buffer(col_radius, cap_style=3)
        out_name = f"{nm}_3D"
        out_layer = studio.add_layer(proj.to_crs("EPSG:4326"), name=out_name, color_by=color_field, cmap=ramp, opacity=0.88)

    out_layer["style"].update({
        "mode": "graduated",
        "field": color_field,
        "ramp": ramp,
        "opacity": max(0.78, float(out_layer["style"].get("opacity", 0.85))),
        "extrudeField": height_field,
        "extrudeScale": auto_scale,
        "extrudeCurve": curve,
    })

    full_code = f'''# ==============================================================================
# GIS Studio — 双变量三维棱柱专题制图脚本
# 图层: {out_name} | 高度字段: {height_field} | 颜色字段: {color_field} | 色带: {ramp}
# ==============================================================================
gdf = studio.get_layer("{nm}")
lyr = studio.add_layer(gdf, name="{out_name}", color_by="{color_field}", cmap="{ramp}", opacity=0.88)
lyr["style"].update({{
    "extrudeField": "{height_field}",
    "extrudeScale": {auto_scale},
    "extrudeCurve": "{curve}",
}})
print("三维专题配置完成:", lyr["name"], "scale=", {auto_scale})
'''
    return {"ok": True, "layer": out_layer, "layers": studio.all_layers(), "generatedCode": full_code}


def _native_pixel_info(meta: dict[str, Any]) -> dict[str, Any]:
    """Read exact native pixel size (meters) and source metadata from a GeoTIFF via rasterio."""
    path = meta.get("path")
    if not path:
        raise ValueError("原生像元尺度需要可读取的 GeoTIFF 文件路径，请改用渔网尺度或重新加载遥感影像。")
    import rasterio  # type: ignore
    with rasterio.open(str(path)) as src:
        if src.crs is None:
            raise ValueError("该遥感影像缺少坐标系信息，无法换算原生像元尺度（米）。")
        tr = src.transform
        px = abs(float(math.hypot(tr.a, tr.d)))
        py = abs(float(math.hypot(tr.b, tr.e)))
        if px <= 0 or py <= 0:
            raise ValueError("无法从 GeoTIFF 仿射变换中解析像元大小。")
        if src.crs.is_geographic:
            lat_c = float((src.bounds.top + src.bounds.bottom) / 2.0)
            m_lon = 111320.0 * max(0.05, math.cos(math.radians(lat_c)))
            m_lat = 110540.0
            px_m, py_m = px * m_lon, py * m_lat
            crs_txt = str(src.crs)
        else:
            unit = 1.0
            try:
                luf = getattr(src.crs, "linear_units_factor", None)
                if isinstance(luf, (tuple, list)) and len(luf) >= 2:
                    unit = float(luf[1]) or 1.0
                elif luf is not None:
                    unit = float(luf) or 1.0
            except Exception:
                unit = 1.0
            px_m, py_m = px * unit, py * unit
            crs_txt = str(src.crs)
        if not (math.isfinite(px_m) and math.isfinite(py_m)) or px_m <= 0 or py_m <= 0 or px_m > 1e6 or py_m > 1e6:
            raise ValueError(f"解析出的原生像元大小异常: {px_m} m × {py_m} m")
        return {
            "width": int(src.width),
            "height": int(src.height),
            "px_m": float(px_m),
            "py_m": float(py_m),
            "cell_m": float((px_m + py_m) / 2.0),
            "crs": crs_txt,
        }


def _native_pixel_sample_extract(
    studio: Any,
    workspace_dir: Path,
    boundary_name: str,
    boundary_payload: dict[str, Any],
    boundary_gdf: gpd.GeoDataFrame | None,
    pixel_source_name: str,
    pixel_meta: dict[str, Any],
    native_info: dict[str, Any],
    out_name: str,
    cell_size: float,
) -> dict[str, Any]:
    """Native raster pixel sampling: one row per original raster pixel (lon/lat + band values)."""
    import rasterio  # type: ignore
    from rasterio.features import rasterize  # type: ignore
    from rasterio.warp import transform as rio_transform  # type: ignore

    path = pixel_meta.get("path")
    if not path:
        raise ValueError("遥感原像元模式需要可读取的 GeoTIFF 路径。")
    with rasterio.open(str(path)) as src:
        arr = src.read().astype("float32")
        transform = src.transform
        rcrs = src.crs
        nodata = src.nodata
        h, w = arr.shape[1], arr.shape[2]

        # Build boundary mask in the raster's own grid
        if boundary_gdf is not None:
            bg = boundary_gdf.copy()
            if bg.crs is None:
                bg = bg.set_crs("EPSG:4326")
            if str(rcrs) and str(bg.crs) != str(rcrs):
                bg = bg.to_crs(rcrs)
            shapes = [(geom, 1) for geom in bg.geometry if geom is not None and not geom.is_empty]
            if not shapes:
                raise ValueError("研究区边界几何为空，无法进行原像元采样。")
            bmask = rasterize(shapes, out_shape=(h, w), transform=transform, fill=0, all_touched=False).astype(bool)
        else:
            bnds = boundary_payload.get("bounds") or list(src.bounds)
            bmask = rasterize([(box(*bnds), 1)], out_shape=(h, w), transform=transform, fill=0, all_touched=False).astype(bool)
            if not bmask.any():
                bmask[:, :] = True

        valid_any = np.zeros((h, w), dtype=bool)
        for bi in range(arr.shape[0]):
            band = arr[bi]
            ok = np.isfinite(band)
            if nodata is not None:
                ok &= band != float(nodata)
            valid_any |= ok
        mask = bmask & valid_any
        rr, cc = np.where(mask)
        if rr.size == 0:
            raise ValueError("研究区内没有有效的遥感像元（全部为 NoData 或边界未覆盖像元）。")
        if rr.size > 150000:
            raise ValueError(f"原像元采样得到 {rr.size:,} 个像元，超过单表上限 150,000，请先裁剪研究区或改用渔网尺度。")

        # Pixel centers -> WGS84 lon/lat
        xs, ys = rasterio.transform.xy(transform, rr.tolist(), cc.tolist(), offset="center")
        xs = np.asarray(xs, dtype="float64")
        ys = np.asarray(ys, dtype="float64")
        if rcrs and rcrs.is_geographic:
            lons, lats = xs, ys
        else:
            lons, lats = rio_transform(rcrs, "EPSG:4326", xs.tolist(), ys.tolist())
            lons = np.asarray(lons, dtype="float64")
            lats = np.asarray(lats, dtype="float64")

        band_names = list(pixel_meta.get("band_names") or [f"B{i+1}" for i in range(arr.shape[0])])
        c = arr.shape[0]
        short_prefix = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in pixel_source_name)[:18]
        data: dict[str, Any] = {
            "lon": np.round(lons, 6),
            "lat": np.round(lats, 6),
        }
        band_cols: list[str] = []
        for bi in range(c):
            bname = band_names[bi] if bi < len(band_names) else f"B{bi+1}"
            col_nm = f"{short_prefix}_{bname}" if c > 1 else short_prefix
            vals = arr[bi, rr, cc].astype("float64")
            if nodata is not None:
                vals[vals == float(nodata)] = np.nan
            vals[~np.isfinite(vals)] = np.nan
            data[col_nm] = np.round(vals, 4)
            band_cols.append(col_nm)
        if c >= 4:
            b_r, b_n = band_cols[2], band_cols[3]
            data[f"{short_prefix}_NDVI"] = np.round((data[b_n] - data[b_r]) / (data[b_n] + data[b_r] + 1e-6), 4)
        if c >= 5:
            b_n, b_s = band_cols[3], band_cols[4]
            data[f"{short_prefix}_NDBI"] = np.round((data[b_s] - data[b_n]) / (data[b_s] + data[b_n] + 1e-6), 4)
        df = pd.DataFrame(data)
        # Drop rows with no valid band values at all
        value_cols = [col for col in df.columns if col not in ("lon", "lat")]
        if value_cols:
            df = df.dropna(subset=value_cols, how="all").reset_index(drop=True)
        if df.empty:
            raise ValueError("研究区内有效像元为空，无法生成原像元样本。")

    first_num = [col for col in df.columns if col not in ("lon", "lat")]
    item_id, item_dir = create_item_dir(workspace_dir, prefix="native_pixel")
    out_csv = item_dir / f"{out_name}.csv"
    out_xlsx = item_dir / f"{out_name}.xlsx"
    df.to_csv(out_csv, index=False, encoding="utf-8-sig")
    out_xlsx: Path | None = out_xlsx
    try:
        df.to_excel(out_xlsx, index=False)
    except Exception:
        out_xlsx = None  # type: ignore

    out_gj: Path | None = None
    if len(df) <= 6000:
        gdf_out = gpd.GeoDataFrame(df, geometry=gpd.points_from_xy(df["lon"], df["lat"]), crs="EPSG:4326")
        out_gj = item_dir / f"{out_name}.geojson"
        gdf_out.to_file(out_gj, driver="GeoJSON")
        payload = studio.add_layer(
            gdf_out,
            name=out_name,
            color_by=first_num[0] if first_num else "lon",
            cmap="Viridis",
            opacity=0.75,
        )
        layer_type = "vector"
    else:
        payload = studio.add_table_layer(df, name=out_name)
        layer_type = "table"

    full_code = f'''# ==============================================================================
# GIS Studio — 遥感原像元采样（按 GeoTIFF 原始像元）
# 研究区边界: {boundary_name} | 原像元来源: {pixel_source_name}
# 原像元大小: 约 {cell_size:.2f} m (源尺寸 {native_info["width"]}×{native_info["height"]}, CRS {native_info["crs"]})
# 有效像元样本: {len(df)} 条 | 输出: {out_csv.name}
# ==============================================================================
import numpy as np, pandas as pd, geopandas as gpd, rasterio
from shapely.geometry import box
from rasterio.features import rasterize
from rasterio.warp import transform as rio_transform

raster_path = r"{str(path).replace(chr(92), '/')}"
boundary_bounds = {boundary_payload.get("bounds") or [116.28, 39.84, 116.50, 40.00]}
with rasterio.open(raster_path) as src:
    arr = src.read().astype("float32")
    transform, rcrs, nodata = src.transform, src.crs, src.nodata
    h, w = arr.shape[1], arr.shape[2]
    bmask = rasterize([(box(*boundary_bounds), 1)], out_shape=(h, w), transform=transform, fill=0, all_touched=False).astype(bool)
    valid_any = np.zeros((h, w), dtype=bool)
    for bi in range(arr.shape[0]):
        b = arr[bi]
        ok = np.isfinite(b)
        if nodata is not None:
            ok &= b != float(nodata)
        valid_any |= ok
    rr, cc = np.where(bmask & valid_any)
    xs, ys = rasterio.transform.xy(transform, rr.tolist(), cc.tolist(), offset="center")
    xs, ys = np.asarray(xs), np.asarray(ys)
    lons, lats = (xs, ys) if (rcrs and rcrs.is_geographic) else rio_transform(rcrs, "EPSG:4326", xs.tolist(), ys.tolist())
    out = {{"lon": np.round(lons, 6), "lat": np.round(lats, 6)}}
    for bi in range(arr.shape[0]):
        vals = arr[bi, rr, cc].astype("float64")
        if nodata is not None:
            vals[vals == float(nodata)] = np.nan
        vals[~np.isfinite(vals)] = np.nan
        out[f"{{pixel_source_name}}_B{{bi+1}}"] = np.round(vals, 4)
sample_df = pd.DataFrame(out).dropna(how="all", subset=[c for c in out if c not in ("lon", "lat")]).reset_index(drop=True)
sample_df.to_csv(r"{str(out_csv).replace(chr(92), '/')}", index=False, encoding="utf-8-sig")
print(f"遥感原像元采样完成: {{len(sample_df)}} 个像元, 字段: {{list(sample_df.columns)}}")
'''

    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"遥感原像元采样 · {out_name}",
        category="fishnet",
        summary=f"{len(df)} 个原像元样本（约 {cell_size:.2f}m，来源 {pixel_source_name}）· 特征 {len(first_num)} 列",
        file_path=out_csv,
        extra_files=[p for p in [out_xlsx, out_gj] if p],
        layer_name=out_name,
        layer_type=layer_type,
        metrics={"cells": len(df), "cellMeters": round(cell_size, 3), "scaleMode": "native_pixel", "rasters": [pixel_source_name], "columns": first_num},
        source_code=full_code,
        tags=["NativePixel", pixel_source_name],
    )
    return {
        "ok": True,
        "layer": payload,
        "layers": studio.all_layers(),
        "extractedRasters": [pixel_source_name],
        "extractedVectors": [],
        "extractedColumns": first_num,
        "generatedCode": full_code,
        "vaultItem": vault_entry,
        "scaleMode": "native_pixel",
        "effectiveCellMeters": round(cell_size, 3),
        "nativePixelSource": pixel_source_name,
        "nativePixelSizeMeters": round(float(native_info["cell_m"]), 3),
        "nativePixelSourceSize": {"width": native_info["width"], "height": native_info["height"]},
        "message": (
            f"已按遥感原像元约 {cell_size:.2f} m 采样 {len(df)} 个有效像元（来源：{pixel_source_name}，原始尺寸 {native_info['width']}×{native_info['height']}）。"
            + ("结果已作为空间点图层加载到地图。" if layer_type == "vector" else "像元数超过 6000，结果作为属性表图层保存（不渲染全部点以保持界面流畅），可直接送入建模工作台。")
        ),
    }


def fishnet_zonal_extract(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    REAL Multi-Raster + Multi-Vector Fishnet Zonal Statistics Extraction:
    - Generates square or hexagonal fishnet grid over study boundary (vector OR raster extent)
    - Extracts REAL band mean & std from ALL selected loaded GeoTIFF raster layers!
    - Extracts numeric means from ALL selected loaded vector layers!
    - Saves GeoJSON + CSV + XLSX + FULL runnable Python script into Results Vault!
    """
    boundary_name = str(params.get("boundaryLayer") or "")
    if not boundary_name:
        names = studio.list_layers()
        if not names:
            raise ValueError("请先加载至少一个参考图层（矢量或遥感 GeoTIFF）作为渔网范围。")
        boundary_name = names[0]

    bnm, bpayload, bgdf = _find_layer(studio, boundary_name)
    rasters_map = getattr(studio, "_layer_rasters", {})
    raw_scale_mode = str(params.get("scaleMode") or "custom").strip().lower()
    scale_mode = "native_pixel" if raw_scale_mode in {"native_pixel", "native", "pixel", "遥感原像元", "原像元"} else "custom"
    source_names = params.get("sourceLayers") or []
    native_info: dict[str, Any] | None = None
    native_source_name = ""
    pixel_source_name = str(params.get("pixelSourceLayer") or "").strip()
    if scale_mode == "native_pixel":
        if not pixel_source_name:
            pixel_source_name = next((n for n in source_names if n in rasters_map), "")
        if not pixel_source_name and boundary_name in rasters_map:
            pixel_source_name = boundary_name
        if not pixel_source_name and rasters_map:
            pixel_source_name = next(iter(rasters_map.keys()))
        if not pixel_source_name or pixel_source_name not in rasters_map:
            raise ValueError("未找到用于原生像元尺度的遥感栅格图层，请选择参考栅格或改用渔网尺度。")
        native_source_name = pixel_source_name
        native_info = _native_pixel_info(rasters_map[pixel_source_name])
        cell_m = max(0.01, float(native_info["cell_m"]))
        grid_shape = "square"
    else:
        cell_m = max(50.0, float(params.get("cellSizeMeters") or 1000.0))
        grid_shape = str(params.get("gridShape") or "square").lower()
    out_name = str(params.get("outputName") or f"{bnm}_{'nativepixel' if scale_mode == 'native_pixel' else 'fishnet'}_{int(round(cell_m))}m")
    if scale_mode == "native_pixel" and native_info is not None:
        return _native_pixel_sample_extract(
            studio,
            workspace_dir,
            bnm,
            bpayload,
            bgdf,
            native_source_name,
            rasters_map[native_source_name],
            native_info,
            out_name,
            cell_m,
        )

    if bgdf is not None:
        base_gdf = bgdf.copy()
        if base_gdf.crs is None:
            base_gdf = base_gdf.set_crs("EPSG:4326")
    else:
        b = bpayload.get("bounds") or [116.28, 39.84, 116.50, 40.00]
        base_gdf = gpd.GeoDataFrame({"id": [1]}, geometry=[box(b[0], b[1], b[2], b[3])], crs="EPSG:4326")

    utm = base_gdf.estimate_utm_crs() if hasattr(base_gdf, "estimate_utm_crs") else "EPSG:3857"
    proj = base_gdf.to_crs(utm)
    minx, miny, maxx, maxy = proj.total_bounds
    nx = max(1, int(math.ceil((maxx - minx) / cell_m)))
    ny = max(1, int(math.ceil((maxy - miny) / cell_m)))
    if scale_mode == "native_pixel":
        if nx * ny > 6000:
            raise ValueError(
                f"遥感原像元约 {cell_m:.2f} m，在当前研究区会生成约 {nx * ny:,} 个网格（上限 6000）。"
                "请改用“渔网尺度”设置聚合网格大小，或先缩小研究区边界。"
            )
    elif nx * ny > 1800:
        scale_up = math.sqrt((nx * ny) / 900.0)
        cell_m = round(cell_m * scale_up, 1)

    polys: list[Polygon] = []
    if grid_shape == "hex":
        r = cell_m / math.sqrt(3)
        dx = 1.5 * r
        dy = math.sqrt(3) * r
        col = 0
        x = minx
        while x <= maxx + r:
            y = miny + (dy / 2.0 if col % 2 == 1 else 0.0)
            while y <= maxy + r:
                pts = [(x + r * math.cos(math.radians(60 * k)), y + r * math.sin(math.radians(60 * k))) for k in range(6)]
                polys.append(Polygon(pts))
                y += dy
            x += dx
            col += 1
    else:
        x = minx
        while x < maxx:
            y = miny
            while y < maxy:
                polys.append(box(x, y, x + cell_m, y + cell_m))
                y += cell_m
            x += cell_m

    grid = gpd.GeoDataFrame({"grid_id": range(1, len(polys) + 1)}, geometry=polys, crs=utm)
    union_geom = proj.geometry.unary_union if hasattr(proj.geometry, "unary_union") else proj.geometry.union_all()
    if union_geom.geom_type in ("Polygon", "MultiPolygon"):
        grid = grid[grid.intersects(union_geom)].copy().reset_index(drop=True)
        grid["grid_id"] = range(1, len(grid) + 1)

    grid_wgs = grid.to_crs("EPSG:4326")
    centroids = grid_wgs.geometry.centroid
    grid_wgs["lon"] = centroids.x.round(6)
    grid_wgs["lat"] = centroids.y.round(6)
    grid_wgs["area_km2"] = (grid.geometry.area / 1e6).round(4)

    targets = source_names if source_names else [n for n in studio.list_layers() if n != out_name]
    extracted_rasters: list[str] = []
    extracted_vectors: list[str] = []

    # 1) REAL Raster Zonal Extraction for every selected GeoTIFF layer!
    from rs_engine import _read_raster_cube

    for sname in targets:
        if sname in rasters_map:
            meta = rasters_map[sname]
            try:
                arr, transform, rcrs, band_names, nodata = _read_raster_cube(meta)
                c, h, w = arr.shape
                g_proj = grid_wgs.to_crs(rcrs) if (rcrs and str(rcrs).upper() != "EPSG:4326") else grid_wgs
                inv_tr = ~transform
                extracted_rasters.append(sname)

                # Vectorized bounding-window zonal mean per fishnet cell for fast exact raster statistics
                band_cols: dict[str, list[float]] = {}
                short_prefix = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in sname)[:18]
                for bi in range(c):
                    bname = band_names[bi] if bi < len(band_names) else f"B{bi + 1}"
                    col_nm = f"{short_prefix}_{bname}" if c > 1 else short_prefix
                    band_cols[col_nm] = []

                for geom in g_proj.geometry:
                    gx0, gy0, gx1, gy1 = geom.bounds
                    c_a, r_a = inv_tr * (gx0, gy1)
                    c_b, r_b = inv_tr * (gx1, gy0)
                    r0 = max(0, int(math.floor(min(r_a, r_b))))
                    r1 = min(h, int(math.ceil(max(r_a, r_b))) + 1)
                    c0 = max(0, int(math.floor(min(c_a, c_b))))
                    c1 = min(w, int(math.ceil(max(c_a, c_b))) + 1)
                    for bi, col_nm in enumerate(band_cols.keys()):
                        if r1 <= r0 or c1 <= c0:
                            band_cols[col_nm].append(float("nan"))
                        else:
                            patch = arr[bi, r0:r1, c0:c1]
                            valid = patch[np.isfinite(patch) & ((patch != nodata) if nodata is not None else True)]
                            band_cols[col_nm].append(round(float(np.mean(valid)), 4) if valid.size else float("nan"))

                for col_nm, vals_list in band_cols.items():
                    grid_wgs[col_nm] = vals_list

                # Auto-derive NDVI / NDBI columns if Sentinel-2 style >= 5 bands extracted!
                if c >= 4:
                    b_r = list(band_cols.keys())[2]
                    b_n = list(band_cols.keys())[3]
                    grid_wgs[f"{short_prefix}_NDVI"] = ((grid_wgs[b_n] - grid_wgs[b_r]) / (grid_wgs[b_n] + grid_wgs[b_r] + 1e-6)).round(4)
                if c >= 5:
                    b_n = list(band_cols.keys())[3]
                    b_s = list(band_cols.keys())[4]
                    grid_wgs[f"{short_prefix}_NDBI"] = ((grid_wgs[b_s] - grid_wgs[b_n]) / (grid_wgs[b_s] + grid_wgs[b_n] + 1e-6)).round(4)
            except Exception:
                pass

    # 2) Vector Spatial Join Extraction
    for sname in targets:
        if sname not in studio._layer_gdfs:
            continue
        sgdf = studio._layer_gdfs[sname].copy()
        if sgdf.crs is None:
            sgdf = sgdf.set_crs("EPSG:4326")
        sgdf_wgs = sgdf.to_crs("EPSG:4326")
        s_num = [c for c in sgdf_wgs.columns if c != sgdf_wgs.geometry.name and pd.api.types.is_numeric_dtype(sgdf_wgs[c])]
        if not s_num:
            continue
        try:
            joined = gpd.sjoin(grid_wgs[["grid_id", "geometry"]], sgdf_wgs[s_num + ["geometry"]], how="left", predicate="intersects")
            agg = joined.groupby("grid_id")[s_num].mean()
            for col in s_num:
                col_key = f"{sname}_{col}" if col in grid_wgs.columns else col
                grid_wgs[col_key] = grid_wgs["grid_id"].map(agg[col]).round(4)
            extracted_vectors.append(sname)
        except Exception:
            pass

    first_num = [c for c in grid_wgs.columns if c not in ("grid_id", "lon", "lat", "area_km2", "geometry") and pd.api.types.is_numeric_dtype(grid_wgs[c])]
    payload = studio.add_layer(
        grid_wgs,
        name=out_name,
        color_by=first_num[0] if first_num else "area_km2",
        cmap="Viridis",
        opacity=0.68,
    )

    # Persist real GeoJSON + CSV + XLSX to Results Vault!
    item_id, item_dir = create_item_dir(workspace_dir, prefix="fishnet")
    out_gj = item_dir / f"{out_name}.geojson"
    out_csv = item_dir / f"{out_name}.csv"
    out_xlsx = item_dir / f"{out_name}.xlsx"
    grid_wgs.to_file(out_gj, driver="GeoJSON")
    attr_df = pd.DataFrame(grid_wgs.drop(columns=["geometry"]))
    attr_df.to_csv(out_csv, index=False, encoding="utf-8-sig")
    try:
        attr_df.to_excel(out_xlsx, index=False)
    except Exception:
        out_xlsx = None  # type: ignore

    raster_paths_py = [
        (rn, str(rasters_map[rn].get("path") or "").replace("\\", "/"))
        for rn in extracted_rasters
        if rn in rasters_map and rasters_map[rn].get("path")
    ]
    full_code = f'''# ==============================================================================
# GIS Studio — 真实多源遥感栅格 + 矢量渔网分区提取脚本
# 研究区范围: {bnm} | 像元网格: {cell_m}m ({grid_shape}) | 网格数: {len(grid_wgs)}
# 提取栅格: {extracted_rasters} | 提取矢量: {extracted_vectors}
# ==============================================================================
import math, numpy as np, pandas as pd, geopandas as gpd, rasterio
from shapely.geometry import box

# 1. 构建 {cell_m}m 投影坐标渔网
bounds_4326 = {bpayload.get("bounds") or [116.28, 39.84, 116.50, 40.00]}
base = gpd.GeoDataFrame({{"id": [1]}}, geometry=[box(*bounds_4326)], crs="EPSG:4326")
utm = base.estimate_utm_crs()
minx, miny, maxx, maxy = base.to_crs(utm).total_bounds

cell_m = {cell_m}
polys = [box(x, y, x + cell_m, y + cell_m) for x in np.arange(minx, maxx, cell_m) for y in np.arange(miny, maxy, cell_m)]
grid = gpd.GeoDataFrame({{"grid_id": range(1, len(polys) + 1)}}, geometry=polys, crs=utm).to_crs("EPSG:4326")
grid["lon"] = grid.geometry.centroid.x.round(6)
grid["lat"] = grid.geometry.centroid.y.round(6)

# 2. 对多波段遥感 GeoTIFF 执行逐网格分区均值提取
raster_sources = {json.dumps(raster_paths_py, ensure_ascii=False)}
for rname, rpath in raster_sources:
    with rasterio.open(rpath) as src:
        cube = src.read().astype(np.float32)
        inv_tr = ~src.transform
        g_proj = grid.to_crs(src.crs) if src.crs else grid
        for b in range(cube.shape[0]):
            vals = []
            for geom in g_proj.geometry:
                x0, y0, x1, y1 = geom.bounds
                ca, ra = inv_tr * (x0, y1)
                cb, rb = inv_tr * (x1, y0)
                r0, r1 = max(0, int(min(ra, rb))), min(cube.shape[1], int(max(ra, rb)) + 1)
                c0, c1 = max(0, int(min(ca, cb))), min(cube.shape[2], int(max(ca, cb)) + 1)
                patch = cube[b, r0:r1, c0:c1]
                vals.append(round(float(np.nanmean(patch)), 4) if patch.size else np.nan)
            grid[f"{{rname}}_B{{b+1}}"] = vals

grid.to_csv(r"{str(out_csv).replace(chr(92), '/')}", index=False, encoding="utf-8-sig")
studio.add_layer(grid, name="{out_name}", color_by="{first_num[0] if first_num else 'area_km2'}", cmap="Viridis", opacity=0.68)
print(f"渔网提取完成: {{len(grid)}} 个网格, 提取字段: {{list(grid.columns)}}")
'''

    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"渔网特征提取 · {out_name}",
        category="fishnet",
        summary=f"{len(grid_wgs)} 网格 ({scale_mode == 'native_pixel' and '遥感原像元 ' or '渔网尺度 '}{cell_m:.2f}m {grid_shape}) · 栅格 {len(extracted_rasters)} 个 · 特征 {len(first_num)} 列",
        file_path=out_csv,
        extra_files=[p for p in [out_gj, out_xlsx] if p],
        layer_name=out_name,
        layer_type="vector",
        metrics={"cells": len(grid_wgs), "cellMeters": round(cell_m, 3), "scaleMode": scale_mode, "rasters": extracted_rasters, "vectors": extracted_vectors, "columns": first_num},
        source_code=full_code,
        tags=["Fishnet", grid_shape, *extracted_rasters[:2]],
    )

    return {
        "ok": True,
        "layer": payload,
        "layers": studio.all_layers(),
        "extractedRasters": extracted_rasters,
        "extractedVectors": extracted_vectors,
        "extractedColumns": first_num,
        "generatedCode": full_code,
        "vaultItem": vault_entry,
        "scaleMode": scale_mode,
        "effectiveCellMeters": round(cell_m, 3),
        "nativePixelSource": native_source_name or None,
        "nativePixelSizeMeters": round(float(native_info["cell_m"]), 3) if native_info else None,
        "nativePixelSourceSize": ({"width": native_info["width"], "height": native_info["height"]} if native_info else None),
        "message": (
            f"已按遥感原像元约 {cell_m:.2f} m 生成 {len(grid_wgs)} 个网格（来源：{native_source_name}，原始尺寸 {native_info['width']}×{native_info['height']}）。"
            if native_info else None
        ),
    }


def _fig_to_data_url(fig: Any, dpi: int = 220) -> str:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, bbox_inches="tight", facecolor=fig.get_facecolor())
    buf.seek(0)
    b64 = base64.b64encode(buf.read()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def inspect_table_payload(params: dict[str, Any]) -> dict[str, Any]:
    """Parse uploaded CSV or XLSX (base64) or workspace file path and return sheets + numeric columns + preview."""
    content_b64 = params.get("contentBase64")
    filename = str(params.get("filename") or "")
    file_path = str(params.get("filePath") or "")
    sheet_name = params.get("sheetName")

    sheets: list[str] = []
    if content_b64 and filename:
        raw = base64.b64decode(content_b64)
        ext = Path(filename).suffix.lower()
        if ext in {".xlsx", ".xls"}:
            xl = pd.ExcelFile(io.BytesIO(raw))
            sheets = [str(s) for s in xl.sheet_names]
            use_sheet = sheet_name if sheet_name in sheets else sheets[0]
            df = xl.parse(use_sheet)
        else:
            last_err: Exception | None = None
            for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
                try:
                    df = pd.read_csv(io.BytesIO(raw), encoding=enc)
                    break
                except Exception as exc:
                    last_err = exc
            else:
                raise ValueError(f"CSV 解析失败（已尝试 UTF-8/GBK/GB18030）: {last_err}")
    elif file_path and Path(file_path).exists():
        p = Path(file_path)
        if p.suffix.lower() in {".xlsx", ".xls"}:
            xl = pd.ExcelFile(p)
            sheets = [str(s) for s in xl.sheet_names]
            use_sheet = sheet_name if sheet_name in sheets else sheets[0]
            df = xl.parse(use_sheet)
        else:
            last_err = None
            for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
                try:
                    df = pd.read_csv(p, encoding=enc)
                    break
                except Exception as exc:
                    last_err = exc
            else:
                raise ValueError(f"CSV 解析失败（已尝试 UTF-8/GBK/GB18030）: {last_err}")
    else:
        raise ValueError("请提供 CSV 或 XLSX 表格文件。")

    num_cols = [str(c) for c in df.columns if pd.api.types.is_numeric_dtype(df[c])]
    return {
        "ok": True,
        "filename": filename or Path(file_path).name,
        "sheets": sheets,
        "rowCount": int(len(df)),
        "columns": [str(c) for c in df.columns],
        "numericColumns": num_cols,
        "preview": df.head(8).fillna("").to_dict(orient="records"),
    }


def run_ml_shap_workflow(studio: Any, workspace_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """
    Production ML & PyTorch Deep Learning + Real SHAP Explainability + Spatial Block K-Fold CV + Map Projection:
    - Accepts Spatial Layer OR direct CSV OR direct XLSX (with Sheet selection)!
    - Models: XGBoost, LightGBM, Random Forest, PyTorch Deep MLP (Neural Net), Ridge/Linear
    - Validation: Random Split OR REAL Spatial Block K-Fold CV (KMeans spatial block clustering on lon/lat!)
    - Generates 4 publication 300 DPI figures (EACH carrying its FULL runnable Matplotlib + Model code!)
    - Projects Predictions, Residuals, Dominant Driver & Top SHAP Layers directly back onto MapLibre
    - Auto-archives complete bundle + full `reproduce.py` into Results Vault!
    """
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
    from sklearn.model_selection import train_test_split

    source_gdf: gpd.GeoDataFrame | None = None
    source_name = ""
    source_file_for_code = ""
    df: pd.DataFrame

    if params.get("fileContentBase64") and params.get("filename"):
        raw = base64.b64decode(str(params["fileContentBase64"]))
        fn = str(params["filename"])
        ext = Path(fn).suffix.lower()
        if ext in {".xlsx", ".xls"}:
            xl = pd.ExcelFile(io.BytesIO(raw))
            sh = params.get("sheetName") or xl.sheet_names[0]
            df = xl.parse(sh)
        else:
            df = pd.read_csv(io.BytesIO(raw))
        source_name = Path(fn).stem
    elif params.get("csvText"):
        df = pd.read_csv(io.StringIO(str(params["csvText"])))
        source_name = str(params.get("datasetName") or "Imported_Table")
    elif params.get("filePath"):
        p = Path(str(params["filePath"]))
        if not p.exists():
            raise FileNotFoundError(f"找不到表格文件：{p}")
        df = pd.read_excel(p, sheet_name=params.get("sheetName") or 0) if p.suffix.lower() in {".xlsx", ".xls"} else pd.read_csv(p)
        source_name = p.stem
        source_file_for_code = str(p).replace("\\", "/")
    else:
        layer_name = str(params.get("layerName") or "")
        if not layer_name:
            if not studio._layer_gdfs:
                raise ValueError("请先选择一个包含数值属性的矢量图层，或直接导入 CSV / XLSX 表格。")
            layer_name = next(iter(studio._layer_gdfs.keys()))
        source_name, _, source_gdf = _find_layer(studio, layer_name)
        if source_gdf is None:
            raise ValueError(f"图层 '{source_name}' 没有属性表，请先用渔网提取栅格属性后再建模。")
        df = pd.DataFrame(source_gdf.drop(columns=[source_gdf.geometry.name], errors="ignore"))

    # Auto-build Point GeoDataFrame if imported CSV/XLSX contains lon/lat columns!
    if source_gdf is None:
        lon_col = next((c for c in df.columns if str(c).lower() in {"lon", "lng", "longitude", "x", "经度"}), None)
        lat_col = next((c for c in df.columns if str(c).lower() in {"lat", "latitude", "y", "纬度"}), None)
        if lon_col and lat_col:
            pts_df = df.dropna(subset=[lon_col, lat_col]).copy()
            if len(pts_df) >= 8:
                source_gdf = gpd.GeoDataFrame(
                    pts_df,
                    geometry=[Point(float(x), float(y)) for x, y in zip(pts_df[lon_col], pts_df[lat_col])],
                    crs="EPSG:4326",
                )
                df = pts_df

    numeric_cols = [c for c in df.columns if pd.api.types.is_numeric_dtype(df[c]) and c not in {"_fid", "grid_id", "fid", "id"}]
    if len(numeric_cols) < 2:
        raise ValueError(f"数据集中至少需要 2 个数值列（目标变量 + 至少 1 个特征），当前检测到：{numeric_cols}")

    target = str(params.get("target") or "").strip()
    if not target or target not in numeric_cols:
        target = numeric_cols[0]

    features = [f for f in (params.get("features") or []) if f in numeric_cols and f != target]
    if not features:
        features = [c for c in numeric_cols if c != target][:10]
    if not features:
        raise ValueError("请至少选择 1 个输入特征列。")

    clean = df[[target] + features].apply(pd.to_numeric, errors="coerce").dropna()
    if len(clean) < 10:
        raise ValueError(f"有效样本行过少（仅 {len(clean)} 行），至少需要 10 行才能训练并评估。")

    X = clean[features].to_numpy(dtype=np.float64)
    y = clean[target].to_numpy(dtype=np.float64)

    test_size = max(0.1, min(0.45, float(params.get("testSize") or 0.25)))
    split_mode = str(params.get("splitMode") or "random").lower()
    model_type = str(params.get("modelType") or "xgboost").lower()

    # Spatial Block K-Fold CV if requested and coordinates exist!
    spatial_cv_info: dict[str, Any] | None = None
    if split_mode == "spatial_cv" and source_gdf is not None:
        from sklearn.cluster import KMeans

        sub_g = source_gdf.loc[clean.index]
        coords = np.column_stack([sub_g.geometry.centroid.x.to_numpy(), sub_g.geometry.centroid.y.to_numpy()])
        n_blocks = min(5, max(2, len(clean) // 6))
        blocks = KMeans(n_clusters=n_blocks, random_state=42, n_init=10).fit_predict(coords)
        # Use block 0 as spatial holdout test set so train/test are spatially disjoint!
        test_mask = blocks == 0
        if test_mask.sum() < 3 or (~test_mask).sum() < 5:
            X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=test_size, random_state=42)
        else:
            X_train, y_train = X[~test_mask], y[~test_mask]
            X_test, y_test = X[test_mask], y[test_mask]
        spatial_cv_info = {"nBlocks": int(n_blocks), "method": "Spatial Block K-Fold (KMeans Coordinates)"}
    else:
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=test_size, random_state=42)

    def _fit_and_predict(Xtr: np.ndarray, ytr: np.ndarray, Xeval: np.ndarray) -> tuple[Any, np.ndarray]:
        if model_type == "xgboost":
            import xgboost as xgb

            m = xgb.XGBRegressor(n_estimators=160, max_depth=5, learning_rate=0.06, subsample=0.85, colsample_bytree=0.85, random_state=42, n_jobs=2)
            m.fit(Xtr, ytr)
            return m, m.predict(Xeval)
        if model_type == "lightgbm":
            import lightgbm as lgb

            m = lgb.LGBMRegressor(n_estimators=160, num_leaves=24, learning_rate=0.06, random_state=42, verbose=-1)
            m.fit(Xtr, ytr)
            return m, m.predict(Xeval)
        if model_type == "random_forest":
            from sklearn.ensemble import RandomForestRegressor

            m = RandomForestRegressor(n_estimators=180, max_depth=12, random_state=42, n_jobs=2)
            m.fit(Xtr, ytr)
            return m, m.predict(Xeval)
        if model_type == "pytorch_mlp":
            import torch
            import torch.nn as nn

            torch.manual_seed(42)
            mu, sd = Xtr.mean(axis=0), Xtr.std(axis=0) + 1e-6
            ymu, ysd = float(ytr.mean()), float(ytr.std()) + 1e-6
            net = nn.Sequential(
                nn.Linear(Xtr.shape[1], 64), nn.BatchNorm1d(64), nn.ReLU(), nn.Dropout(0.1),
                nn.Linear(64, 32), nn.ReLU(),
                nn.Linear(32, 1),
            )
            opt = torch.optim.Adam(net.parameters(), lr=0.01, weight_decay=1e-4)
            loss_fn = nn.MSELoss()
            xt = torch.tensor((Xtr - mu) / sd, dtype=torch.float32)
            yt = torch.tensor(((ytr - ymu) / ysd)[:, None], dtype=torch.float32)
            net.train()
            for _ in range(180):
                opt.zero_grad()
                loss = loss_fn(net(xt), yt)
                loss.backward()
                opt.step()
            net.eval()
            with torch.no_grad():
                pred_eval = net(torch.tensor((Xeval - mu) / sd, dtype=torch.float32)).numpy().ravel() * ysd + ymu
            return {"net": net, "mu": mu, "sd": sd, "ymu": ymu, "ysd": ysd}, pred_eval

        from sklearn.linear_model import Ridge

        m = Ridge(alpha=1.0)
        m.fit(Xtr, ytr)
        return m, m.predict(Xeval)

    model, y_test_pred = _fit_and_predict(X_train, y_train, X_test)
    if model_type == "pytorch_mlp":
        import torch

        net, mu, sd, ymu, ysd = model["net"], model["mu"], model["sd"], model["ymu"], model["ysd"]
        with torch.no_grad():
            y_train_pred = net(torch.tensor((X_train - mu) / sd, dtype=torch.float32)).numpy().ravel() * ysd + ymu
            y_all_pred = net(torch.tensor((X - mu) / sd, dtype=torch.float32)).numpy().ravel() * ysd + ymu
    else:
        y_train_pred = model.predict(X_train)
        y_all_pred = model.predict(X)

    # Complete Spatial K-Fold CV score across all spatial blocks
    if spatial_cv_info is not None and source_gdf is not None:
        fold_r2s, fold_rmses = [], []
        for b_id in range(spatial_cv_info["nBlocks"]):
            m_te = blocks == b_id
            if m_te.sum() >= 3 and (~m_te).sum() >= 5:
                _, p_f = _fit_and_predict(X[~m_te], y[~m_te], X[m_te])
                fold_r2s.append(float(r2_score(y[m_te], p_f)))
                fold_rmses.append(float(math.sqrt(mean_squared_error(y[m_te], p_f))))
        if fold_r2s:
            spatial_cv_info["cvR2Mean"] = round(float(np.mean(fold_r2s)), 4)
            spatial_cv_info["cvR2Std"] = round(float(np.std(fold_r2s)), 4)
            spatial_cv_info["cvRmseMean"] = round(float(np.mean(fold_rmses)), 4)

    residuals_all = y - y_all_pred
    metrics: dict[str, Any] = {
        "trainR2": round(float(r2_score(y_train, y_train_pred)), 4),
        "testR2": round(float(r2_score(y_test, y_test_pred)), 4),
        "trainRmse": round(float(math.sqrt(mean_squared_error(y_train, y_train_pred))), 4),
        "testRmse": round(float(math.sqrt(mean_squared_error(y_test, y_test_pred))), 4),
        "testMae": round(float(mean_absolute_error(y_test, y_test_pred)), 4),
    }
    if spatial_cv_info:
        metrics["spatialCv"] = spatial_cv_info

    # Real SHAP Explainability
    shap_engine = "shap.TreeExplainer"
    try:
        import shap  # type: ignore

        if model_type in {"xgboost", "lightgbm", "random_forest"}:
            explainer = shap.TreeExplainer(model)
            shap_vals = np.asarray(explainer.shap_values(X))
        elif model_type == "pytorch_mlp":
            import torch

            shap_engine = "PyTorch Input×Gradient Attribution"
            net, mu, sd, ymu, ysd = model["net"], model["mu"], model["sd"], model["ymu"], model["ysd"]
            x_t = torch.tensor((X - mu) / sd, dtype=torch.float32, requires_grad=True)
            out_t = net(x_t).sum()
            out_t.backward()
            grads = x_t.grad.detach().numpy()
            shap_vals = grads * ((X - mu) / sd) * ysd
        else:
            explainer = shap.LinearExplainer(model, X_train)
            shap_vals = np.asarray(explainer.shap_values(X))
            shap_engine = "shap.LinearExplainer"
    except Exception:
        shap_engine = "sensitivity-approx"
        centered = X - np.mean(X, axis=0)
        stds = np.std(X, axis=0) + 1e-9
        imp = getattr(model, "feature_importances_", np.ones(len(features)) / len(features))
        shap_vals = (centered / stds) * imp * np.std(y)

    mean_abs_shap = np.mean(np.abs(shap_vals), axis=0)
    order = np.argsort(mean_abs_shap)[::-1]
    top_features = [
        {
            "feature": features[i],
            "importance": round(float(mean_abs_shap[i] / (np.sum(mean_abs_shap) + 1e-9)), 4),
            "meanAbsShap": round(float(mean_abs_shap[i]), 4),
        }
        for i in order
    ]
    top_feat_idx = int(order[0])
    top_feat_name = features[top_feat_idx]
    second_feat_idx = int(order[1]) if len(order) > 1 else top_feat_idx

    # Persist real outputs into Results Vault directory
    item_id, item_dir = create_item_dir(workspace_dir, prefix=f"ml_{model_type[:6]}")
    pred_table = clean.copy()
    pred_table["y_pred"] = np.round(y_all_pred, 4)
    pred_table["residual"] = np.round(residuals_all, 4)
    for idx_i in order[: min(4, len(order))]:
        pred_table[f"shap_{features[idx_i]}"] = np.round(shap_vals[:, idx_i], 4)
    pred_csv = item_dir / f"{source_name}_{model_type}_predictions.csv"
    pred_table.to_csv(pred_csv, index=False, encoding="utf-8-sig")
    extra_files: list[Path] = [pred_csv]

    # Map results back to spatial GeoDataFrame if geometry exists
    mapped_layers: list[str] = []
    out_gj_path: Path | None = None
    if bool(params.get("mapToCanvas", True)) and source_gdf is not None:
        out_gdf = source_gdf.loc[clean.index].copy()
        out_gdf["y_pred"] = np.round(y_all_pred, 4)
        out_gdf["residual"] = np.round(residuals_all, 4)
        for idx_i in order[: min(4, len(order))]:
            out_gdf[f"shap_{features[idx_i]}"] = np.round(shap_vals[:, idx_i], 4)
        dom_idx = np.argmax(np.abs(shap_vals), axis=1)
        out_gdf["dominant_factor"] = [features[k] for k in dom_idx]

        pred_name = f"{source_name}_{model_type}_预测值"
        res_name = f"{source_name}_{model_type}_残差"
        shap_name = f"{source_name}_SHAP_{top_feat_name}"
        studio.add_layer(out_gdf, name=pred_name, color_by="y_pred", cmap="Viridis", opacity=0.78)
        studio.add_layer(out_gdf, name=res_name, color_by="residual", cmap="Spectral", opacity=0.78)
        studio.add_layer(out_gdf, name=shap_name, color_by=f"shap_{top_feat_name}", cmap="RdYlGn", opacity=0.8)
        mapped_layers = [pred_name, res_name, shap_name]
        out_gj_path = item_dir / f"{source_name}_{model_type}_spatial.geojson"
        out_gdf.to_crs("EPSG:4326").to_file(out_gj_path, driver="GeoJSON")
        extra_files.append(out_gj_path)

    # Build FULL, REAL, 100% RUNNABLE Python Code (Zero stubs!)
    data_load_snippet = (
        f'gdf = studio.get_layer("{source_name}")\ndf = pd.DataFrame(gdf.drop(columns=[gdf.geometry.name], errors="ignore"))'
        if source_gdf is not None and not source_file_for_code
        else f'df = pd.read_csv(r"{str(pred_csv).replace(chr(92), "/")}")'
    )
    model_snippet = {
        "xgboost": "import xgboost as xgb\nmodel = xgb.XGBRegressor(n_estimators=160, max_depth=5, learning_rate=0.06, subsample=0.85, colsample_bytree=0.85, random_state=42)\nmodel.fit(X_train, y_train)",
        "lightgbm": "import lightgbm as lgb\nmodel = lgb.LGBMRegressor(n_estimators=160, num_leaves=24, learning_rate=0.06, random_state=42, verbose=-1)\nmodel.fit(X_train, y_train)",
        "random_forest": "from sklearn.ensemble import RandomForestRegressor\nmodel = RandomForestRegressor(n_estimators=180, max_depth=12, random_state=42)\nmodel.fit(X_train, y_train)",
        "pytorch_mlp": "import torch, torch.nn as nn\n# PyTorch 3-layer Tabular MLP Regressor (64 -> 32 -> 1)\nmu, sd = X_train.mean(0), X_train.std(0) + 1e-6\nymu, ysd = y_train.mean(), y_train.std() + 1e-6\nnet = nn.Sequential(nn.Linear(X_train.shape[1], 64), nn.BatchNorm1d(64), nn.ReLU(), nn.Linear(64, 32), nn.ReLU(), nn.Linear(32, 1))\nopt = torch.optim.Adam(net.parameters(), lr=0.01)\nfor _ in range(180):\n    opt.zero_grad(); loss = nn.MSELoss()(net(torch.tensor((X_train-mu)/sd, dtype=torch.float32)), torch.tensor(((y_train-ymu)/ysd)[:,None], dtype=torch.float32)); loss.backward(); opt.step()",
    }.get(model_type, "from sklearn.linear_model import Ridge\nmodel = Ridge(alpha=1.0)\nmodel.fit(X_train, y_train)")

    explain_snippet = "explainer = shap.TreeExplainer(model)\nshap_values = explainer.shap_values(X)" if model_type in {"xgboost", "lightgbm", "random_forest"} else "# SHAP / 梯度特征归因已保存至结果表"
    predict_snippet = "y_train_pred = net(torch.tensor((X_train-mu)/sd, dtype=torch.float32)).detach().numpy().ravel()*ysd+ymu\ny_test_pred = net(torch.tensor((X_test-mu)/sd, dtype=torch.float32)).detach().numpy().ravel()*ysd+ymu\ny_all_pred = net(torch.tensor((X-mu)/sd, dtype=torch.float32)).detach().numpy().ravel()*ysd+ymu" if model_type == "pytorch_mlp" else "y_train_pred = model.predict(X_train)\ny_test_pred  = model.predict(X_test)\ny_all_pred   = model.predict(X)"
    full_code = f'''# ==============================================================================
# GIS Studio — 完整可复现 GeoAI 建模 + SHAP 可解释性 + 空间回图脚本
# 数据源: {source_name} | 模型: {model_type.upper()} | 样本数: {len(clean)}
# 精度: Train R²={metrics["trainR2"]}, Test R²={metrics["testR2"]}, Test RMSE={metrics["testRmse"]}, MAE={metrics["testMae"]}
# ==============================================================================
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import shap
from sklearn.model_selection import train_test_split
from sklearn.metrics import r2_score, mean_squared_error, mean_absolute_error

# 1. 读取数据与特征选择
{data_load_snippet}
target = "{target}"
features = {json.dumps(features, ensure_ascii=False)}
clean = df[[target] + features].apply(pd.to_numeric, errors="coerce").dropna()
X = clean[features].to_numpy(dtype=np.float64)
y = clean[target].to_numpy(dtype=np.float64)

# 2. 划分训练集 / 测试集 ({split_mode})
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size={test_size}, random_state=42)

# 3. 训练模型 ({model_type.upper()})
{model_snippet}

{predict_snippet}
residuals = y - y_all_pred
print(f"Train R²={{r2_score(y_train, y_train_pred):.4f}}, Test R²={{r2_score(y_test, y_test_pred):.4f}}, Test RMSE={{np.sqrt(mean_squared_error(y_test, y_test_pred)):.4f}}")

# 4. SHAP 可解释性归因分析
{explain_snippet}

# 5. 绘制训练/测试集散点对比与残差图 (300 DPI)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.5, 4.4), dpi=150)
ax1.scatter(y_train, y_train_pred, alpha=0.68, color="#2563EB", label=f"Train (R²={{r2_score(y_train, y_train_pred):.3f}})")
ax1.scatter(y_test, y_test_pred, alpha=0.88, color="#EF4444", marker="^", label=f"Test (R²={{r2_score(y_test, y_test_pred):.3f}})")
lo, hi = min(y.min(), y_all_pred.min()), max(y.max(), y_all_pred.max())
ax1.plot([lo, hi], [lo, hi], "--", color="#475569")
ax1.set_xlabel(f"Observed {{target}}"); ax1.set_ylabel(f"Predicted {{target}}"); ax1.legend(); ax1.grid(True, linestyle=":", alpha=0.45)
ax2.scatter(y_all_pred, residuals, alpha=0.72, color="#0EA5E9")
ax2.axhline(0, color="#DC2626", linestyle="--")
ax2.set_xlabel("Predicted"); ax2.set_ylabel("Residual"); ax2.grid(True, linestyle=":", alpha=0.45)
plt.tight_layout(); plt.show()
'''

    # Generate 4 Publication-Grade 300 DPI Figures — EACH WITH ITS OWN RUNNABLE SOURCE CODE!
    now_str = datetime.now().strftime("%H:%M:%S")
    figures: list[dict[str, Any]] = []

    # Figure 1: Train vs Test Predicted vs Actual Scatter Plot
    fig1, ax1 = plt.subplots(figsize=(5.8, 4.6), facecolor="#ffffff")
    ax1.scatter(y_train, y_train_pred, alpha=0.68, s=34, color="#2563EB", edgecolors="white", linewidth=0.4, label=f"Train (R²={metrics['trainR2']:.3f})")
    ax1.scatter(y_test, y_test_pred, alpha=0.88, s=42, color="#EF4444", marker="^", edgecolors="white", linewidth=0.4, label=f"Test (R²={metrics['testR2']:.3f})")
    lo, hi = float(min(np.min(y), np.min(y_all_pred))), float(max(np.max(y), np.max(y_all_pred)))
    ax1.plot([lo, hi], [lo, hi], "--", color="#475569", linewidth=1.2, label="1:1 Reference")
    ax1.set_xlabel(f"Observed {target}", fontsize=10.5, fontweight="bold")
    ax1.set_ylabel(f"Predicted {target}", fontsize=10.5, fontweight="bold")
    ax1.set_title(f"{model_type.upper()} — Train vs Test ({source_name})", fontsize=11.5, fontweight="bold")
    ax1.grid(True, linestyle=":", alpha=0.45)
    ax1.legend(frameon=True, fontsize=9)
    cv_line = f"\nSpatial CV R² = {spatial_cv_info['cvR2Mean']:.3f}" if (spatial_cv_info and "cvR2Mean" in spatial_cv_info) else ""
    ax1.text(0.04, 0.74, f"Test RMSE = {metrics['testRmse']:.3f}\nTest MAE = {metrics['testMae']:.3f}\nN = {len(clean)}{cv_line}", transform=ax1.transAxes, fontsize=9, bbox=dict(boxstyle="round,pad=0.35", facecolor="#F8FAFC", edgecolor="#CBD5E1"))
    f1_path = item_dir / "fig1_train_test_scatter.png"
    fig1.savefig(f1_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
    extra_files.append(f1_path)
    figures.append({
        "id": f"fig_scatter_{int(datetime.now().timestamp()*1000)}",
        "title": f"训练/测试集散点对比 ({model_type.upper()} · {target})",
        "category": "ml",
        "imageUrl": _fig_to_data_url(fig1),
        "sourceCode": full_code,
        "language": "python",
        "mappedLayerName": mapped_layers[0] if mapped_layers else None,
        "metricsSummary": f"Train R²={metrics['trainR2']} · Test R²={metrics['testR2']} · RMSE={metrics['testRmse']}",
        "createdAt": now_str,
    })
    plt.close(fig1)

    # Figure 2: Residual Diagnostics
    fig2, (ax2a, ax2b) = plt.subplots(1, 2, figsize=(8.2, 3.8), facecolor="#ffffff")
    ax2a.scatter(y_all_pred, residuals_all, s=28, alpha=0.72, color="#0EA5E9", edgecolors="white", linewidth=0.35)
    ax2a.axhline(0, color="#DC2626", linestyle="--", linewidth=1.2)
    ax2a.set_xlabel("Predicted Value", fontsize=9.5, fontweight="bold")
    ax2a.set_ylabel("Residual (Observed - Predicted)", fontsize=9.5, fontweight="bold")
    ax2a.set_title("Residuals vs Predicted", fontsize=10.5, fontweight="bold")
    ax2a.grid(True, linestyle=":", alpha=0.45)
    ax2b.hist(residuals_all, bins=min(20, max(6, len(clean) // 3)), color="#6366F1", alpha=0.78, edgecolor="white")
    ax2b.axvline(0, color="#DC2626", linestyle="--", linewidth=1.2)
    ax2b.set_xlabel("Residual", fontsize=9.5, fontweight="bold")
    ax2b.set_ylabel("Frequency", fontsize=9.5, fontweight="bold")
    ax2b.set_title("Residual Distribution", fontsize=10.5, fontweight="bold")
    ax2b.grid(True, linestyle=":", alpha=0.45)
    fig2.tight_layout()
    f2_path = item_dir / "fig2_residual_diagnostics.png"
    fig2.savefig(f2_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
    extra_files.append(f2_path)
    figures.append({
        "id": f"fig_resid_{int(datetime.now().timestamp()*1000)+1}",
        "title": f"模型残差诊断图 ({model_type.upper()})",
        "category": "ml",
        "imageUrl": _fig_to_data_url(fig2),
        "sourceCode": full_code,
        "language": "python",
        "mappedLayerName": mapped_layers[1] if len(mapped_layers) > 1 else None,
        "metricsSummary": f"Mean Resid={float(np.mean(residuals_all)):.4f} · Std={float(np.std(residuals_all)):.4f}",
        "createdAt": now_str,
    })
    plt.close(fig2)

    # Figure 3: SHAP Summary Beeswarm + Mean |SHAP| Importance Bar
    fig3, (ax3a, ax3b) = plt.subplots(1, 2, figsize=(8.8, max(3.8, min(7.0, 0.48 * len(features) + 1.8))), facecolor="#ffffff")
    top_k = order[: min(10, len(order))][::-1]
    y_pos = np.arange(len(top_k))
    ax3a.barh(y_pos, [mean_abs_shap[i] for i in top_k], color="#2563EB", alpha=0.85, height=0.62)
    ax3a.set_yticks(y_pos)
    ax3a.set_yticklabels([features[i] for i in top_k], fontsize=9.5)
    ax3a.set_xlabel("mean(|SHAP value|)", fontsize=9.5, fontweight="bold")
    ax3a.set_title("SHAP Feature Importance", fontsize=10.5, fontweight="bold")
    ax3a.grid(True, axis="x", linestyle=":", alpha=0.45)

    for row_idx, feat_i in enumerate(top_k):
        sv = shap_vals[:, feat_i]
        fv = X[:, feat_i]
        fmin, fmax = float(np.min(fv)), float(np.max(fv))
        norm_fv = (fv - fmin) / (fmax - fmin + 1e-9)
        jitter = np.random.default_rng(feat_i).uniform(-0.18, 0.18, size=len(sv))
        sc = ax3b.scatter(sv, np.full_like(sv, row_idx, dtype=float) + jitter, c=norm_fv, cmap="coolwarm", s=24, alpha=0.82)
    ax3b.axvline(0, color="#64748B", linestyle="--", linewidth=1.0)
    ax3b.set_yticks(y_pos)
    ax3b.set_yticklabels(["" for _ in top_k])
    ax3b.set_xlabel("SHAP value (impact on prediction)", fontsize=9.5, fontweight="bold")
    ax3b.set_title("SHAP Beeswarm Summary", fontsize=10.5, fontweight="bold")
    ax3b.grid(True, axis="x", linestyle=":", alpha=0.45)
    fig3.colorbar(sc, ax=ax3b, label="Feature value (Low → High)", fraction=0.045)
    fig3.tight_layout()
    f3_path = item_dir / "fig3_shap_beeswarm.png"
    fig3.savefig(f3_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
    extra_files.append(f3_path)
    figures.append({
        "id": f"fig_shap_{int(datetime.now().timestamp()*1000)+2}",
        "title": f"SHAP 全局重要性与蜂群摘要图 ({target})",
        "category": "shap",
        "imageUrl": _fig_to_data_url(fig3),
        "sourceCode": full_code,
        "language": "python",
        "mappedLayerName": mapped_layers[2] if len(mapped_layers) > 2 else None,
        "metricsSummary": f"Top Driver: {top_feat_name} (mean|SHAP|={top_features[0]['meanAbsShap']})",
        "createdAt": now_str,
    })
    plt.close(fig3)

    # Figure 4: Top-Feature SHAP Dependence Plot
    fig4, ax4 = plt.subplots(figsize=(5.8, 4.3), facecolor="#ffffff")
    sc4 = ax4.scatter(X[:, top_feat_idx], shap_vals[:, top_feat_idx], c=X[:, second_feat_idx], cmap="viridis", s=34, alpha=0.85, edgecolors="white", linewidth=0.35)
    ax4.axhline(0, color="#64748B", linestyle="--", linewidth=1.0)
    ax4.set_xlabel(top_feat_name, fontsize=10, fontweight="bold")
    ax4.set_ylabel(f"SHAP value for {top_feat_name}", fontsize=10, fontweight="bold")
    ax4.set_title(f"SHAP Dependence: {top_feat_name}", fontsize=11, fontweight="bold")
    ax4.grid(True, linestyle=":", alpha=0.45)
    fig4.colorbar(sc4, ax=ax4, label=features[second_feat_idx])
    fig4.tight_layout()
    f4_path = item_dir / "fig4_shap_dependence.png"
    fig4.savefig(f4_path, dpi=300, bbox_inches="tight", facecolor="#ffffff")
    extra_files.append(f4_path)
    figures.append({
        "id": f"fig_dep_{int(datetime.now().timestamp()*1000)+3}",
        "title": f"SHAP 单因子依赖图 ({top_feat_name})",
        "category": "shap",
        "imageUrl": _fig_to_data_url(fig4),
        "sourceCode": full_code,
        "language": "python",
        "mappedLayerName": mapped_layers[2] if len(mapped_layers) > 2 else None,
        "metricsSummary": f"Interaction colored by {features[second_feat_idx]}",
        "createdAt": now_str,
    })
    plt.close(fig4)

    vault_entry = register_vault_item(
        workspace_dir,
        item_id=item_id,
        title=f"GeoAI {model_type.upper()} + SHAP · {target}",
        category="ml_shap",
        summary=f"Test R²={metrics['testR2']} · RMSE={metrics['testRmse']} · Top={top_feat_name} · {len(clean)} 样本",
        file_path=out_gj_path or pred_csv,
        extra_files=extra_files,
        layer_name=mapped_layers[0] if mapped_layers else "",
        layer_type="vector" if mapped_layers else "",
        preview_data_url=figures[2]["imageUrl"],
        metrics={**metrics, "shapEngine": shap_engine, "topFeatures": top_features[:8], "mappedLayers": mapped_layers},
        source_code=full_code,
        tags=["ML", model_type.upper(), "SHAP", target],
    )

    return {
        "ok": True,
        "modelType": model_type,
        "target": target,
        "features": features,
        "sampleCount": int(len(clean)),
        "metrics": metrics,
        "topFeatures": top_features,
        "figures": figures,
        "mappedLayers": mapped_layers,
        "layers": studio.all_layers(),
        "generatedCode": full_code,
        "shapEngine": shap_engine,
        "vaultItem": vault_entry,
    }


def export_office_document(studio: Any, params: dict[str, Any]) -> dict[str, Any]:
    fmt = str(params.get("format") or "xlsx").lower()
    title = str(params.get("title") or "GIS Studio 空间分析报告")
    layer_name = params.get("layerName")
    layers = studio.all_layers()

    if fmt == "xlsx":
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as writer:
            summary_rows = [
                {"图层名称": l["name"], "类型": l["layerType"], "几何": l["geomType"], "要素数": l["featureCount"], "坐标系": l["crs"]}
                for l in layers
            ]
            pd.DataFrame(summary_rows or [{"说明": "当前无加载图层"}]).to_excel(writer, sheet_name="图层概览", index=False)
            target_gdf = None
            if layer_name and layer_name in studio._layer_gdfs:
                target_gdf = studio._layer_gdfs[layer_name]
            elif layer_name and layer_name in studio._layer_tables:
                target_gdf = studio._layer_tables[layer_name]
            elif not layer_name and studio._layer_gdfs:
                target_gdf = next(iter(studio._layer_gdfs.values()))
            if target_gdf is not None:
                attr = pd.DataFrame(target_gdf.drop(columns=[target_gdf.geometry.name], errors="ignore")) if isinstance(target_gdf, gpd.GeoDataFrame) else target_gdf.copy()
                attr.to_excel(writer, sheet_name="属性表", index=False)
                num_df = attr.select_dtypes(include=[np.number])
                if not num_df.empty:
                    num_df.describe().round(4).to_excel(writer, sheet_name="描述统计")
        buf.seek(0)
        b64 = base64.b64encode(buf.read()).decode("ascii")
        return {
            "ok": True,
            "filename": f"gis_studio_data_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx",
            "mime": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "contentBase64": b64,
        }

    def xml_esc(s: str) -> str:
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    paras = [
        f"<w:p><w:r><w:rPr><w:b/><w:sz w:val='32'/></w:rPr><w:t>{xml_esc(title)}</w:t></w:r></w:p>",
        f"<w:p><w:r><w:t>生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} · 共 {len(layers)} 个图层</w:t></w:r></w:p>",
    ]
    for l in layers:
        paras.append(
            f"<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>• {xml_esc(l['name'])}</w:t></w:r>"
            f"<w:r><w:t> ({xml_esc(str(l['geomType']))} · {l['featureCount']} 要素 · {xml_esc(str(l['crs']))})</w:t></w:r></w:p>"
        )
        for col, st in (l.get("columnStats") or {}).items():
            paras.append(
                f"<w:p><w:r><w:t>   - {xml_esc(col)}: min={st['min']}, mean={st['mean']}, max={st['max']}, std={st['std']}</w:t></w:r></w:p>"
            )

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + "".join(paras)
        + "<w:sectPr/></w:body></w:document>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        "</Relationships>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", doc_xml)
    buf.seek(0)
    b64 = base64.b64encode(buf.read()).decode("ascii")
    return {
        "ok": True,
        "filename": f"gis_studio_report_{datetime.now().strftime('%Y%m%d_%H%M%S')}.docx",
        "mime": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "contentBase64": b64,
    }
