"""Native spatial references and web display transforms are independent."""

from __future__ import annotations

import base64
import io
from pathlib import Path
import math
from uuid import uuid4
from pyproj import CRS
import crs_catalog


def spatial_crs(value):
    if value is None or not str(value).strip():
        raise ValueError("缺少源坐标系，须根据数据提供方的空间参考指定 CRS。")
    try:
        text = str(value).strip()
        if text.isdigit():
            text = "EPSG:" + text
        if text.upper().startswith("ESRI:"):
            try:
                result = CRS.from_user_input(text)
            except Exception:
                result = CRS.from_user_input(crs_catalog.resolve_crs_value(text))
        else:
            result = CRS.from_user_input(
                crs_catalog.resolve_crs_value(text) if isinstance(value, str) else value
            )
    except Exception as exc:
        raise ValueError("无法解析源坐标系，请核对 EPSG、WKID 或完整的 WKT。") from exc
    if not (result.is_geographic or result.is_projected):
        raise ValueError("地图需要地理或投影坐标系，不能单独使用垂直或工程局部坐标系。")
    return result


def crs_info(value, origin="dataset", bounds=None):
    source = spatial_crs(value)
    auth = source.to_authority(min_confidence=100)
    code = ":".join(auth) if auth else None
    axes = source.axis_info
    area = source.area_of_use
    warnings = []
    if bounds is not None:
        w, s, e, n = bounds
        if (
            not all(math.isfinite(v) for v in bounds)
            or w < -180.000001
            or e > 180.000001
            or s < -90.000001
            or n > 90.000001
            or e < w
            or n < s
        ):
            raise ValueError(
                "坐标转换后出现无效范围，请检查源坐标系、轴顺序或跨日期变更线的范围。"
            )
        if area and (
            s > area.north
            or n < area.south
            or (area.west < area.east and (w > area.east or e < area.west))
        ):
            warnings.append(
                "数据超出该坐标系的标称适用范围，请核实分带、单位和基准面。"
            )
        if s < -85.051129 or n > 85.051129:
            warnings.append("部分区域超出 Web Mercator 显示范围，源数据仍保留。")
    return dict(
        code=code,
        name=source.name,
        kind="projected" if source.is_projected else "geographic",
        datum=source.datum.name if source.datum else None,
        unit=axes[0].unit_name if axes else None,
        axes=[x.abbrev or x.name for x in axes],
        wkt=source.to_wkt(),
        origin=origin,
        display="EPSG:3857",
        boundsCrs="EPSG:4326",
        warnings=warnings,
    )


def check_grid(transform, crs):
    spatial_crs(crs)
    if (
        transform.is_identity
        or not all(math.isfinite(x) for x in transform)
        or transform.determinant == 0
    ):
        raise ValueError(
            "栅格缺少有效的空间定位参数，请补充仿射变换或先进行地理配准。仅指定 CRS 无法确定像元位置。"
        )


def define_raster(path, value, folder):
    """Attach an explicitly supplied CRS to a separate copy, preserving native pixels."""
    import rasterio
    from rasterio.shutil import copy

    source = spatial_crs(value)
    with rasterio.open(path) as ds:
        if ds.crs:
            if not source.equals(spatial_crs(ds.crs), ignore_axis_order=True):
                raise ValueError(
                    "提供的源坐标系与栅格内嵌定义不一致。更改坐标值请使用投影转换工具。"
                )
            return path
        check_grid(ds.transform, source)
        target = Path(folder) / (uuid4().hex[:10] + "_defined.tif")
        copy(ds, target, driver="GTiff", compress="deflate")
    with rasterio.open(target, "r+") as dst:
        dst.crs = rasterio.crs.CRS.from_wkt(source.to_wkt())
    return target


def table_crs(frame, supplied, x, y):
    explicit = None
    for key in frame.columns:
        if str(key).strip().casefold() not in {
            "crs",
            "epsg",
            "srid",
            "wkid",
            "空间参考",
            "坐标系",
        }:
            continue
        vals = frame[key].dropna().astype(str).str.strip()
        vals = vals[vals != ""].unique()
        if len(vals) > 1:
            raise ValueError("坐标表含有多个源坐标系，请按空间参考拆分后导入。")
        if not len(vals):
            continue
        value = vals[0]
        if value.endswith(".0") and value[:-2].isdigit():
            value = value[:-2]
        if str(key).casefold() == "wkid" and value.isdigit():
            value = "ARCGIS:" + value
        candidate = spatial_crs(value)
        if explicit and not candidate.equals(explicit, ignore_axis_order=True):
            raise ValueError("坐标表不同字段的空间参考冲突。")
        explicit = candidate
    if supplied:
        chosen = spatial_crs(supplied)
        if explicit and not chosen.equals(explicit, ignore_axis_order=True):
            raise ValueError("提供的源坐标系与表格记录不一致。")
        return chosen, "declared" if explicit else "defined"
    if explicit:
        return explicit, "declared"
    raise ValueError(
        f"缺少源坐标系。坐标列 {x} / {y}，首行 {frame[x].iloc[0]:.8g}, {frame[y].iloc[0]:.8g}。请确认源 CRS，列名和数值范围不足以识别基准面。"
    )


def geojson_crs(data, supplied):
    declared = data.get("crs")
    if declared:
        props = declared.get("properties", {})
        raw = props.get("name") or props.get("code")
        source = spatial_crs(raw)
        if supplied and not spatial_crs(supplied).equals(
            source, ignore_axis_order=True
        ):
            raise ValueError("GeoJSON 的源坐标系与指定值不一致。")
        return source
    return spatial_crs(supplied or "EPSG:4326")


def preview_mercator(image, grid, crs, shape, bounds):
    """Warp a rendered preview only. MapLibre's image source interpolates in Web Mercator."""
    from affine import Affine
    from PIL import Image
    import numpy as np
    from rasterio.transform import from_bounds
    from rasterio.warp import reproject, transform_bounds, Resampling

    if grid is None:
        raise ValueError("无法定位栅格预览，请检查仿射变换。")
    w, s, e, n = bounds
    s = max(-85.05112878, s)
    n = min(85.05112878, n)
    if s >= n or w >= e:
        raise ValueError("栅格不在 Web Mercator 可显示范围内。")
    affine = Affine(*grid[:6])
    header, encoded = image.split(",", 1)
    with Image.open(io.BytesIO(base64.b64decode(encoded))) as im:
        width, height = im.size
        src = np.asarray(im.convert("RGBA")).transpose(2, 0, 1)
    src_tr = affine * Affine.scale(shape[1] / width, shape[0] / height)
    dst_tr = from_bounds(
        *transform_bounds("EPSG:4326", "EPSG:3857", w, s, e, n), width, height
    )
    dst = np.zeros_like(src, order="C")
    reproject(
        source=src,
        destination=dst,
        src_transform=src_tr,
        src_crs=crs,
        dst_transform=dst_tr,
        dst_crs="EPSG:3857",
        resampling=Resampling.nearest,
        src_alpha=4,
        dst_alpha=4,
    )
    out = io.BytesIO()
    Image.fromarray(dst.transpose(1, 2, 0)).save(out, format="PNG")
    return header + "," + base64.b64encode(out.getvalue()).decode("ascii")
