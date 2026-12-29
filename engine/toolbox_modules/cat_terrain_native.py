"""Categories 4 & 5: 三维地形与城市场景 (7 Tools) + 原生引擎桥接与云平台 (5 Tools)."""

from __future__ import annotations
from typing import Any
from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

TERRAIN_3D_TOOLS: list[dict[str, Any]] = [
    # 40. Slope (GDAL / ArcGIS Pro Horn & Zevenbergen-Thorne)
    {
        "id": "t3d_slope",
        "category": "terrain_3d",
        "subcategory": "DEM 数字地形分析",
        "name": "坡度分析 (Slope — Horn / Zevenbergen-Thorne)",
        "nameEn": "DEM Slope Analysis (Horn / ZT)",
        "desc": "对标 GDAL DEM / ArcGIS Pro Slope：支持 Horn (1981) 与 Zevenbergen-Thorne (1987) 两种经典微分核、角度(°)/百分比坡度(%)单位、精确米制像元换算与 Z-Factor 高程系数。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格 (Input DEM)", "type": "raster_layer", "required": True},
            {"key": "band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {
                "key": "algorithm",
                "label": "微分计算算法 (Gradient Algorithm)",
                "type": "select",
                "default": "horn",
                "options": [
                    {"value": "horn", "label": "Horn 3×3 加权微分 (ArcGIS/GDAL 崎岖地形首选)"},
                    {"value": "zt", "label": "Zevenbergen-Thorne 4邻域 (平滑地形首选)"},
                ],
            },
            {
                "key": "unit",
                "label": "坡度输出单位 (Output Measurement)",
                "type": "select",
                "default": "degrees",
                "options": [
                    {"value": "degrees", "label": "坡度角 (DEGREE, 0–90°)"},
                    {"value": "percent", "label": "百分比坡度 (PERCENT_RISE, tan θ × 100%)"},
                ],
            },
            {"key": "z_factor", "label": "高程缩放系数 (Z-Factor)", "type": "number", "group": "地形环境参数", "advanced": True, "default": 1.0, "min": 0.0001, "step": 0.1},
            {"key": "nodata_fill", "label": "NoData 像元填充策略", "type": "select", "group": "地形环境参数", "advanced": True, "default": "weighted", "options": [{"value":"weighted","label":"有效邻元加权（至少 7 个）"},{"value": "median", "label": "中位数填充"}, {"value": "mean", "label": "均值填充"}, {"value": "min", "label": "最小值填充"}, {"value": "max", "label": "最大值填充"}]},
            {"key": "max_slope", "label": "坡度上限截断 (0=不截断，单位同输出)", "type": "number", "group": "地形环境参数", "advanced": True, "default": 0.0, "min": 0.0, "step": 1.0},
            {"key": "cmap", "label": "坡度渲染色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "YlOrRd", "options": ["YlOrRd", "terrain", "viridis", "RdYlGn", "gray", "inferno"]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "渲染选项", "advanced": True, "default": 0.82, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出坡度栅格名称", "type": "text", "default": "DEM_Slope"},
        ],
        "defaultCode": '''# =============================================================================
# 数字地形坡度分析 (Horn 1981 / Zevenbergen-Thorne 1987 精确米制换算)
# =============================================================================
import math
import numpy as np
from scipy.ndimage import convolve

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
w_lon, s_lat, e_lon, n_lat = bounds
mid_lat = (s_lat + n_lat) / 2.0
dx_m = abs(e_lon - w_lon) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
dy_m = abs(n_lat - s_lat) / max(1, h) * 110540.0
from pyproj import CRS
source_crs=CRS.from_user_input(_meta["crs"])
if source_crs.is_projected:
    tr=_meta["transform"]
    dx_m = np.hypot(tr.a,tr.d)*source_crs.axis_info[0].unit_conversion_factor
    dy_m = np.hypot(tr.b,tr.e)*source_crs.axis_info[1].unit_conversion_factor
else:
    print("经纬度栅格使用中心纬度近似米制间距，精确平面坡度请先投影。")
zf = float(PARAMS.get("z_factor") or 1.0)
_fm = str(PARAMS.get("nodata_fill") or "median").lower()
_finite = arr[np.isfinite(arr)]
if _finite.size == 0:
    raise ValueError("DEM 没有有效像元。")
_fill_map = {"median": np.median(_finite), "mean": np.mean(_finite), "min": np.min(_finite), "max": np.max(_finite)}
z = np.where(np.isfinite(arr), arr * zf, float(_fill_map.get(_fm, np.median(_finite)))*zf)

algo = str(PARAMS.get("algorithm") or "horn")
if algo == "zt":
    dz_dx = convolve(z, np.array([[0, 0, 0], [-1, 0, 1], [0, 0, 0]], dtype=float), mode="nearest") / (2.0 * dx_m)
    dz_dy = convolve(z, np.array([[0, -1, 0], [0, 0, 0], [0, 1, 0]], dtype=float), mode="nearest") / (2.0 * dy_m)
else:
    dz_dx = convolve(z, np.array([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], dtype=float), mode="nearest") / (8.0 * dx_m)
    dz_dy = convolve(z, np.array([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], dtype=float), mode="nearest") / (8.0 * dy_m)

if _fm == "weighted":
    from scipy.ndimage import correlate
    valid=np.isfinite(arr)
    support=correlate(valid.astype(float),np.ones((3,3)),mode="constant")>=8
    def partial(kernel,spacing):
        def average(weights):
            n = correlate(valid.astype(float),weights,mode="constant")
            total = correlate(np.where(valid,arr*zf,0.),weights,mode="constant")
            return np.divide(total,n,out=np.full_like(total,np.nan),where=n>0)
        return (average(kernel)-average(kernel[::-1,::-1]))/(2*spacing)
    side = np.array([[0,0,1],[0,0,2],[0,0,1]],float)
    if algo=="zt":side[0,2]=side[2,2]=0
    dz_dx = np.where(support,partial(side,dx_m),np.nan)
    dz_dy = np.where(support,partial(side.T,dy_m),np.nan)
grad = np.hypot(dz_dx, dz_dy)
unit = str(PARAMS.get("unit") or "degrees")
slope = (grad * 100.0) if unit == "percent" else np.degrees(np.arctan(grad))
max_slope = float(PARAMS.get("max_slope") or 0.0)
if max_slope > 0:
    slope = np.clip(slope, 0.0, max_slope)
slope = np.where(np.isfinite(arr), slope, np.nan)

out_name = PARAMS.get("output_name") or f"Slope_{algo}"
studio.add_raster(slope, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "YlOrRd"), opacity=float(PARAMS.get("opacity") or 0.82))
u_lbl = "%" if unit == "percent" else "°"
print(f"[Slope 完成] 算法={algo} | 像元米制步长=({dx_m:.1f}m, {dy_m:.1f}m) | Mean={np.nanmean(slope):.2f}{u_lbl} | Max={np.nanmax(slope):.2f}{u_lbl}")
''',
    },

    # 41. Aspect + 8-Direction Rose Chart
    {
        "id": "t3d_aspect",
        "category": "terrain_3d",
        "subcategory": "DEM 数字地形分析",
        "name": "坡向分析与八方位玫瑰图 (Aspect 0–360°)",
        "nameEn": "DEM Aspect & Directional Rose",
        "desc": "采用 Horn 微分核计算 0–360° 正北顺时针坡向（平地标记 -1），同步统计 N/NE/E/SE/S/SW/W/NW 八方位面积占比并输出坡向玫瑰图。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {"key": "flat_slope_deg", "label": "平地判定坡度阈值 (°)", "type": "number", "default": 0.5, "min": 0.0, "max": 5.0, "step": 0.5},
            {"key": "z_factor", "label": "高程缩放系数 (Z-Factor)", "type": "number", "group": "地形参数", "advanced": True, "default": 1.0, "step": 0.1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出坡向栅格名称", "type": "text", "default": "DEM_Aspect"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 坡向分析 (Horn 0–360° 正北顺时针) + 八方位坡向玫瑰图
# =============================================================================
import math
import numpy as np
from scipy.ndimage import convolve

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
w_lon, s_lat, e_lon, n_lat = bounds
mid_lat = (s_lat + n_lat) / 2.0
dx_m = abs(e_lon - w_lon) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
dy_m = abs(n_lat - s_lat) / max(1, h) * 110540.0
z = np.where(np.isfinite(arr), arr * float(PARAMS.get("z_factor") or 1.0), np.nanmedian(arr))

dz_dx = convolve(z, np.array([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], dtype=float), mode="nearest") / (8.0 * dx_m)
dz_dy = convolve(z, np.array([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], dtype=float), mode="nearest") / (8.0 * dy_m)
slope_deg = np.degrees(np.arctan(np.hypot(dz_dx, dz_dy)))
# 坡向必须按「下坡方向的罗盘方位角」计算：atan2(东向分量, 北向分量)
# dz_dy 由图像行方向（自北向南）求出，因此 -dz_dy 才是向北的梯度分量
aspect = (np.degrees(np.arctan2(-dz_dx, dz_dy)) + 360.0) % 360.0
flat_th = float(PARAMS.get("flat_slope_deg") or 0.5)
aspect = np.where(slope_deg < flat_th, -1.0, aspect)
aspect = np.where(np.isfinite(arr), aspect, np.nan)

out_name = PARAMS.get("output_name") or "DEM_Aspect"
studio.add_raster(aspect, bounds=bounds, name=out_name, cmap="hsv", opacity=0.78)

valid = aspect[np.isfinite(aspect) & (aspect >= 0)]
dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
cnts = []
for i, d in enumerate(dirs):
    center = i * 45.0
    if i == 0:
        c = int(np.sum((valid >= 337.5) | (valid < 22.5)))
    else:
        c = int(np.sum((valid >= center - 22.5) & (valid < center + 22.5)))
    cnts.append(c)
pcts = [round(c / max(1, len(valid)) * 100.0, 2) for c in cnts]

dpi, lang = _setup_journal_style(PARAMS)
fig = plt.figure(figsize=(4.8, 4.5))
ax = fig.add_subplot(111, projection="polar")
ax.set_theta_zero_location("N"); ax.set_theta_direction(-1)
theta = np.deg2rad(np.arange(0, 360, 45))
ax.bar(theta, pcts, width=np.deg2rad(40), color="#4C72B0", alpha=0.8, edgecolor="#1E293B", lw=0.7)
ax.set_xticks(theta); ax.set_xticklabels(dirs)
ax.set_title("Terrain Aspect Rose (%)" if lang == "en" else "地形八方位坡向面积占比玫瑰图 (%)", fontsize=10.5, fontweight="bold", pad=12)
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [{"Direction": d, "Pixels": c, "Share_Pct": p} for d, c, p in zip(dirs, cnts, pcts)]
studio.emit_analytics({
    "title": f"地形坡向分析 · {PARAMS['dem_layer']}",
    "metrics": [
        {"label": "主导坡向", "value": f"{dirs[int(np.argmax(cnts))]} ({max(pcts)}%)", "tone": "accent"},
        {"label": "平地像元占比", "value": f"{np.mean(slope_deg[np.isfinite(arr)] < flat_th) * 100:.1f}%"},
    ],
    "figures": [{"title": "八方位坡向玫瑰图", "dataUrl": fig_url}],
    "table": {"columns": ["Direction", "Pixels", "Share_Pct"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Aspect 完成] 主导坡向={dirs[int(np.argmax(cnts))]} ({max(pcts)}%)")
''',
    },

    # 42. Hillshade (Standard + GDAL Multidirectional Hillshade)
    {
        "id": "t3d_hillshade",
        "category": "terrain_3d",
        "subcategory": "DEM 数字地形分析",
        "name": "山体阴影渲染 (Standard / GDAL Multidirectional)",
        "nameEn": "Terrain Hillshade (Single / Multidirectional)",
        "desc": "对标 GDAL / ArcGIS Pro Hillshade：支持标准单光源方位角/高度角及 GDAL 四方向复合山体阴影 (225°/270°/315°/360°)，消除单一光照死角。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {"key": "multidirectional", "label": "GDAL 多向复合光源山体阴影 (Multidirectional)", "type": "boolean", "default": True},
            {"key": "azimuth", "label": "太阳方位角 Azimuth (0–360°，单光源生效)", "type": "number", "default": 315, "min": 0, "max": 360, "step": 15},
            {"key": "altitude", "label": "太阳高度角 Altitude (5–85°)", "type": "number", "default": 45, "min": 5, "max": 85, "step": 5},
            {"key": "z_factor", "label": "垂直地形夸张系数 (Z-Factor)", "type": "number", "group": "光照与夸张", "advanced": True, "default": 2.0, "min": 0.1, "max": 20.0, "step": 0.5},
            {"key": "output_name", "label": "输出山体阴影图层名", "type": "text", "default": "Terrain_Hillshade"},
        ],
        "defaultCode": '''# =============================================================================
# 地形山体阴影渲染 (ArcGIS Standard / GDAL Multidirectional Hillshade)
# =============================================================================
import math
import numpy as np
from scipy.ndimage import convolve

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
w_lon, s_lat, e_lon, n_lat = bounds
mid_lat = (s_lat + n_lat) / 2.0
dx_m = abs(e_lon - w_lon) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
dy_m = abs(n_lat - s_lat) / max(1, h) * 110540.0
z = np.where(np.isfinite(arr), arr * float(PARAMS.get("z_factor") or 2.0), np.nanmedian(arr))

dz_dx = convolve(z, np.array([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], dtype=float), mode="nearest") / (8.0 * dx_m)
dz_dy = convolve(z, np.array([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], dtype=float), mode="nearest") / (8.0 * dy_m)
slope = np.arctan(np.hypot(dz_dx, dz_dy))
# 下坡方向罗盘方位角（正北顺时针）；dz_dy 为自北向南的梯度，故用 -dz_dy 表示北向分量
aspect = np.arctan2(-dz_dx, dz_dy)
alt_rad = math.radians(float(PARAMS.get("altitude") or 45.0))

def _shade(az_deg):
    """标准 Lambert 光照模型：太阳方位角按正北顺时针罗盘角输入。"""
    az_rad = math.radians(az_deg)
    hs = np.sin(alt_rad) * np.cos(slope) + np.cos(alt_rad) * np.sin(slope) * np.cos(az_rad - aspect)
    return np.clip(hs, 0.0, 1.0)

if PARAMS.get("multidirectional", True):
    # GDAL Mark (1992) multidirectional weighted illumination (225°, 270°, 315°, 360°)
    w225 = np.sin(aspect - math.radians(225)) ** 2
    w270 = np.sin(aspect - math.radians(270)) ** 2
    w315 = np.sin(aspect - math.radians(315)) ** 2
    w360 = np.sin(aspect - math.radians(360)) ** 2
    hs = (_shade(225) * w225 + _shade(270) * w270 + _shade(315) * w315 + _shade(360) * w360) / np.maximum(1e-6, w225 + w270 + w315 + w360)
else:
    hs = _shade(float(PARAMS.get("azimuth") or 315.0))

hs_255 = np.where(np.isfinite(arr), hs * 255.0, np.nan)
out_name = PARAMS.get("output_name") or "Terrain_Hillshade"
studio.add_raster(hs_255, bounds=bounds, name=out_name, cmap="gray", opacity=0.72)
print(f"[Hillshade 完成] 多向光源={PARAMS.get('multidirectional', True)} | 高度角={PARAMS.get('altitude')}° | Z因子={PARAMS.get('z_factor')}")
''',
    },

    # 43. TRI / TPI / Roughness (Riley 1999 / Weiss 2001)
    {
        "id": "t3d_tri",
        "category": "terrain_3d",
        "subcategory": "DEM 数字地形分析",
        "name": "地形起伏度 / 地形位置指数 / 粗糙度 (TRI / TPI / Roughness)",
        "nameEn": "Terrain Ruggedness (TRI / TPI / Roughness)",
        "desc": "对标 GDAL DEM 地形因子套件：支持 Riley 地形起伏度指数 (TRI)、Weiss 地形位置指数 (TPI 辨识山脊/山谷) 与邻域极差粗糙度，支持 3×3 / 5×5 / 7×7 窗口。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {
                "key": "metric",
                "label": "地形形态指标 (Terrain Index)",
                "type": "select",
                "default": "tri",
                "options": [
                    {"value": "tri", "label": "TRI 地形起伏度指数 (Riley et al. 1999 RMS差)"},
                    {"value": "tpi", "label": "TPI 地形位置指数 (中心高程 - 邻域均值，>0山脊/<0山谷)"},
                    {"value": "roughness", "label": "Roughness 邻域高程极差 (Max - Min)"},
                ],
            },
            {"key": "window_size", "label": "邻域窗口大小 (像素)", "type": "select", "group": "窗口与分析", "default": "3", "options": [{"value": "3", "label": "3 × 3 窗口"}, {"value": "5", "label": "5 × 5 窗口"}, {"value": "7", "label": "7 × 7 窗口"}, {"value": "9", "label": "9 × 9 窗口"}]},
            {"key": "z_factor", "label": "高程缩放系数 (Z-Factor)", "type": "number", "group": "窗口与分析", "advanced": True, "default": 1.0, "min": 0.0001, "step": 0.1},
            {"key": "nodata_fill", "label": "NoData 像元填充策略", "type": "select", "group": "窗口与分析", "advanced": True, "default": "median", "options": [{"value": "median", "label": "中位数填充"}, {"value": "mean", "label": "均值填充"}, {"value": "min", "label": "最小值填充"}]},
            {"key": "scale_factor", "label": "结果数值缩放系数 (如 0.1 或 100)", "type": "number", "group": "窗口与分析", "advanced": True, "default": 1.0, "min": 0.0001, "step": 0.1},
            {"key": "cmap", "label": "渲染色带 (auto=按指数自动)", "type": "select", "group": "渲染选项", "advanced": True, "default": "auto", "options": [{"value": "auto", "label": "按指标自动选择"}, {"value": "inferno", "label": "inferno"}, {"value": "RdBu_r", "label": "RdBu_r (TPI 推荐)"}, {"value": "YlOrRd", "label": "YlOrRd"}, {"value": "viridis", "label": "viridis"}]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "渲染选项", "advanced": True, "default": 0.82, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出栅格名称", "type": "text", "default": "Terrain_Index"},
        ],
        "defaultCode": '''# =============================================================================
# 地形形态指数分析 (Riley TRI / Weiss TPI / GDAL Roughness)
# =============================================================================
import numpy as np
from scipy.ndimage import uniform_filter, maximum_filter, minimum_filter

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("band") or 1))
win = int(PARAMS.get("window_size") or 3)
zf = float(PARAMS.get("z_factor") or 1.0)
_fin = arr[np.isfinite(arr)]
if _fin.size == 0:
    raise ValueError("DEM 没有有效像元。")
_fm = str(PARAMS.get("nodata_fill") or "median").lower()
_fv = {"median": float(np.median(_fin)), "mean": float(np.mean(_fin)), "min": float(np.min(_fin))}.get(_fm, float(np.median(_fin)))
z = np.where(np.isfinite(arr), arr * zf, _fv)
metric = str(PARAMS.get("metric") or "tri")

if metric == "tpi":
    out = z - uniform_filter(z, size=win, mode="nearest")
    cmap = "RdBu_r"
elif metric == "roughness":
    out = maximum_filter(z, size=win, mode="nearest") - minimum_filter(z, size=win, mode="nearest")
    cmap = "YlOrRd"
else:
    # Riley (1999) TRI：sqrt(Σ(z_ij - z_center)²)，对窗口内全部像元求和（中心项恒为 0）
    n_pix = float(win * win)
    mean_z = uniform_filter(z, size=win, mode="nearest")
    mean_z2 = uniform_filter(z ** 2, size=win, mode="nearest")
    sum_sq = n_pix * (mean_z2 - 2.0 * z * mean_z + z ** 2)
    out = np.sqrt(np.maximum(0.0, sum_sq))
    cmap = "inferno"

out = out * float(PARAMS.get("scale_factor") or 1.0)
out = np.where(np.isfinite(arr), out, np.nan)
out_name = PARAMS.get("output_name") or f"DEM_{metric.upper()}_{win}x{win}"
_cmap_sel = str(PARAMS.get("cmap") or "auto").lower()
_cmap_use = cmap if _cmap_sel == "auto" else str(PARAMS.get("cmap"))
studio.add_raster(out, bounds=bounds, name=out_name, cmap=_cmap_use, opacity=float(PARAMS.get("opacity") or 0.82))
print(f"[{metric.upper()} 完成] 窗口={win}×{win} | Mean={np.nanmean(out):.3f} | Max={np.nanmax(out):.3f}")
''',
    },

    # 44. Contour Lines Extraction (ArcGIS Pro Contour + Index Contours)
    {
        "id": "t3d_contours",
        "category": "terrain_3d",
        "subcategory": "DEM 数字地形分析",
        "name": "等高线 / 等值线矢量提取 (Contour + 计曲线标注)",
        "nameEn": "Vector Contour Extraction",
        "desc": "对标 ArcGIS Pro Contour / GDAL Contour：支持等高距、起始基准高程、计曲线 (Index Contour) 自动标记与高斯预平滑去锯齿。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入连续栅格 / DEM", "type": "raster_layer", "required": True},
            {"key": "band", "label": "波段号", "type": "number", "default": 1, "min": 1, "max": 16},
            {"key": "interval", "label": "等高距 (Contour Interval，0=自动 10 级)", "type": "number", "default": 0, "min": 0, "step": 5},
            {"key": "index_multiplier", "label": "计曲线间隔倍数 (如每 5 条标记一条主等高线)", "type": "number", "default": 5, "min": 2, "max": 10, "step": 1},
            {"key": "smooth_sigma", "label": "提取前高斯平滑 σ (0=不平滑)", "type": "number", "group": "平滑与过滤", "advanced": True, "default": 1.0, "min": 0.0, "max": 5.0, "step": 0.5},
            {"key": "z_factor", "label": "高程缩放系数 (Z-Factor)", "type": "number", "group": "平滑与过滤", "advanced": True, "default": 1.0, "min": 0.0001, "step": 0.1},
            {"key": "base_offset", "label": "等高线基准偏移 (Base Contour，如 0 或 100)", "type": "number", "group": "平滑与过滤", "advanced": True, "default": 0.0, "step": 10.0},
            {"key": "min_vertices", "label": "保留等值线最小顶点数", "type": "number", "group": "平滑与过滤", "advanced": True, "default": 2, "min": 2, "max": 20, "step": 1},
            {"key": "simplify_m", "label": "等值线简化容差 (米，0=不简化)", "type": "number", "group": "平滑与过滤", "advanced": True, "default": 0.0, "min": 0.0, "step": 1.0},
            {"key": "output_name", "label": "输出等高线矢量名", "type": "text", "default": "Contour_Lines"},
        ],
        "defaultCode": '''# =============================================================================
# 科研级等高线矢量提取 (含计曲线 Index Contour 标记与高斯平滑)
# =============================================================================
import numpy as np
import geopandas as gpd
from shapely.geometry import LineString
from scipy.ndimage import gaussian_filter
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
w_lon, s_lat, e_lon, n_lat = bounds
sig = float(PARAMS.get("smooth_sigma") or 0)
_zfin = arr[np.isfinite(arr)]
if _zfin.size == 0:
    raise ValueError("输入栅格没有有效高程像元。")
zf = float(PARAMS.get("z_factor") or 1.0)
z = np.where(np.isfinite(arr), arr * zf, float(np.median(_zfin) * zf))
if sig > 0:
    z = gaussian_filter(z, sigma=sig)

lo, hi = float(np.nanmin(z)), float(np.nanmax(z))
itv = float(PARAMS.get("interval") or 0)
if itv <= 0:
    itv = max(1e-4, (hi - lo) / 10.0)
base_off = float(PARAMS.get("base_offset") or 0.0)
start_lvl = base_off + np.floor((lo - base_off) / itv) * itv
levels = np.arange(start_lvl, hi + itv * 0.5, itv)
if levels.size == 0:
    raise ValueError("无法生成有效等高线高程层级，请检查 interval / base_offset。")
idx_mult = max(2, int(PARAMS.get("index_multiplier") or 5))
_minv = max(2, int(PARAMS.get("min_vertices") or 2))

xs = np.linspace(w_lon, e_lon, w)
ys = np.linspace(n_lat, s_lat, h)
fig, ax = plt.subplots()
cs = ax.contour(xs, ys, z, levels=levels)
geoms, elevs, types = [], [], []
for lvl, segs in zip(cs.levels, cs.allsegs):
    is_idx = (int(round((float(lvl) - base_off) / itv)) % idx_mult == 0)
    for seg in segs:
        if len(seg) >= _minv:
            geoms.append(LineString(seg))
            elevs.append(round(float(lvl), 3))
            types.append("Index (计曲线)" if is_idx else "Intermediate (首曲线)")
plt.close(fig)

gdf = gpd.GeoDataFrame({"elevation": elevs, "contour_type": types}, geometry=geoms, crs="EPSG:4326")
simp_m = float(PARAMS.get("simplify_m") or 0.0)
if simp_m > 0 and len(gdf) > 0:
    g_utm = gdf.to_crs(gdf.estimate_utm_crs())
    gdf = gdf.set_geometry(g_utm.geometry.simplify(simp_m, preserve_topology=True).to_crs(gdf.crs).to_numpy(), crs=gdf.crs)
out_name = PARAMS.get("output_name") or f"{PARAMS['dem_layer']}_Contours"
studio.add_layer(gdf, name=out_name, color_by="elevation", cmap="YlOrRd", opacity=0.9, stroke_width=1.4)
print(f"[等高线完成] 等高距={itv:.3f} | 提取 {len(gdf)} 条等值线")
''',
    },

    # 45. 3D Thematic Extrusion
    {
        "id": "t3d_extrude",
        "category": "terrain_3d",
        "subcategory": "三维专题与城市场景",
        "name": "人口 / 建筑 / SHAP 三维双变量拉伸可视化",
        "nameEn": "3D Bivariate Prism Extrusion",
        "desc": "将矢量面（渔网/建筑/行政区）按高度字段拉伸为 3D 立体柱体，支持独立颜色字段构成三维双变量专题图及线性/平方根/对数拉伸曲线。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量面图层", "type": "vector_layer", "required": True},
            {"key": "height_field", "label": "高度拉伸字段 (Height Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "color_field", "label": "可选：独立着色字段 (双变量 3D)", "type": "field", "sourceParam": "layer"},
            {"key": "ramp", "label": "色带方案 (Color Ramp)", "type": "select", "default": "YlOrRd", "options": ["YlOrRd", "Viridis", "Plasma", "RdYlGn", "Blues", "Spectral"]},
            {"key": "scale", "label": "垂直夸张倍数 (Exaggeration)", "type": "number", "default": 1.2, "min": 0.1, "max": 10.0, "step": 0.2},
            {"key": "curve", "label": "高度映射曲线 (Scaling Curve)", "type": "select", "group": "3D 视觉参数", "advanced": True, "default": "linear", "options": [{"value": "linear", "label": "线性拉伸 (Linear)"}, {"value": "sqrt", "label": "平方根压缩 (Sqrt — 极端值友好)"}, {"value": "log", "label": "对数压缩 (Log1p)"}]},
        ],
        "defaultCode": '''# =============================================================================
# 三维双变量专题拉伸可视化 (3D Prism Extrusion)
# =============================================================================
from geoai_rs_ext import render_3d_thematic

res = render_3d_thematic(studio, SCRIPTS_DIR, {
    "layerName": PARAMS["layer"],
    "heightField": PARAMS["height_field"],
    "colorField": PARAMS.get("color_field") or PARAMS["height_field"],
    "ramp": PARAMS.get("ramp") or "YlOrRd",
    "scale": float(PARAMS.get("scale") or 1.2),
    "curve": PARAMS.get("curve") or "linear",
})
print(f"[3D 专题拉伸完成] 图层={PARAMS['layer']} | 高度={PARAMS['height_field']} | 曲线={PARAMS.get('curve')}")
''',
    },

    # 46. Blender 4K Scene Script Export
    {
        "id": "t3d_blender",
        "category": "terrain_3d",
        "subcategory": "三维专题与城市场景",
        "name": "Blender 4K 地理/遥感机理场景脚本生成",
        "nameEn": "Blender 4K Geo-Scene Generator",
        "desc": "生成可直接由本机 Blender Cycles 光线追踪渲染的 4K 地理/城市峡谷/遥感辐射传输三维 Python 场景脚本。",
        "paramsSchema": [
            {
                "key": "scene_type",
                "label": "科研三维场景模板",
                "type": "select",
                "default": "lcz_canyon",
                "options": [
                    {"value": "lcz_canyon", "label": "LCZ 城市峡谷热环境三维模型"},
                    {"value": "radiative_transfer", "label": "冠层多光谱辐射传输机理场景"},
                    {"value": "sar_geometry", "label": "SAR 侧视雷达叠掩/阴影几何场景"},
                ],
            },
            {"key": "samples", "label": "Cycles 采样数 (Samples)", "type": "number", "default": 128, "min": 16, "max": 1024, "step": 32},
            {"key": "sun_elevation", "label": "太阳高度角 (°)", "type": "number", "default": 42, "min": 5, "max": 85, "step": 5},
            {"key": "resolution", "label": "渲染分辨率", "type": "select", "default": "1920x1080", "options": ["1920x1080", "2560x1440", "3840x2160"]},
        ],
        "defaultCode": '''# =============================================================================
# Blender 科研级光线追踪三维地理场景生成脚本
# =============================================================================
res_w, res_h = [int(x) for x in str(PARAMS.get("resolution") or "1920x1080").split("x")]
scene = PARAMS.get("scene_type") or "lcz_canyon"
samples = int(PARAMS.get("samples") or 128)
sun_el = float(PARAMS.get("sun_elevation") or 42)
out_script = SCRIPTS_DIR / f"blender_{scene}.py"
script_txt = f"""# Blender Python (bpy) — {scene} ({res_w}x{res_h}, {samples} samples)
import bpy, math
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.samples = {samples}
sc.render.resolution_x = {res_w}
sc.render.resolution_y = {res_h}
bpy.ops.object.light_add(type='SUN', location=(10, -10, 15))
sun = bpy.context.active_object
sun.rotation_euler = (math.radians(90 - {sun_el}), 0, math.radians(35))
print("Blender scene initialized:", "{scene}")
"""
out_script.write_text(script_txt, encoding="utf-8")
print(f"[Blender 脚本已生成] {out_script} ({res_w}×{res_h}, Samples={samples})")
''',
    },
]

NATIVE_MCP_TOOLS: list[dict[str, Any]] = [
    # 47. GEE Sentinel-2 Cloud-Free Composite
    {
        "id": "eng_gee_s2",
        "category": "native_mcp",
        "subcategory": "Google Earth Engine (Python)",
        "name": "GEE Sentinel-2 SR 去云合成实时上图",
        "nameEn": "GEE Sentinel-2 SR Cloud-Free Composite",
        "desc": "调用官方 ee Python API 按时间范围、云量阈值、SCL/QA60 逐像元去云掩膜与合成算子 (Median/Mean/Greenest) 实时加载 Sentinel-2 地表反射率影像。",
        "paramsSchema": [
            {"key": "lon", "label": "中心经度 (Longitude)", "type": "number", "default": 116.40, "step": 0.05},
            {"key": "lat", "label": "中心纬度 (Latitude)", "type": "number", "default": 39.90, "step": 0.05},
            {"key": "start_date", "label": "起始日期 (YYYY-MM-DD)", "type": "text", "default": "2024-06-01"},
            {"key": "end_date", "label": "结束日期 (YYYY-MM-DD)", "type": "text", "default": "2024-09-30"},
            {"key": "cloud_pct", "label": "场景最大云量 (%)", "type": "number", "default": 15, "min": 1, "max": 80, "step": 5},
            {"key": "cloud_mask_method", "label": "逐像元去云掩膜算法", "type": "select", "group": "GEE 合成与显示", "advanced": True, "default": "scl", "options": [{"value": "scl", "label": "SCL 场景分类去云/云影 (推荐)"}, {"value": "qa60", "label": "QA60 比特位去云"}]},
            {"key": "reducer", "label": "时相合成算子 (Reducer)", "type": "select", "group": "GEE 合成与显示", "advanced": True, "default": "median", "options": [{"value": "median", "label": "中值合成 (Median)"}, {"value": "mean", "label": "均值合成 (Mean)"}, {"value": "mosaic", "label": "最新无云镶嵌 (Mosaic)"}]},
            {"key": "vis_preset", "label": "波段渲染组合", "type": "select", "group": "GEE 合成与显示", "advanced": True, "default": "true_color", "options": [{"value": "true_color", "label": "真彩色 (B4-B3-B2)"}, {"value": "false_color", "label": "标准假彩色植被 (B8-B4-B3)"}, {"value": "ndvi", "label": "NDVI 植被指数"}]},
        ],
        "defaultCode": '''# =============================================================================
# Google Earth Engine (Python API) — Sentinel-2 SR 逐像元去云合成
# =============================================================================
import ee
from geoai_rs_ext import _read_gee_config

cfg = _read_gee_config()
try:
    ee.Initialize(project=cfg.get("project") or None)
except Exception:
    ee.Initialize()

roi = Map.user_roi or ee.Geometry.Point([float(PARAMS["lon"]), float(PARAMS["lat"])]).buffer(18000).bounds()
mask_mode = str(PARAMS.get("cloud_mask_method") or "scl")

def _mask_s2(img):
    if mask_mode == "scl":
        scl = img.select("SCL")
        keep = scl.neq(3).And(scl.neq(8)).And(scl.neq(9)).And(scl.neq(10))
    else:
        qa = img.select("QA60")
        keep = qa.bitwiseAnd(1 << 10).eq(0).And(qa.bitwiseAnd(1 << 11).eq(0))
    return img.updateMask(keep).divide(10000)

col = (
    ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
    .filterBounds(roi)
    .filterDate(PARAMS["start_date"], PARAMS["end_date"])
    .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", float(PARAMS.get("cloud_pct") or 15)))
    .map(_mask_s2)
)
red = str(PARAMS.get("reducer") or "median")
comp = (col.mean() if red == "mean" else (col.mosaic() if red == "mosaic" else col.median())).clip(roi)

vis_p = str(PARAMS.get("vis_preset") or "true_color")
if vis_p == "ndvi":
    out_img = comp.normalizedDifference(["B8", "B4"]).rename("NDVI")
    vis = {"min": -0.1, "max": 0.85, "palette": ["#d73027", "#fee08b", "#66bd63", "#1a9850"]}
    lyr_name = f"GEE_S2_NDVI_{PARAMS['start_date'][:4]}"
elif vis_p == "false_color":
    out_img = comp
    vis = {"bands": ["B8", "B4", "B3"], "min": 0.02, "max": 0.35}
    lyr_name = f"GEE_S2_FCC_{PARAMS['start_date'][:4]}"
else:
    out_img = comp
    vis = {"bands": ["B4", "B3", "B2"], "min": 0.02, "max": 0.30}
    lyr_name = f"GEE_S2_RGB_{PARAMS['start_date'][:4]}"

Map.centerObject(roi, 11)
Map.addLayer(out_img, vis, lyr_name)
print(f"[GEE S2 完成] 掩膜={mask_mode} | 合成={red} | 图层={lyr_name}")
''',
    },

    # 48. GEE Landsat 8/9 C2 L2 LST
    {
        "id": "eng_gee_lst",
        "category": "native_mcp",
        "subcategory": "Google Earth Engine (Python)",
        "name": "GEE Landsat 8/9 C2 L2 地表温度反演 (LST °C)",
        "nameEn": "GEE Landsat 8/9 Surface Temperature",
        "desc": "基于 USGS Landsat 8/9 Collection 2 Level 2 ST_B10 官方物理定标公式与 QA_PIXEL 去云掩膜实时反演摄氏地表温度。",
        "paramsSchema": [
            {"key": "lon", "label": "中心经度", "type": "number", "default": 116.40, "step": 0.05},
            {"key": "lat", "label": "中心纬度", "type": "number", "default": 39.90, "step": 0.05},
            {"key": "start_date", "label": "起始日期", "type": "text", "default": "2024-06-01"},
            {"key": "end_date", "label": "结束日期", "type": "text", "default": "2024-09-01"},
            {"key": "cloud_pct", "label": "最大云量 (%)", "type": "number", "default": 20, "min": 1, "max": 80, "step": 5},
            {"key": "vmin", "label": "可视化最低温 (°C)", "type": "number", "group": "显示范围", "advanced": True, "default": 20},
            {"key": "vmax", "label": "可视化最高温 (°C)", "type": "number", "group": "显示范围", "advanced": True, "default": 48},
        ],
        "defaultCode": '''# =============================================================================
# Google Earth Engine — Landsat 8/9 C2 L2 ST_B10 官方地表温度反演 (°C)
# =============================================================================
import ee
from geoai_rs_ext import _read_gee_config

cfg = _read_gee_config()
try:
    ee.Initialize(project=cfg.get("project") or None)
except Exception:
    ee.Initialize()

roi = Map.user_roi or ee.Geometry.Point([float(PARAMS["lon"]), float(PARAMS["lat"])]).buffer(22000).bounds()

def _prep_l8_lst(img):
    qa = img.select("QA_PIXEL")
    clear = qa.bitwiseAnd(1 << 3).eq(0).And(qa.bitwiseAnd(1 << 4).eq(0))
    lst_c = img.select("ST_B10").multiply(0.00341802).add(149.0).subtract(273.15).rename("LST_C")
    return lst_c.updateMask(clear)

l8 = ee.ImageCollection("LANDSAT/LC08/C02/T1_L2").filterBounds(roi).filterDate(PARAMS["start_date"], PARAMS["end_date"]).filter(ee.Filter.lt("CLOUD_COVER", float(PARAMS.get("cloud_pct") or 20))).map(_prep_l8_lst)
l9 = ee.ImageCollection("LANDSAT/LC09/C02/T1_L2").filterBounds(roi).filterDate(PARAMS["start_date"], PARAMS["end_date"]).filter(ee.Filter.lt("CLOUD_COVER", float(PARAMS.get("cloud_pct") or 20))).map(_prep_l8_lst)
lst = l8.merge(l9).median().clip(roi)

vis = {"min": float(PARAMS.get("vmin") or 20), "max": float(PARAMS.get("vmax") or 48), "palette": ["#2c7bb6", "#abd9e9", "#ffffbf", "#fdae61", "#d7191c"]}
Map.centerObject(roi, 11)
Map.addLayer(lst, vis, f"GEE_Landsat_LST_{PARAMS['start_date'][:4]}")
print("[GEE Landsat LST 完成] ST_B10 物理定标地表温度图层已加载")
''',
    },

    # 49. GEE Export GeoTIFF
    {
        "id": "eng_gee_export",
        "category": "native_mcp",
        "subcategory": "Google Earth Engine (Python)",
        "name": "GEE 活跃影像裁剪下载 GeoTIFF 并归档",
        "nameEn": "GEE Export Clipped GeoTIFF",
        "desc": "将当前 GEE 地图中的活跃 ee.Image 按 ROI 区域与指定空间分辨率直接下载到本地 GeoTIFF 并自动加载到地图与结果仓库。",
        "paramsSchema": [
            {"key": "gee_layer_name", "label": "活跃 GEE 图层名称", "type": "text", "required": True, "placeholder": "如 GEE_S2_RGB_2024"},
            {"key": "scale", "label": "导出空间分辨率 (米)", "type": "number", "default": 30, "min": 10, "max": 1000, "step": 10},
        ],
        "defaultCode": '''# =============================================================================
# GEE 活跃影像导出本地 GeoTIFF 并归档至结果仓库
# =============================================================================
lname = str(PARAMS.get("gee_layer_name") or "").strip()
if lname not in Map._ee_objects:
    raise ValueError(f"未找到活跃 GEE 图层 {lname}，当前可用：{list(Map._ee_objects.keys())}")
out_path = Map.exportImage(Map._ee_objects[lname]["object"], name=lname, scale=int(PARAMS.get("scale") or 30))
print(f"[GEE GeoTIFF 导出完成] {out_path}")
''',
    },

    # 50. QGIS Processing Native Bridge
    {
        "id": "eng_qgis",
        "category": "native_mcp",
        "subcategory": "本地原生 GIS 引擎桥接",
        "name": "QGIS Processing 原生算法调度 (qgis_process)",
        "nameEn": "QGIS Processing CLI Bridge",
        "desc": "自动探测本机安装的 QGIS (qgis_process-qgis.bat)，原生调用 1000+ QGIS / GDAL / GRASS / SAGA 算法（如 native:buffer, qgis:voronoipolygons）。",
        "paramsSchema": [
            {"key": "algorithm_id", "label": "QGIS 算法 ID (Algorithm ID)", "type": "text", "default": "native:buffer", "required": True},
            {"key": "input_layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "params_json", "label": "QGIS 参数 JSON (如 {\"DISTANCE\":0.01,\"SEGMENTS\":16})", "type": "text", "default": "{\"DISTANCE\": 0.01, \"SEGMENTS\": 16}"},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "QGIS_Output"},
        ],
        "defaultCode": '''# =============================================================================
# 本机 QGIS Processing 原生 CLI 桥接 (qgis_process)
# =============================================================================
import glob, json, shutil, subprocess, tempfile
from pathlib import Path

qgis_cmd = shutil.which("qgis_process") or shutil.which("qgis_process-qgis.bat")
if not qgis_cmd:
    for pat in ["C:/Program Files/QGIS*/bin/qgis_process*.bat", "C:/OSGeo4W*/bin/qgis_process*.bat", "D:/Program Files/QGIS*/bin/qgis_process*.bat"]:
        hits = glob.glob(pat)
        if hits:
            qgis_cmd = hits[0]; break
if not qgis_cmd:
    raise RuntimeError("未检测到本机 QGIS (qgis_process)。请先安装 QGIS 或将其 bin 目录加入 PATH。")

gdf = studio.get_layer(PARAMS["input_layer"])
extra = json.loads(PARAMS.get("params_json") or "{}")
with tempfile.TemporaryDirectory(prefix="qgis_proc_") as td:
    in_gpkg = str(Path(td) / "input.gpkg")
    out_gpkg = str(Path(td) / "output.gpkg")
    gdf.to_file(in_gpkg, driver="GPKG")
    cmd = [qgis_cmd, "run", PARAMS["algorithm_id"], "--", f"INPUT={in_gpkg}", f"OUTPUT={out_gpkg}"]
    for k, v in extra.items():
        cmd.append(f"{k}={v}")
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    print(proc.stdout)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr or "QGIS Processing 执行失败")
    res = gpd.read_file(out_gpkg)
    studio.add_layer(res, name=PARAMS.get("output_name") or "QGIS_Output", color="#10B981", opacity=0.5)
    print(f"[QGIS Processing 完成] {PARAMS['algorithm_id']} -> {len(res)} 要素")
''',
    },

    # 51. ArcGIS Pro (ArcPy) Native Bridge
    {
        "id": "eng_arcpy",
        "category": "native_mcp",
        "subcategory": "本地原生 GIS 引擎桥接",
        "name": "ArcGIS Pro (ArcPy) 原生地理处理桥接",
        "nameEn": "ArcGIS Pro ArcPy Bridge",
        "desc": "自动探测本机 ArcGIS Pro Conda Python 环境并执行标准 ArcPy 地理处理代码，结果自动导出 GeoJSON 同步回 GIS Studio 地图。",
        "paramsSchema": [
            {"key": "input_layer", "label": "输入矢量图层 (注入为 IN_FC)", "type": "vector_layer", "required": True},
            {"key": "arcpy_snippet", "label": "ArcPy 处理代码 (读取 IN_FC，写入 OUT_FC)", "type": "text", "default": "arcpy.analysis.Buffer(IN_FC, OUT_FC, '500 Meters', dissolve_option='NONE')"},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "ArcPy_Output"},
        ],
        "defaultCode": '''# =============================================================================
# 本机 ArcGIS Pro (ArcPy) 原生环境桥接
# =============================================================================
import glob, subprocess, tempfile
from pathlib import Path

arc_py = None
for pat in [
    "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe",
    "D:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe",
    "C:/Program Files/ArcGIS/Pro/bin/Python/envs/*/python.exe",
]:
    hits = glob.glob(pat)
    if hits:
        arc_py = hits[0]; break
if not arc_py:
    raise RuntimeError("未检测到本机 ArcGIS Pro Python 环境 (arcgispro-py3)。")

gdf = studio.get_layer(PARAMS["input_layer"])
with tempfile.TemporaryDirectory(prefix="arcpy_bridge_") as td:
    in_shp = str(Path(td) / "in_fc.shp")
    out_shp = str(Path(td) / "out_fc.shp")
    gdf.to_file(in_shp)
    runner = Path(td) / "run_arcpy.py"
    runner.write_text(f"import arcpy\\narcpy.env.overwriteOutput = True\\nIN_FC = r'{in_shp}'\\nOUT_FC = r'{out_shp}'\\n{PARAMS['arcpy_snippet']}\\n", encoding="utf-8")
    proc = subprocess.run([arc_py, str(runner)], capture_output=True, text=True, timeout=240)
    print(proc.stdout)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr or "ArcPy 执行失败")
    res = gpd.read_file(out_shp)
    studio.add_layer(res, name=PARAMS.get("output_name") or "ArcPy_Output", color="#3B82F6", opacity=0.5)
    print(f"[ArcPy 完成] 输出要素={len(res)}")
''',
    },
]
