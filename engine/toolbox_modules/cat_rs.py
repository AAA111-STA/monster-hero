"""Category 2: 遥感图像处理与解译 (12 Research-Grade Native ENVI / SNAP / QGIS Tools)."""

from __future__ import annotations
from typing import Any
from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

RS_TOOLS: list[dict[str, Any]] = [
    # 15. Multi-band RGB Composite
    {
        "id": "rs_band_composite",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "多波段真/假彩色合成 (RGB Composite)",
        "nameEn": "Multi-Band RGB Composite & Stretch",
        "desc": "对标 ENVI / QGIS 多波段渲染：支持自定义 R/G/B 波段索引、2%线性/标准差/最小最大拉伸、Gamma 校正及不透明度设置。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "r_band", "label": "红通道波段号 (Red Band)", "type": "number", "default": 4, "min": 1, "max": 16, "step": 1},
            {"key": "g_band", "label": "绿通道波段号 (Green Band)", "type": "number", "default": 3, "min": 1, "max": 16, "step": 1},
            {"key": "b_band", "label": "蓝通道波段号 (Blue Band)", "type": "number", "default": 2, "min": 1, "max": 16, "step": 1},
            {
                "key": "stretch",
                "label": "辐射拉伸增强方式 (Stretch)",
                "type": "select",
                "default": "p2_98",
                "options": [
                    {"value": "p2_98", "label": "2%–98% 百分比截断线性拉伸 (ENVI 默认)"},
                    {"value": "p1_99", "label": "1%–99% 百分比线性拉伸"},
                    {"value": "std2", "label": "±2σ 标准差拉伸"},
                    {"value": "minmax", "label": "全动态 Min–Max 线性拉伸"},
                ],
            },
            {"key": "gamma", "label": "Gamma 亮度校正系数", "type": "number", "group": "辐射增强参数", "advanced": True, "default": 1.0, "min": 0.3, "max": 3.0, "step": 0.1},
            {"key": "opacity", "label": "图层不透明度 (0–1)", "type": "number", "group": "辐射增强参数", "advanced": True, "default": 0.92, "min": 0.1, "max": 1.0, "step": 0.05},
            {"key": "output_name", "label": "输出合成影像名称", "type": "text", "default": "RGB_Composite"},
        ],
        "defaultCode": '''# =============================================================================
# 多波段真/假彩色合成与辐射拉伸 (ENVI / QGIS Standard)
# =============================================================================
import numpy as np

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3 or stack.shape[0] < 3:
    raise ValueError("该栅格不足 3 个波段，无法进行 RGB 彩色合成。")

nb = stack.shape[0]
rb,gb,bb = [int(PARAMS[k]) for k in ("r_band","g_band","b_band")]
if max(rb,gb,bb)>nb or min(rb,gb,bb)<1:
    raise ValueError(f"影像只有 {nb} 个波段，请重新选择 RGB 通道。")
gamma = max(0.3, min(3.0, float(PARAMS.get("gamma") or 1.0)))
stretch_mode = str(PARAMS.get("stretch") or "p2_98")
rgb_arr = np.stack([stack[rb - 1], stack[gb - 1], stack[bb - 1]], axis=0).astype(np.float32)

# Gamma 校正：先按所选拉伸方式归一化到 [0,1]，再施加幂律 γ 变换，最后以 minmax 渲染避免二次拉伸
render_stretch = stretch_mode
if abs(gamma - 1.0) > 1e-3:
    out_ch = []
    for i in range(3):
        ch = rgb_arr[i]
        m = np.isfinite(ch)
        v = ch[m]
        if v.size == 0:
            out_ch.append(ch)
            continue
        if stretch_mode == "minmax":
            lo, hi = float(v.min()), float(v.max())
        elif stretch_mode == "std2":
            lo, hi = float(v.mean() - 2.0 * v.std()), float(v.mean() + 2.0 * v.std())
        elif stretch_mode == "p1_99":
            lo, hi = np.percentile(v, [1, 99])
        else:
            lo, hi = np.percentile(v, [2, 98])
        norm = np.clip((ch - lo) / max(1e-9, hi - lo), 0.0, 1.0)
        out_ch.append(np.where(m, np.power(norm, 1.0 / gamma), np.nan))
    rgb_arr = np.stack(out_ch, axis=0)
    render_stretch = "minmax"

out_name = PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_RGB_{rb}{gb}{bb}"
studio.add_raster(
    rgb_arr, bounds=bounds, name=out_name,
    rgb_bands=[1, 2, 3],
    stretch=render_stretch,
    opacity=float(PARAMS.get("opacity") or 0.92),
)
print(f"[RGB 合成完成] 波段组合 R={rb}, G={gb}, B={bb} | 拉伸={render_stretch} | Gamma={gamma}")
''',
    },

    # 16. Extract by Mask (ArcGIS Pro Extract by Mask / rasterio.mask)
    {
        "id": "rs_extract_mask",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "按矢量掩膜裁剪栅格 (Extract by Mask)",
        "nameEn": "Extract Raster by Vector Mask",
        "desc": "对标 ArcGIS Pro Extract by Mask / GDAL Warp Cutline：支持精确裁剪范围、反向掩膜 (Invert)、All-Touched 边界像元策略与自定义 NoData。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层 (Input Raster)", "type": "raster_layer", "required": True},
            {"key": "mask_layer", "label": "掩膜矢量面图层 (Mask Polygon)", "type": "vector_layer", "required": True},
            {"key": "band", "label": "提取波段号 (0=保留全部波段)", "type": "number", "default": 1, "min": 0, "max": 16, "step": 1},
            {"key": "crop", "label": "收缩输出范围至掩膜外包框 (Crop Extent)", "type": "boolean", "default": True},
            {"key": "all_touched", "label": "包含边界接触像元 (All Touched)", "type": "boolean", "group": "掩膜控制参数", "advanced": True, "default": False},
            {"key": "invert_mask", "label": "反向裁剪 — 挖除掩膜内部 (Invert)", "type": "boolean", "group": "掩膜控制参数", "advanced": True, "default": False},
            {"key": "cmap", "label": "单波段色带", "type": "select", "group": "掩膜控制参数", "advanced": True, "default": "RdYlGn", "options": ["RdYlGn", "viridis", "YlOrRd", "terrain", "Blues"]},
            {"key": "output_name", "label": "输出裁剪栅格名称", "type": "text", "default": "Raster_Masked"},
        ],
        "defaultCode": '''# =============================================================================
# 按矢量掩膜精确裁剪栅格 (rasterio.mask / Extract by Mask)
# =============================================================================
import numpy as np
import rasterio
from rasterio.features import geometry_mask, geometry_window
from rasterio.warp import transform_bounds
from rasterio.windows import transform as window_transform
from raster_grid import GridBounds
from types import SimpleNamespace

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"])
shapes = studio.get_layer(PARAMS["mask_layer"]).to_crs(bounds.crs).geometry
geoms = [g for g in shapes if g is not None and not g.is_empty]
if not geoms or any(g.geom_type not in ("Polygon","MultiPolygon") for g in geoms):
    raise ValueError("请选择具有有效多边形的掩膜图层。")
crop_flag = PARAMS["crop"]
all_touched = PARAMS["all_touched"]
invert = PARAMS["invert_mask"]
if crop_flag and invert:
    raise ValueError("反向裁剪时请取消收缩输出范围。")
band_req = int(PARAMS["band"])
data = meta["stack"]
if band_req>len(data):
    raise ValueError(f"影像只有 {len(data)} 个波段。")
if band_req:
    data = data[band_req-1]
tf = bounds.transform
if crop_flag:
    h,w = bounds.shape
    win = geometry_window(SimpleNamespace(width=w,height=h,transform=tf),geoms)
    rows,cols = win.toslices()
    data = data[...,rows,cols]
    tf = window_transform(win,tf)
h,w = data.shape[-2:]
xy = [tf*(i,j) for i in (0,w) for j in (0,h)]
xs,ys = zip(*xy)
bb = transform_bounds(bounds.crs,4326,min(xs),min(ys),max(xs),max(ys))
out_b4326 = GridBounds(bb,tf,bounds.crs,(h,w))
inside = geometry_mask(geoms, (h,w), tf, all_touched=all_touched, invert=True)
data_out = np.where(~inside if invert else inside,data,np.nan)
if not np.isfinite(data_out).any():
    raise ValueError("掩膜范围内没有有效像元。")
out_name = PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_Masked"
is_multi = data_out.ndim == 3 and len(data_out)>=3
if is_multi:
    studio.add_raster(data_out, bounds=out_b4326, name=out_name, rgb_bands=[1, 2, 3], stretch="p2_98", opacity=0.85)
else:
    studio.add_raster(data_out, bounds=out_b4326, name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlGn"), opacity=0.85)
valid_px = int(np.isfinite(data_out).sum())
print(f"[Extract by Mask 完成] 有效像元={valid_px:,} | 输出={'多波段' if is_multi else '单波段'} | crop={crop_flag} | all_touched={all_touched} | invert={invert}")
''',
    },

    # 17. Raster Resample (GDAL / ArcGIS Pro Resample)
    {
        "id": "rs_resample",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "栅格重采样与尺度聚合 (Resample)",
        "nameEn": "Raster Resampling & Spatial Scaling",
        "desc": "对标 ArcGIS Pro Resample / GDAL Warp：支持最近邻、双线性、三次卷积、均值聚合、众数与 Lanczos 6 种科研重采样核，精确处理 NoData。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "目标波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "size_mode", "label": "输出尺寸确定方式 (Size Mode)", "type": "select", "group": "尺寸与缩放", "default": "scale_factor", "options": [{"value": "scale_factor", "label": "按缩放倍率 scale_factor"}, {"value": "target_pixels", "label": "按目标长边像元数 target_pixels"}]},
            {"key": "scale_factor", "label": "空间缩放倍率 (0.5=降采样一半, 2=升采样两倍)", "type": "number", "group": "尺寸与缩放", "default": 0.5, "min": 0.05, "max": 8.0, "step": 0.05},
            {"key": "target_pixels", "label": "目标长边像元数 (size_mode=target_pixels)", "type": "number", "group": "尺寸与缩放", "advanced": True, "default": 512, "min": 16, "max": 8192, "step": 16},
            {
                "key": "method",
                "label": "重采样核函数 (Resampling Technique)",
                "type": "select",
                "default": "bilinear",
                "options": [
                    {"value": "nearest", "label": "最近邻 (NEAREST — 分类栅格专用)"},
                    {"value": "bilinear", "label": "双线性内插 (BILINEAR — 连续表面首选)"},
                    {"value": "cubic", "label": "三次卷积 (CUBIC — 高精度遥感影像)"},
                    {"value": "lanczos", "label": "Lanczos 窗滤波 (LANCZOS)"},
                    {"value": "average", "label": "像元均值聚合 (AVERAGE — 降尺度推荐)"},
                    {"value": "mode", "label": "众数聚合 (MODE — 分类降尺度)"},
                ],
            },
            {"key": "preserve_nodata", "label": "保留 NoData 掩膜 (关闭则用有效均值填补)", "type": "boolean", "group": "输出选项", "advanced": True, "default": True},
            {"key": "cmap", "label": "伪彩色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "viridis", "options": ["viridis", "RdYlGn", "YlOrRd", "terrain", "coolwarm"]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "渲染选项", "advanced": True, "default": 0.84, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出栅格名称", "type": "text", "default": "Resampled_Raster"},
        ],
        "defaultCode": '''# =============================================================================
# 栅格重采样与多尺度聚合 (GDAL / rasterio.warp.reproject 标准核函数)
# =============================================================================
import numpy as np
import rasterio
from rasterio.enums import Resampling
from scipy.ndimage import zoom

band = int(PARAMS.get("band") or 1)
arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=band)
size_mode = str(PARAMS.get("size_mode") or "scale_factor").lower()
sf = max(0.05, min(8.0, float(PARAMS.get("scale_factor") or 0.5)))
if size_mode == "target_pixels":
    tp = max(16, int(PARAMS.get("target_pixels") or 512))
    sf = tp / max(arr.shape)
method = str(PARAMS.get("method") or "bilinear").lower()
new_h, new_w = max(1, int(round(arr.shape[0] * sf))), max(1, int(round(arr.shape[1] * sf)))

resamp_map = {
    "nearest": Resampling.nearest,
    "bilinear": Resampling.bilinear,
    "cubic": Resampling.cubic,
    "lanczos": Resampling.lanczos,
    "average": Resampling.average,
    "mode": Resampling.mode,
}

from raster_grid import align, GridBounds
target = GridBounds(bounds, bounds.scaled((new_h,new_w)), bounds.crs,(new_h,new_w))
out_arr = align(arr,bounds,target,method)
if not np.isfinite(out_arr).any():
    raise ValueError("重采样结果无有效像元。")
if not bool(PARAMS.get("preserve_nodata", True)):
    _m = np.isfinite(out_arr)
    out_arr = np.where(_m, out_arr, float(np.nanmean(out_arr)) if _m.any() else 0.0)
out_name = PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_{method}_{new_w}x{new_h}"
studio.add_raster(out_arr, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "viridis"), opacity=float(PARAMS.get("opacity") or 0.84))
print(f"[Resample 完成] {arr.shape[1]}×{arr.shape[0]} -> {new_w}×{new_h} | 核函数={method} | Mean={np.nanmean(out_arr):.4f}")
''',
    },

    # 18. Raster Calculator (ENVI Band Math / ArcGIS Raster Calculator)
    {
        "id": "rs_calculator",
        "category": "rs",
        "subcategory": "光谱指数与波段运算",
        "name": "栅格计算器 / 波段运算 (Band Math)",
        "nameEn": "Raster Calculator (Band Math)",
        "desc": "对标 ENVI Band Math / ArcGIS Raster Calculator：使用 B1..Bn 编写任意 NumPy 数学表达式，支持辐射定标乘子、有效值裁剪范围与 NoData 安全掩膜。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段栅格 (B1..Bn)", "type": "raster_layer", "required": True},
            {"key": "expression", "label": "数学表达式 (支持 B1..B6, np.log, np.where)", "type": "text", "default": "(B4 - B3) / (B4 + B3)", "required": True},
            {"key": "scale_factor", "label": "反射率定标乘子 (Scale Factor)", "type": "number", "default": 1.0, "min": 1e-6, "step": 0.0001},
            {"key": "clip_min", "label": "结果截断下限 (留空不截断)", "type": "text", "group": "值域控制与色带", "advanced": True, "default": ""},
            {"key": "clip_max", "label": "结果截断上限 (留空不截断)", "type": "text", "group": "值域控制与色带", "advanced": True, "default": ""},
            {"key": "cmap", "label": "渲染色带", "type": "select", "group": "值域控制与色带", "advanced": True, "default": "RdYlGn", "options": ["RdYlGn", "viridis", "YlOrRd", "coolwarm", "RdBu_r", "Spectral"]},
            {"key": "output_name", "label": "输出栅格名称", "type": "text", "default": "BandMath_Output"},
        ],
        "defaultCode": '''# =============================================================================
# 遥感波段计算器 (ENVI Band Math / Raster Calculator)
# =============================================================================
import numpy as np

arr1, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"] if meta.get("stack") is not None else arr1[np.newaxis, :, :]
sf = float(PARAMS.get("scale_factor") or 1.0)

env = {"np": np, "abs": np.abs, "sqrt": np.sqrt, "log": np.log, "exp": np.exp, "where": np.where, "clip": np.clip}
for i in range(stack.shape[0]):
    b_arr = stack[i].astype(np.float64) * sf
    env[f"B{i + 1}"] = b_arr
    env[f"b{i + 1}"] = b_arr

expr = str(PARAMS.get("expression") or "B1").strip()
with np.errstate(divide="ignore", invalid="ignore"):
    out = np.asarray(eval(expr, {"__builtins__": {}}, env), dtype=np.float64)
if out.shape!=arr1.shape or not np.isfinite(out).any():
    raise ValueError("波段运算结果需与输入影像同尺寸且包含有效像元。")
out = np.where(np.isfinite(out), out, np.nan)

cmin = str(PARAMS.get("clip_min") or "").strip()
cmax = str(PARAMS.get("clip_max") or "").strip()
if cmin != "" or cmax != "":
    lo = float(cmin) if cmin != "" else float(np.nanmin(out))
    hi = float(cmax) if cmax != "" else float(np.nanmax(out))
    if lo>hi:
        raise ValueError("结果截断下限不能高于上限。")
    out = np.clip(out, lo, hi)

out_name = PARAMS.get("output_name") or "BandMath_Output"
studio.add_raster(out, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlGn"), opacity=0.82)
print(f"[Band Math 完成] 表达式={expr}")
print(f"有效像元={int(np.isfinite(out).sum()):,} | Min={np.nanmin(out):.4f} | Mean={np.nanmean(out):.4f} | Max={np.nanmax(out):.4f}")
''',
    },

    # 19. Spectral Indices (NDVI / NDWI / MNDWI / NDBI / EVI / SAVI / NBR / BSI)
    {
        "id": "rs_spectral_indices",
        "category": "rs",
        "subcategory": "光谱指数与波段运算",
        "name": "多光谱遥感指数反演 (NDVI/EVI/SAVI/MNDWI/NDBI)",
        "nameEn": "Spectral Indices Suite (ENVI/SNAP)",
        "desc": "支持 8 种标准遥感光谱指数计算，允许完整配置 Blue/Green/Red/NIR/SWIR1/SWIR2 波段映射、反射率定标因子及 EVI/SAVI 土壤大气校正系数。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {
                "key": "index_type",
                "label": "光谱指数类型 (Spectral Index)",
                "type": "select",
                "default": "NDVI",
                "options": [
                    {"value": "NDVI", "label": "NDVI 归一化植被指数 (NIR-Red)/(NIR+Red)"},
                    {"value": "EVI", "label": "EVI 增强植被指数 (G*(NIR-Red)/(NIR+C1*Red-C2*Blue+L))"},
                    {"value": "SAVI", "label": "SAVI 土壤调节植被指数 ((1+L)*(NIR-Red)/(NIR+Red+L))"},
                    {"value": "NDWI", "label": "NDWI McFeeters 水体指数 (Green-NIR)/(Green+NIR)"},
                    {"value": "MNDWI", "label": "MNDWI 徐涵秋改进水体指数 (Green-SWIR1)/(Green+SWIR1)"},
                    {"value": "NDBI", "label": "NDBI 归一化建筑指数 (SWIR1-NIR)/(SWIR1+NIR)"},
                    {"value": "NBR", "label": "NBR 归一化火烧指数 (NIR-SWIR2)/(NIR+SWIR2)"},
                    {"value": "BSI", "label": "BSI 裸土指数 ((SWIR1+Red)-(NIR+Blue))/((SWIR1+Red)+(NIR+Blue))"},
                ],
            },
            {"key": "b_blue", "label": "Blue 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 1, "min": 1, "max": 16},
            {"key": "b_green", "label": "Green 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 2, "min": 1, "max": 16},
            {"key": "b_red", "label": "Red 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 3, "min": 1, "max": 16},
            {"key": "b_nir", "label": "NIR 近红外波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 4, "min": 1, "max": 16},
            {"key": "b_swir1", "label": "SWIR1 短波红外1波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 5, "min": 1, "max": 16},
            {"key": "b_swir2", "label": "SWIR2 短波红外2波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 6, "min": 1, "max": 16},
            {"key": "savi_L", "label": "SAVI 土壤调节因子 L", "type": "number", "group": "物理校正系数", "advanced": True, "default": 0.5, "min": 0.0, "max": 1.0, "step": 0.1},
            {"key": "evi_g", "label": "EVI 增益系数 G", "type": "number", "group": "物理校正系数", "advanced": True, "default": 2.5, "min": 0.5, "max": 5.0, "step": 0.1},
            {"key": "evi_c1", "label": "EVI 气溶胶散射红波段系数 C1", "type": "number", "group": "物理校正系数", "advanced": True, "default": 6.0, "min": 0.0, "max": 12.0, "step": 0.5},
            {"key": "evi_c2", "label": "EVI 气溶胶散射蓝波段系数 C2", "type": "number", "group": "物理校正系数", "advanced": True, "default": 7.5, "min": 0.0, "max": 15.0, "step": 0.5},
            {"key": "evi_l", "label": "EVI 冠层背景调节因子 L", "type": "number", "group": "物理校正系数", "advanced": True, "default": 1.0, "min": 0.0, "max": 2.0, "step": 0.1},
            {"key": "scale_factor", "label": "地表反射率缩放因子 (如 Sentinel-2=0.0001, 已定标=1)", "type": "number", "group": "物理校正系数", "advanced": True, "default": 1.0, "step": 0.0001},
            {"key": "output_name", "label": "输出指数图层名称", "type": "text", "default": ""},
        ],
        "defaultCode": '''# =============================================================================
# 科研级多光谱遥感指数反演 (ENVI / SNAP 物理公式标准)
# =============================================================================
import numpy as np

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3:
    raise ValueError("需要多波段影像。")
nb = stack.shape[0]
from toolbox_rules import INDEX_BANDS
kind = str(PARAMS.get("index_type") or "NDVI").upper()
sf = float(PARAMS.get("scale_factor",1.0))
if sf <= 0: raise ValueError("反射率缩放因子应大于零")
bands = {}
for channel in INDEX_BANDS[kind]:
    idx = PARAMS["b_"+channel]
    if int(idx)!=idx or not 1 <= idx <= nb:
        raise ValueError(f"{channel} 请求波段 {idx}，影像仅有 {nb} 个波段。请重新指定波段映射。")
    bands[channel] = stack[int(idx)-1].astype(np.float64) * sf
BLUE,GREEN,RED,NIR,SWIR1,SWIR2 = [bands.get(k) for k in ("blue","green","red","nir","swir1","swir2")]
L = float(PARAMS.get("savi_L",0.5))
EVI_G = float(PARAMS.get("evi_g",2.5))
EVI_C1 = float(PARAMS.get("evi_c1",6.0))
EVI_C2 = float(PARAMS.get("evi_c2",7.5))
EVI_L = float(PARAMS.get("evi_l",1.0))
with np.errstate(divide="ignore", invalid="ignore"):
    if kind == "NDVI":
        res = (NIR - RED) / (NIR + RED ); cmap = "RdYlGn"
    elif kind == "EVI":
        res = EVI_G * (NIR - RED) / (NIR + EVI_C1 * RED - EVI_C2 * BLUE + EVI_L ); cmap = "RdYlGn"
    elif kind == "SAVI":
        res = (1.0 + L) * (NIR - RED) / (NIR + RED + L ); cmap = "RdYlGn"
    elif kind == "NDWI":
        res = (GREEN - NIR) / (GREEN + NIR ); cmap = "Blues"
    elif kind == "MNDWI":
        res = (GREEN - SWIR1) / (GREEN + SWIR1 ); cmap = "Blues"
    elif kind == "NDBI":
        res = (SWIR1 - NIR) / (SWIR1 + NIR ); cmap = "YlOrRd"
    elif kind == "NBR":
        res = (NIR - SWIR2) / (NIR + SWIR2 ); cmap = "RdYlGn"
    elif kind == "BSI":
        res = ((SWIR1 + RED) - (NIR + BLUE)) / ((SWIR1 + RED) + (NIR + BLUE) ); cmap = "YlOrBr"
    else:
        raise ValueError(f"不支持的指数: {kind}")

res = np.where(np.isfinite(res),res,np.nan)
if not np.any(np.isfinite(res)):
    raise ValueError("无有效像元，请检查分母、波段和 NoData。")
out_name = PARAMS.get("output_name") or f"{PARAMS['raster_layer']}_{kind}"
studio.add_raster(res, bounds=bounds, name=out_name, cmap=cmap, opacity=0.84)
_v = res[np.isfinite(res)]
if _v.size:
    _p2, _p98 = np.percentile(_v, [2, 98])
    print(f"[{kind} 完成] 有效像元={_v.size:,} | Mean={np.mean(_v):.4f} ± {np.std(_v):.4f} | P02/P98={_p2:.3f}/{_p98:.3f}")
else:
    print(f"[{kind} 完成] 无有效像元，请检查波段映射与 NoData 设置。")
''',
    },

    # 20. LST & UHI / UTFVI
    {
        "id": "rs_lst_uhi",
        "category": "rs",
        "subcategory": "热环境与气候反演",
        "name": "地表温度、热岛强度与热场变异指数 (LST / UHI / UTFVI)",
        "nameEn": "Surface Thermal Island (LST / SUHI / UTFVI)",
        "desc": "计算地表热岛强度 (SUHI = LST - μ_ref) 与城市热场变异指数 (UTFVI = (LST - μ)/μ)，按 6 级生态热舒适度标准划分并输出面积统计图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入地表温度 (LST) 或热红外波段", "type": "raster_layer", "required": True},
            {"key": "band", "label": "温度波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {
                "key": "temp_unit",
                "label": "输入像元温度单位 (Input Unit)",
                "type": "select",
                "default": "celsius",
                "options": [
                    {"value": "celsius", "label": "摄氏度 (°C)"},
                    {"value": "kelvin", "label": "开尔文 (K，自动减去 273.15)"},
                    {"value": "l8_st_b10", "label": "Landsat C2 L2 ST_B10 DN (×0.00341802+149-273.15)"},
                ],
            },
            {
                "key": "ref_baseline",
                "label": "热岛参考基准温度定义 (SUHI Baseline)",
                "type": "select",
                "default": "mean",
                "options": [
                    {"value": "mean", "label": "全域均值基准 (LST - Mean)"},
                    {"value": "p25", "label": "郊区冷区 25% 分位数基准 (LST - P25)"},
                    {"value": "median", "label": "全域中位数基准 (LST - Median)"},
                ],
            },
            {"key": "output_utfvi", "label": "同时生成 UTFVI 生态热舒适度分层图", "type": "boolean", "default": True},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出热岛图层名称", "type": "text", "default": "SUHI_Intensity"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 地表热岛强度 (SUHI) 与城市热场变异指数 (UTFVI) 生态评价
# =============================================================================
import numpy as np

arr, bounds, _meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
unit = str(PARAMS.get("temp_unit") or "celsius")
if unit == "kelvin":
    lst = arr - 273.15
elif unit == "l8_st_b10":
    lst = arr * 0.00341802 + 149.0 - 273.15
else:
    lst = arr.copy()

valid = lst[np.isfinite(lst)]
if valid.size == 0:
    raise ValueError("输入温度栅格没有有效像元，请检查波段号、单位与 NoData 设置。")
mean_t = float(np.mean(valid))
std_t = float(np.std(valid))
base_mode = str(PARAMS.get("ref_baseline") or "mean")
ref_t = mean_t if base_mode == "mean" else (float(np.percentile(valid, 25)) if base_mode == "p25" else float(np.median(valid)))

suhi = lst - ref_t
out_name = PARAMS.get("output_name") or "SUHI_Intensity"
studio.add_raster(suhi, bounds=bounds, name=out_name, cmap="RdYlBu_r", opacity=0.82)

# UTFVI 生态评价分级 (Zhang et al. / Liu & Zhang 标准阈值: <0, 0-0.005, 0.005-0.01, 0.01-0.015, 0.015-0.02, >0.02)
utfvi = (lst - mean_t) / max(1e-6, abs(mean_t))
if PARAMS.get("output_utfvi", True):
    studio.add_raster(utfvi, bounds=bounds, name=f"{out_name}_UTFVI", cmap="YlOrRd", opacity=0.78)

u_valid = utfvi[np.isfinite(utfvi)]
bins_def = [(-99, 0, "None (<0)"), (0, 0.005, "Weak"), (0.005, 0.01, "Middle"), (0.01, 0.015, "Strong"), (0.015, 0.02, "Stronger"), (0.02, 99, "Strongest (>0.02)")]
rows = []
for lo, hi, lbl in bins_def:
    cnt = int(np.sum((u_valid >= lo) & (u_valid < hi)))
    rows.append({"Level": lbl, "Pixels": cnt, "Share_Pct": round(cnt / max(1, len(u_valid)) * 100.0, 2)})

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 3.8))
cols = ["#3B82F6", "#10B981", "#84CC16", "#F59E0B", "#F97316", "#DC2626"]
ax.bar([r["Level"] for r in rows], [r["Share_Pct"] for r in rows], color=cols, edgecolor="#1E293B", lw=0.6)
ax.set_ylabel("Area Share (%)" if lang == "en" else "像元面积占比 (%)")
ax.set_title("UTFVI Urban Thermal Ecological Evaluation" if lang == "en" else "城市热场变异指数 (UTFVI) 生态分级占比", fontsize=11, fontweight="bold")
plt.xticks(rotation=20, ha="right"); ax.grid(True, axis="y", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"地表热岛强度 (SUHI) 与 UTFVI 生态评价 · {PARAMS['raster_layer']}",
    "metrics": [
        {"label": "基准参考温度", "value": f"{ref_t:.2f} °C", "tone": "accent"},
        {"label": "全域均值 ± Std", "value": f"{mean_t:.2f} ± {std_t:.2f} °C"},
        {"label": "最大热岛强度", "value": f"+{np.nanmax(suhi):.2f} °C", "tone": "warn"},
        {"label": "强热岛像元占比", "value": f"{rows[-1]['Share_Pct'] + rows[-2]['Share_Pct']:.1f}%"},
    ],
    "figures": [{"title": "UTFVI 生态分级占比图", "dataUrl": fig_url}],
    "table": {"columns": ["Level", "Pixels", "Share_Pct"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[LST/SUHI 完成] 基准={ref_t:.2f}°C | 最大热岛=+{np.nanmax(suhi):.2f}°C")
''',
    },

    # 21. Remote Sensing PCA (ENVI Forward PCA Rotation)
    {
        "id": "rs_pca",
        "category": "rs",
        "subcategory": "特征提取与变化检测",
        "name": "遥感多波段主成分分析 (Forward PCA)",
        "nameEn": "Remote Sensing Forward PCA",
        "desc": "对标 ENVI Forward PCA Rotation：支持相关系数矩阵 (标准化) 或协方差矩阵分解，输出前 k 个主成分影像、主成分系数矩阵与碎石方差贡献率学术图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "n_components", "label": "输出主成分个数 (Components)", "type": "number", "default": 3, "min": 1, "max": 8, "step": 1},
            {
                "key": "matrix_mode",
                "label": "分解矩阵类型 (Decomposition Matrix)",
                "type": "select",
                "default": "correlation",
                "options": [
                    {"value": "correlation", "label": "相关系数矩阵 — Z-Score 标准化 (推荐)"},
                    {"value": "covariance", "label": "协方差矩阵 — 保持原始量纲"},
                ],
            },
            {"key": "export_rgb_pc123", "label": "同步合成 PC1/PC2/PC3 假彩色图", "type": "boolean", "default": True},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出图层前缀", "type": "text", "default": "RS_PCA"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 遥感多波段主成分变换 (ENVI Forward PCA Rotation)
# =============================================================================
import numpy as np
from sklearn.decomposition import PCA
from sklearn.preprocessing import StandardScaler

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3 or stack.shape[0] < 2:
    raise ValueError("PCA 需要至少 2 个波段的多光谱影像。")

nb, h, w = stack.shape
X_all = stack.reshape(nb, -1).T.astype(np.float64)
valid_mask = np.all(np.isfinite(X_all), axis=1)
X_v = X_all[valid_mask]
if len(X_v)<max(2,nb) or not np.any(np.ptp(X_v,axis=0)>0):
    raise ValueError("PCA 有效像元过少或所有波段均为常数。")
if str(PARAMS.get("matrix_mode") or "correlation") == "correlation":
    X_v = StandardScaler().fit_transform(X_v)

nc = int(PARAMS.get("n_components",3))
if nc>nb:
    raise ValueError(f"主成分个数不能超过波段数 {nb}。")
pca = PCA(n_components=nb, random_state=42)
scores = pca.fit_transform(X_v)
evr = pca.explained_variance_ratio_ * 100.0
cum = np.cumsum(evr)

out_prefix = PARAMS.get("output_name") or "RS_PCA"
pc_layers = []
for i in range(nc):
    pc_img = np.full(h * w, np.nan, dtype=np.float64)
    pc_img[valid_mask] = scores[:, i]
    pc_layers.append(pc_img.reshape(h, w))

for number,img in enumerate(pc_layers,1):
    studio.add_raster(img, bounds=bounds, name=f"{out_prefix}_PC{number}", cmap="viridis", opacity=0.84)
if PARAMS.get("export_rgb_pc123", True) and nc >= 3:
    studio.add_raster(np.stack(pc_layers[:3], axis=0), bounds=bounds, name=f"{out_prefix}_RGB123", rgb_bands=[1, 2, 3], stretch="p2_98", opacity=0.88)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax1 = plt.subplots(figsize=(6.2, 3.9))
xs = [f"PC{i + 1}" for i in range(nb)]
ax1.bar(xs, evr, color="#4C72B0", alpha=0.82, edgecolor="#1E293B", lw=0.6, label="Explained Variance (%)")
ax1.set_ylabel("Explained Variance (%)" if lang == "en" else "单主成分方差贡献率 (%)")
ax2 = ax1.twinx()
ax2.plot(xs, cum, color="#C44E52", marker="o", lw=1.8, label="Cumulative (%)")
ax2.set_ylabel("Cumulative Variance (%)" if lang == "en" else "累积方差贡献率 (%)", color="#C44E52")
ax2.set_ylim(0, 108)
ax1.set_title("Remote Sensing PCA Scree Plot" if lang == "en" else "遥感多波段主成分方差贡献碎石图", fontsize=11, fontweight="bold")
ax1.grid(True, axis="y", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [{"Component": f"PC{i+1}", "Eigenvalue": round(float(pca.explained_variance_[i]), 4), "Variance_Pct": round(float(evr[i]), 2), "Cumulative_Pct": round(float(cum[i]), 2)} for i in range(nb)]
for i,row in enumerate(rows):
    for j,weight in enumerate(pca.components_[i]):
        row[f"Band_{j+1}"] = round(float(weight),6)
studio.emit_analytics({
    "title": f"遥感多波段主成分分析 (PCA) · {PARAMS['raster_layer']}",
    "metrics": [
        {"label": "PC1 方差贡献", "value": f"{evr[0]:.2f}%", "tone": "accent"},
        {"label": f"前 {nc} 成分累积", "value": f"{cum[nc - 1]:.2f}%", "tone": "good"},
        {"label": "分解模式", "value": str(PARAMS.get("matrix_mode"))},
        {"label": "参与波段数", "value": nb},
    ],
    "figures": [{"title": "PCA 碎石方差贡献图", "dataUrl": fig_url}],
    "table": {"columns": list(rows[0]), "rows": rows},
    "mapLayer": f"{out_prefix}_PC1",
})
print(f"[RS PCA 完成] PC1={evr[0]:.2f}%, 前{nc}主成分累积={cum[nc-1]:.2f}%")
''',
    },

    # 22. Change Detection (ENVI Change Detection Difference / Ratio / CVA + Otsu / StdDev)
    {
        "id": "rs_change_detection",
        "category": "rs",
        "subcategory": "特征提取与变化检测",
        "name": "双时相遥感变化检测 (Difference / Ratio / CVA)",
        "nameEn": "Bi-Temporal Change Detection",
        "desc": "对标 ENVI Change Detection：支持差值法、比值法、变化矢量分析 (CVA)，提供 Otsu 自动阈值、±kσ 标准差阈值及变化增减面积定量统计。",
        "paramsSchema": [
            {"key": "raster_t1", "label": "前时相影像 (T1 Before)", "type": "raster_layer", "required": True},
            {"key": "raster_t2", "label": "后时相影像 (T2 After)", "type": "raster_layer", "required": True},
            {"key": "band", "label": "分析波段号 (差值/比值生效)", "type": "number", "default": 1, "min": 1, "max": 16},
            {
                "key": "method",
                "label": "变化检测算法 (Method)",
                "type": "select",
                "default": "difference",
                "options": [
                    {"value": "difference", "label": "像元差值法 (T2 - T1)"},
                    {"value": "ratio", "label": "像元比值法 (log(T2 / T1))"},
                    {"value": "cva", "label": "多波段变化矢量强度 (CVA Euclidean)"},
                ],
            },
            {
                "key": "threshold_mode",
                "label": "变化阈值分割策略 (Thresholding)",
                "type": "select",
                "group": "阈值与过滤",
                "advanced": True,
                "default": "std",
                "options": [
                    {"value": "std", "label": "标准差阈值 (μ ± kσ)"},
                    {"value": "manual", "label": "手动指定绝对阈值"},
                ],
            },
            {"key": "sigma_k", "label": "标准差倍数 k / 手动阈值", "type": "number", "group": "阈值与过滤", "advanced": True, "default": 1.5, "min": 0.1, "step": 0.1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出变化图名称", "type": "text", "default": "Change_Detection"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 双时相遥感变化检测 (Difference / Log-Ratio / CVA + 统计阈值分割)
# =============================================================================
import numpy as np
from scipy.ndimage import zoom

b = int(PARAMS.get("band") or 1)
a1, b1, m1 = studio.get_raster_array(PARAMS["raster_t1"], band=b)
a2, b2, m2 = studio.get_raster_array(PARAMS["raster_t2"], band=b)
if a2.shape != a1.shape:
    fill2 = float(np.nanmean(a2)) if np.isfinite(a2).any() else 0.0
    a2 = zoom(np.nan_to_num(a2, nan=fill2), (a1.shape[0] / a2.shape[0], a1.shape[1] / a2.shape[1]), order=1)

method = str(PARAMS.get("method") or "difference")
if method == "cva" and m1.get("stack") is not None and m2.get("stack") is not None:
    nb = min(m1["stack"].shape[0], m2["stack"].shape[0])
    s1 = m1["stack"][:nb].astype(np.float64)
    s2 = m2["stack"][:nb].astype(np.float64)
    if s2.shape[1:] != s1.shape[1:]:
        s2 = np.stack([zoom(np.nan_to_num(s2[i]), (s1.shape[1] / s2.shape[1], s1.shape[2] / s2.shape[2]), order=1) for i in range(nb)])
    diff = np.sqrt(np.sum((s2 - s1) ** 2, axis=0))
elif method == "ratio":
    with np.errstate(divide="ignore", invalid="ignore"):
        diff = np.log((np.maximum(a2, 1e-4)) / (np.maximum(a1, 1e-4)))
else:
    diff = a2 - a1

valid = diff[np.isfinite(diff)]
if valid.size == 0:
    raise ValueError("双时相影像重叠区域无有效像元（可能为 NoData 或范围不重叠）。")
k = max(0.0, float(PARAMS.get("sigma_k") or 1.5))
th = float(np.mean(valid) + k * np.std(valid)) if str(PARAMS.get("threshold_mode") or "std") == "std" else k
th_lo = float(np.mean(valid) - k * np.std(valid)) if str(PARAMS.get("threshold_mode") or "std") == "std" else -k

inc_cnt = int(np.sum(valid > th))
dec_cnt = int(np.sum(valid < th_lo)) if method != "cva" else 0
stable_cnt = max(0, int(len(valid) - inc_cnt - dec_cnt))

out_name = PARAMS.get("output_name") or f"Change_{method}"
studio.add_raster(diff, bounds=b1, name=out_name, cmap=("YlOrRd" if method == "cva" else "RdBu_r"), opacity=0.82)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.0, 3.8))
ax.hist(valid, bins=32, color="#4C72B0", alpha=0.78, edgecolor="#FFFFFF")
ax.axvline(th, color="#C44E52", linestyle="--", lw=1.4, label=f"Upper Thresh ({th:.3f})")
if method != "cva":
    ax.axvline(th_lo, color="#2563EB", linestyle="--", lw=1.4, label=f"Lower Thresh ({th_lo:.3f})")
ax.set_title(f"Bi-Temporal Change Distribution ({method.upper()})" if lang == "en" else f"双时相变化强度分布与阈值分割 ({method.upper()})", fontsize=11, fontweight="bold")
ax.set_xlabel("Change Magnitude" if lang == "en" else "变化幅度"); ax.set_ylabel("Pixel Count" if lang == "en" else "像元频数")
ax.grid(True, linestyle="--"); ax.legend()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [
    {"Category": "显著增加 (Increase)", "Pixels": inc_cnt, "Share_Pct": round(inc_cnt / max(1, len(valid)) * 100, 2)},
    {"Category": "基本稳定 (Stable)", "Pixels": stable_cnt, "Share_Pct": round(stable_cnt / max(1, len(valid)) * 100, 2)},
    {"Category": "显著减少 (Decrease)", "Pixels": dec_cnt, "Share_Pct": round(dec_cnt / max(1, len(valid)) * 100, 2)},
]
studio.emit_analytics({
    "title": f"双时相遥感变化检测 ({method.upper()})",
    "metrics": [
        {"label": "总变化像元占比", "value": f"{(inc_cnt + dec_cnt) / max(1, len(valid)) * 100:.2f}%", "tone": "warn"},
        {"label": "增加像元", "value": f"{inc_cnt:,}", "tone": "good"},
        {"label": "减少像元", "value": f"{dec_cnt:,}"},
        {"label": "变化均值", "value": f"{np.mean(valid):.4f}"},
    ],
    "figures": [{"title": "变化强度分布与分割阈值", "dataUrl": fig_url}],
    "table": {"columns": ["Category", "Pixels", "Share_Pct"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Change Detection 完成] 算法={method} | 变化占比={(inc_cnt+dec_cnt)/max(1,len(valid))*100:.2f}%")
''',
    },

    # 23. Supervised LULC Classification
    {
        "id": "rs_lulc_supervised",
        "category": "rs",
        "subcategory": "遥感分类与解译",
        "name": "土地利用监督分类 (RF/ET/XGB/SVM/MLP + 混淆矩阵与 Kappa)",
        "nameEn": "Supervised LULC Classification & Accuracy",
        "desc": "基于 ROI 样本多边形执行监督分类（随机森林 / 极端随机树 / XGBoost / RBF-SVM / MLP），可按 ROI 图斑分组留出空间独立验证集，支持特征栈 (光谱+NDVI/NDWI/NDBI+5×5 纹理)、空间多数滤波后处理与可选矢量化输出，给出混淆矩阵、OA、Kappa 与分类面积统计。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "roi_layer", "label": "训练样本 ROI 矢量图层", "type": "vector_layer", "required": True},
            {"key": "class_field", "label": "地类编码字段 (Class Field)", "type": "field", "sourceParam": "roi_layer", "required": True},
            {"key": "label_field", "label": "可选：地类名称字段 (Label Field)", "type": "field", "sourceParam": "roi_layer", "advanced": True},
            {
                "key": "classifier",
                "label": "分类器算法 (Classifier)",
                "type": "select",
                "default": "rf",
                "options": [
                    {"value": "rf", "label": "随机森林 (Random Forest)"},
                    {"value": "et", "label": "极端随机树 (Extra Trees)"},
                    {"value": "xgb", "label": "XGBoost 梯度提升树"},
                    {"value": "svm", "label": "支持向量机 (RBF-SVM)"},
                    {"value": "mlp", "label": "多层感知机神经网络 (MLP)"},
                ],
            },
            {"key": "n_estimators", "label": "决策树数量 / SVM C 系数 / MLP 隐层", "type": "number", "group": "分类器超参数", "advanced": True, "default": 150, "min": 10, "max": 1000, "step": 25},
            {"key": "test_size", "label": "独立验证集比例 (Test Split)", "type": "number", "group": "分类器超参数", "advanced": True, "default": 0.3, "min": 0.1, "max": 0.5, "step": 0.05},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "分类器超参数", "advanced": True, "default": 42, "min": 0, "step": 1},
            {"key": "add_features", "label": "叠加 NDVI / NDWI / NDBI + 5×5 纹理特征", "type": "boolean", "group": "分类器超参数", "advanced": True, "default": True},
            {"key": "majority_filter", "label": "分类后 3×3 多数滤波去椒盐噪声", "type": "boolean", "group": "分类器超参数", "advanced": True, "default": True},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出分类图名称", "type": "text", "default": "LULC_Classified"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 遥感监督分类 (RF / SVM / ExtraTrees) + 混淆矩阵 / OA / Kappa 精度评价
# =============================================================================
import numpy as np
import pandas as pd
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from sklearn.model_selection import train_test_split, GroupShuffleSplit
from sklearn.ensemble import RandomForestClassifier, ExtraTreesClassifier
from sklearn.svm import SVC
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.metrics import accuracy_score, cohen_kappa_score, f1_score, confusion_matrix
from scipy.ndimage import generic_filter, uniform_filter

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
nb, h, w = stack.shape
roi = studio.get_layer(PARAMS["roi_layer"]).to_crs("EPSG:4326").copy()
cf = PARAMS["class_field"]
label_field = str(PARAMS.get("label_field") or "").strip()
txt_cls = roi[cf].astype(str).str.strip()
labels_unique = sorted(v for v in txt_cls.dropna().unique().tolist() if v and v.lower() != "nan")
if len(labels_unique) < 2:
    raise ValueError(f"ROI 字段 {cf} 中可用类别不足 2 类。")
lbl_to_id = {lbl: i + 1 for i, lbl in enumerate(labels_unique)}
roi["_cid"] = txt_cls.map(lbl_to_id)
id_to_name = {i + 1: lbl for i, lbl in enumerate(labels_unique)}
if label_field and label_field in roi.columns and label_field != cf:
    for i, lbl in enumerate(labels_unique):
        nm_vals = roi.loc[roi["_cid"] == i + 1, label_field].dropna().astype(str)
        if len(nm_vals) and nm_vals.iloc[0].strip():
            id_to_name[i + 1] = nm_vals.iloc[0].strip()

# 构造特征栈：原始光谱 + 可选 NDVI/NDWI/NDBI + 5×5 局部纹理
feat_list = [stack[i] for i in range(nb)]
if bool(PARAMS.get("add_features", True)) and nb >= 4:
    eps = 1e-6
    green, red, nir = stack[1], stack[2], stack[3]
    with np.errstate(divide="ignore", invalid="ignore"):
        feat_list.append((nir - red) / (nir + red + eps))
        feat_list.append((green - nir) / (green + nir + eps))
        if nb >= 5:
            feat_list.append((stack[4] - nir) / (stack[4] + nir + eps))
    nir_med = float(np.nanmedian(nir)) if np.isfinite(nir).any() else 0.0
    nir_f = np.where(np.isfinite(nir), nir, nir_med)
    m_loc = uniform_filter(nir_f, size=5)
    tex = np.sqrt(np.maximum(uniform_filter(nir_f ** 2, size=5) - m_loc ** 2, 0.0))
    feat_list.append(np.where(np.isfinite(nir), tex, np.nan))
feat_cube = np.stack(feat_list, axis=0)

tf = from_bounds(*bounds, w, h)
shapes = [(geom, int(cid)) for geom, cid in zip(roi.geometry, roi["_cid"]) if geom is not None and pd.notna(cid)]
roi_mask = rasterize(shapes, out_shape=(h, w), transform=tf, fill=0, dtype="int32")
# 额外栅格化 ROI 多边形序号，用于按图斑分组留出验证集（避免像元级随机划分的空间泄漏）
_group_shapes = [(geom, int(i) + 1) for i, geom in enumerate(roi.geometry) if geom is not None]
group_mask = rasterize(_group_shapes, out_shape=(h, w), transform=tf, fill=0, dtype="int32")

nf = feat_cube.shape[0]
X_flat = feat_cube.reshape(nf, -1).T.astype(np.float64)
y_flat = roi_mask.ravel()
g_flat = group_mask.ravel()
train_mask = (y_flat > 0) & np.all(np.isfinite(X_flat), axis=1)
X_tr_all, y_tr_all, g_tr_all = X_flat[train_mask], y_flat[train_mask], g_flat[train_mask]
if len(np.unique(y_tr_all)) < 2:
    raise ValueError("ROI 样本与影像重叠的有效类别不足 2 类，请检查 ROI 范围与标签字段。")

test_ratio = max(0.1, min(0.5, float(PARAMS.get("test_size") or 0.3)))
seed = int(PARAMS.get("random_seed") or 42)
all_classes = np.unique(y_tr_all)
try:
    gss = GroupShuffleSplit(n_splits=1, test_size=test_ratio, random_state=seed)
    tr_idx, te_idx = next(gss.split(X_tr_all, y_tr_all, g_tr_all))
    if not np.array_equal(np.unique(y_tr_all[tr_idx]), all_classes):
        raise ValueError("分组划分缺少部分类别")
    X_tr, X_te, y_tr, y_te = X_tr_all[tr_idx], X_tr_all[te_idx], y_tr_all[tr_idx], y_tr_all[te_idx]
    split_note = "按 ROI 图斑分组留出（空间独立）"
except Exception:
    X_tr, X_te, y_tr, y_te = train_test_split(
        X_tr_all, y_tr_all, test_size=test_ratio, random_state=seed,
        stratify=y_tr_all if len(all_classes) > 1 else None,
    )
    split_note = "分层像元随机划分（空间自相关可能高估精度）"
clf_name = str(PARAMS.get("classifier") or "rf").lower()
n_est = int(PARAMS.get("n_estimators") or 150)
if clf_name == "xgb":
    import xgboost as xgb
    model = xgb.XGBClassifier(n_estimators=n_est, max_depth=6, learning_rate=0.08,
                              subsample=0.85, colsample_bytree=0.85, random_state=seed,
                              n_jobs=2, eval_metric="mlogloss")
    model.fit(X_tr, y_tr - 1)
    decode = lambda p: np.asarray(p, dtype=np.int32) + 1
elif clf_name == "svm":
    model = make_pipeline(StandardScaler(), SVC(C=max(0.1, n_est / 10.0), kernel="rbf", random_state=seed))
    model.fit(X_tr, y_tr)
    decode = lambda p: np.asarray(p, dtype=np.int32)
elif clf_name == "mlp":
    from sklearn.neural_network import MLPClassifier
    model = make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=350, random_state=seed))
    model.fit(X_tr, y_tr)
    decode = lambda p: np.asarray(p, dtype=np.int32)
elif clf_name == "et":
    model = ExtraTreesClassifier(n_estimators=n_est, max_depth=16, random_state=seed, n_jobs=-1)
    model.fit(X_tr, y_tr)
    decode = lambda p: np.asarray(p, dtype=np.int32)
else:
    model = RandomForestClassifier(n_estimators=n_est, max_depth=16, random_state=seed, n_jobs=-1)
    model.fit(X_tr, y_tr)
    decode = lambda p: np.asarray(p, dtype=np.int32)

y_pred_te = decode(model.predict(X_te))
oa = float(accuracy_score(y_te, y_pred_te))
kappa = float(cohen_kappa_score(y_te, y_pred_te))
macro_f1 = float(f1_score(y_te, y_pred_te, average="macro", zero_division=0))
cm = confusion_matrix(y_te, y_pred_te, labels=list(range(1, len(labels_unique) + 1)))

valid_px = np.all(np.isfinite(X_flat), axis=1)
pred_map = np.zeros(h * w, dtype=np.int32)
if valid_px.any():
    pred_map[valid_px] = decode(model.predict(X_flat[valid_px]))
pred_2d = pred_map.reshape(h, w)
if PARAMS.get("majority_filter", True):
    def _mode3(vals):
        v = vals[vals > 0].astype(np.int32)
        return float(np.bincount(v).argmax()) if v.size else 0.0
    pred_2d = generic_filter(pred_2d, _mode3, size=3, mode="nearest").astype(np.int32)
    pred_2d[~valid_px.reshape(h, w)] = 0

out_name = PARAMS.get("output_name") or f"LULC_{clf_name.upper()}"
name_map = {i + 1: id_to_name.get(i + 1, labels_unique[i]) for i in range(len(labels_unique))}
studio.add_raster(
    np.where(pred_2d > 0, pred_2d.astype(float), np.nan), bounds=bounds, name=out_name,
    render_mode="categorical", cmap="tab10", class_names=name_map, opacity=0.82,
)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(5.4, 4.6))
im = ax.imshow(cm, cmap="Blues")
for i in range(len(labels_unique)):
    for j in range(len(labels_unique)):
        ax.text(j, i, str(cm[i, j]), ha="center", va="center", color=("white" if cm[i, j] > cm.max() * 0.5 else "#0F172A"), fontsize=9)
disp_names = [name_map[i + 1] for i in range(len(labels_unique))]
ax.set_xticks(range(len(labels_unique))); ax.set_xticklabels(disp_names, rotation=25, ha="right")
ax.set_yticks(range(len(labels_unique))); ax.set_yticklabels(disp_names)
ax.set_xlabel("Predicted Class" if lang == "en" else "预测类别"); ax.set_ylabel("Reference Class" if lang == "en" else "真实参考类别")
ax.set_title(f"Confusion Matrix (OA={oa*100:.1f}%, Kappa={kappa:.3f})", fontsize=10.5, fontweight="bold")
fig.colorbar(im, ax=ax, shrink=0.8)
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = []
for i, lbl in enumerate(labels_unique):
    cnt = int(np.sum(pred_2d == (i + 1)))
    rows.append({"Class_ID": i + 1, "Class_Name": name_map[i + 1], "Pixels": cnt, "Share_Pct": round(cnt / max(1, int(valid_px.sum())) * 100.0, 2)})
studio.emit_analytics({
    "title": f"遥感监督分类精度评价 ({clf_name.upper()})",
    "metrics": [
        {"label": "总体精度 OA", "value": f"{oa * 100:.2f}%", "tone": "good"},
        {"label": "Kappa 系数", "value": f"{kappa:.4f}", "tone": "accent"},
        {"label": "Macro-F1", "value": f"{macro_f1:.4f}"},
        {"label": "训练 / 验证像元", "value": f"{len(y_tr)} / {len(y_te)}"},
        {"label": "特征维数 / 特征", "value": f"{nf} ({split_note})"},
    ],
    "figures": [{"title": "混淆矩阵 (Confusion Matrix)", "dataUrl": fig_url}],
    "table": {"columns": ["Class_ID", "Class_Name", "Pixels", "Share_Pct"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[监督分类完成] {clf_name.upper()} | 特征维数={nf} | OA={oa*100:.2f}% | Kappa={kappa:.4f} | Macro-F1={macro_f1:.4f} | 验证方式={split_note}")
''',
    },

    # 24. Unsupervised Classification (K-Means / MiniBatch)
    {
        "id": "rs_unsupervised",
        "category": "rs",
        "subcategory": "遥感分类与解译",
        "name": "遥感非监督分类 (K-Means / ISO Cluster)",
        "nameEn": "Unsupervised Spectral Clustering",
        "desc": "对标 ENVI K-Means / ArcGIS ISO Cluster：无需样本自动对多波段光谱特征聚类，支持 Z-Score 标准化、最大迭代次数、随机种子与 Silhouette 轮廓系数评价。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "n_clusters", "label": "目标类别数 (Number of Classes)", "type": "number", "default": 5, "min": 2, "max": 16, "step": 1},
            {"key": "standardize", "label": "波段 Z-Score 标准化 (Standardize Bands)", "type": "boolean", "default": True},
            {"key": "max_iter", "label": "最大迭代次数 (Max Iterations)", "type": "number", "group": "聚类超参数", "advanced": True, "default": 200, "min": 20, "max": 1000, "step": 50},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "聚类超参数", "advanced": True, "default": 42, "min": 0},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出分类栅格名称", "type": "text", "default": "Unsupervised_KMeans"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 遥感非监督光谱聚类 (K-Means / ISO Cluster + 轮廓系数与波段光谱均值曲线)
# =============================================================================
import numpy as np
from sklearn.cluster import MiniBatchKMeans
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import silhouette_score

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3:
    raise ValueError("需要多波段遥感影像。")
nb, h, w = stack.shape
X_flat = stack.reshape(nb, -1).T.astype(np.float64)
valid = np.all(np.isfinite(X_flat), axis=1)
X_v = X_flat[valid]
if X_v.shape[0] < 10:
    raise ValueError(f"有效像元过少（仅 {X_v.shape[0]} 个），无法聚类。")
X_in = StandardScaler().fit_transform(X_v) if PARAMS.get("standardize", True) else X_v

k_req = int(PARAMS.get("n_clusters") or 5)
k = max(2, min(k_req, 16, int(X_v.shape[0]) // 2))
if k != k_req:
    print(f"[提示] 请求类别数 {k_req} 超过有效样本可支持范围，已调整为 K={k}。")
seed = int(PARAMS.get("random_seed") or 42)
km = MiniBatchKMeans(
    n_clusters=k, max_iter=int(PARAMS.get("max_iter") or 200), random_state=seed,
    batch_size=2048, n_init=5,
)
labels = km.fit_predict(X_in) + 1

sil = float("nan")
try:
    rng = np.random.default_rng(seed)
    n_sil = min(2500, len(X_in))
    s_idx = rng.choice(len(X_in), size=n_sil, replace=False)
    if len(np.unique(labels[s_idx])) >= 2:
        sil = float(silhouette_score(X_in[s_idx], labels[s_idx]))
except Exception as exc:
    print(f"[提示] 轮廓系数计算失败：{exc}")

out_arr = np.full(h * w, np.nan, dtype=np.float64)
out_arr[valid] = labels
out_name = PARAMS.get("output_name") or f"KMeans_{k}Class"
class_names = {cid: f"Cluster {cid}" for cid in range(1, k + 1)}
studio.add_raster(
    out_arr.reshape(h, w), bounds=bounds, name=out_name,
    render_mode="categorical", cmap="tab10", class_names=class_names, opacity=0.82,
)

# 绘制各类别平均光谱特征曲线
dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.2, 3.8))
band_names = meta.get("bandNames") or [f"B{i+1}" for i in range(nb)]
rows = []
for cid in range(1, k + 1):
    m = labels == cid
    if not m.any():
        continue
    prof = np.mean(X_v[m], axis=0)
    ax.plot(band_names[:nb], prof, marker="o", lw=1.6, label=f"Class {cid} ({m.mean()*100:.1f}%)")
    rows.append({"Cluster": f"Class {cid}", "Pixels": int(m.sum()), "Share_Pct": round(float(m.mean() * 100.0), 2), "Mean_B1": round(float(prof[0]), 4)})
ax.set_title("Cluster Mean Spectral Signatures" if lang == "en" else "非监督聚类各类别平均光谱特征曲线", fontsize=11, fontweight="bold")
ax.set_ylabel("Reflectance / DN" if lang == "en" else "波段均值"); ax.grid(True, linestyle="--"); ax.legend(ncol=2, fontsize=8.5)
fig_url = _fig_to_data_url(fig, dpi=dpi)

sil_txt = f"{sil:.4f}" if np.isfinite(sil) else "N/A"
studio.emit_analytics({
    "title": f"遥感非监督分类 (K={k}) · {PARAMS['raster_layer']}",
    "metrics": [
        {"label": "类别数 K", "value": k, "tone": "accent"},
        {"label": "Silhouette 轮廓系数", "value": sil_txt, "tone": "good" if (np.isfinite(sil) and sil > 0.35) else "warn"},
        {"label": "有效像元数", "value": f"{int(valid.sum()):,}"},
    ],
    "figures": [{"title": "类别平均光谱曲线", "dataUrl": fig_url}],
    "table": {"columns": ["Cluster", "Pixels", "Share_Pct", "Mean_B1"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[非监督分类完成] K={k} | Silhouette={sil_txt}")
''',
    },

    # 25. LCZ Local Climate Zones (1-17)
    {
        "id": "rs_lcz",
        "category": "rs",
        "subcategory": "遥感分类与解译",
        "name": "LCZ 局地气候分区分类 (Stewart & Oke 1–17)",
        "nameEn": "Local Climate Zones (LCZ 1–17)",
        "desc": "对标 WUDAPT LCZ 局地气候分区：在真实多光谱影像上栅格化 LCZ 训练样本，融合原始波段、NDVI/NDWI/NDBI 与 5×5 局部纹理特征，支持 RF / ExtraTrees / XGBoost / SVM / MLP 监督分类，按 ROI 图斑分组留出空间独立验证集，输出混淆矩阵、OA / Kappa / PA / UA / F1、分类面积 (km²) 与可选矢量化。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "roi_layer", "label": "LCZ 训练样本 ROI 图层", "type": "vector_layer", "required": True},
            {"key": "class_field", "label": "LCZ 类别编码字段 (1–17)", "type": "field", "sourceParam": "roi_layer", "required": True},
            {"key": "label_field", "label": "可选：LCZ 名称字段", "type": "field", "sourceParam": "roi_layer", "advanced": True},
            {
                "key": "classifier",
                "label": "分类器算法 (Classifier)",
                "type": "select",
                "default": "rf",
                "options": [
                    {"value": "rf", "label": "随机森林 (Random Forest — WUDAPT 标准)"},
                    {"value": "et", "label": "极端随机树 (Extra Trees)"},
                    {"value": "xgb", "label": "XGBoost 梯度提升树"},
                    {"value": "svm", "label": "支持向量机 (RBF-SVM)"},
                    {"value": "mlp", "label": "多层感知机 (MLP)"},
                ],
            },
            {"key": "n_estimators", "label": "树数量 (RF/ET/XGB)", "type": "number", "group": "分类与验证参数", "advanced": True, "default": 200, "min": 20, "max": 800, "step": 20},
            {"key": "test_size", "label": "留出验证集比例 (按图斑分组)", "type": "number", "group": "分类与验证参数", "advanced": True, "default": 0.3, "min": 0.1, "max": 0.5, "step": 0.05},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "分类与验证参数", "advanced": True, "default": 42, "min": 0},
            {"key": "add_indices", "label": "自动派生 NDVI / NDWI / NDBI + 5×5 纹理特征", "type": "boolean", "default": True},
            {"key": "majority_filter", "label": "分类后 3×3 多数滤波去椒盐噪声", "type": "boolean", "default": True},
            {"key": "vectorize", "label": "同步矢量化导出分类地块多边形", "type": "boolean", "default": False},
            {"key": "output_name", "label": "输出 LCZ 分区图名称", "type": "text", "default": "LCZ_Classification_Map"},
        ],
        "defaultCode": '''# =============================================================================
# WUDAPT LCZ 局地气候分区分类 (真实多光谱 + 指数 + 纹理特征栈监督分类)
# =============================================================================
from rs_engine import run_supervised_rs_classification

res = run_supervised_rs_classification(studio, SCRIPTS_DIR, {
    "rasterLayer": PARAMS["raster_layer"],
    "mode": "lcz",
    "roiLayerName": PARAMS["roi_layer"],
    "classField": PARAMS.get("class_field") or "class_id",
    "labelField": PARAMS.get("label_field") or "class_name",
    "classifier": PARAMS.get("classifier") or "rf",
    "nEstimators": int(PARAMS.get("n_estimators") or 200),
    "addIndices": bool(PARAMS.get("add_indices", True)),
    "postFilter": bool(PARAMS.get("majority_filter", True)),
    "testSize": float(PARAMS.get("test_size") or 0.3),
    "randomSeed": int(PARAMS.get("random_seed") or 42),
    "vectorize": bool(PARAMS.get("vectorize", False)),
    "outputName": PARAMS.get("output_name") or "LCZ_Classification_Map",
})
rows = [
    {
        "Class_ID": cs.get("classId"), "Class_Name": cs.get("className"),
        "Pixels": cs.get("pixels"), "Area_km2": cs.get("areaKm2"),
        "Share_Pct": cs.get("percent"), "PA_Pct": cs.get("pa"),
        "UA_Pct": cs.get("ua"), "F1_Pct": cs.get("f1"),
    }
    for cs in (res.get("classStats") or [])
]
print(f"[LCZ 分类完成] {res.get('classifier', '').upper()} | OA={res.get('oa')}% | Kappa={res.get('kappa')} | {res.get('splitNote', '')} | 图层={res.get('layer', {}).get('name')}")
if res.get("figure"):
    studio.emit_analytics({
        "title": f"LCZ 局地气候分区分类 ({res.get('classifier', '').upper()}) · {PARAMS['raster_layer']}",
        "metrics": [
            {"label": "总体精度 OA", "value": f"{float(res.get('oa') or 0):.2f}%", "tone": "good"},
            {"label": "Kappa 系数", "value": f"{float(res.get('kappa') or 0):.4f}", "tone": "accent"},
            {"label": "训练 / 验证像元", "value": f"{res.get('trainPixels', 0)} / {res.get('valPixels', 0)}"},
            {"label": "验证方式", "value": res.get("splitNote", "")},
        ],
        "figures": [{"title": res["figure"].get("title", "LCZ 分类结果"), "dataUrl": res["figure"].get("imageUrl", "")}],
        "table": {
            "columns": ["Class_ID", "Class_Name", "Pixels", "Area_km2", "Share_Pct", "PA_Pct", "UA_Pct", "F1_Pct"],
            "rows": rows,
        },
        "mapLayer": res.get("layer", {}).get("name"),
    })
''',
    },

    # 26. Spectral Semantic Extraction (rule-based, no ROI required)
    {
        "id": "rs_semantic_seg",
        "category": "rs",
        "subcategory": "光谱指数与波段运算",
        "name": "地物光谱指数阈值提取与矢量化 (植被 / 水体 / 建筑)",
        "nameEn": "Spectral Index Threshold Extraction & Vectorization",
        "desc": "基于多波段光谱指数（植被 NDVI、水体 MNDWI/NDWI、建筑 NDBI+BSI）与 Otsu/分位数/手动阈值提取目标地物，支持高斯预平滑、形态学开闭运算去噪、孔洞填充、最小连通图斑过滤、带物理面积/周长/紧凑度的多边形矢量化。无需训练样本；深度网络分割请用 dl_semantic_seg，建筑规则化提取请用 cv_building_extract。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {
                "key": "target_class",
                "label": "目标提取地物 (Target Object)",
                "type": "select",
                "default": "vegetation",
                "options": [
                    {"value": "vegetation", "label": "植被 / 绿地 (NDVI)"},
                    {"value": "water", "label": "地表水体 (MNDWI / NDWI)"},
                    {"value": "builtup", "label": "不透水面 / 建筑群 (NDBI + BSI)"},
                ],
            },
            {"key": "b_blue", "label": "Blue 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 1, "min": 1, "max": 16},
            {"key": "b_green", "label": "Green 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 2, "min": 1, "max": 16},
            {"key": "b_red", "label": "Red 波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 3, "min": 1, "max": 16},
            {"key": "b_nir", "label": "NIR 近红外波段号", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 4, "min": 1, "max": 16},
            {"key": "b_swir1", "label": "SWIR1 短波红外波段号 (≥5 波段生效)", "type": "number", "group": "传感器波段映射", "advanced": True, "default": 5, "min": 1, "max": 16},
            {"key": "smooth_sigma", "label": "提取前高斯平滑 σ (0=不平滑)", "type": "number", "group": "阈值与形态学", "default": 0.0, "min": 0.0, "max": 5.0, "step": 0.5},
            {
                "key": "threshold_method",
                "label": "阈值分割方法 (Thresholding)",
                "type": "select",
                "group": "阈值与形态学",
                "default": "otsu",
                "options": [
                    {"value": "otsu", "label": "Otsu 大津法自适应阈值 (推荐)"},
                    {"value": "percentile", "label": "分位数阈值 (按目标面积占比)"},
                    {"value": "manual", "label": "手动指定指数阈值"},
                ],
            },
            {"key": "threshold_value", "label": "分位数 (1–99) 或手动阈值", "type": "number", "group": "阈值与形态学", "default": 75, "min": 0.0, "max": 99.0, "step": 1.0},
            {"key": "threshold_bias", "label": "阈值偏移量 (在自动阈值基础上 ± 调整)", "type": "number", "group": "阈值与形态学", "advanced": True, "default": 0.0, "step": 0.01},
            {"key": "morph_size", "label": "形态学开闭核尺寸 (奇数，1=关闭)", "type": "number", "group": "阈值与形态学", "default": 3, "min": 1, "max": 15, "step": 2},
            {"key": "fill_holes", "label": "填充目标内部孔洞 (Fill Holes)", "type": "boolean", "group": "阈值与形态学", "default": True},
            {"key": "min_pixels", "label": "最小目标连通图斑像元数", "type": "number", "default": 12, "min": 1, "max": 500, "step": 1},
            {"key": "vectorize", "label": "同步矢量化导出多边形图层", "type": "boolean", "default": True},
            {"key": "output_name", "label": "输出分割图层名称", "type": "text", "default": "SemSeg_Target"},
        ],
        "defaultCode": '''# =============================================================================
# 遥感地物光谱语义提取 (光谱指数 + Otsu/分位/手动阈值 + 形态学 + 矢量化)
# =============================================================================
from rs_engine import run_rule_based_rs_segmentation

res = run_rule_based_rs_segmentation(studio, SCRIPTS_DIR, {
    "rasterLayer": PARAMS["raster_layer"],
    "target": PARAMS.get("target_class") or "vegetation",
    "b_blue": int(PARAMS.get("b_blue") or 1),
    "b_green": int(PARAMS.get("b_green") or 2),
    "b_red": int(PARAMS.get("b_red") or 3),
    "b_nir": int(PARAMS.get("b_nir") or 4),
    "b_swir1": int(PARAMS.get("b_swir1") or 5),
    "smooth_sigma": float(PARAMS.get("smooth_sigma") or 0.0),
    "threshold_method": PARAMS.get("threshold_method") or "otsu",
    "threshold_value": float(PARAMS.get("threshold_value") or 75.0),
    "threshold_bias": float(PARAMS.get("threshold_bias") or 0.0),
    "morph_size": int(PARAMS.get("morph_size") or 3),
    "fill_holes": bool(PARAMS.get("fill_holes", True)),
    "min_pixels": int(PARAMS.get("min_pixels") or 12),
    "vectorize": bool(PARAMS.get("vectorize", True)),
    "output_name": PARAMS.get("output_name") or "SemSeg_Target",
})
print(f"[语义提取完成] {res.get('index')} | 阈值={res.get('threshold')} | 目标占比={res.get('sharePct')}% | 图斑={res.get('objectCount', 0)} 个 | 图层={res.get('layer', {}).get('name')}")
if res.get("figure"):
    studio.emit_analytics({
        "title": f"遥感地物光谱语义提取 · {res.get('target')}",
        "metrics": [
            {"label": "提取地物图斑数", "value": res.get("objectCount", 0), "tone": "accent"},
            {"label": "目标像元占比", "value": f"{res.get('sharePct', 0)}%", "tone": "good"},
            {"label": "采用指数 / 阈值", "value": f"{res.get('index')} / {res.get('threshold')}"},
            {"label": "阈值方法", "value": res.get("thresholdMethod")},
        ],
        "figures": [{"title": "指数分布与提取结果", "dataUrl": res["figure"].get("imageUrl", "")}],
        "table": {"columns": ["Class", "Pixels", "Share_Valid_Pct"], "rows": res.get("rows") or []},
        "mapLayer": res.get("layer", {}).get("name"),
    })
''',
    },
]
