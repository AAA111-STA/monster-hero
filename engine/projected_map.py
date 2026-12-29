"""Projected map previews are transient. Never write them back to native analysis layers."""

import base64
import io
import math
import numpy as np
import shapely
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform_bounds, Resampling
from spatial_reference import spatial_crs, crs_info
from pyproj import Transformer


def preview(layer, target):
    encoded = layer["raster"]["imageUrl"].split(",", 1)[1]
    with Image.open(io.BytesIO(base64.b64decode(encoded))) as image:
        src = np.asarray(image.convert("RGBA")).transpose(2, 0, 1)
    _, h, w = src.shape
    west, south, east, north = layer["bounds"]
    bounds = west, max(south, -85.05112878), east, min(north, 85.05112878)
    web = transform_bounds(4326, 3857, *bounds)
    box = transform_bounds(4326, target, *bounds, densify_pts=41)
    if not all(map(math.isfinite, box)) or box[0] >= box[2] or box[1] >= box[3]:
        raise ValueError("无法计算有效的显示范围。")
    dst = np.zeros_like(src, order="C")
    reproject(
        source=src,
        destination=dst,
        src_transform=from_bounds(*web, w, h),
        src_crs="EPSG:3857",
        dst_transform=from_bounds(*box, w, h),
        dst_crs=target,
        resampling=Resampling.nearest,
        src_alpha=4,
        dst_alpha=4,
    )
    out = io.BytesIO()
    Image.fromarray(dst.transpose(1, 2, 0)).save(out, format="PNG")
    return dict(
        bounds=box,
        image="data:image/png;base64,"
        + base64.b64encode(out.getvalue()).decode("ascii"),
    )


def projected_scene(studio, params):
    target = spatial_crs(params.get("crs"))
    items = {}
    warnings = []
    for key in params.get("ids", []):
        name = studio._layer_id_to_name.get(key, key)
        layer = studio._layers.get(name)
        if (
            not layer
            or layer.get("layerType") not in {"raster", "vector"}
            or not layer.get("bounds")
        ):
            continue
        try:
            src = spatial_crs(layer["crs"])
            transform = Transformer.from_crs(
                src, target, always_xy=True, allow_ballpark=False
            )
            info = crs_info(target, bounds=layer["bounds"])
            if info["warnings"]:
                warnings.append(name + " · " + info["warnings"][0])
            if layer["layerType"] == "raster":
                item = preview(layer, target)
            else:
                data = studio.get_layer(name)
                geo = data.geometry[data.geometry.notna() & ~data.geometry.is_empty]
                if geo.empty:
                    continue
                xy = shapely.transform(
                    geo.to_numpy(),
                    lambda p: np.column_stack(
                        transform.transform(p[:, 0], p[:, 1], errcheck=True)
                    ),
                )
                if not np.isfinite(shapely.get_coordinates(xy)).all():
                    raise ValueError("坐标无效")
                item = dict(
                    bounds=shapely.total_bounds(xy).tolist(),
                    geometries=[g.__geo_interface__ for g in xy],
                )
            items[key] = item
        except Exception as err:
            warnings.append(f"{name} 未显示，请核对基准面、适用范围及转换格网。{err}")
    return dict(reference=crs_info(target), items=items, warnings=warnings)
