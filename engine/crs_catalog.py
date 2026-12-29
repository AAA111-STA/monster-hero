"""ArcGIS Pro 原生坐标系目录（由本机 ArcGIS Pro 3.7.2 ArcPy `ListSpatialReferences()` 离线导出）。

- `data/arcgis_crs_catalog.json`：7555 条 ArcGIS Pro 原生空间参考（WKID / 名称 / 路径 / 类型 / 投影 / 单位 / 基准面）。
- `data/arcgis_crs_wkt.json`：pyproj 的 EPSG 库尚未收录的 1639 条较新/ESRI 坐标系 WKT 定义，
  用于在引擎里把 `ARCGIS:<wkid>` 解析为 pyproj / rasterio / geopandas 可直接消费的坐标参照。
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

_DATA_DIR = Path(__file__).resolve().parent / "data"
_CATALOG_PATH = _DATA_DIR / "arcgis_crs_catalog.json"
_WKT_PATH = _DATA_DIR / "arcgis_crs_wkt.json"

# ArcGIS Pro 常用坐标系（界面「常用坐标系」分组）
COMMON_WKIDS: list[int] = [4326, 4490, 3857, 32650, 4527, 4547, 2383]

_CRS_CATALOG: dict[str, Any] | None = None
_CRS_WKT: dict[str, str] | None = None
_CRS_BY_WKID: dict[int, dict[str, Any]] = {}

_ARCGIS_REF_RE = re.compile(r"^(?:ARCGIS|ESRI)[:_](\d+)$", re.IGNORECASE)


def _load_catalog() -> dict[str, Any]:
    global _CRS_CATALOG
    if _CRS_CATALOG is not None:
        return _CRS_CATALOG
    if not _CATALOG_PATH.exists():
        _CRS_CATALOG = {
            "ok": True,
            "source": "ArcGIS Pro (catalog missing)",
            "arcgisVersion": "",
            "total": 0,
            "supportedCount": 0,
            "commonWkids": list(COMMON_WKIDS),
            "items": [],
        }
        return _CRS_CATALOG
    raw = json.loads(_CATALOG_PATH.read_text(encoding="utf-8"))
    items = raw.get("items") if isinstance(raw.get("items"), list) else []
    for it in items:
        try:
            _CRS_BY_WKID[int(it.get("wkid"))] = it
        except Exception:
            continue
    _CRS_CATALOG = {
        "ok": True,
        "source": str(raw.get("source") or "ArcGIS Pro"),
        "arcgisVersion": str(raw.get("arcgisVersion") or ""),
        "generatedAt": str(raw.get("generatedAt") or ""),
        "total": int(raw.get("total") or len(items)),
        "supportedCount": int(raw.get("supportedCount") or len(items)),
        "commonWkids": list(COMMON_WKIDS),
        "items": items,
    }
    return _CRS_CATALOG


def _load_wkt() -> dict[str, str]:
    global _CRS_WKT
    if _CRS_WKT is not None:
        return _CRS_WKT
    if not _WKT_PATH.exists():
        _CRS_WKT = {}
        return _CRS_WKT
    try:
        raw = json.loads(_WKT_PATH.read_text(encoding="utf-8"))
        _CRS_WKT = {str(k): str(v) for k, v in raw.items()} if isinstance(raw, dict) else {}
    except Exception:
        _CRS_WKT = {}
    return _CRS_WKT


def catalog_payload() -> dict[str, Any]:
    """返回给前端的 ArcGIS Pro 原生坐标系目录（一次性拉取后本地搜索/分组）。"""
    _load_catalog()
    assert _CRS_CATALOG is not None
    return _CRS_CATALOG


def get_crs_item(wkid: int) -> dict[str, Any] | None:
    _load_catalog()
    return _CRS_BY_WKID.get(int(wkid))


def is_arcgis_ref(value: Any) -> bool:
    return isinstance(value, str) and bool(_ARCGIS_REF_RE.match(value.strip()))


def resolve_crs_value(value: Any) -> Any:
    """将 `ARCGIS:<wkid>` / `ESRI:<wkid>` 解析为 pyproj/rasterio 可用的 `EPSG:<wkid>` 或 WKT。"""
    if not is_arcgis_ref(value):
        return value
    m = _ARCGIS_REF_RE.match(str(value).strip())
    if not m:
        return value
    wkid = int(m.group(1))
    _load_catalog()
    item = _CRS_BY_WKID.get(wkid)
    if item is not None:
        if str(item.get("via") or "epsg") == "epsg":
            return f"EPSG:{wkid}"
        wkt = _load_wkt().get(str(wkid))
        if wkt:
            return wkt
    # 后备：交给 PROJ 直接按 EPSG 码解析（若存在）
    return f"EPSG:{wkid}"


def arcgis_ref_to_label(value: Any) -> str:
    """把 `ARCGIS:<wkid>` 转为便于阅读的 ArcGIS 名称（不用于计算，仅展示/日志）。"""
    if not is_arcgis_ref(value):
        return str(value or "")
    m = _ARCGIS_REF_RE.match(str(value).strip())
    if not m:
        return str(value or "")
    wkid = int(m.group(1))
    item = get_crs_item(wkid)
    if item:
        return f"{item.get('label') or item.get('name') or wkid} (WKID:{wkid})"
    return f"WKID:{wkid}"