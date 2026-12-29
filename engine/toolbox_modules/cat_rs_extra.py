"""Remote Sensing Raster Processing Tools (projection, reclassification, mosaic, pansharpen,
GLCM texture, random sampling, radiometric calibration, bbox clip).

Category: rs — complements RGB Composite / Extract by Mask / Resample / Band Math /
Spectral Indices / LST / PCA / Change Detection / Classification tools.
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

RS_EXTRA_TOOLS: list[dict[str, Any]] = [
    # R1. Raster reproject / CRS transform
    {
        "id": "rs_reproject",
        "category": "projection",
        "subcategory": "投影转换与坐标变换",
        "name": "投影转换 · 栅格 (Project Raster)",
        "nameEn": "Raster Reprojection & CRS Transform",
        "desc": "对标 GDAL Warp / ArcGIS Project Raster：将栅格影像从源坐标系重投影到目标坐标系（自动 UTM / WGS84 / CGCS2000 / Web Mercator / 自定义 EPSG），支持指定输出分辨率、7 种重采样核 (最近邻/双线性/三次卷积/立方样条/Lanczos/均值/众数)、全波段或单波段输出，并写出带地理坐标的 GeoTIFF。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "输出波段号 (0=全部波段)", "type": "number", "default": 0, "min": 0, "max": 16, "step": 1},
            {
                "key": "target_crs",
                "label": "目标坐标系 (Target CRS)",
                "type": "crs",
                "default": "auto_utm",
                "required": True,
                "specialOptions": [
                    {"value": "auto_utm", "label": "自动本地 UTM 投影 (Auto UTM)"},
                ],
                "help": "输出栅格的坐标系（与 ArcGIS Pro「Project Raster → Output Coordinate System」一致，使用本机 ArcGIS Pro 3.7.2 原生空间参考库）。",
            },
            {"key": "custom_crs", "label": "高级：自定义坐标系 (EPSG:xxxx / PROJ，优先于上方选择)", "type": "text", "advanced": True, "default": "", "placeholder": "如 EPSG:32650", "help": "可选手动输入；填写后将覆盖上方坐标系选择。"},
            {"key": "resolution_m", "label": "输出像元大小 (米，0=自动保持分辨率)", "type": "number", "group": "重采样参数", "default": 0, "min": 0, "step": 5},
            {
                "key": "resampling",
                "label": "重采样核函数 (Resampling)",
                "type": "select",
                "group": "重采样参数",
                "default": "nearest",
                "options": [
                    {"value": "nearest", "label": "最近邻 (Nearest — 分类栅格)"},
                    {"value": "bilinear", "label": "双线性 (Bilinear — 连续表面)"},
                    {"value": "cubic", "label": "三次卷积 (Cubic)"},
                    {"value": "cubic_spline", "label": "立方样条 (Cubic Spline)"},
                    {"value": "lanczos", "label": "Lanczos 窗滤波"},
                    {"value": "average", "label": "像元均值 (Average)"},
                    {"value": "mode", "label": "众数 (Mode — 分类栅格)"},
                ],
            },
            {"key": "cmap", "label": "单波段渲染伪彩色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "viridis", "options": ["viridis", "RdYlGn", "YlOrRd", "terrain", "Blues", "coolwarm"]},
            {"key": "output_name", "label": "输出栅格名称", "type": "text", "default": "Raster_Reprojected"},
        ],
        "defaultCode": '''# =============================================================================
# 栅格重投影与坐标系转换 (GDAL / rasterio.warp.reproject)
# =============================================================================
import math
import numpy as np
import rasterio
from rasterio.warp import calculate_default_transform, reproject, transform_bounds
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from results_vault import create_item_dir

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None:
    stack = arr0[np.newaxis, :, :]
nb, h, w = stack.shape
src_path = meta.get("path")
resamp_map = {
    "nearest": Resampling.nearest, "bilinear": Resampling.bilinear, "cubic": Resampling.cubic,
    "cubic_spline": Resampling.cubic_spline, "lanczos": Resampling.lanczos,
    "average": Resampling.average, "mode": Resampling.mode,
}
method = str(PARAMS.get("resampling") or "nearest").lower()
resamp = resamp_map.get(method, Resampling.bilinear)

from projection_tools import require_transform, check_output
from rasterio.transform import array_bounds
src_crs,src_transform=meta["crs"],meta["transform"]
src_w,src_h,band_total=w,h,nb
src_bounds=array_bounds(h,w,src_transform)
check_output(studio,str(PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_Reprojected"))

sel_crs = str(PARAMS.get("target_crs") or "auto_utm").strip()
custom = str(PARAMS.get("custom_crs") or "").strip()
if custom:
    dst_crs = custom
elif sel_crs == "auto_utm":
    # UTM zone from WGS84 centroid of the raster
    lon = (bounds[0] + bounds[2]) / 2.0
    lat = (bounds[1] + bounds[3]) / 2.0
    if not -80<=lat<=84: raise ValueError("超出 UTM 纬度范围，请指定合适的投影。")
    zone = int((lon + 180.0) // 6.0) + 1
    zone = max(1, min(60, zone))
    dst_crs = f"EPSG:{(32600 if lat >= 0 else 32700) + zone}"
else:
    dst_crs = sel_crs

target = require_transform(src_crs,dst_crs)
dst_crs=target.to_wkt()
res_m = float(PARAMS.get("resolution_m") or 0.0)
kw = {}
if res_m > 0:
    dst_crs_obj = rasterio.crs.CRS.from_user_input(dst_crs)
    if dst_crs_obj.is_geographic:
        raise ValueError("地理坐标系不能指定固定米制像元，请用自动分辨率或选择投影坐标系。")
    else:
        kw = {"resolution": res_m / target.axis_info[0].unit_conversion_factor}
dst_transform, dst_w, dst_h = calculate_default_transform(
    src_crs, dst_crs, src_w, src_h, *src_bounds, **kw,
)

band_req = int(PARAMS.get("band") or 0)
if band_req <= 0:
    sel_bands = list(range(1, band_total + 1))
else:
    if band_req > band_total: raise ValueError("指定的波段超出影像波段范围。")
    sel_bands = [band_req]
if min(dst_w,dst_h)<1 or dst_w*dst_h*len(sel_bands)>100_000_000:
    raise ValueError("输出网格无效或过大，请核实分辨率、坐标系和数据范围。")

out_bands = []
for bi in sel_bands:
    src_data = stack[bi - 1].astype(np.float64)
    dst_data = np.full((dst_h, dst_w), np.nan, dtype=np.float32)
    reproject(
        source=src_data, destination=dst_data,
        src_transform=src_transform, src_crs=src_crs,
        src_nodata=np.nan, dst_transform=dst_transform, dst_crs=dst_crs,
        dst_nodata=np.nan, resampling=resamp,
    )
    out_bands.append(dst_data)
out_arr = np.stack(out_bands, axis=0)

out_name = str(PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_Reprojected")
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_reproject")
out_tif = item_dir / f"{out_name}.tif"
write_bands = out_arr if len(out_bands) > 1 else out_arr[0]
with rasterio.open(
    out_tif, "w", driver="GTiff", height=dst_h, width=dst_w, count=len(sel_bands),
    dtype="float32", crs=dst_crs, transform=dst_transform, nodata=np.nan, compress="lzw",
) as dst:
    data_to_write = write_bands if write_bands.ndim == 3 else write_bands[np.newaxis]
    dst.write(data_to_write)
    for n,b in enumerate(sel_bands,1):
        if len(meta["bandNames"])>=b:dst.set_band_description(n,meta["bandNames"][b-1])
dst_crs=target.to_string()

studio.add_raster(str(out_tif), name=out_name, cmap=str(PARAMS.get("cmap") or "viridis"), opacity=0.84)

dx = abs(dst_transform.a)
dy = abs(dst_transform.e)
db = transform_bounds(dst_crs, "EPSG:4326", *rasterio.transform.array_bounds(dst_h, dst_w, dst_transform))
valid_n = int(np.isfinite(out_arr).sum())
rows = [
    {"参数": "源坐标系", "值": str(src_crs)},
    {"参数": "目标坐标系", "值": str(dst_crs)},
    {"参数": "源尺寸 (W×H)", "值": f"{src_w} × {src_h}"},
    {"参数": "输出尺寸 (W×H)", "值": f"{dst_w} × {dst_h}"},
    {"参数": "输出像元大小", "值": f"{dx:.4f} × {dy:.4f} (CRS单位)"},
    {"参数": "重采样核", "值": method},
    {"参数": "输出范围 (WGS84)", "值": ", ".join(f"{v:.6f}" for v in db)},
    {"参数": "有效像元数", "值": f"{valid_n:,}"},
]
studio.emit_analytics({
    "toolId": "rs_reproject",
    "toolName": "栅格重投影与坐标系转换",
    "title": f"栅格重投影 · {PARAMS['raster_layer']} → {dst_crs}",
    "metrics": [
        {"label": "源 → 目标 CRS", "value": f"{src_crs} → {dst_crs}", "tone": "accent"},
        {"label": "尺寸变化", "value": f"{src_w}×{src_h} → {dst_w}×{dst_h}", "tone": "info"},
        {"label": "输出像元大小", "value": f"{dx:.3f} × {dy:.3f}", "tone": "good"},
        {"label": "重采样核", "value": method, "tone": "info"},
        {"label": "输出波段数", "value": len(sel_bands)},
    ],
    "table": {"columns": ["参数", "值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Reproject 完成] {src_crs} → {dst_crs} | {src_w}×{src_h} → {dst_w}×{dst_h} | 像元={dx:.4f} | 核={method} | 输出={out_name}")
''',
    },

    # R2. Raster reclassify
    {
        "id": "rs_reclassify",
        "category": "rs",
        "subcategory": "栅格代数与重分类",
        "name": "栅格重分类 (Reclassify — 等间隔 / 分位数 / 手动断点)",
        "nameEn": "Raster Reclassification",
        "desc": "对标 ArcGIS Pro Reclassify / QGIS Reclassify by Table：将连续栅格按等间隔、分位数或手动断点重分类为离散等级 (1..k)，支持自定义各等级输出编码、NoData 保持与分类面积占比统计，输出分类栅格与柱状图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入连续栅格", "type": "raster_layer", "required": True},
            {"key": "band", "label": "输入波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {
                "key": "method",
                "label": "重分类方法 (Classification Method)",
                "type": "select",
                "default": "equal_interval",
                "options": [
                    {"value": "equal_interval", "label": "等间隔划分 (Equal Interval)"},
                    {"value": "quantile", "label": "分位数划分 (Quantile)"},
                    {"value": "manual", "label": "手动断点 (Manual Breaks)"},
                ],
            },
            {"key": "n_classes", "label": "等级数量 k (等间隔/分位数生效)", "type": "number", "group": "断点设置", "default": 5, "min": 2, "max": 20, "step": 1},
            {"key": "breaks", "label": "手动内部断点 (逗号分隔，如 0.2,0.4,0.6,0.8)", "type": "text", "group": "断点设置", "advanced": True, "default": ""},
            {"key": "assign_values", "label": "自定义各等级输出编码 (逗号分隔，留空=1..k)", "type": "text", "group": "断点设置", "advanced": True, "default": ""},
            {"key": "boundary_mode", "label": "断点区间闭合方式 (Boundary Rule)", "type": "select", "group": "断点设置", "advanced": True, "default": "left_closed", "options": [{"value": "left_closed", "label": "左闭右开 [a, b)"}, {"value": "right_closed", "label": "左开右闭 (a, b]"}]},
            {"key": "class_labels", "label": "等级名称 (逗号分隔，可选，如 低,中,高)", "type": "text", "group": "断点设置", "advanced": True, "default": ""},
            {"key": "nodata_action", "label": "输入 NoData 处理方式", "type": "select", "group": "输出选项", "default": "keep", "options": [{"value": "keep", "label": "保持 NoData（透明不参与重分类）"}, {"value": "assign", "label": "分配为指定类别编码"}]},
            {"key": "nodata_class", "label": "NoData 分配类别编码 (nodata_action=assign)", "type": "number", "group": "输出选项", "advanced": True, "default": 0, "step": 1},
            {"key": "cmap", "label": "分类色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "tab10", "options": ["tab10", "tab20", "Spectral", "RdYlGn", "YlOrRd", "viridis"]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "渲染选项", "advanced": True, "default": 0.84, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出分类栅格名称", "type": "text", "default": "Reclassified_Raster"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 栅格重分类 (Equal Interval / Quantile / Manual Breaks)
# =============================================================================
import numpy as np
import pandas as pd

arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
valid = np.isfinite(arr)
vals = arr[valid].astype(np.float64)
if vals.size == 0:
    raise ValueError("输入栅格没有有效像元，无法重分类。")

method = str(PARAMS.get("method") or "equal_interval").lower()
if method == "manual":
    raw_breaks = str(PARAMS.get("breaks") or "").replace("，", ",")
    brs = sorted(float(x.strip()) for x in raw_breaks.split(",") if x.strip() != "")
    if not brs:
        raise ValueError("手动重分类需要填写内部断点 breaks（逗号分隔的数值）。")
    if not all(vals.min()<b<vals.max() for b in brs) or len(set(brs))!=len(brs):
        raise ValueError("断点必须互不重复且位于有效值域内部。")
    brs = np.asarray(brs,dtype=float)
    if brs.size == 0:
        raise ValueError("手动断点均超出数据值域，请检查断点数值。")
else:
    k = max(2, min(20, int(PARAMS.get("n_classes") or 5)))
    if method == "quantile":
        qs = np.linspace(0, 100, k + 1)[1:-1]
        brs = np.unique(np.percentile(vals, qs))
    else:
        lo, hi = float(vals.min()), float(vals.max())
        if hi <= lo:
            raise ValueError("输入栅格为常数表面，无法进行等间隔重分类。")
        brs = np.linspace(lo, hi, k + 1)[1:-1]
if brs.size == 0:
    raise ValueError("无法生成有效分类断点（数据值域可能过窄），请改用其他分类方法。")

b_mode = str(PARAMS.get("boundary_mode") or "left_closed").lower()
cls_idx = np.digitize(np.where(valid, arr, vals.min()), bins=brs, right=(b_mode == "right_closed")).astype(np.int32)
n_cls = int(brs.size + 1)
cls_idx = np.clip(cls_idx, 0, n_cls - 1)
raw_ids = [int(x.strip()) for x in str(PARAMS.get("assign_values") or "").replace("，", ",").split(",") if x.strip()]
if raw_ids and len(raw_ids)!=n_cls:
    raise ValueError(f"需要为 {n_cls} 个范围各指定一个类别编码。")
if len(set(raw_ids))!=len(raw_ids) or any(v<0 or v>16777215 for v in raw_ids):
    raise ValueError("请使用互不重复的非负整数编码（不超过 16777215）。")
id_map = np.array(raw_ids or list(range(1,n_cls+1)),dtype=np.int32)

out_map = np.full((h, w), np.nan, dtype=np.float64)
out_map[valid] = id_map[cls_idx[valid]]

edges = np.concatenate([[-np.inf], brs, [np.inf]])
lbl_list = [x.strip() for x in str(PARAMS.get("class_labels") or "").replace("，", ",").split(",") if x.strip()]
class_names = {}
for i in range(n_cls):
    cid = int(id_map[i])
    lo_s = "-∞" if not np.isfinite(edges[i]) else f"{edges[i]:.4g}"
    hi_s = "+∞" if not np.isfinite(edges[i + 1]) else f"{edges[i + 1]:.4g}"
    rng_s = f"({{lo_s}}, {{hi_s}}]".format(lo_s=lo_s, hi_s=hi_s) if b_mode == "right_closed" else f"[{{lo_s}}, {{hi_s}})".format(lo_s=lo_s, hi_s=hi_s)
    class_names[cid] = (f"{lbl_list[i]} {rng_s}" if i < len(lbl_list) else rng_s)
nodata_action = str(PARAMS.get("nodata_action") or "keep").lower()
if nodata_action == "assign":
    nc = int(PARAMS.get("nodata_class") if PARAMS.get("nodata_class") is not None else 0)
    out_map[~valid] = float(nc)
    class_names.setdefault(nc, "NoData / 背景")

out_name = str(PARAMS.get("output_name") or "Reclassified_Raster")
studio.add_raster(
    out_map, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "tab10"),
    render_mode="categorical", class_names=class_names, opacity=float(PARAMS.get("opacity") or 0.84),
)

valid_total = max(1, int(valid.sum()))
rows = []
for i in range(n_cls):
    cid = int(id_map[i])
    cnt = int((out_map == cid).sum())
    rows.append({
        "Class_ID": cid, "Class_Range": class_names[cid],
        "Pixels": cnt, "Share_Pct": round(cnt / valid_total * 100.0, 2),
    })
df = pd.DataFrame(rows)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.8, 3.8))
ax.bar([f"Class {r['Class_ID']}" for r in rows], [r["Share_Pct"] for r in rows], color="#0EA5E9", edgecolor="#1E293B", lw=0.55)
ax.set_ylabel("Area Share (%)" if lang == "en" else "像元面积占比 (%)")
ax.set_title(f"Reclassify ({method}, k={n_cls})", fontsize=10.5, fontweight="bold")
ax.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "rs_reclassify",
    "toolName": "栅格重分类",
    "title": f"栅格重分类 · {method} · k={n_cls}",
    "metrics": [
        {"label": "等级数量", "value": n_cls, "tone": "accent"},
        {"label": "有效像元数", "value": f"{valid_total:,}", "tone": "info"},
        {"label": "断点", "value": ", ".join(f"{b:.4g}" for b in brs[:6]) + (" ..." if brs.size > 6 else "")},
        {"label": "最大等级占比", "value": f"{max(r['Share_Pct'] for r in rows):.1f}%", "tone": "good"},
    ],
    "figures": [{"title": "重分类等级面积占比", "dataUrl": fig_url}],
    "table": {"columns": ["Class_ID", "Class_Range", "Pixels", "Share_Pct"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Reclassify 完成] 方法={method} | 等级={n_cls} | 断点={np.round(brs, 4).tolist()} | 输出={out_name}")
''',
    },

    # R3. Raster mosaic
    {
        "id": "rs_mosaic",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "栅格影像镶嵌拼接 (Mosaic)",
        "nameEn": "Raster Mosaic / Mosaic to New Raster",
        "desc": "对标 ArcGIS Pro Mosaic To New Raster / GDAL Warp Merge：将 2–3 景带地理坐标的 GeoTIFF 影像按空间范围镶嵌为一幅新影像，支持 first / last / max / min / sum / mean / count 7 种重叠像元合成方法，自动生成输出坐标系与像元网格并写出 GeoTIFF。",
        "paramsSchema": [
            {"key": "raster_1", "label": "输入影像 1 (基准)", "type": "raster_layer", "required": True},
            {"key": "raster_2", "label": "输入影像 2", "type": "raster_layer", "required": True},
            {"key": "raster_3", "label": "可选：输入影像 3", "type": "raster_layer", "advanced": True},
            {
                "key": "method",
                "label": "重叠区合成方法 (Merge Method)",
                "type": "select",
                "default": "first",
                "options": [
                    {"value": "first", "label": "first — 优先保留第一景有效像元"},
                    {"value": "last", "label": "last — 优先保留最后一景有效像元"},
                    {"value": "mean", "label": "mean — 重叠区均值"},
                    {"value": "max", "label": "max — 取最大值"},
                    {"value": "min", "label": "min — 取最小值"},
                    {"value": "sum", "label": "sum — 累加"},
                    {"value": "count", "label": "count — 有效覆盖景数"},
                ],
            },
            {"key": "resampling", "label": "像元重采样核 (网格不一致时)", "type": "select", "group": "镶嵌参数", "advanced": True, "default": "bilinear", "options": [{"value": "nearest", "label": "最近邻"}, {"value": "bilinear", "label": "双线性"}, {"value": "cubic", "label": "三次卷积"}]},
            {"key": "nodata_value", "label": "输出 NoData 值", "type": "number", "group": "镶嵌参数", "advanced": True, "default": -9999.0, "step": 1},
            {"key": "compression", "label": "GeoTIFF 压缩方式", "type": "select", "group": "镶嵌参数", "advanced": True, "default": "lzw", "options": [{"value": "lzw", "label": "LZW"}, {"value": "deflate", "label": "DEFLATE"}, {"value": "none", "label": "不压缩"}]},
            {"key": "rgb_display", "label": "RGB 显示波段 (多波段时)", "type": "text", "group": "显示选项", "advanced": True, "default": "3,2,1"},
            {"key": "stretch", "label": "RGB 拉伸方式", "type": "select", "group": "显示选项", "advanced": True, "default": "p2_98", "options": [{"value": "p2_98", "label": "2%–98% 分位拉伸"}, {"value": "minmax", "label": "最小-最大拉伸"}, {"value": "none", "label": "不拉伸"}]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "显示选项", "advanced": True, "default": 0.86, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出镶嵌影像名称", "type": "text", "default": "Mosaic_Result"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 多景栅格影像镶嵌拼接 (rasterio.merge / 自定义 mean 合成)
# =============================================================================
import numpy as np
import rasterio
from rasterio.merge import merge as rio_merge
from rasterio.enums import Resampling
from rasterio.transform import array_bounds
from rasterio.warp import transform_bounds
from results_vault import create_item_dir

names = [PARAMS["raster_1"], PARAMS["raster_2"]]
if str(PARAMS.get("raster_3") or "").strip():
    names.append(str(PARAMS["raster_3"]).strip())
from contextlib import ExitStack
from rasterio.io import MemoryFile
method = PARAMS["method"]
rs = Resampling[PARAMS["resampling"]]
ndt = float(PARAMS["nodata_value"])
stack_info = []
with ExitStack() as resources:
    sources = []
    for ln in names:
        info=studio._layer_rasters[ln]
        path=info.get("path")
        if path:
            src=resources.enter_context(rasterio.open(path))
        else:
            _,grid,meta=studio.get_raster_array(ln)
            data=meta["stack"]
            mem=resources.enter_context(MemoryFile())
            with mem.open(driver="GTiff",count=len(data),height=data.shape[1],width=data.shape[2],
                          dtype="float64",transform=grid.transform,crs=grid.crs,nodata=np.nan) as ds:
                ds.write(data)
            src=resources.enter_context(mem.open())
        if not src.crs or (sources and src.crs!=sources[0].crs):
            raise ValueError("镶嵌要求统一的输入坐标系，请先重投影。")
        if sources and src.count!=sources[0].count:
            raise ValueError("镶嵌要求相同的波段数与波段顺序。")
        stack_info.append((ln,src.count))
        sources.append(src)
    out_crs = sources[0].crs
    kwargs = dict(resampling=rs, dtype="float64", nodata=np.nan)
    out_arr,out_tf = rio_merge(sources,method="sum" if method=="mean" else method,**kwargs)
    if method=="mean":
        count,_=rio_merge(sources,method="count",**kwargs)
        out_arr=np.divide(out_arr,count,out=np.full_like(out_arr,np.nan),where=count>0)
    oh,ow=out_arr.shape[1:]
    out_bounds_4326=transform_bounds(out_crs,4326,*array_bounds(oh,ow,out_tf))
if np.any(out_arr==ndt):
    raise ValueError("输出 NoData 编码与有效像元冲突，请更换编码。")
out_arr=np.where(np.isfinite(out_arr),out_arr,ndt)
out_name = str(PARAMS.get("output_name") or "Mosaic_Result")
comp_sel = str(PARAMS.get("compression") or "lzw").lower()
compress = None if comp_sel == "none" else comp_sel
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_mosaic")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=oh, width=ow, count=int(out_arr.shape[0]),
    dtype="float32", crs=out_crs, transform=out_tf, nodata=ndt, compress=compress,
) as dst:
    dst.write(out_arr)

if out_arr.shape[0] >= 3:
    try:
        rgb_b = [max(1, min(int(out_arr.shape[0]), int(x.strip()))) for x in str(PARAMS.get("rgb_display") or "3,2,1").split(",")][:3]
        if len(rgb_b) != 3:
            rgb_b = [3, 2, 1]
    except Exception:
        rgb_b = [3, 2, 1]
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=rgb_b, stretch=str(PARAMS.get("stretch") or "p2_98"), opacity=float(PARAMS.get("opacity") or 0.86))
else:
    studio.add_raster(str(out_tif), name=out_name, cmap="viridis", opacity=float(PARAMS.get("opacity") or 0.86))

valid = out_arr != ndt
valid_n = int(valid.sum())
rows = [{"输入影像": ln, "波段数": bc} for ln, bc in stack_info]
rows += [
    {"输入影像": "输出尺寸", "波段数": f"{ow} × {oh}"},
    {"输入影像": "波段数", "波段数": int(out_arr.shape[0])},
    {"输入影像": "有效像元", "波段数": f"{valid_n:,}"},
    {"输入影像": "输出范围 (WGS84)", "波段数": ", ".join(f"{v:.5f}" for v in out_bounds_4326)},
]

# Preview of first band & coverage count
dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.2, 4.2))
band_show = np.where(out_arr[0] == ndt, np.nan, out_arr[0])
im = ax.imshow(band_show, cmap="viridis")
ax.set_title(f"Mosaic Preview (band 1, {method}, {ow}x{oh})", fontsize=10.5, fontweight="bold")
ax.axis("off")
fig.colorbar(im, ax=ax, fraction=0.046, pad=0.03)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "rs_mosaic",
    "toolName": "栅格影像镶嵌",
    "title": f"影像镶嵌 · {len(names)} 景 · {method}",
    "metrics": [
        {"label": "输入景数", "value": len(names), "tone": "accent"},
        {"label": "合成方法", "value": method, "tone": "info"},
        {"label": "输出尺寸", "value": f"{ow} × {oh}", "tone": "good"},
        {"label": "输出波段数", "value": int(out_arr.shape[0])},
    ],
    "figures": [{"title": "镶嵌结果预览 (Band 1)", "dataUrl": fig_url}],
    "table": {"columns": ["输入影像", "波段数"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Mosaic 完成] 景数={len(names)} | 方法={method} | 尺寸={ow}×{oh} | 波段={out_arr.shape[0]} | 输出={out_name}")
''',
    },

    # R4. Pan-sharpening
    {
        "id": "rs_pansharpen",
        "category": "rs",
        "subcategory": "影像融合与增强",
        "name": "全色锐化影像融合 (Brovey / IHS / Multiplicative)",
        "nameEn": "Pan-sharpening (Brovey / IHS / Multiplicative)",
        "desc": "对标 ENVI / ERDAS 全色锐化：将高空间分辨率全色波段与多光谱影像融合，支持 Brovey 比值变换、IHS 强度-色调-饱和度变换与乘积变换三种算法，自动重采样多光谱至全色网格、可选强度/方差自动匹配，输出高分辨率多光谱彩色合成与融合质量评价指标。",
        "paramsSchema": [
            {"key": "ms_layer", "label": "输入多光谱影像 (MS，≥3 波段)", "type": "raster_layer", "required": True},
            {"key": "pan_layer", "label": "输入高分辨率全色影像 (Pan)", "type": "raster_layer", "required": True},
            {"key": "pan_band", "label": "全色影像波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {
                "key": "method",
                "label": "融合算法 (Pansharpening Method)",
                "type": "select",
                "default": "brovey",
                "options": [
                    {"value": "brovey", "label": "Brovey 比值变换 (经典快速)"},
                    {"value": "ihs", "label": "IHS 强度-色调-饱和度变换 (色彩保持好)"},
                    {"value": "multiplicative", "label": "乘积变换 (Multiplicative)"},
                ],
            },
            {"key": "b_blue", "label": "Blue 波段号", "type": "number", "group": "波段映射 (可见光)", "advanced": True, "default": 1, "min": 1, "max": 16},
            {"key": "b_green", "label": "Green 波段号", "type": "number", "group": "波段映射 (可见光)", "advanced": True, "default": 2, "min": 1, "max": 16},
            {"key": "b_red", "label": "Red 波段号", "type": "number", "group": "波段映射 (可见光)", "advanced": True, "default": 3, "min": 1, "max": 16},
            {"key": "auto_match", "label": "自动匹配全色与多光谱辐射强度 (均值/方差匹配)", "type": "boolean", "group": "辐射匹配", "default": True},
            {"key": "pan_gain", "label": "全色增益系数 (auto_match=False 时生效)", "type": "number", "group": "辐射匹配", "advanced": True, "default": 1.0, "step": 0.1},
            {"key": "output_name", "label": "输出融合影像名称", "type": "text", "default": "Pansharpened_MS"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 全色锐化影像融合 (Brovey / IHS / Multiplicative)
# =============================================================================
import numpy as np
from scipy.ndimage import zoom

_, ms_bounds, ms_meta = studio.get_raster_array(PARAMS["ms_layer"], band=1)
pan_arr, pan_bounds, pan_meta = studio.get_raster_array(PARAMS["pan_layer"], band=int(PARAMS.get("pan_band") or 1))
ms_stack = ms_meta.get("stack")
if ms_stack is None or ms_stack.ndim != 3 or ms_stack.shape[0] < 3:
    raise ValueError("全色锐化需要至少 3 个波段的多光谱影像。")
nb, mh, mw = ms_stack.shape
pan = pan_arr.astype(np.float64)
ph, pw = pan.shape
if ph < mh and pw < mw:
    raise ValueError("全色影像分辨率低于多光谱影像，无法执行全色锐化（请确认输入顺序）。")

from raster_grid import align
method = str(PARAMS.get("method") or "brovey").lower()
b_blue,b_green,b_red = [int(PARAMS[k])-1 for k in ("b_blue","b_green","b_red")]
if max(b_blue,b_green,b_red)>=nb or min(b_blue,b_green,b_red)<0:
    raise ValueError(f"多光谱影像只有 {nb} 个波段。")
ms_hr = np.stack([align(b,ms_bounds,pan_bounds,"bilinear") for b in ms_stack])
if not (np.all(np.isfinite(ms_hr),axis=0)&np.isfinite(pan_arr)).any():
    raise ValueError("多光谱与全色影像没有重叠的有效像元。")
vis_idx = [b_blue, b_green, b_red]
vis = ms_hr[vis_idx]  # (3, ph, pw)
vis_valid = np.all(np.isfinite(vis), axis=0)
pan_valid = np.isfinite(pan)
valid_mask = vis_valid & pan_valid
if int(valid_mask.sum()) < 25:
    raise ValueError("多光谱与全色影像有效重叠像元过少，无法融合。")

auto_match = bool(PARAMS.get("auto_match", True))
intensity = vis.mean(axis=0)
I = intensity[valid_mask]
P = pan[valid_mask]
if auto_match:
    mu_I, sd_I = float(np.mean(I)), float(np.std(I)) + 1e-9
    mu_P, sd_P = float(np.mean(P)), float(np.std(P)) + 1e-9
    pan_adj = (pan - mu_P) / sd_P * sd_I + mu_I
    if abs(sd_I) < 1e-9:
        pan_adj = pan
else:
    pan_adj = pan * float(PARAMS.get("pan_gain") or 1.0)
eps = 1e-9

if method == "ihs":
    # Gonzalez & Woods HSI transform: replace intensity I with intensity-matched PAN,
    # keep hue H and saturation S, then apply the I_new / I_old ratio to remaining bands.
    r = vis[b_red].astype(np.float64)
    g = vis[b_green].astype(np.float64)
    b = vis[b_blue].astype(np.float64)
    eps = 1e-9
    I0 = (r + g + b) / 3.0
    mn = np.minimum(np.minimum(r, g), b)
    S0 = np.where(I0 > eps, 1.0 - mn / np.maximum(I0, eps), 0.0)
    S0 = np.clip(S0, 0.0, 1.0)
    num = 0.5 * ((r - g) + (r - b))
    den = np.sqrt(np.maximum((r - g) ** 2 + (r - b) * (g - b), eps))
    theta = np.arccos(np.clip(num / den, -1.0, 1.0))
    H0 = np.where(b <= g, theta, 2.0 * np.pi - theta)
    I_new = np.where(np.isfinite(pan_adj), pan_adj, I0)
    I_new = np.maximum(I_new, 0.0)
    H1 = H0 % (2.0 * np.pi)
    two_pi_3 = 2.0 * np.pi / 3.0
    # Sector 1: 0 <= H < 2pi/3  -> B = I(1-S)
    cosH = np.cos(H1)
    cos_pi3_H = np.cos(np.pi / 3.0 - H1)
    R1 = I_new * (1.0 + S0 * cosH / np.maximum(cos_pi3_H, eps))
    B1 = I_new * (1.0 - S0)
    G1 = 3.0 * I_new - (R1 + B1)
    # Sector 2: 2pi/3 <= H < 4pi/3 -> R = I(1-S), H' = H - 2pi/3
    H2 = H1 - two_pi_3
    R2 = I_new * (1.0 - S0)
    G2 = I_new * (1.0 + S0 * np.cos(H2) / np.maximum(np.cos(np.pi / 3.0 - H2), eps))
    B2 = 3.0 * I_new - (R2 + G2)
    # Sector 3: else -> G = I(1-S), H' = H - 4pi/3
    H3 = H1 - 2.0 * two_pi_3
    G3 = I_new * (1.0 - S0)
    B3 = I_new * (1.0 + S0 * np.cos(H3) / np.maximum(np.cos(np.pi / 3.0 - H3), eps))
    R3 = 3.0 * I_new - (G3 + B3)
    sec1 = H1 < two_pi_3
    sec2 = (H1 >= two_pi_3) & (H1 < 2.0 * two_pi_3)
    rr = np.where(sec1, R1, np.where(sec2, R2, R3))
    gg = np.where(sec1, G1, np.where(sec2, G2, G3))
    bb = np.where(sec1, B1, np.where(sec2, B2, B3))
    ratio = np.clip(np.where(I0 > eps, I_new / np.maximum(I0, eps), 1.0), 0.05, 20.0)
    out_hr = ms_hr * ratio[np.newaxis, :, :]
    out_hr[b_red] = rr
    out_hr[b_green] = gg
    out_hr[b_blue] = bb
elif method == "multiplicative":
    ratio = np.where(np.abs(intensity) > eps, pan_adj / np.maximum(np.abs(intensity), eps), 1.0)
    ratio = np.clip(ratio, 0.05, 20.0)
    out_hr = ms_hr * ratio[np.newaxis, :, :]
else:
    # Brovey: ratio of PAN to sum of visible bands applied to all MS bands
    vis_sum = vis.sum(axis=0)
    ratio = np.where(np.abs(vis_sum) > eps, pan_adj / np.where(np.abs(vis_sum) > 1e-12, vis_sum, 1.0), 1.0)
    ratio = np.clip(ratio, 0.05, 20.0)
    out_hr = ms_hr * ratio[np.newaxis, :, :]

out_hr = np.where(valid_mask[np.newaxis, :, :], out_hr, np.nan)
out_name = str(PARAMS.get("output_name") or "Pansharpened_MS")
studio.add_raster(out_hr, bounds=pan_bounds, name=out_name, rgb_bands=[b_red + 1, b_green + 1, b_blue + 1], stretch="p2_98", opacity=0.88)

# Quality metrics: correlation between (adjusted) PAN and output intensity, and spectral fidelity
out_int = np.nanmean(out_hr[vis_idx], axis=0)
ms_int = np.nanmean(ms_hr[vis_idx], axis=0)
both = valid_mask & np.isfinite(out_int) & np.isfinite(ms_int)
if int(both.sum()) > 2:
    corr_pan = float(np.corrcoef(pan_adj[both], out_int[both])[0, 1])
    # spectral preservation compared with upsampled MS intensity
    corr_ms = float(np.corrcoef(ms_int[both], out_int[both])[0, 1])
    rmse_ms = float(np.sqrt(np.mean((ms_int[both] - out_int[both]) ** 2)))
else:
    corr_pan, corr_ms, rmse_ms = float("nan"), float("nan"), float("nan")
gain_ratio = float(np.nanmean(pan_adj[valid_mask]) / max(1e-9, np.nanmean(ms_int[valid_mask])))

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 4.2))
step = max(1, int(max(ph, pw) / 512))
ms_show = np.stack([ms_hr[b_red], ms_hr[b_green], ms_hr[b_blue]], axis=-1)
p2m, p98m = np.nanpercentile(ms_show[np.isfinite(ms_show)], [2, 98])
ax1.imshow(np.clip((ms_show - p2m) / max(1e-9, p98m - p2m), 0, 1)[::step, ::step])
ax1.set_title(f"Original MS (upsampled {mw}x{mh} → {pw}x{ph})" if lang == "en" else f"原始多光谱 (重采样至 {pw}×{ph})", fontsize=10, fontweight="bold")
ax1.axis("off")
show = np.stack([out_hr[b_red], out_hr[b_green], out_hr[b_blue]], axis=-1)
p2, p98 = np.nanpercentile(show[np.isfinite(show)], [2, 98])
ax2.imshow(np.clip((show - p2) / max(1e-9, p98 - p2), 0, 1)[::step, ::step])
ax2.set_title(f"Pan-sharpened ({method.upper()})" if lang == "en" else f"全色锐化结果 ({method.upper()})", fontsize=10, fontweight="bold")
ax2.axis("off")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [
    {"指标": "多光谱原始尺寸", "值": f"{mw} × {mh} ({nb} bands)"},
    {"指标": "全色尺寸", "值": f"{pw} × {ph}"},
    {"指标": "空间分辨率提升倍数", "值": f"{ph / mh:.2f}×"},
    {"指标": "融合方法", "值": method},
    {"指标": "PAN 与融合强度相关系数 r", "值": round(corr_pan, 4) if np.isfinite(corr_pan) else "—"},
    {"指标": "多光谱强度保持相关系数 r", "值": round(corr_ms, 4) if np.isfinite(corr_ms) else "—"},
    {"指标": "光谱 RMSE", "值": round(rmse_ms, 6) if np.isfinite(rmse_ms) else "—"},
    {"指标": "强度增益比", "值": round(gain_ratio, 4)},
]
studio.emit_analytics({
    "toolId": "rs_pansharpen",
    "toolName": "全色锐化影像融合",
    "title": f"全色锐化 · {method.upper()} · {pw}×{ph}",
    "metrics": [
        {"label": "融合算法", "value": method.upper(), "tone": "accent"},
        {"label": "分辨率提升", "value": f"{ph / mh:.2f}× ({mw}×{mh} → {pw}×{ph})", "tone": "good"},
        {"label": "PAN 相关性 r", "value": round(corr_pan, 4) if np.isfinite(corr_pan) else "—", "tone": "info"},
        {"label": "光谱保持 r", "value": round(corr_ms, 4) if np.isfinite(corr_ms) else "—", "tone": "info"},
    ],
    "figures": [{"title": "全色锐化前后对比", "dataUrl": fig_url}],
    "table": {"columns": ["指标", "值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Pansharpen 完成] 方法={method} | {mw}×{mh} → {pw}×{ph} | r(PAN)={corr_pan:.4f} | r(MS)={corr_ms:.4f} | 输出={out_name}")
''',
    },

    # R5. GLCM texture
    {
        "id": "rs_glcm_texture",
        "category": "rs",
        "subcategory": "纹理与空间特征提取",
        "name": "GLCM 灰度共生矩阵纹理分析 (Haralick 纹理)",
        "nameEn": "GLCM Texture Analysis (Haralick)",
        "desc": "基于滑动窗口 GLCM 灰度共生矩阵提取 Haralick 纹理特征（对比度 Contrast、相异性 Dissimilarity、同质性 Homogeneity、能量 Energy、熵 Entropy、相关性 Correlation），支持窗口尺寸、量化灰度级、步距距离、方向角 (0/45/90/135°) 与对称共生矩阵概率归一化，输出纹理栅格与统计直方图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格影像", "type": "raster_layer", "required": True},
            {"key": "band", "label": "纹理计算波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "window_size", "label": "滑动窗口尺寸 (像素，建议 8/16/32)", "type": "select", "group": "GLCM 参数", "default": "16", "options": [{"value": "8", "label": "8 × 8 (细粒度纹理)"}, {"value": "16", "label": "16 × 16 (标准)"}, {"value": "32", "label": "32 × 32 (粗粒度纹理)"}]},
            {"key": "levels", "label": "灰度量化级数 (Levels)", "type": "select", "group": "GLCM 参数", "default": "16", "options": [{"value": "8", "label": "8 级 (快速)"}, {"value": "16", "label": "16 级 (标准)"}, {"value": "32", "label": "32 级 (精细)"}]},
            {"key": "distance", "label": "共生步距距离 (像素)", "type": "number", "group": "GLCM 参数", "default": 1, "min": 1, "max": 10, "step": 1},
            {"key": "angle", "label": "计算方向角 (Angle)", "type": "select", "group": "GLCM 参数", "default": "0", "options": [{"value": "0", "label": "0° (水平东向)"}, {"value": "45", "label": "45° (东北-西南)"}, {"value": "90", "label": "90° (垂直南北)"}, {"value": "135", "label": "135° (西北-东南)"}]},
            {
                "key": "metric",
                "label": "Haralick 纹理指标 (Texture Metric)",
                "type": "select",
                "default": "contrast",
                "options": [
                    {"value": "contrast", "label": "Contrast 对比度 (Σ P(i,j)(i-j)²)"},
                    {"value": "dissimilarity", "label": "Dissimilarity 相异性 (Σ P(i,j)|i-j|)"},
                    {"value": "homogeneity", "label": "Homogeneity 同质性 (Σ P/(1+(i-j)²))"},
                    {"value": "energy", "label": "Energy 能量 (sqrt Σ P²，角二阶矩平方根)"},
                    {"value": "entropy", "label": "Entropy 信息熵 (-Σ P log₂P)"},
                    {"value": "correlation", "label": "Correlation 相关性"},
                ],
            },
            {"key": "cmap", "label": "纹理渲染伪彩色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "inferno", "options": ["inferno", "viridis", "plasma", "YlOrRd", "gray", "RdYlGn"]},
            {"key": "output_name", "label": "输出纹理栅格名称", "type": "text", "default": "GLCM_Texture"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# GLCM 灰度共生矩阵纹理特征提取 (Haralick 1973)
# =============================================================================
import math
import numpy as np
import pandas as pd

arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
win = int(PARAMS.get("window_size") or 16)
levels = int(PARAMS.get("levels") or 16)
dist_px = max(1, int(PARAMS.get("distance") or 1))
theta = math.radians(float(PARAMS.get("angle") or 0.0))
metric = str(PARAMS.get("metric") or "contrast").lower()
valid = np.isfinite(arr)
vals = arr[valid]
if vals.size < win * win:
    raise ValueError(f"有效像元数 ({vals.size}) 小于一个窗口 ({win}×{win})，请改用更小窗口或更大影像。")

# 2%-98% 分位截断后线性量化到 [0, levels-1]
lo, hi = float(np.percentile(vals, 2)), float(np.percentile(vals, 98))
if hi <= lo:
    hi = lo + 1e-9
q = np.rint(np.clip((np.where(valid, arr, lo) - lo) / (hi - lo), 0.0, 1.0) * (levels - 1)).astype(np.int16)
q = np.where(valid, q, -1)

# 偏移量（图像坐标系 x 向右、y 向上逆时针角度）
dx = int(round(dist_px * math.cos(theta)))
dy = int(round(-dist_px * math.sin(theta)))
if max(abs(dx),abs(dy))>=win:
    raise ValueError("像元间距过大，请选择更大的纹理窗口。")

def _glcm_metrics(block):
    a = block
    # shifted pair arrays
    y0a, y1a = max(0, -dy), block.shape[0] - max(0, dy)
    x0a, x1a = max(0, -dx), block.shape[1] - max(0, dx)
    y0b, y1b = max(0, dy), block.shape[0] - max(0, -dy)
    x0b, x1b = max(0, dx), block.shape[1] - max(0, -dx)
    p1 = a[y0a:y1a, x0a:x1a]
    p2 = a[y0b:y1b, x0b:x1b]
    m = (p1 >= 0) & (p2 >= 0)
    if int(m.sum()) < max(8, levels):
        return None
    i1 = p1[m].astype(np.int64)
    i2 = p2[m].astype(np.int64)
    # symmetric GLCM: count both (i,j) and (j,i)
    idx = np.concatenate([i1 * levels + i2, i2 * levels + i1])
    glcm = np.bincount(idx, minlength=levels * levels).reshape(levels, levels).astype(np.float64)
    s = glcm.sum()
    if s <= 0:
        return None
    P = glcm / s
    ii, jj = np.meshgrid(np.arange(levels), np.arange(levels), indexing="ij")
    diff = ii - jj
    contrast = float(np.sum(P * diff ** 2))
    dissimilarity = float(np.sum(P * np.abs(diff)))
    homogeneity = float(np.sum(P / (1.0 + diff ** 2)))
    asm = float(np.sum(P ** 2))
    energy = math.sqrt(asm)
    nz = P > 0
    entropy = float(-np.sum(P[nz] * np.log2(P[nz])))
    mu_i = float(np.sum(ii * P))
    mu_j = float(np.sum(jj * P))
    var_i = float(np.sum(P * (ii - mu_i) ** 2))
    var_j = float(np.sum(P * (jj - mu_j) ** 2))
    correlation = float(np.sum(P * (ii - mu_i) * (jj - mu_j)) / max(1e-12, math.sqrt(var_i * var_j)))
    return {
        "contrast": contrast, "dissimilarity": dissimilarity, "homogeneity": homogeneity,
        "energy": energy, "asm": asm, "entropy": entropy, "correlation": correlation,
    }

out_map = np.full((h, w), np.nan, dtype=np.float64)
blocks_used = 0
all_metrics = []
for by in range(0, h, win):
    for bx in range(0, w, win):
        block = q[by:by + win, bx:bx + win]
        if block.shape != (win, win) or int((block >= 0).sum()) < 0.5 * win * win:
            continue
        mvals = _glcm_metrics(block)
        if mvals is None:
            continue
        out_map[by:by + win, bx:bx + win] = mvals[metric]
        all_metrics.append(mvals)
        blocks_used += 1
if blocks_used == 0:
    raise ValueError("没有满足有效像元占比条件的 GLCM 窗口，请检查 NoData 或调小窗口。")

out_map[~valid] = np.nan
out_name = str(PARAMS.get("output_name") or "GLCM_Texture")
studio.add_raster(out_map, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "inferno"), opacity=0.84)

df = pd.DataFrame(all_metrics)
stat_rows = []
for k_m in ["contrast", "dissimilarity", "homogeneity", "energy", "entropy", "correlation"]:
    if k_m in df.columns:
        s = df[k_m]
        stat_rows.append({
            "Metric": k_m, "Mean": round(float(s.mean()), 4), "Std": round(float(s.std()), 4),
            "Min": round(float(s.min()), 4), "P90": round(float(s.quantile(0.9)), 4), "Max": round(float(s.max()), 4),
        })

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 3.9))
im = ax1.imshow(out_map, cmap=str(PARAMS.get("cmap") or "inferno"))
ax1.set_title(f"GLCM {metric} (win={win}, L={levels}, d={dist_px})", fontsize=10, fontweight="bold")
ax1.axis("off")
fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.03)
vals_out = out_map[np.isfinite(out_map)]
ax2.hist(vals_out, bins=36, color="#7C3AED", edgecolor="#FFFFFF", alpha=0.86)
ax2.set_xlabel(f"{metric} value"); ax2.set_ylabel("Block Count" if lang == "en" else "窗口数量")
ax2.set_title(f"{metric} Distribution (blocks={blocks_used})", fontsize=10, fontweight="bold")
ax2.grid(True, linestyle="--", alpha=0.5)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "rs_glcm_texture",
    "toolName": "GLCM 纹理分析",
    "title": f"GLCM Haralick 纹理 · {metric} · {win}×{win}",
    "metrics": [
        {"label": "纹理指标", "value": metric, "tone": "accent"},
        {"label": "均值 ± 标准差", "value": f"{np.nanmean(out_map):.4f} ± {np.nanstd(out_map):.4f}", "tone": "good"},
        {"label": "窗口尺寸 / 灰度级", "value": f"{win}×{win} / {levels}"},
        {"label": "步距 / 方向角", "value": f"d={dist_px}px, {PARAMS.get('angle')}°"},
        {"label": "有效窗口数", "value": blocks_used, "tone": "info"},
    ],
    "figures": [{"title": f"GLCM {metric} 纹理栅格与分布", "dataUrl": fig_url}],
    "table": {"columns": ["Metric", "Mean", "Std", "Min", "P90", "Max"], "rows": stat_rows},
    "mapLayer": out_name,
})
print(f"[GLCM 完成] 指标={metric} | 窗口={win} | 级数={levels} | d={dist_px}, θ={PARAMS.get('angle')}° | 有效窗口={blocks_used} | 输出={out_name}")
''',
    },

    # R6. Raster random sampling & value extraction (ArcGIS Pro Sample / Create Random Points style)
    {
        "id": "rs_random_sample",
        "category": "rs",
        "subcategory": "采样与精度验证",
        "name": "创建栅格采样点与像元值提取 (简单随机 / 系统 / 分层 / 分类分层)",
        "nameEn": "Create Random Points from Raster & Sample Values (Simple, Systematic, Stratified)",
        "desc": "复刻 ArcGIS Pro Sample / Create Random Points 与 QGIS 栅格随机点设计：在栅格有效像元或全图范围生成采样点，支持简单随机、系统格网、按像元值分位数分层、按分类图分层（比例/等量分配）、最小像元间距、像元内随机抖动与随机种子复现；自动提取主栅格与附加栅格像元值，给出样本均值、有限总体校正标准误、95% 置信区间、分层估计均值及分层统计表。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层 (主采样栅格)", "type": "raster_layer", "required": True},
            {"key": "band", "label": "主栅格采样波段号", "type": "number", "default": 1, "min": 1, "max": 32, "step": 1},
            {
                "key": "sampling_domain",
                "label": "采样域 (Sampling Domain)",
                "type": "select",
                "group": "采样设计",
                "default": "valid_pixels",
                "options": [
                    {"value": "valid_pixels", "label": "仅在有效像元内采样 (排除 NoData)"},
                    {"value": "full_extent", "label": "全图范围采样 (包含 NoData 像元)"},
                ],
            },
            {
                "key": "strategy",
                "label": "采样策略 (Sampling Strategy)",
                "type": "select",
                "group": "采样设计",
                "default": "simple_random",
                "options": [
                    {"value": "simple_random", "label": "简单随机采样 (Simple Random)"},
                    {"value": "systematic_grid", "label": "系统格网采样 (Systematic Grid)"},
                    {"value": "stratified_value", "label": "按像元值分位数分层采样 (Stratified by Value)"},
                    {"value": "stratified_map", "label": "按分类栅格分层采样 (Stratified by Class Map)"},
                ],
            },
            {"key": "n_samples", "label": "目标样本点总数 (N)", "type": "number", "group": "采样设计", "default": 200, "min": 1, "max": 200000, "step": 25},
            {"key": "allocation_mode", "label": "分层样本分配 (Allocation)", "type": "select", "group": "分层设置", "default": "proportional", "options": [{"value": "proportional", "label": "按分层像元规模比例分配"}, {"value": "equal", "label": "各层等量分配"}]},
            {"key": "n_strata", "label": "值分层数量 (分位数分层生效)", "type": "number", "group": "分层设置", "default": 5, "min": 2, "max": 12, "step": 1},
            {"key": "class_raster", "label": "分类栅格图层 (strategy=stratified_map 生效)", "type": "raster_layer", "group": "分层设置"},
            {"key": "class_band", "label": "分类栅格波段号", "type": "number", "group": "分层设置", "advanced": True, "default": 1, "min": 1, "max": 32, "step": 1},
            {"key": "min_distance_px", "label": "最小点间距 (像元，0=不限制)", "type": "number", "group": "采样约束与输出", "default": 0.0, "min": 0.0, "max": 100.0, "step": 1.0},
            {"key": "jitter_within_pixel", "label": "像元内随机抖动位置 (QGIS 风格)", "type": "boolean", "group": "采样约束与输出", "advanced": True, "default": False},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "采样约束与输出", "advanced": True, "default": 42, "min": 0, "step": 1},
            {"key": "extra_rasters", "label": "附加提取栅格图层名 (逗号分隔，可留空)", "type": "text", "group": "采样约束与输出", "advanced": True, "default": ""},
            {"key": "output_name", "label": "输出采样点图层名称", "type": "text", "default": "Raster_Samples"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 创建栅格采样点与像元值提取 (Simple / Systematic / Stratified Value / Stratified Class Map)
# =============================================================================
import math
import numpy as np
import pandas as pd
import geopandas as gpd
from scipy.ndimage import zoom as _zoom

arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
flat = arr.ravel().astype(np.float64)
finite_mask = np.isfinite(flat)
domain_mask = finite_mask.copy() if str(PARAMS.get("sampling_domain") or "valid_pixels").lower() == "valid_pixels" else np.ones(h * w, dtype=bool)
domain_idx = np.flatnonzero(domain_mask)
if domain_idx.size == 0:
    raise ValueError("采样域内没有可用像元。")
strategy = str(PARAMS.get("strategy") or "simple_random").lower()
n_req = max(1, min(int(PARAMS.get("n_samples") or 200), int(domain_idx.size)))
alloc_mode = str(PARAMS.get("allocation_mode") or "proportional").lower()
min_d = max(0.0, float(PARAMS.get("min_distance_px") or 0.0))
jitter = bool(PARAMS.get("jitter_within_pixel", False))
seed = int(PARAMS.get("random_seed") or 42)
rng = np.random.default_rng(seed)

# 1) 分层编码 (stratum_code 数组, 0..K-1), 并生成标签映射
stratum_code = np.zeros(h * w, dtype=np.int32)
stratum_labels = {0: "ALL"}
n_strata_eff = 1
if strategy == "stratified_value":
    vals_fin = flat[finite_mask]
    n_s = max(2, min(12, int(PARAMS.get("n_strata") or 5)))
    qs = np.unique(np.percentile(vals_fin, np.linspace(0, 100, n_s + 1)[1:-1]))
    code = np.digitize(flat, qs)
    code = np.where(finite_mask, code, code.max() + 1 if code.size else 0)
    # 将有限值与 NoData 分层统一重编号
    uniq_codes = sorted(set(code[domain_mask].tolist()))
    remap = {c: i for i, c in enumerate(uniq_codes)}
    stratum_code = np.vectorize(lambda x: remap.get(int(x), 0))(code).astype(np.int32)
    stratum_labels = {}
    for c, i in remap.items():
        if c == (code[finite_mask].max() + 1 if finite_mask.any() else -1):
            stratum_labels[i] = "NoData"
        else:
            lo = qs[c - 1] if c > 0 and c - 1 < len(qs) else float(np.nanmin(vals_fin))
            hi = qs[c] if c < len(qs) else float(np.nanmax(vals_fin))
            stratum_labels[i] = f"S{i + 1}: [{lo:.4g}, {hi:.4g}]"
    n_strata_eff = len(uniq_codes)
elif strategy == "stratified_map":
    cls_name = str(PARAMS.get("class_raster") or "").strip()
    if cls_name:
        cls_arr, _cb, _cm = studio.get_raster_array(cls_name, band=int(PARAMS.get("class_band") or 1))
        from raster_grid import align
        cls_arr = align(cls_arr,_cb,bounds,"nearest")
    else:
        cls_arr = flat.reshape(h, w).copy()
    cls_flat = cls_arr.ravel()
    uniq = sorted(set(cls_flat[domain_mask].tolist()), key=lambda v: (str(type(v)), v))
    uniq = sorted(set(np.nan_to_num(cls_flat[domain_mask], nan=-999999).tolist()))
    remap = {c: i for i, c in enumerate(uniq)}
    stratum_code = np.array([remap.get(np.nan_to_num(v, nan=-999999), 0) for v in cls_flat], dtype=np.int32)
    stratum_labels = {i: (f"{int(c) if float(c).is_integer() else round(float(c), 4)}" if c != -999999 else "NoData") for c, i in remap.items()}
    n_strata_eff = len(uniq)
    if not cls_name:
        strategy = "stratified_value" if False else strategy

# 2) 采样核心：最小间距 + 随机/格网
accepted_rc = []
def _try_accept(r, c):
    if min_d <= 0 or not accepted_rc:
        accepted_rc.append((float(r), float(c)))
        return True
    ar = np.asarray(accepted_rc)
    if np.min((ar[:, 0] - r) ** 2 + (ar[:, 1] - c) ** 2) < min_d ** 2:
        return False
    accepted_rc.append((float(r), float(c)))
    return True

def _pick_from_pool(pool, k):
    pool = np.asarray(pool, dtype=np.int64)
    out = []
    if k <= 0 or pool.size == 0:
        return out
    if min_d <= 0 and not accepted_rc:
        take = min(int(k), pool.size)
        pick = rng.choice(pool, size=take, replace=False)
        rows = pick // w; cols = pick % w
        accepted_rc.extend([(float(r), float(c)) for r, c in zip(rows, cols)])
        return pick.tolist()
    attempts = 0
    max_attempts = max(2000, int(k) * 300)
    while len(out) < k and attempts < max_attempts and pool.size > 0:
        attempts += 1
        idx = int(pool[int(rng.integers(0, pool.size))])
        r, c = divmod(idx, w)
        if _try_accept(r, c):
            out.append(idx)
    return out

def _systematic_pick(pool, k):
    pool = np.asarray(pool, dtype=np.int64)
    if k <= 0 or pool.size == 0:
        return []
    rows = pool // w; cols = pool % w
    rmin, rmax = int(rows.min()), int(rows.max()) + 1
    cmin, cmax = int(cols.min()), int(cols.max()) + 1
    box_area = max(1, (rmax - rmin) * (cmax - cmin))
    spacing = max(1.0, math.sqrt(box_area / max(1, k)))
    mask_pool = np.zeros(h * w, dtype=bool); mask_pool[pool] = True
    chosen = []
    for _try in range(8):
        ox = rng.uniform(0, spacing); oy = rng.uniform(0, spacing)
        rs = np.arange(rmin + ox, rmax, spacing)
        cs = np.arange(cmin + oy, cmax, spacing)
        gr, gc = np.meshgrid(np.floor(rs).astype(int), np.floor(cs).astype(int), indexing="ij")
        gr = gr.ravel(); gc = gc.ravel()
        ok = (gr >= 0) & (gr < h) & (gc >= 0) & (gc < w)
        flat_grid = gr[ok] * w + gc[ok]
        cand = flat_grid[mask_pool[flat_grid]]
        if cand.size >= max(1, int(k * 0.8)):
            chosen = cand.tolist()
            break
        spacing = max(1.0, spacing * 0.82)
    if len(chosen) > k:
        pick = rng.choice(len(chosen), size=k, replace=False)
        chosen = [chosen[int(i)] for i in sorted(pick.tolist())]
    return chosen

# 3) 分层分配与采样
strata_info = []
if n_strata_eff <= 1 and strategy in ("simple_random", "systematic_grid"):
    stratum_code[domain_mask] = 0
    if strategy == "systematic_grid":
        picked = _systematic_pick(domain_idx, n_req)
    else:
        picked = _pick_from_pool(domain_idx, n_req)
    strata_info.append({"code": 0, "label": "ALL", "pop": int(domain_idx.size), "target": n_req, "achieved": len(picked)})
    stratum_assign = np.zeros(len(picked), dtype=int)
    sel_idx = np.asarray(picked, dtype=int)
else:
    # 分层：按层像元规模比例或等量分配
    pops = {}
    for c in range(n_strata_eff):
        pop_idx = domain_idx[stratum_code[domain_idx] == c]
        if pop_idx.size > 0:
            pops[c] = pop_idx
    if not pops:
        raise ValueError("分层后没有可用像元。")
    codes_sorted = sorted(pops.keys())
    if alloc_mode == "equal":
        weights = np.ones(len(codes_sorted))
    else:
        weights = np.array([pops[c].size for c in codes_sorted], dtype=float)
    raw = weights / max(1e-9, weights.sum()) * n_req
    alloc = np.floor(raw).astype(int)
    sizes = np.array([pops[c].size for c in codes_sorted], dtype=int)
    alloc = np.minimum(alloc, sizes)
    rem = n_req - int(alloc.sum())
    if rem > 0:
        order = np.argsort(-(raw - alloc))
        for j in order:
            j = int(j)
            if rem <= 0:
                break
            while alloc[j] < sizes[j] and rem > 0:
                alloc[j] += 1; rem -= 1
    sel_parts, stratum_assign_parts = [], []
    for c, n_h in zip(codes_sorted, alloc.tolist()):
        pool = pops[c]
        n_take = int(n_h)
        if strategy == "systematic_grid":
            pick = _systematic_pick(pool, n_take)
        else:
            pick = _pick_from_pool(pool, n_take)
        sel_parts.append(np.asarray(pick, dtype=int))
        stratum_assign_parts.append(np.full(len(pick), c, dtype=int))
        strata_info.append({"code": int(c), "label": stratum_labels.get(int(c), f"C{c}"), "pop": int(pool.size), "target": n_take, "achieved": len(pick)})
    sel_idx = np.concatenate(sel_parts) if sel_parts else np.array([], dtype=int)
    stratum_assign = np.concatenate(stratum_assign_parts) if stratum_assign_parts else np.array([], dtype=int)

if sel_idx.size == 0:
    raise ValueError("未能生成采样点，请检查最小间距/样本量参数。")

# 4) 坐标与属性
rows_idx = sel_idx // w
cols_idx = sel_idx % w
sample_vals = flat[sel_idx]
minx, miny, maxx, maxy = bounds
if jitter:
    ry = rows_idx + rng.random(sel_idx.size)
    cx = cols_idx + rng.random(sel_idx.size)
else:
    ry = rows_idx + 0.5
    cx = cols_idx + 0.5
from raster_grid import pixel_lonlat
lons,lats = pixel_lonlat(bounds,cx,ry)
strata_counts = {si["code"]: si["pop"] for si in strata_info}
weights_pix = np.array([strata_counts.get(int(sc), 0) for sc in stratum_assign], dtype=float)
n_ach = {si["code"]: si["achieved"] for si in strata_info}
weights_pix = np.array([wgt / max(1, n_ach.get(int(sc), 1)) for wgt, sc in zip(weights_pix, stratum_assign)], dtype=float)

data = {
    "sample_id": np.arange(1, sel_idx.size + 1),
    "row": rows_idx.astype(int),
    "col": cols_idx.astype(int),
    "value": np.round(sample_vals, 6),
    "stratum": [stratum_labels.get(int(c), f"C{c}") for c in stratum_assign],
    "weight_pixels": np.round(weights_pix, 4),
    "lon": np.round(lons, 6),
    "lat": np.round(lats, 6),
}
extra_names = [x.strip() for x in str(PARAMS.get("extra_rasters") or "").replace("，", ",").split(",") if x.strip()]
extra_info = []
for en in extra_names:
    try:
        earr, _eb, _em = studio.get_raster_array(en, band=1)
        from raster_grid import align
        earr = align(earr,_eb,bounds,"bilinear")
        ev = earr[rows_idx, cols_idx]
        col_nm = f"{en}_value"
        data[col_nm] = np.round(ev.astype(np.float64), 6)
        extra_info.append((en, col_nm))
    except Exception as exc:
        raise ValueError(f"读取附加栅格 {en} 失败：{exc}") from exc

sdf = gpd.GeoDataFrame(data, geometry=gpd.points_from_xy(lons, lats), crs="EPSG:4326")
out_name = str(PARAMS.get("output_name") or "Raster_Samples")
studio.add_layer(sdf, name=out_name, color="#F59E0B", color_by="value", cmap="Viridis", opacity=0.92)

# 5) 统计估计 (有限总体校正 + 分层估计)
pop_vals = flat[finite_mask & domain_mask] if (finite_mask & domain_mask).any() else flat[domain_mask]
pop_mean_est = float(np.nanmean(flat[domain_mask])) if finite_mask[domain_mask].any() else float("nan")
pop_mean_fin = float(np.nanmean(pop_vals)) if pop_vals.size else float("nan")
pop_std_fin = float(np.nanstd(pop_vals)) if pop_vals.size else float("nan")
s_mean = float(np.mean(sample_vals)); s_std = float(np.std(sample_vals, ddof=1)) if sel_idx.size > 1 else 0.0
D_size = int(domain_idx.size); n_eff = int(sel_idx.size)
fpc = max(0.0, 1.0 - n_eff / max(1, D_size))
if n_strata_eff > 1:
    est = 0.0; var_sum = 0.0; W_sum = 0.0
    for si in strata_info:
        sub = sample_vals[stratum_assign == si["code"]]
        if sub.size == 0 or si["pop"] <= 0:
            continue
        W_h = si["pop"] / D_size
        mean_h = float(np.mean(sub))
        var_h = float(np.var(sub, ddof=1)) if sub.size > 1 else 0.0
        fpc_h = max(0.0, 1.0 - sub.size / si["pop"])
        est += W_h * mean_h
        var_sum += (W_h ** 2) * fpc_h * var_h / max(1, sub.size)
        W_sum += W_h
    est_mean = float(est / W_sum) if W_sum > 0 else s_mean
    se_mean = float(math.sqrt(max(var_sum, 0.0)))
    estimator_note = "分层估计 (Stratified Estimator)"
else:
    est_mean = s_mean
    se_mean = float(s_std / math.sqrt(n_eff) * math.sqrt(fpc)) if n_eff > 1 else 0.0
    estimator_note = "简单随机估计 (SRS with FPC)"
ci95 = 1.96 * se_mean
rel_err = abs(ci95) / max(1e-12, abs(est_mean)) * 100.0 if abs(est_mean) > 1e-12 else float("nan")

# 6) 分层统计表
rows_tbl = []
for si in strata_info:
    sub = sample_vals[stratum_assign == si["code"]]
    rows_tbl.append({
        "分层": si["label"],
        "总体像元数": int(si["pop"]),
        "层权重(%)": round(si["pop"] / max(1, D_size) * 100.0, 2),
        "目标样本数": int(si["target"]),
        "实际样本数": int(si["achieved"]),
        "样本均值": round(float(np.mean(sub)), 5) if sub.size else None,
        "样本标准差": round(float(np.std(sub, ddof=1)), 5) if sub.size > 1 else None,
    })

# 7) 图：空间分布 + 样本/总体直方图 + 分层样本量
dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2, ax3) = plt.subplots(1, 3, figsize=(13.6, 3.9))
sc = ax1.scatter(lons, lats, c=sample_vals, s=15, cmap="viridis", edgecolors="#1E293B", linewidths=0.2)
ax1.set_xlabel("Longitude"); ax1.set_ylabel("Latitude")
ax1.set_title(f"Samples (N={n_eff}, {strategy})", fontsize=9.8, fontweight="bold")
fig.colorbar(sc, ax=ax1, fraction=0.046, pad=0.03, label="Pixel Value")
ax1.grid(True, linestyle="--", alpha=0.4)
if pop_vals.size:
    ax2.hist(pop_vals, bins=30, color="#CBD5E1", alpha=0.55, density=True, label="Population" if lang == "en" else "总体")
ax2.hist(sample_vals, bins=min(30, max(5, n_eff // 3)), color="#0EA5E9", alpha=0.75, density=True, label="Sample" if lang == "en" else "样本")
ax2.axvline(est_mean, color="#DC2626", lw=1.4, ls="--", label=f"Est={est_mean:.3f}")
ax2.set_xlabel("Pixel Value" if lang == "en" else "像元值"); ax2.set_ylabel("Density" if lang == "en" else "密度")
ax2.set_title(f"Sample vs Population (SE={se_mean:.4f})", fontsize=9.8, fontweight="bold")
ax2.legend(fontsize=7.5, frameon=False); ax2.grid(True, linestyle="--", alpha=0.4)
labels_b = [si["label"] for si in strata_info]
xpos = np.arange(len(labels_b))
ax3.bar(xpos - 0.2, [si["target"] for si in strata_info], width=0.4, color="#94A3B8", edgecolor="#1E293B", lw=0.5, label="Target" if lang == "en" else "目标")
ax3.bar(xpos + 0.2, [si["achieved"] for si in strata_info], width=0.4, color="#0EA5E9", edgecolor="#1E293B", lw=0.5, label="Achieved" if lang == "en" else "实际")
ax3.set_xticks(xpos)
ax3.set_xticklabels(labels_b, rotation=25 if len(labels_b) > 3 else 0, fontsize=7)
ax3.set_ylabel("Sample Count" if lang == "en" else "样本数")
ax3.set_title("Strata Allocation" if lang == "en" else "分层样本分配", fontsize=9.8, fontweight="bold")
ax3.legend(fontsize=7.5, frameon=False); ax3.grid(True, axis="y", linestyle="--", alpha=0.4)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

metrics = [
    {"label": "实际样本数", "value": n_eff, "tone": "accent"},
    {"label": "样本均值 ± 标准差", "value": f"{s_mean:.4f} ± {s_std:.4f}", "tone": "good"},
    {"label": "估计标准误 SE", "value": f"{se_mean:.5f}", "tone": "info"},
    {"label": "95% 置信区间", "value": f"{est_mean - ci95:.4f} – {est_mean + ci95:.4f}", "tone": "info"},
]
if n_strata_eff > 1:
    metrics.append({"label": "分层估计均值", "value": round(est_mean, 5), "tone": "good"})
studio.emit_analytics({
    "toolId": "rs_random_sample",
    "toolName": "创建栅格采样点与像元值提取 (原生工具箱复刻)",
    "title": f"栅格采样 · {strategy} · N={n_eff} · {estimator_note}",
    "metrics": metrics,
    "figures": [{"title": "采样点分布、值分布对比与分层样本量", "dataUrl": fig_url}],
    "table": {"columns": list(rows_tbl[0].keys()) if rows_tbl else [], "rows": rows_tbl},
    "mapLayer": out_name,
    "mapFields": [{"field": "value", "label": "采样像元值", "ramp": "Viridis"}, {"field": "stratum", "label": "分层"}],
})
print(f"[Raster Sampling 完成] 策略={strategy} | N={n_eff} | 样本均值={s_mean:.4f}±{s_std:.4f} | 估计均值={est_mean:.4f} | SE={se_mean:.5f} | 95%CI=±{ci95:.4f} | 输出={out_name}")
''',
    },

    # R7. Radiometric calibration / reflectance conversion
    {
        "id": "rs_radiometric_calibration",
        "category": "rs",
        "subcategory": "辐射定标与大气校正",
        "name": "辐射定标与 TOA 反射率转换 (Radiometric Calibration)",
        "nameEn": "Radiometric Calibration & TOA Reflectance",
        "desc": "对标 ENVI Radiometric Calibration：支持线性辐射定标 (L = gain·DN + offset)、Sentinel-2 L1C 反射率缩放 (×0.0001)、Landsat C2 L1 TOA 反射率 (0.0000275·DN − 0.2)、通用线性反射率缩放与太阳高度角余弦校正 (ρ / sin θ)，输出浮点物理量 GeoTIFF 及逐波段统计表与均值对比图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入原始 DN 栅格", "type": "raster_layer", "required": True},
            {
                "key": "mode",
                "label": "定标模式 (Calibration Mode)",
                "type": "select",
                "default": "toa_sentinel2",
                "options": [
                    {"value": "linear_radiance", "label": "线性辐射定标 L = gain·DN + offset (辐射亮度)"},
                    {"value": "toa_sentinel2", "label": "Sentinel-2 L1C TOA 反射率 = DN / 10000"},
                    {"value": "toa_landsat_c2", "label": "Landsat Collection 2 L1 TOA 反射率 = 0.0000275·DN − 0.2"},
                    {"value": "toa_generic", "label": "通用反射率 = DN × scale_factor (+offset) / sin(太阳高度角)"},
                ],
            },
            {"key": "band", "label": "处理波段号 (0=全部波段)", "type": "number", "default": 0, "min": 0, "max": 16, "step": 1},
            {"key": "gain", "label": "辐射定标增益 gain (linear_radiance)", "type": "number", "group": "定标系数", "advanced": True, "default": 1.0, "step": 0.001},
            {"key": "offset", "label": "定标偏移 offset (linear/generic)", "type": "number", "group": "定标系数", "advanced": True, "default": 0.0, "step": 0.001},
            {"key": "scale_factor", "label": "反射率缩放系数 (toa_generic)", "type": "number", "group": "定标系数", "advanced": True, "default": 0.0001, "step": 0.0001},
            {"key": "sun_elevation", "label": "太阳高度角 (°，仅 toa_generic 生效，90=不校正)", "type": "number", "group": "定标系数", "advanced": True, "default": 90, "min": 5, "max": 90, "step": 1},
            {"key": "cmap", "label": "单波段伪彩色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "viridis", "options": ["viridis", "RdYlGn", "YlOrRd", "Blues", "gray", "coolwarm"]},
            {"key": "output_name", "label": "输出定标栅格名称", "type": "text", "default": "TOA_Reflectance"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 辐射定标与 TOA 反射率转换 (Radiometric Calibration)
# =============================================================================
import math
import numpy as np
import pandas as pd

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None or stack.ndim != 3:
    raise ValueError("无法读取多波段栅格堆栈。")
nb, h, w = stack.shape
mode = str(PARAMS.get("mode") or "toa_sentinel2").lower()
gain = float(PARAMS.get("gain") or 1.0)
offset = float(PARAMS.get("offset") or 0.0)
scale = float(PARAMS.get("scale_factor") or 0.0001)
sun_el = max(5.0, min(90.0, float(PARAMS.get("sun_elevation") or 90.0)))

band_req = int(PARAMS.get("band") or 0)
sel_bands = list(range(1, nb + 1)) if band_req <= 0 else [max(1, min(nb, band_req))]

out_bands, stats_rows = [], []
if mode == "linear_radiance":
    unit, unit_cn = "Radiance (L = gain*DN + offset)", "辐射亮度"
elif mode == "toa_landsat_c2":
    unit, unit_cn = "TOA Reflectance (0.0000275*DN - 0.2)", "TOA 反射率"
elif mode == "toa_generic":
    unit, unit_cn = "TOA Reflectance (scale*DN+offset)/sin(sun)", "TOA 反射率"
else:
    unit, unit_cn = "TOA Reflectance (DN / 10000)", "TOA 反射率"

band_names = meta.get("bandNames") or [f"Band_{i + 1}" for i in range(nb)]
for bi in sel_bands:
    dn = stack[bi - 1].astype(np.float64)
    valid = np.isfinite(dn)
    if mode == "linear_radiance":
        res = dn * gain + offset
    elif mode == "toa_sentinel2":
        res = dn / 10000.0
    elif mode == "toa_landsat_c2":
        res = dn * 0.0000275 - 0.2
    else:
        res = dn * scale + offset
        if sun_el < 90.0:
            res = res / math.sin(math.radians(sun_el))
    res = np.where(valid, res, np.nan)
    out_bands.append(res)
    v = res[valid]
    if v.size:
        stats_rows.append({
            "Band": bi, "Band_Name": str(band_names[bi - 1]) if bi - 1 < len(band_names) else f"Band_{bi}",
            "Valid_Pixels": int(v.size), "Min": round(float(v.min()), 5), "Mean": round(float(v.mean()), 5),
            "Std": round(float(v.std()), 5), "Max": round(float(v.max()), 5),
        })
    else:
        stats_rows.append({"Band": bi, "Band_Name": f"Band_{bi}", "Valid_Pixels": 0, "Min": None, "Mean": None, "Std": None, "Max": None})

out_name = str(PARAMS.get("output_name") or "Calibrated_Raster")
if len(out_bands) == 1:
    studio.add_raster(out_bands[0], bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "viridis"), opacity=0.84)
else:
    rgb_sel = [3, 2, 1] if len(out_bands) >= 3 else list(range(1, len(out_bands) + 1)) + [1]
    studio.add_raster(np.stack(out_bands, axis=0), bounds=bounds, name=out_name, rgb_bands=rgb_sel[:3], stretch="p2_98", opacity=0.86)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(7.0, 3.8))
labels = [r["Band_Name"] for r in stats_rows]
means = [r["Mean"] if r["Mean"] is not None else 0.0 for r in stats_rows]
stds = [r["Std"] if r["Std"] is not None else 0.0 for r in stats_rows]
ax.bar(labels, means, yerr=stds, color="#0EA5E9", edgecolor="#1E293B", capsize=3, lw=0.55)
ax.set_ylabel(f"{unit_cn} Mean ± Std" if lang == "zh" else f"{unit} Mean ± Std")
ax.set_title("Calibrated Band Statistics" if lang == "en" else f"辐射定标后逐波段统计 ({mode})", fontsize=10.5, fontweight="bold")
ax.tick_params(axis="x", rotation=25)
ax.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

means_valid = [r["Mean"] for r in stats_rows if r["Mean"] is not None]
studio.emit_analytics({
    "toolId": "rs_radiometric_calibration",
    "toolName": "辐射定标与 TOA 反射率转换",
    "title": f"辐射定标 · {mode} · {len(sel_bands)} 波段",
    "metrics": [
        {"label": "定标模式", "value": mode, "tone": "accent"},
        {"label": "输出物理单位", "value": unit_cn, "tone": "good"},
        {"label": "处理波段数", "value": len(sel_bands)},
        {"label": "波段均值范围", "value": f"{min(means_valid):.4f} – {max(means_valid):.4f}" if means_valid else "—"},
    ],
    "figures": [{"title": "定标后各波段均值 ± 标准差", "dataUrl": fig_url}],
    "table": {"columns": ["Band", "Band_Name", "Valid_Pixels", "Min", "Mean", "Std", "Max"], "rows": stats_rows},
    "mapLayer": out_name,
})
print(f"[Radiometric Calibration 完成] 模式={mode} | 单位={unit} | 波段={len(sel_bands)} | 输出={out_name}")
''',
    },

    # R8. Clip raster to bounding box
    {
        "id": "rs_clip_bbox",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "栅格范围矩形裁剪 (Clip by Extent / Bounding Box)",
        "nameEn": "Clip Raster by Bounding Box",
        "desc": "对标 ArcGIS Pro Clip Raster (矩形范围) / GDAL Translate -projwin：按参考图层范围或手填经纬度外包框 (WGS84) 裁剪栅格，支持像元外扩缓冲、多波段/单波段输出、自动坐标转换与 NoData 保持，输出带地理坐标裁剪结果。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层", "type": "raster_layer", "required": True},
            {"key": "extent_layer", "label": "可选：裁剪范围参考图层 (矢量/栅格，取总范围)", "type": "layer", "advanced": False},
            {"key": "west", "label": "西边界经度 West (EPSG:4326，参考图层留空时生效)", "type": "number", "group": "手工范围 (WGS84)", "default": 0, "step": 0.01},
            {"key": "south", "label": "南边界纬度 South", "type": "number", "group": "手工范围 (WGS84)", "default": 0, "step": 0.01},
            {"key": "east", "label": "东边界经度 East", "type": "number", "group": "手工范围 (WGS84)", "default": 0, "step": 0.01},
            {"key": "north", "label": "北边界纬度 North", "type": "number", "group": "手工范围 (WGS84)", "default": 0, "step": 0.01},
            {"key": "pad_pixels", "label": "范围外扩像元数 (Padding)", "type": "number", "group": "裁剪参数", "advanced": True, "default": 0, "min": 0, "max": 50, "step": 1},
            {"key": "band", "label": "输出波段号 (0=全部波段)", "type": "number", "group": "裁剪参数", "advanced": True, "default": 0, "min": 0, "max": 16, "step": 1},
            {"key": "cmap", "label": "单波段渲染伪彩色带", "type": "select", "group": "裁剪参数", "advanced": True, "default": "RdYlGn", "options": ["RdYlGn", "viridis", "YlOrRd", "Blues", "gray"]},
            {"key": "output_name", "label": "输出裁剪栅格名称", "type": "text", "default": "Raster_Clipped"},
        ],
        "defaultCode": '''# =============================================================================
# 栅格矩形范围裁剪 (rasterio.windows.from_bounds)
# =============================================================================
import numpy as np
import rasterio
from rasterio.windows import from_bounds as win_from_bounds
from rasterio.windows import Window
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds
from results_vault import create_item_dir

arr0, bounds4326, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None:
    stack = arr0[np.newaxis, :, :]
nb_full, h, w = stack.shape
src_crs = bounds4326.crs
src_tf = bounds4326.transform
ext_layer = str(PARAMS.get("extent_layer") or "").strip()
if ext_layer:
    extent_src = f"参考图层 {ext_layer}"
    refname=studio._layer_id_to_name.get(ext_layer,ext_layer)
    if refname in studio._layer_rasters:
        _,rb,_ = studio.get_raster_array(refname)
        extent = rasterio.transform.array_bounds(*rb.shape,rb.transform)
        native = transform_bounds(rb.crs,src_crs,*extent) if rb.crs!=src_crs else extent
    else:
        native = studio.get_layer(refname).to_crs(src_crs).total_bounds
else:
    extent_src = "手工输入范围"
    west,south,east,north = [float(PARAMS[k]) for k in ("west","south","east","north")]
    if not (-180<=west<east<=180 and -90<=south<north<=90):
        raise ValueError("请填写有效的经纬度裁剪范围，或选择参考图层。")
    native = transform_bounds(4326,src_crs,west,south,east,north)
pad = int(PARAMS.get("pad_pixels",0))
band_req = int(PARAMS.get("band",0))
out_name = str(PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_Clipped")
west,south,east,north=transform_bounds(src_crs,4326,*native)
win = win_from_bounds(*native,transform=src_tf)
col_off = max(0,int(np.floor(round(win.col_off,8)))-pad)
row_off = max(0,int(np.floor(round(win.row_off,8)))-pad)
col_end = min(w,int(np.ceil(round(win.col_off+win.width,8)))+pad)
row_end = min(h,int(np.ceil(round(win.row_off+win.height,8)))+pad)
if col_end<=col_off or row_end<=row_off:
    raise ValueError("裁剪范围与栅格影像没有空间重叠，请检查范围或参考图层。")
sel_bands = list(range(1,nb_full+1)) if band_req==0 else [band_req]
data = stack[[b-1 for b in sel_bands],row_off:row_end,col_off:col_end].astype(np.float32)
oh,ow=data.shape[1:]
out_tf = rasterio.windows.transform(Window(col_off,row_off,ow,oh),src_tf)
out_bounds_4326 = transform_bounds(src_crs,4326,*rasterio.transform.array_bounds(oh,ow,out_tf))

item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_clip")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=oh, width=ow, count=int(data.shape[0]), dtype="float32",
    crs=src_crs, transform=out_tf, nodata=-9999.0, compress="lzw",
) as dst:
    dst.write(np.where(np.isfinite(data), data, -9999.0).astype(np.float32))

if len(sel_bands) >= 3 and band_req <= 0:
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=[3, 2, 1], stretch="p2_98", opacity=0.86)
else:
    studio.add_raster(str(out_tif), name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlGn"), opacity=0.86)

valid_n = int(np.isfinite(data).sum())
rows = [
    {"参数": "范围来源", "值": extent_src},
    {"参数": "裁剪范围 (WGS84)", "值": f"W={west:.6f}, S={south:.6f}, E={east:.6f}, N={north:.6f}"},
    {"参数": "输出尺寸 (W×H)", "值": f"{ow} × {oh}"},
    {"参数": "输出波段数", "值": len(sel_bands)},
    {"参数": "像元外扩 (Padding)", "值": f"{pad} px"},
    {"参数": "有效像元数", "值": f"{valid_n:,}"},
    {"参数": "输出范围 (WGS84)", "值": ", ".join(f"{v:.6f}" for v in out_bounds_4326)},
]
studio.emit_analytics({
    "toolId": "rs_clip_bbox",
    "toolName": "栅格范围矩形裁剪",
    "title": f"栅格裁剪 · {out_name} · {ow}×{oh}",
    "metrics": [
        {"label": "输出尺寸", "value": f"{ow} × {oh}", "tone": "accent"},
        {"label": "输出波段数", "value": len(sel_bands), "tone": "info"},
        {"label": "有效像元数", "value": f"{valid_n:,}", "tone": "good"},
        {"label": "范围来源", "value": extent_src, "tone": "info"},
    ],
    "table": {"columns": ["参数", "值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Clip BBox 完成] 范围={extent_src} | 尺寸={ow}×{oh} | 波段={len(sel_bands)} | 输出={out_name}")
''',
    },
]
