"""Spatial reference tools. Source layers and their files are never overwritten."""

from pathlib import Path
from spatial_reference import crs_info, spatial_crs

CATEGORY = dict(
    id="projection", name="坐标系与投影", nameEn="Coordinate systems", color="#14b8a6"
)
_SOURCE = dict(key="layer", label="输入图层", type="layer", required=True)
TOOLS = [
    dict(
        id="spatial_reference",
        category="projection",
        subcategory="检查",
        name="空间参考",
        nameEn="Spatial reference",
        desc="检查图层原始坐标系、基准面、轴、单位、显示坐标系和适用范围。",
        paramsSchema=[_SOURCE],
        defaultCode='from projection_tools import describe_reference\ndescribe_reference(studio,PARAMS["layer"])',
    ),
    dict(
        id="define_projection",
        category="projection",
        subcategory="定义",
        name="定义投影",
        nameEn="Define projection",
        desc="只在已知原始坐标含义时使用。创建新的图层副本，只更正坐标系定义，不换算坐标值，不重采样。需要转换坐标请用投影转换。",
        paramsSchema=[
            _SOURCE,
            dict(
                key="target_crs",
                label="数据实际使用的坐标系",
                type="crs",
                required=True,
            ),
            dict(
                key="output_name",
                label="输出副本名称",
                type="text",
                default="Defined_CRS",
                required=True,
            ),
        ],
        defaultCode="from projection_tools import define_projection\ndefine_projection(studio, PARAMS, SCRIPTS_DIR)",
    ),
]


def source_layer(studio, key):
    name = studio._layer_id_to_name.get(key, key)
    layer = studio._layers.get(name)
    if not layer or layer["layerType"] not in ("vector", "raster"):
        raise ValueError("请选择工作区的矢量或栅格图层。")
    return name, layer


def describe_reference(studio, key):
    name, layer = source_layer(studio, key)
    meta = layer.get("spatialReference") or crs_info(
        layer["crs"], bounds=layer.get("bounds")
    )
    rows = {
        "原始坐标系": meta["name"],
        "权威编号": meta["code"] or "自定义 WKT",
        "类型": "地理" if meta["kind"] == "geographic" else "投影",
        "基准面": meta["datum"],
        "单位": meta["unit"],
        "标准轴顺序": ", ".join(meta["axes"]),
        "网页瓦片坐标系": "EPSG:3857",
        "图层范围（经纬度）": str(layer.get("bounds")),
        "核对提示": " ".join(meta["warnings"]) or "未发现范围异常",
        "WKT": meta["wkt"],
    }
    studio.emit_analytics(
        dict(
            toolId="spatial_reference",
            toolName="空间参考",
            title="空间参考 · " + name,
            metrics=[{"label": k, "value": v} for k, v in list(rows.items())[:3]],
            table={
                "columns": ["属性", "值"],
                "rows": [{"属性": k, "值": str(v)} for k, v in rows.items()],
            },
        )
    )
    for k, v in rows.items():
        print(k, v)


def check_output(studio, name):
    if (
        not name.strip()
        or name in studio._layers
        or Path(name).name != name
        or name in (".", "..")
        or any(x in name for x in '/\\:*?"<>|')
    ):
        raise ValueError("请使用不带路径且未占用的新图层名称。")


def define_projection(studio, params, folder):
    name, layer = source_layer(studio, params["layer"])
    target = spatial_crs(params.get("target_crs"))
    out = params["output_name"].strip()
    check_output(studio, out)
    if layer["layerType"] == "vector":
        result = studio.add_layer(
            studio.get_layer(name).copy().set_crs(target, allow_override=True), name=out
        )
    else:
        import rasterio
        from rasterio.shutil import copy
        from results_vault import create_item_dir

        _, work = create_item_dir(folder, prefix="define_crs")
        dst = work / "defined.tif"
        original = studio._layer_rasters[name].get("path")
        if original:
            copy(original, dst, driver="GTiff", compress="lzw")
            with rasterio.open(dst, "r+") as ds:
                ds.crs = target
        else:
            _, _, meta = studio.get_raster_array(name)
            stack = meta["stack"]
            with rasterio.open(
                dst,
                "w",
                driver="GTiff",
                width=stack.shape[2],
                height=stack.shape[1],
                count=len(stack),
                dtype=stack.dtype,
                nodata=float("nan"),
                transform=meta["transform"],
                crs=target,
                compress="lzw",
            ) as ds:
                ds.write(stack)
        result = studio.add_raster(str(dst), name=out)
    result["spatialReference"]["origin"] = "defined"
    print("已定义副本", out, target.name, "，原始坐标值保持不变。")
    describe_reference(studio, out)


def require_transform(source, target):
    from pyproj.transformer import TransformerGroup

    src, dst = spatial_crs(source), spatial_crs(target)
    group = TransformerGroup(src, dst, always_xy=True, allow_ballpark=False)
    if not group.transformers or not group.best_available:
        raise ValueError(
            "缺少可靠的基准面转换或所需格网文件。请核对源与目标基准面并安装所需 PROJ 格网，未执行近似转换。"
        )
    return dst
