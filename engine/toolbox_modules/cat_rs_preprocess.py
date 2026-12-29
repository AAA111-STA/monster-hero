"""Remote Sensing Image Preprocessing Tools (atmospheric correction, cloud masking,
band subsetting, histogram matching, radiometric enhancement, topographic correction).

Category: rs — complements Radiometric Calibration / Reprojection / Mosaic / Pansharpen /
Spectral Indices / Terrain tools with ENVI / SNAP / QGIS-style preprocessing workflows.
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS


RS_PREPROCESS_TOOLS: list[dict[str, Any]] = [
    # P1. Atmospheric correction
    {
        "id": "rs_atmospheric_correction",
        "category": "rs",
        "subcategory": "辐射定标与大气校正",
        "name": "大气校正与地表反射率反演 (TOA / DOS / IDOS / 经验线性)",
        "nameEn": "Atmospheric Correction (TOA / DOS / IDOS / Empirical Line)",
        "desc": "对标 ENVI / SNAP 大气校正流程：先按 scale_factor / offset / 太阳高度角 / 日地距离把输入转换为 TOA 表观反射率，再按所选方法反演地表反射率——TOA（仅定标）、DOS 暗像元扣除法（自动取暗目标分位数或手动程辐射）、IDOS 改进暗像元法（扣程辐射 + 瑞利/气溶胶/水汽透过率）、经验线性法（暗/亮端元锚定参考反射率）。支持多波段 GeoTIFF 输出、逐波段前/后统计对比、NDVI 校正前后变化与分布图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "处理波段 (0=全部波段)", "type": "number", "default": 0, "min": 0, "max": 32, "step": 1},
            {
                "key": "method",
                "label": "大气校正方法 (Method)",
                "type": "select",
                "default": "idos",
                "options": [
                    {"value": "toa", "label": "TOA 表观反射率（仅定标，不做大气去除）"},
                    {"value": "dos", "label": "DOS 暗像元法（Dark Object Subtraction）"},
                    {"value": "idos", "label": "IDOS 改进暗像元法（程辐射 + 透过率）"},
                    {"value": "empirical_line", "label": "经验线性法（暗/亮端元映射参考反射率）"},
                ],
            },
            {"key": "scale_factor", "label": "DN → 反射率缩放系数 (如 S2=0.0001, 已定标=1)", "type": "number", "group": "输入定标", "default": 1.0, "step": 0.0001},
            {"key": "offset", "label": "输入偏移量 offset (如 Landsat C2 = -0.2)", "type": "number", "group": "输入定标", "advanced": True, "default": 0.0, "step": 0.001},
            {"key": "sun_elevation", "label": "太阳高度角 (°，90=不校正)", "type": "number", "group": "输入定标", "default": 90.0, "min": 5.0, "max": 90.0, "step": 0.5},
            {"key": "earth_sun_distance", "label": "日地距离 (AU，1=平均距离)", "type": "number", "group": "输入定标", "advanced": True, "default": 1.0, "min": 0.9, "max": 1.1, "step": 0.001},
            {
                "key": "path_mode",
                "label": "程辐射确定方式 (DOS/IDOS)",
                "type": "select",
                "group": "暗像元与大气参数",
                "default": "auto_dark",
                "options": [
                    {"value": "auto_dark", "label": "自动：逐波段暗目标分位数估计"},
                    {"value": "manual", "label": "手动：使用下方程辐射值"},
                ],
            },
            {"key": "manual_path_radiance", "label": "手动程辐射值 (反射率量纲，如 0.01)", "type": "number", "group": "暗像元与大气参数", "default": 0.01, "min": 0.0, "max": 0.5, "step": 0.005},
            {"key": "dark_object_percentile", "label": "暗目标分位数 (%)", "type": "number", "group": "暗像元与大气参数", "default": 1.0, "min": 0.1, "max": 10.0, "step": 0.1},
            {"key": "rayleigh_transmittance", "label": "瑞利散射透过率 T_rayleigh (IDOS)", "type": "number", "group": "暗像元与大气参数", "advanced": True, "default": 0.98, "min": 0.5, "max": 1.0, "step": 0.01},
            {"key": "aerosol_transmittance", "label": "气溶胶透过率 T_aerosol (IDOS)", "type": "number", "group": "暗像元与大气参数", "advanced": True, "default": 0.90, "min": 0.3, "max": 1.0, "step": 0.01},
            {"key": "water_transmittance", "label": "水汽透过率 T_water (IDOS)", "type": "number", "group": "暗像元与大气参数", "advanced": True, "default": 1.0, "min": 0.5, "max": 1.0, "step": 0.01},
            {"key": "empirical_dark_pct", "label": "经验线性：暗端元分位数 (%)", "type": "number", "group": "经验线性参数", "advanced": True, "default": 1.0, "min": 0.1, "max": 10.0, "step": 0.1},
            {"key": "empirical_bright_pct", "label": "经验线性：亮端元分位数 (%)", "type": "number", "group": "经验线性参数", "advanced": True, "default": 99.0, "min": 90.0, "max": 99.9, "step": 0.1},
            {"key": "empirical_dark_reflectance", "label": "经验线性：暗端元参考反射率 (如暗水体 0.01)", "type": "number", "group": "经验线性参数", "advanced": True, "default": 0.01, "min": 0.0, "max": 1.0, "step": 0.005},
            {"key": "empirical_bright_reflectance", "label": "经验线性：亮端元参考反射率 (如裸地/建筑 0.45)", "type": "number", "group": "经验线性参数", "advanced": True, "default": 0.45, "min": 0.0, "max": 1.0, "step": 0.01},
            {"key": "clip_range", "label": "将反演反射率裁剪至 [clip_min, clip_max]", "type": "boolean", "group": "输出控制", "default": True},
            {"key": "clip_min", "label": "反射率下限", "type": "number", "group": "输出控制", "advanced": True, "default": 0.0, "min": -0.2, "max": 0.5, "step": 0.01},
            {"key": "clip_max", "label": "反射率上限", "type": "number", "group": "输出控制", "advanced": True, "default": 1.2, "min": 0.5, "max": 2.0, "step": 0.05},
            {"key": "ndvi_red_band", "label": "NDVI 红光波段号 (0=不计算)", "type": "number", "group": "输出控制", "advanced": True, "default": 3, "min": 0, "max": 32, "step": 1},
            {"key": "ndvi_nir_band", "label": "NDVI 近红外波段号 (0=不计算)", "type": "number", "group": "输出控制", "advanced": True, "default": 4, "min": 0, "max": 32, "step": 1},
            {"key": "display_rgb", "label": "RGB 显示波段 (输入顺序, 如 3,2,1)", "type": "text", "group": "输出控制", "advanced": True, "default": "3,2,1"},
            {"key": "cmap", "label": "单波段显示色带", "type": "select", "group": "输出控制", "advanced": True, "default": "RdYlGn", "options": ["RdYlGn", "viridis", "YlOrRd", "Blues", "coolwarm", "gray"]},
            {"key": "output_name", "label": "输出地表反射率图层名称", "type": "text", "default": "Surface_Reflectance"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 大气校正与地表反射率反演 (TOA / DOS / IDOS / 经验线性)
# =============================================================================
import math
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_bounds
from results_vault import create_item_dir

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None or stack.ndim != 3:
    raise ValueError("无法读取多波段栅格堆栈。")
nb, h, w = stack.shape
band_req = int(PARAMS.get("band",0))
sel_bands = list(range(1, nb + 1)) if band_req <= 0 else [max(1, min(nb, band_req))]

method = str(PARAMS.get("method") or "idos").lower()
scale = float(PARAMS.get("scale_factor",1.0))
offset = float(PARAMS.get("offset",0.0))
sun_el = max(5.0, min(90.0, float(PARAMS.get("sun_elevation",90.0))))
d_au = max(0.9, float(PARAMS.get("earth_sun_distance",1.0)))
sin_sun = math.sin(math.radians(sun_el))
path_mode = str(PARAMS.get("path_mode") or "auto_dark").lower()
manual_path = float(PARAMS.get("manual_path_radiance",0.0))
dark_pct = float(PARAMS.get("dark_object_percentile",1.0))
t_ray = float(PARAMS.get("rayleigh_transmittance",0.98))
t_aer = float(PARAMS.get("aerosol_transmittance",0.90))
t_wat = float(PARAMS.get("water_transmittance",1.0))
emp_lo_pct = float(PARAMS.get("empirical_dark_pct",1.0))
emp_hi_pct = float(PARAMS.get("empirical_bright_pct",99.0))
emp_lo_ref = float(PARAMS.get("empirical_dark_reflectance",0.01))
emp_hi_ref = float(PARAMS.get("empirical_bright_reflectance",0.45))
clip_range = bool(PARAMS.get("clip_range", True))
clip_min = float(PARAMS.get("clip_min",0.0))
clip_max = float(PARAMS.get("clip_max",1.2))

orig_names = list(meta.get("bandNames") or [])
out_bands = []
out_names = []
stats_rows = []

toa_means, corr_means = [], []
first_band_hist = None

for bi in sel_bands:
    dn = stack[bi - 1].astype(np.float64)
    valid = np.isfinite(dn)
    bname = str(orig_names[bi - 1]) if bi - 1 < len(orig_names) and orig_names[bi - 1] else f"Band_{bi}"

    # 1) DN -> TOA reflectance: scale*dn+offset, 日地距离与太阳高度角余弦校正
    toa = dn * scale + offset
    toa = toa * (d_au * d_au)
    if sun_el < 90.0:
        toa = toa / sin_sun
    toa_v = toa[valid]
    if toa_v.size == 0:
        out_bands.append(np.full((h, w), np.nan))
        out_names.append(bname)
        continue

    if method == "toa":
        rho = toa.copy()
        path_val, trans_val = 0.0, 1.0
    elif method in ("dos", "idos"):
        path_val = manual_path if path_mode == "manual" else float(np.percentile(toa_v, dark_pct))
        if method == "idos":
            trans_val = max(0.05, t_ray * t_aer * t_wat)
            rho = (toa - path_val) / trans_val
        else:
            trans_val = 1.0
            rho = toa - path_val
    elif method == "empirical_line":
        lo, hi = np.percentile(toa_v, [emp_lo_pct, emp_hi_pct])
        gain_g = (emp_hi_ref - emp_lo_ref) / max(1e-9, float(hi - lo))
        rho = emp_lo_ref + (toa - lo) * gain_g
        path_val, trans_val = float(lo), gain_g
    else:
        raise ValueError(f"未知大气校正方法: {method}")

    if clip_range:
        rho = np.clip(rho, clip_min, clip_max)
    rho = np.where(valid, rho, np.nan)
    out_bands.append(rho)
    out_names.append(bname)

    rv = rho[valid]
    stats_rows.append({
        "Band": bi,
        "Band_Name": bname,
        "TOA_Min": round(float(toa_v.min()), 5),
        "TOA_Mean": round(float(toa_v.mean()), 5),
        "Path_Radiance": round(float(path_val), 5),
        "Transmittance_or_Gain": round(float(trans_val), 5),
        "Corrected_Min": round(float(rv.min()), 5),
        "Corrected_Mean": round(float(rv.mean()), 5),
        "Corrected_Std": round(float(rv.std()), 5),
        "Corrected_Max": round(float(rv.max()), 5),
    })
    toa_means.append(float(toa_v.mean()))
    corr_means.append(float(rv.mean()))
    if first_band_hist is None:
        first_band_hist = (toa_v, rv, bname)

if not out_bands:
    raise ValueError("没有可处理的波段。")

out_stack = np.stack(out_bands, axis=0)
out_name = str(PARAMS.get("output_name") or "Surface_Reflectance")
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_atmcorr")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=h, width=w, count=len(out_bands),
    dtype="float32", crs=bounds.crs, transform=bounds.transform,
    nodata=-9999.0, compress="lzw",
) as dst:
    dst.write(np.where(np.isfinite(out_stack), out_stack, -9999.0).astype(np.float32))
    for i, bn in enumerate(out_names):
        dst.set_band_description(i + 1, bn)

rgb_list = None
if len(out_bands) >= 3:
    try:
        cand = [int(x.strip()) for x in str(PARAMS.get("display_rgb") or "3,2,1").split(",") if x.strip()]
        rgb_list = [max(1, min(len(out_bands), x)) for x in cand[:3]]
        if len(rgb_list) != 3:
            rgb_list = [min(3, len(out_bands)), min(2, len(out_bands)), 1]
    except Exception:
        rgb_list = [3, 2, 1]
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=rgb_list, stretch="p2_98", opacity=0.86)
else:
    studio.add_raster(str(out_tif), name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlGn"), opacity=0.86)

# NDVI 校正前后对比（可选）
ndvi_before, ndvi_after = None, None
red_b = int(PARAMS.get("ndvi_red_band",0))
nir_b = int(PARAMS.get("ndvi_nir_band",0))
if 1 <= red_b <= len(out_bands) and 1 <= nir_b <= len(out_bands) and red_b != nir_b:
    ri, ni = red_b - 1, nir_b - 1
    # 校正前近似 NDVI 使用 TOA 反射率（重新按波段复核）
    def _to_toa(bi):
        z = stack[bi - 1].astype(np.float64) * scale + offset
        z = z * (d_au * d_au)
        if sun_el < 90.0:
            z = z / sin_sun
        return z
    tb_red, tb_nir = _to_toa(red_b), _to_toa(nir_b)
    with np.errstate(divide="ignore", invalid="ignore"):
        ndvi_before = (tb_nir - tb_red) / (tb_nir + tb_red + 1e-8)
        ndvi_after = (out_bands[ni] - out_bands[ri]) / (out_bands[ni] + out_bands[ri] + 1e-8)
    ndvi_before = np.where(np.isfinite(ndvi_before), np.clip(ndvi_before, -1, 1), np.nan)
    ndvi_after = np.where(np.isfinite(ndvi_after), np.clip(ndvi_after, -1, 1), np.nan)

# 出版级三面板图：均值对比 / 首波段直方图 / NDVI 对比
dpi, lang = _setup_journal_style(PARAMS)
fig, axes = plt.subplots(1, 3, figsize=(12.6, 3.9))
ax = axes[0]
x = np.arange(len(stats_rows))
ax.bar(x - 0.18, [r["TOA_Mean"] for r in stats_rows], width=0.36, color="#94A3B8", edgecolor="#1E293B", lw=0.5, label="TOA" if lang == "en" else "TOA 表观反射率")
ax.bar(x + 0.18, [r["Corrected_Mean"] for r in stats_rows], width=0.36, color="#10B981", edgecolor="#1E293B", lw=0.5, label="Corrected" if lang == "en" else "大气校正后")
ax.set_xticks(x)
ax.set_xticklabels([r["Band_Name"] for r in stats_rows], rotation=30, ha="right", fontsize=8)
ax.set_ylabel("Mean Reflectance" if lang == "en" else "波段均值 (反射率)")
ax.set_title("Band Mean Before / After" if lang == "en" else "逐波段校正前后均值对比", fontsize=10, fontweight="bold")
ax.legend(fontsize=8, frameon=False)
ax.grid(True, axis="y", linestyle="--")

ax = axes[1]
if first_band_hist is not None:
    tb_v, rb_v, bn = first_band_hist
    lo = float(np.percentile(tb_v, 0.5)); hi = float(np.percentile(tb_v, 99.5))
    ax.hist(np.clip(tb_v, lo, hi), bins=45, color="#94A3B8", alpha=0.7, label="TOA")
    lo2 = float(np.percentile(rb_v, 0.5)); hi2 = float(np.percentile(rb_v, 99.5))
    ax.hist(np.clip(rb_v, lo2, hi2), bins=45, color="#10B981", alpha=0.55, label="Corrected" if lang == "en" else "校正后")
    ax.set_title(f"Band {bn} Distribution" if lang == "en" else f"{bn} 反射率分布变化", fontsize=10, fontweight="bold")
    ax.set_xlabel("Reflectance" if lang == "en" else "反射率")
    ax.set_ylabel("Pixel Count" if lang == "en" else "像元数")
    ax.legend(fontsize=8, frameon=False)
    ax.grid(True, linestyle="--")

ax = axes[2]
if ndvi_before is not None and ndvi_after is not None:
    vb = ndvi_before[np.isfinite(ndvi_before)]
    va = ndvi_after[np.isfinite(ndvi_after)]
    ax.hist(vb, bins=45, range=(-1, 1), color="#F59E0B", alpha=0.6, label="TOA NDVI")
    ax.hist(va, bins=45, range=(-1, 1), color="#0EA5E9", alpha=0.55, label="Corrected NDVI" if lang == "en" else "校正后 NDVI")
    ax.set_title("NDVI Before / After" if lang == "en" else "NDVI 校正前后分布", fontsize=10, fontweight="bold")
    ax.set_xlabel("NDVI"); ax.set_ylabel("Pixel Count" if lang == "en" else "像元数")
    ax.legend(fontsize=8, frameon=False)
    ax.grid(True, linestyle="--")
else:
    ax.text(0.5, 0.5, "NDVI bands not configured" if lang == "en" else "未配置 NDVI 波段", ha="center", va="center", transform=ax.transAxes, color="#64748B")
    ax.axis("off")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

metrics = [
    {"label": "校正方法", "value": method.upper(), "tone": "accent"},
    {"label": "处理波段数", "value": len(out_bands), "tone": "info"},
    {"label": "首波段均值变化", "value": f"{toa_means[0]:.4f} → {corr_means[0]:.4f}", "tone": "good"},
]
if ndvi_before is not None and ndvi_after is not None:
    metrics.append({"label": "NDVI 均值变化", "value": f"{float(np.nanmean(ndvi_before)):.3f} → {float(np.nanmean(ndvi_after)):.3f}", "tone": "accent"})

rows = []
for r, before, after in zip(stats_rows, toa_means, corr_means):
    rows.append({
        "波段": f"{r['Band']} · {r['Band_Name']}",
        "TOA 均值": round(before, 4),
        "程辐射/偏移": r["Path_Radiance"],
        "透过率/增益": r["Transmittance_or_Gain"],
        "校正后均值": round(after, 4),
        "校正后标准差": r["Corrected_Std"],
        "校正后范围": f"{r['Corrected_Min']} – {r['Corrected_Max']}",
    })

studio.emit_analytics({
    "toolId": "rs_atmospheric_correction",
    "toolName": "大气校正与地表反射率反演",
    "title": f"大气校正 · {method.upper()} · {len(out_bands)} 波段",
    "metrics": metrics,
    "figures": [{"title": "大气校正前后反射率与 NDVI 对比", "dataUrl": fig_url}],
    "table": {"columns": list(rows[0].keys()) if rows else [], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Atmospheric Correction 完成] 方法={method.upper()} | 波段={len(out_bands)} | 输出={out_name} | 文件={out_tif}")
''',
    },

    # P2. Cloud / cloud shadow detection & removal
    {
        "id": "rs_cloud_mask",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "云与云阴影检测掩膜 (Fmask 风格多阈值法)",
        "nameEn": "Cloud & Cloud Shadow Detection / Masking",
        "desc": "参照 Fmask 多特征阈值法：综合可见光亮度、白度（波段离散度）、NDVI、NDSI（雪/冰排除）、卷云波段与阴影投影暗像元识别云和云阴影，经形态学开闭与最小图斑过滤后输出分类掩膜（0 晴空 / 1 云 / 2 云阴影），并可按掩膜将云与阴影像元置为 NoData 输出去云多波段栅格。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "band_blue", "label": "蓝光波段号 (Blue)", "type": "number", "group": "波段映射", "default": 1, "min": 1, "max": 32, "step": 1},
            {"key": "band_green", "label": "绿光波段号 (Green)", "type": "number", "group": "波段映射", "default": 2, "min": 1, "max": 32, "step": 1},
            {"key": "band_red", "label": "红光波段号 (Red)", "type": "number", "group": "波段映射", "default": 3, "min": 1, "max": 32, "step": 1},
            {"key": "band_nir", "label": "近红外波段号 (NIR)", "type": "number", "group": "波段映射", "default": 4, "min": 1, "max": 32, "step": 1},
            {"key": "band_swir", "label": "短波红外波段号 (SWIR1，0=无)", "type": "number", "group": "波段映射", "default": 5, "min": 0, "max": 32, "step": 1},
            {"key": "band_cirrus", "label": "卷云波段号 (Cirrus，0=无，如 S2 B10)", "type": "number", "group": "波段映射", "advanced": True, "default": 0, "min": 0, "max": 32, "step": 1},
            {"key": "reflectance_scale", "label": "输入反射率缩放系数 (DN→反射率，如 S2=0.0001，已是反射率=1)", "type": "number", "group": "波段映射", "advanced": True, "default": 1.0, "step": 0.0001},
            {"key": "brightness_thresh", "label": "可见光平均亮度阈值 (大于判为候选云)", "type": "number", "group": "云检测阈值", "default": 0.22, "min": 0.02, "max": 1.0, "step": 0.01},
            {"key": "whiteness_thresh", "label": "白度阈值 (可见光标准差/均值，小于判为白云)", "type": "number", "group": "云检测阈值", "default": 0.22, "min": 0.0, "max": 0.6, "step": 0.01},
            {"key": "ndvi_cloud_thresh", "label": "NDVI 云上限 (NDVI 小于该值判为候选云)", "type": "number", "group": "云检测阈值", "default": 0.30, "min": -0.5, "max": 0.8, "step": 0.02},
            {"key": "ndsi_snow_thresh", "label": "NDSI 积雪排除阈值 (大于该值视为积雪，需 SWIR)", "type": "number", "group": "云检测阈值", "advanced": True, "default": 0.40, "min": 0.0, "max": 1.0, "step": 0.02},
            {"key": "cirrus_thresh", "label": "卷云波段阈值 (有卷云波段时生效)", "type": "number", "group": "云检测阈值", "advanced": True, "default": 0.015, "min": 0.0, "max": 0.2, "step": 0.005},
            {"key": "n_iters", "label": "形态学开闭迭代次数", "type": "number", "group": "形态学与阴影", "advanced": True, "default": 1, "min": 0, "max": 5, "step": 1},
            {"key": "min_cloud_px", "label": "最小云图斑像元数 (去碎云)", "type": "number", "group": "形态学与阴影", "default": 9, "min": 1, "max": 500, "step": 1},
            {"key": "dilate_px", "label": "云掩膜外扩像元数 (边缘缓冲)", "type": "number", "group": "形态学与阴影", "default": 1, "min": 0, "max": 10, "step": 1},
            {"key": "shadow_enable", "label": "启用云阴影检测", "type": "boolean", "group": "形态学与阴影", "default": True},
            {"key": "shadow_offset_x", "label": "云阴影偏移 X (像素，正=向东)", "type": "number", "group": "形态学与阴影", "default": 4, "min": -30, "max": 30, "step": 1},
            {"key": "shadow_offset_y", "label": "云阴影偏移 Y (像素，正=向南)", "type": "number", "group": "形态学与阴影", "default": 4, "min": -30, "max": 30, "step": 1},
            {"key": "shadow_brightness_thresh", "label": "阴影暗像元亮度上限", "type": "number", "group": "形态学与阴影", "default": 0.12, "min": 0.0, "max": 0.5, "step": 0.01},
            {"key": "shadow_max_ndvi", "label": "阴影 NDVI 上限 (排除浓密植被)", "type": "number", "group": "形态学与阴影", "advanced": True, "default": 0.35, "min": 0.0, "max": 1.0, "step": 0.05},
            {
                "key": "output_mode",
                "label": "输出内容 (Output Mode)",
                "type": "select",
                "group": "输出选项",
                "default": "both",
                "options": [
                    {"value": "both", "label": "分类掩膜 + 去云影像（都输出）"},
                    {"value": "mask_only", "label": "仅输出分类掩膜"},
                    {"value": "removed_only", "label": "仅输出去云影像"},
                ],
            },
            {"key": "mask_name", "label": "分类掩膜图层名称", "type": "text", "group": "输出选项", "default": "Cloud_Mask"},
            {"key": "output_name", "label": "去云影像图层名称", "type": "text", "group": "输出选项", "default": "Cloud_Removed"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 云与云阴影检测掩膜 (Fmask 风格多阈值法) + 去云
# =============================================================================
import numpy as np
import cv2
import rasterio
from rasterio.transform import from_bounds
from results_vault import create_item_dir

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None or stack.ndim != 3:
    raise ValueError("无法读取多波段栅格堆栈。")
nb, h, w = stack.shape
scale_c = float(PARAMS.get("reflectance_scale",1.0))
if abs(scale_c - 1.0) > 1e-12:
    stack = stack * scale_c

def _band(key, fallback):
    bi = int(PARAMS.get(key) or 0)
    if bi <= 0 or bi > nb:
        return None, bi
    return stack[bi - 1].astype(np.float64), bi

blue, b_blue = _band("band_blue", 1)
green, b_green = _band("band_green", 2)
red, b_red = _band("band_red", 3)
nir, b_nir = _band("band_nir", 4)
swir, b_swir = _band("band_swir", 5)
cirrus, b_cirrus = _band("band_cirrus", 0)
if blue is None or red is None or nir is None:
    raise ValueError("云检测至少需要有效的蓝光、红光与近红外波段。")

vis_stack = np.stack([z for z in (blue, green, red) if z is not None], axis=0)
valid = np.all(np.isfinite(vis_stack), axis=0) & np.isfinite(nir)
vis_mean = np.nanmean(vis_stack, axis=0)
vis_std = np.nanstd(vis_stack, axis=0)
whiteness = vis_std / np.maximum(vis_mean, 1e-6)
eps = 1e-6
with np.errstate(divide="ignore", invalid="ignore"):
    ndvi = (nir - red) / (nir + red + eps)
    ndsi = (green - swir) / (green + swir + eps) if (green is not None and swir is not None) else np.full((h, w), np.nan)

bright_thr = float(PARAMS.get("brightness_thresh",0.22))
white_thr = float(PARAMS.get("whiteness_thresh",0.22))
ndvi_thr = float(PARAMS.get("ndvi_cloud_thresh",0.30))
ndsi_thr = float(PARAMS.get("ndsi_snow_thresh",0.40))
cirrus_thr = float(PARAMS.get("cirrus_thresh",0.015))

cloud = valid & (vis_mean > bright_thr) & (whiteness < white_thr) & (ndvi < ndvi_thr)
if swir is not None and green is not None:
    snow = np.isfinite(ndsi) & (ndsi > ndsi_thr) & (vis_mean > bright_thr)
    cloud = cloud & (~snow)
if cirrus is not None:
    # 卷云波段辅助：薄云在卷云波段反射率高；无卷云信号的亮目标需同时满足更严格白度
    cloud = cloud & (np.nan_to_num(cirrus, nan=0.0) >= cirrus_thr)

mask = cloud.astype(np.uint8)
n_iters = int(PARAMS.get("n_iters",0))
if n_iters > 0:
    kern = np.ones((3, 3), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kern, iterations=n_iters)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kern, iterations=n_iters)

min_px = int(PARAMS.get("min_cloud_px",1))
if min_px > 1:
    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    keep = np.zeros(num, dtype=bool)
    for i in range(1, num):
        if stats[i, cv2.CC_STAT_AREA] >= min_px:
            keep[i] = True
    mask = keep[labels].astype(np.uint8)

dil = int(PARAMS.get("dilate_px",0))
if dil > 0:
    kern = np.ones((3, 3), np.uint8)
    mask = cv2.dilate(mask, kern, iterations=dil)

cls = mask.astype(np.uint8)
shadow_mask = np.zeros((h, w), dtype=np.uint8)
if bool(PARAMS.get("shadow_enable", True)):
    dx = int(PARAMS.get("shadow_offset_x",0))
    dy = int(PARAMS.get("shadow_offset_y",0))
    shifted = np.zeros_like(mask)
    if dx != 0 or dy != 0:
        src_r0, src_r1 = max(0, -dy), min(h, h - dy)
        src_c0, src_c1 = max(0, -dx), min(w, w - dx)
        dst_r0, dst_r1 = max(0, dy), min(h, h + dy)
        dst_c0, dst_c1 = max(0, dx), min(w, w + dx)
        shifted[dst_r0:dst_r1, dst_c0:dst_c1] = mask[src_r0:src_r1, src_c0:src_c1]
    sh_bright = float(PARAMS.get("shadow_brightness_thresh",0.12))
    sh_ndvi_max = float(PARAMS.get("shadow_max_ndvi",0.35))
    shadow_mask = (shifted > 0) & (vis_mean < sh_bright) & (ndvi < sh_ndvi_max) & (mask == 0) & valid
    cls = np.where(mask > 0, 1, np.where(shadow_mask, 2, 0)).astype(np.uint8)

mask = cls
cloud_frac = float((mask == 1).sum() / max(1, valid.sum()) * 100.0)
shadow_frac = float((mask == 2).sum() / max(1, valid.sum()) * 100.0)
clear_frac = max(0.0, 100.0 - cloud_frac - shadow_frac)

out_mode = str(PARAMS.get("output_mode") or "both").lower()
mask_name = str(PARAMS.get("mask_name") or "Cloud_Mask")
out_name = str(PARAMS.get("output_name") or "Cloud_Removed")
class_map = {0: "晴空 Clear", 1: "云 Cloud", 2: "云阴影 Cloud Shadow"}
if out_mode in ("both", "mask_only"):
    studio.add_raster(mask, bounds=bounds, name=mask_name, render_mode="categorical", class_names=class_map, opacity=0.86)
if out_mode in ("both", "removed_only"):
    removed = np.where((mask == 1) | (mask == 2), np.nan, stack)
    item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_cloud")
    out_tif = item_dir / f"{out_name}.tif"
    with rasterio.open(
        out_tif, "w", driver="GTiff", height=h, width=w, count=nb, dtype="float32",
        crs=bounds.crs, transform=bounds.transform, nodata=-9999.0, compress="lzw",
    ) as dst:
        dst.write(np.where(np.isfinite(removed), removed, -9999.0).astype(np.float32))
        for i in range(nb):
            bn = meta.get("bandNames") or []
            dst.set_band_description(i + 1, str(bn[i]) if i < len(bn) else f"Band_{i + 1}")
    if nb >= 3:
        studio.add_raster(str(out_tif), name=out_name, rgb_bands=[3, 2, 1], stretch="p2_98", opacity=0.86)
    else:
        studio.add_raster(str(out_tif), name=out_name, cmap="viridis", opacity=0.86)

# 三面板图：RGB 预览 / 掩膜 / 面积占比
dpi, lang = _setup_journal_style(PARAMS)
fig, axes = plt.subplots(1, 3, figsize=(12.2, 3.8))
step = max(1, int(max(h, w) / 420))
def _norm(a):
    lo, hi = np.nanpercentile(a, [2, 98])
    return np.clip((a - lo) / max(1e-9, hi - lo), 0, 1)
rgb = np.stack([_norm(red), _norm(green if green is not None else red), _norm(blue)], axis=-1)
axes[0].imshow(rgb[::step, ::step])
axes[0].set_title("RGB Preview" if lang == "en" else "原始影像 RGB 预览", fontsize=10, fontweight="bold")
axes[0].axis("off")
pal = np.zeros((h, w, 3), dtype=np.float32)
pal[mask == 0] = (0.25, 0.32, 0.42)
pal[mask == 1] = (1.0, 1.0, 1.0)
pal[mask == 2] = (0.10, 0.35, 0.85)
axes[1].imshow(pal[::step, ::step])
axes[1].set_title("Cloud / Shadow Mask" if lang == "en" else "云与云阴影检测掩膜", fontsize=10, fontweight="bold")
axes[1].axis("off")
axes[2].bar(
    ["Clear" if lang == "en" else "晴空", "Cloud" if lang == "en" else "云", "Shadow" if lang == "en" else "云阴影"],
    [clear_frac, cloud_frac, shadow_frac],
    color=["#64748B", "#E2E8F0", "#2563EB"], edgecolor="#1E293B", lw=0.6,
)
for i, v in enumerate([clear_frac, cloud_frac, shadow_frac]):
    axes[2].text(i, v + 1.0, f"{v:.1f}%", ha="center", fontsize=9)
axes[2].set_ylim(0, max(100.0, max(clear_frac, cloud_frac, shadow_frac) * 1.2))
axes[2].set_ylabel("Area Share (%)" if lang == "en" else "面积占比 (%)")
axes[2].set_title("Coverage Statistics" if lang == "en" else "云量覆盖统计", fontsize=10, fontweight="bold")
axes[2].grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [
    {"类别": "晴空 Clear", "像元数": int((mask == 0).sum()), "占比(%)": round(clear_frac, 3)},
    {"类别": "云 Cloud", "像元数": int((mask == 1).sum()), "占比(%)": round(cloud_frac, 3)},
    {"类别": "云阴影 Cloud Shadow", "像元数": int((mask == 2).sum()), "占比(%)": round(shadow_frac, 3)},
]
studio.emit_analytics({
    "toolId": "rs_cloud_mask",
    "toolName": "云与云阴影检测掩膜",
    "title": f"云检测 · 云量 {cloud_frac:.2f}% · 阴影 {shadow_frac:.2f}%",
    "metrics": [
        {"label": "云量 (Cloud Cover)", "value": f"{cloud_frac:.2f}%", "tone": "warn" if cloud_frac > 20 else "good"},
        {"label": "云阴影占比", "value": f"{shadow_frac:.2f}%", "tone": "info"},
        {"label": "晴空占比", "value": f"{clear_frac:.2f}%", "tone": "good"},
        {"label": "有效像元数", "value": f"{int(valid.sum()):,}"},
    ],
    "figures": [{"title": "云检测 RGB / 掩膜 / 占比", "dataUrl": fig_url}],
    "table": {"columns": ["类别", "像元数", "占比(%)"], "rows": rows},
    "mapLayer": mask_name if out_mode in ("both", "mask_only") else out_name,
})
print(f"[Cloud Mask 完成] 云量={cloud_frac:.2f}% | 云阴影={shadow_frac:.2f}% | 阈值=({bright_thr}, {white_thr}, NDVI<{ndvi_thr})")
''',
    },

    # P3. Band subset / reorder
    {
        "id": "rs_subset_bands",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "多波段子集导出与波段堆叠 (Band Stack / Reorder / Export)",
        "nameEn": "Band Subset, Reorder & Rename",
        "desc": "对标 ENVI Layer Stacking / QGIS Merge：按指定波段序列提取并重排多波段栅格（支持 \"4,3,2\" 与区间 \"1-4\" 写法），可自定义输出波段名称，写出带完整波段描述的多波段 GeoTIFF 并重新设置 RGB 显示波段。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段影像", "type": "raster_layer", "required": True},
            {"key": "bands", "label": "选取波段序列 (如 4,3,2 或 1-4)", "type": "text", "required": True, "default": "4,3,2"},
            {"key": "custom_names", "label": "自定义输出波段名称 (逗号分隔，可留空沿用原名)", "type": "text", "advanced": True, "default": "", "placeholder": "如 NIR,Red,Green"},
            {"key": "display_rgb", "label": "输出 RGB 显示波段 (在输出中的序号)", "type": "text", "advanced": True, "default": "1,2,3"},
            {"key": "scale_factor", "label": "波段数值缩放系数 (DN→物理量，如 0.0001)", "type": "number", "group": "波段数值变换", "advanced": True, "default": 1.0, "step": 0.0001},
            {"key": "offset", "label": "波段数值偏移量 (如 -0.2)", "type": "number", "group": "波段数值变换", "advanced": True, "default": 0.0, "step": 0.001},
            {"key": "clip_range", "label": "裁剪到 [clip_min, clip_max]", "type": "boolean", "group": "波段数值变换", "advanced": True, "default": False},
            {"key": "clip_min", "label": "裁剪下限", "type": "number", "group": "波段数值变换", "advanced": True, "default": 0.0, "step": 0.01},
            {"key": "clip_max", "label": "裁剪上限", "type": "number", "group": "波段数值变换", "advanced": True, "default": 1.0, "step": 0.01},
            {"key": "output_dtype", "label": "输出数据类型 (Data Type)", "type": "select", "group": "波段数值变换", "advanced": True, "default": "float32", "options": [{"value": "float32", "label": "Float32 浮点"}, {"value": "float64", "label": "Float64 双精度"}, {"value": "int16", "label": "Int16 整型"}, {"value": "uint8", "label": "UInt8 (0–255)"}]},
            {"key": "stretch", "label": "RGB 显示拉伸方式", "type": "select", "group": "显示选项", "advanced": True, "default": "p2_98", "options": [{"value": "p2_98", "label": "2%–98% 分位拉伸"}, {"value": "minmax", "label": "最小-最大线性拉伸"}, {"value": "none", "label": "不拉伸 (直接显示)"}]},
            {"key": "opacity", "label": "图层不透明度", "type": "number", "group": "显示选项", "advanced": True, "default": 0.88, "min": 0.1, "max": 1.0, "step": 0.02},
            {"key": "output_name", "label": "输出栅格图层名称", "type": "text", "default": "Band_Subset"},
        ],
        "defaultCode": '''# =============================================================================
# 波段选择、重排与重命名 (Band Subset / Reorder)
# =============================================================================
import numpy as np
import rasterio
from rasterio.transform import from_bounds
from results_vault import create_item_dir

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None or stack.ndim != 3:
    raise ValueError("输入不是多波段栅格。")
nb, h, w = stack.shape

spec = str(PARAMS.get("bands") or "").strip()
sel = []
for token in spec.replace("，", ",").split(","):
    t = token.strip()
    if not t:
        continue
    if "-" in t:
        a, b = t.split("-", 1)
        a, b = int(a), int(b)
        step = 1 if b >= a else -1
        sel.extend(list(range(a, b + step, step)))
    else:
        sel.append(int(t))
sel = [x for x in sel if 1 <= x <= nb]
if not sel:
    raise ValueError(f"波段序列无效或超出范围 (共 {nb} 个波段): {spec}")

orig_names = list(meta.get("bandNames") or [])
names_sel = [str(orig_names[i - 1]) if (i - 1) < len(orig_names) and orig_names[i - 1] else f"Band_{i}" for i in sel]
custom = [x.strip() for x in str(PARAMS.get("custom_names") or "").replace("，", ",").split(",") if x.strip()]
if custom:
    for i, c in enumerate(custom[:len(sel)]):
        names_sel[i] = c

scale_f = float(PARAMS.get("scale_factor") if PARAMS.get("scale_factor") is not None else 1.0)
offset_f = float(PARAMS.get("offset",0.0))
clip_flag = bool(PARAMS.get("clip_range", False))
clip_lo = float(PARAMS.get("clip_min") if PARAMS.get("clip_min") is not None else 0.0)
clip_hi = float(PARAMS.get("clip_max") if PARAMS.get("clip_max") is not None else 1.0)
out_dtype = str(PARAMS.get("output_dtype") or "float32").lower()
out_stack = np.stack([stack[i - 1].astype(np.float64) for i in sel], axis=0)
if abs(scale_f - 1.0) > 1e-12 or abs(offset_f) > 1e-12:
    out_stack = out_stack * scale_f + offset_f
if clip_flag:
    out_stack = np.clip(out_stack, min(clip_lo, clip_hi), max(clip_lo, clip_hi))
valid_mask = np.isfinite(out_stack)
if out_dtype in ("int16", "uint8"):
    fill_cast = 0 if out_dtype == "uint8" else -32768
    write_stack = np.where(valid_mask, np.clip(np.rint(np.nan_to_num(out_stack, nan=fill_cast)), 0 if out_dtype == "uint8" else -32768, 255 if out_dtype == "uint8" else 32767), fill_cast).astype(out_dtype)
    write_nodata = fill_cast
else:
    write_stack = np.where(valid_mask, out_stack, -9999.0).astype(out_dtype)
    write_nodata = -9999.0
out_name = str(PARAMS.get("output_name") or "Band_Subset")
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_subset")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=h, width=w, count=len(sel), dtype=out_dtype,
    crs=bounds.crs, transform=bounds.transform, nodata=write_nodata, compress="lzw",
) as dst:
    dst.write(write_stack)
    for i, nm in enumerate(names_sel):
        dst.set_band_description(i + 1, nm)

rgb_list = None
if len(sel) >= 3:
    try:
        rgb_list = [int(x.strip()) for x in str(PARAMS.get("display_rgb") or "1,2,3").split(",")][:3]
        rgb_list = [max(1, min(len(sel), x)) for x in rgb_list]
        if len(rgb_list) != 3:
            rgb_list = [1, 2, 3]
    except Exception:
        rgb_list = [1, 2, 3]
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=rgb_list, stretch=str(PARAMS.get("stretch") or "p2_98"), opacity=float(PARAMS.get("opacity",0.88)))
else:
    studio.add_raster(str(out_tif), name=out_name, cmap="viridis", opacity=float(PARAMS.get("opacity",0.88)))

rows = []
for k, bi in enumerate(sel):
    v = out_stack[k].astype(np.float64)
    vv = v[np.isfinite(out_stack[k])]
    if out_dtype == "uint8":
        vv = vv[vv > 0] if clip_flag else vv
    if vv.size == 0:
        vv = np.array([0.0])
    rows.append({
        "输出序号": k + 1,
        "源波段号": bi,
        "波段名称": names_sel[k],
        "有效像元数": int(vv.size),
        "最小值": round(float(vv.min()), 5) if vv.size else None,
        "均值": round(float(vv.mean()), 5) if vv.size else None,
        "最大值": round(float(vv.max()), 5) if vv.size else None,
    })
studio.emit_analytics({
    "toolId": "rs_subset_bands",
    "toolName": "波段选择与波段重组",
    "title": f"波段重组 · {len(sel)} 波段 → {out_name}",
    "metrics": [
        {"label": "输出波段数", "value": len(sel), "tone": "accent"},
        {"label": "源影像波段数", "value": nb, "tone": "info"},
        {"label": "波段序列", "value": ", ".join(str(s) for s in sel[:8]) + (" …" if len(sel) > 8 else "")},
    ],
    "table": {"columns": ["输出序号", "源波段号", "波段名称", "有效像元数", "最小值", "均值", "最大值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Band Subset 完成] 源波段={sel} → 输出={out_name} | 文件={out_tif}")
''',
    },

    # P4. Histogram matching / color normalization
    {
        "id": "rs_histogram_match",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "直方图匹配与多景匀色 (Histogram Matching / Relative Normalization)",
        "nameEn": "Histogram Matching / Relative Radiometric Normalization",
        "desc": "对标 ENVI Histogram Matching / ERDAS ATCOR 匀色：以参考影像为基准，将待处理影像逐波段进行 CDF 累积分布匹配或均值-标准差线性匹配（波段数不同时参考波段按顺序循环匹配），实现多时相/多景影像辐射一致化，并输出匹配前后均值、标准差、直方图对比与相关性指标。",
        "paramsSchema": [
            {"key": "source_layer", "label": "待匹配源影像 (Source)", "type": "raster_layer", "required": True},
            {"key": "reference_layer", "label": "参考影像 (Reference)", "type": "raster_layer", "required": True},
            {"key": "source_band", "label": "源影像波段 (0=全部波段)", "type": "number", "default": 0, "min": 0, "max": 32, "step": 1},
            {"key": "reference_band", "label": "参考波段 (0=按顺序循环对应)", "type": "number", "group": "匹配设置", "advanced": True, "default": 0, "min": 0, "max": 32, "step": 1},
            {
                "key": "method",
                "label": "匹配方法 (Matching Method)",
                "type": "select",
                "group": "匹配设置",
                "default": "cdf",
                "options": [
                    {"value": "cdf", "label": "CDF 累积分布函数精确匹配（直方图完全对齐）"},
                    {"value": "mean_std", "label": "均值-标准差线性匹配（保持形态，仅平移缩放）"},
                ],
            },
            {"key": "display_rgb", "label": "RGB 显示波段 (输出序号)", "type": "text", "group": "输出控制", "advanced": True, "default": "1,2,3"},
            {"key": "output_name", "label": "输出匹配后图层名", "type": "text", "default": "Histogram_Matched"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 直方图匹配 / 相对辐射归一化 (CDF matching / Mean-Std linear matching)
# =============================================================================
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_bounds
from results_vault import create_item_dir

src_arr, s_bounds, s_meta = studio.get_raster_array(PARAMS["source_layer"], band=1)
ref_arr, r_bounds, r_meta = studio.get_raster_array(PARAMS["reference_layer"], band=1)
s_stack = s_meta.get("stack")
r_stack = r_meta.get("stack")
if s_stack is None or r_stack is None:
    raise ValueError("无法读取输入/参考影像的波段堆栈。")
ns, h, w = s_stack.shape
nr = r_stack.shape[0]

s_req = int(PARAMS.get("source_band",0))
s_bands = list(range(1, ns + 1)) if s_req <= 0 else [max(1, min(ns, s_req))]
r_req = int(PARAMS.get("reference_band",0))
method = str(PARAMS.get("method") or "cdf").lower()

out_bands = []
out_names = []
stats_rows = []
first_compare = None
s_orig_names = list(s_meta.get("bandNames") or [])
for k, bi in enumerate(s_bands):
    src = s_stack[bi - 1].astype(np.float64)
    rbi = r_req if r_req > 0 else (k % nr) + 1
    rbi = max(1, min(nr, rbi))
    ref = r_stack[rbi - 1].astype(np.float64)
    sm = np.isfinite(src)
    rm = np.isfinite(ref)
    sv = src[sm]
    rv = ref[rm]
    if sv.size == 0 or rv.size == 0:
        out_bands.append(src.copy())
        out_names.append(f"Band_{bi}")
        continue
    if method == "mean_std":
        s_mu, s_sd = float(sv.mean()), float(sv.std())
        r_mu, r_sd = float(rv.mean()), float(rv.std())
        scale = r_sd / max(1e-9, s_sd)
        res = r_mu + (src - s_mu) * scale
        gain, offset = scale, r_mu - s_mu * scale
    else:
        ref_sorted = np.sort(rv)
        # 以 4096 分位点压缩逆 CDF，避免逐像素 interp 过慢
        qs = np.linspace(0.0, 1.0, 4097)
        ref_q = np.quantile(ref_sorted, qs)
        src_sorted = np.sort(sv)
        src_q = np.quantile(src_sorted, np.linspace(0.0, 1.0, 2049))
        # monotone lookup: src value -> quantile -> ref value
        q_of_src = np.interp(src[sm], src_q, np.linspace(0.0, 1.0, 2049))
        mapped = np.interp(q_of_src, qs, ref_q)
        res = np.full_like(src, np.nan)
        res[sm] = mapped
        gain, offset = float(np.std(mapped) / max(1e-9, np.std(sv))), float(np.mean(mapped) - np.mean(sv) * np.std(mapped) / max(1e-9, np.std(sv)))
    res = np.where(sm, res, np.nan)
    out_bands.append(res)
    bname = str(s_orig_names[bi - 1]) if bi - 1 < len(s_orig_names) and s_orig_names[bi - 1] else f"Band_{bi}"
    out_names.append(bname)
    vv = res[sm]
    corr = float(np.corrcoef(sv, vv)[0, 1]) if vv.size > 2 and np.std(vv) > 0 else float("nan")
    stats_rows.append({
        "Band": bi, "Band_Name": bname, "Ref_Band": rbi,
        "Source_Mean": round(float(sv.mean()), 5), "Source_Std": round(float(sv.std()), 5),
        "Ref_Mean": round(float(rv.mean()), 5), "Ref_Std": round(float(rv.std()), 5),
        "Matched_Mean": round(float(vv.mean()), 5), "Matched_Std": round(float(vv.std()), 5),
        "Gain": round(gain, 5), "Offset": round(offset, 5),
        "Before_After_Corr": round(corr, 4) if np.isfinite(corr) else None,
    })
    if first_compare is None:
        first_compare = (sv, rv, vv, bname)

out_stack = np.stack(out_bands, axis=0)
out_name = str(PARAMS.get("output_name") or "Histogram_Matched")
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_histmatch")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=h, width=w, count=len(out_bands), dtype="float32",
    crs=s_bounds.crs, transform=s_bounds.transform, nodata=-9999.0, compress="lzw",
) as dst:
    dst.write(np.where(np.isfinite(out_stack), out_stack, -9999.0).astype(np.float32))
    for i, nm in enumerate(out_names):
        dst.set_band_description(i + 1, nm)

if len(out_bands) >= 3:
    try:
        rgb = [int(x.strip()) for x in str(PARAMS.get("display_rgb") or "1,2,3").split(",")][:3]
        rgb = [max(1, min(len(out_bands), x)) for x in rgb]
        if len(rgb) != 3:
            rgb = [1, 2, 3]
    except Exception:
        rgb = [1, 2, 3]
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=rgb, stretch="p2_98", opacity=0.88)
else:
    studio.add_raster(str(out_tif), name=out_name, cmap="viridis", opacity=0.88)

dpi, lang = _setup_journal_style(PARAMS)
fig, axes = plt.subplots(1, 2, figsize=(10.4, 3.9))
if first_compare is not None:
    sv, rv, vv, bn = first_compare
    for arr, col, lab in [
        (sv, "#94A3B8", "Source" if lang == "en" else "源影像"),
        (rv, "#0EA5E9", "Reference" if lang == "en" else "参考影像"),
        (vv, "#10B981", "Matched" if lang == "en" else "匹配后"),
    ]:
        lo, hi = float(np.percentile(arr, 1)), float(np.percentile(arr, 99))
        axes[0].hist(np.clip(arr, lo, hi), bins=45, histtype="step", lw=1.6, color=col, label=lab)
    axes[0].set_title(f"{bn} Histogram Alignment" if lang == "en" else f"{bn} 直方图对齐效果", fontsize=10, fontweight="bold")
    axes[0].set_xlabel("Reflectance / DN" if lang == "en" else "反射率 / 像元值")
    axes[0].set_ylabel("Pixel Count" if lang == "en" else "像元数")
    axes[0].legend(fontsize=8, frameon=False)
    axes[0].grid(True, linestyle="--")
    # Q-Q 检验：匹配后分位数 vs 参考分位数
    qs = np.linspace(0.01, 0.99, 99)
    axes[1].plot(np.quantile(rv, qs), np.quantile(vv, qs), color="#10B981", lw=1.8, label="Matched Q-Q" if lang == "en" else "匹配后 Q-Q")
    lo = float(min(np.quantile(rv, 0.01), np.quantile(vv, 0.01))); hi = float(max(np.quantile(rv, 0.99), np.quantile(vv, 0.99)))
    axes[1].plot([lo, hi], [lo, hi], color="#EF4444", ls="--", lw=1.2, label="1:1")
    axes[1].set_xlabel("Reference Quantile" if lang == "en" else "参考影像分位数")
    axes[1].set_ylabel("Matched Quantile" if lang == "en" else "匹配后分位数")
    axes[1].set_title("Quantile-Quantile Check" if lang == "en" else "分位数-分位数一致性检验", fontsize=10, fontweight="bold")
    axes[1].legend(fontsize=8, frameon=False)
    axes[1].grid(True, linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

mad = float(np.mean([abs(r["Matched_Mean"] - r["Ref_Mean"]) for r in stats_rows]))
studio.emit_analytics({
    "toolId": "rs_histogram_match",
    "toolName": "直方图匹配与匀色",
    "title": f"直方图匹配 · {method.upper()} · {len(out_bands)} 波段",
    "metrics": [
        {"label": "匹配方法", "value": "CDF 精确匹配" if method == "cdf" else "均值-标准差线性", "tone": "accent"},
        {"label": "处理波段数", "value": len(out_bands), "tone": "info"},
        {"label": "均值偏差 |Matched−Ref|", "value": f"{mad:.5f}", "tone": "good" if mad < 0.01 else "warn"},
    ],
    "figures": [{"title": "直方图对齐与 Q-Q 检验", "dataUrl": fig_url}],
    "table": {"columns": list(stats_rows[0].keys()) if stats_rows else [], "rows": stats_rows},
    "mapLayer": out_name,
})
print(f"[Histogram Match 完成] 方法={method} | 波段={len(out_bands)} | 平均|均值偏差|={mad:.5f} | 输出={out_name}")
''',
    },

    # P5. Image enhancement / contrast stretch
    {
        "id": "rs_enhance",
        "category": "rs",
        "subcategory": "影像预处理与增强",
        "name": "影像辐射增强与拉伸 (Percentile / Std / Gamma / Log / HistEq / CLAHE)",
        "nameEn": "Radiometric Enhancement & Contrast Stretch",
        "desc": "对标 ENVI Enhance / ArcGIS Stretch：对单波段影像执行线性分位数拉伸、均值±kσ 标准差拉伸、最小-最大线性拉伸、Gamma 校正、对数变换、直方图均衡化与 CLAHE 限制对比度自适应直方图均衡，支持归一化或 0–255 输出范围，并给出处理前后统计与直方图对比。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "处理波段号", "type": "number", "default": 1, "min": 1, "max": 32, "step": 1},
            {
                "key": "method",
                "label": "增强方法 (Enhancement Method)",
                "type": "select",
                "default": "percentile",
                "options": [
                    {"value": "percentile", "label": "线性分位数拉伸 (P2–P98)"},
                    {"value": "std", "label": "均值 ± kσ 标准差拉伸"},
                    {"value": "minmax", "label": "最小-最大线性归一化"},
                    {"value": "gamma", "label": "Gamma 校正 (归一化后幂变换)"},
                    {"value": "log", "label": "对数变换 (压缩高动态范围)"},
                    {"value": "hist_eq", "label": "直方图均衡化 (Histogram Equalization)"},
                    {"value": "clahe", "label": "CLAHE 自适应局部对比度增强"},
                ],
            },
            {"key": "p_low", "label": "分位数下限 (%)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 2.0, "min": 0.0, "max": 45.0, "step": 0.5},
            {"key": "p_high", "label": "分位数上限 (%)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 98.0, "min": 55.0, "max": 100.0, "step": 0.5},
            {"key": "std_k", "label": "标准差倍数 k (±kσ)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 2.0, "min": 0.5, "max": 5.0, "step": 0.1},
            {"key": "gamma", "label": "Gamma 值 (<1 提升暗部，>1 压暗)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 0.6, "min": 0.1, "max": 5.0, "step": 0.1},
            {"key": "log_gain", "label": "对数变换增益系数", "type": "number", "group": "拉伸参数", "advanced": True, "default": 30.0, "min": 1.0, "max": 1000.0, "step": 1.0},
            {"key": "clahe_clip", "label": "CLAHE 对比度限幅 (Clip Limit)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 2.5, "min": 1.0, "max": 10.0, "step": 0.5},
            {"key": "clahe_grid", "label": "CLAHE 网格大小 (Tile Grid)", "type": "number", "group": "拉伸参数", "advanced": True, "default": 8, "min": 2, "max": 16, "step": 1},
            {
                "key": "output_range",
                "label": "输出数值范围 (Output Range)",
                "type": "select",
                "group": "输出控制",
                "default": "0_1",
                "options": [
                    {"value": "0_1", "label": "[0, 1] 浮点归一化"},
                    {"value": "0_255", "label": "[0, 255] 8-bit 显示量纲"},
                    {"value": "0_10000", "label": "[0, 10000] 16-bit 显示量纲"},
                ],
            },
            {"key": "cmap", "label": "显示色带", "type": "select", "group": "输出控制", "advanced": True, "default": "gray", "options": ["gray", "viridis", "YlOrRd", "RdYlGn", "Blues", "terrain"]},
            {"key": "output_name", "label": "输出增强图层名称", "type": "text", "default": "Enhanced_Raster"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 影像辐射增强与对比度拉伸
# =============================================================================
import numpy as np
import cv2

arr, bounds, _meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band",1)))
h, w = arr.shape
z = arr.astype(np.float64)
valid = np.isfinite(z)
if int(valid.sum()) < 4:
    raise ValueError("有效像元过少，无法增强。")
v = z[valid]
method = str(PARAMS.get("method") or "percentile").lower()
p_low = float(PARAMS.get("p_low",2.0))
p_high = float(PARAMS.get("p_high",98.0))
if p_high <= p_low:
    raise ValueError("分位数上限必须大于下限。")
out_range = str(PARAMS.get("output_range") or "0_1")
hi_out = 1.0 if out_range == "0_1" else (255.0 if out_range == "0_255" else 10000.0)

if method == "percentile":
    lo, hi = np.percentile(v, [p_low, p_high])
    res_v = np.clip((v - lo) / max(1e-9, hi - lo), 0.0, 1.0)
    extra = f"P{p_low:g}={lo:.4g}, P{p_high:g}={hi:.4g}"
elif method == "std":
    k = float(PARAMS.get("std_k",2.0))
    mu, sd = float(np.mean(v)), float(np.std(v))
    lo, hi = mu - k * sd, mu + k * sd
    res_v = np.clip((v - lo) / max(1e-9, hi - lo), 0.0, 1.0)
    extra = f"mean={mu:.4g}, std={sd:.4g}, k={k}"
elif method == "minmax":
    lo, hi = float(np.min(v)), float(np.max(v))
    res_v = (v - lo) / max(1e-9, hi - lo)
    extra = f"min={lo:.4g}, max={hi:.4g}"
elif method == "gamma":
    lo, hi = np.percentile(v, [p_low, p_high])
    norm = np.clip((v - lo) / max(1e-9, hi - lo), 0.0, 1.0)
    g = float(PARAMS.get("gamma",0.6))
    res_v = np.power(norm, g)
    extra = f"gamma={g}, stretch=[{lo:.4g}, {hi:.4g}]"
elif method == "log":
    gain = float(PARAMS.get("log_gain",30.0))
    lo = max(0.0, float(np.percentile(v, 0.5)))
    base = np.log1p(gain * np.maximum(v - lo, 0.0))
    res_v = base / max(1e-9, float(base.max()))
    extra = f"gain={gain}, offset={lo:.4g}"
elif method in ("hist_eq", "clahe"):
    # 在二维图像上做直方图均衡 / CLAHE，保证空间邻域窗口正确
    if method == "hist_eq":
        lo, hi = float(np.min(v)), float(np.max(v))
    else:
        lo, hi = np.percentile(v, [p_low, p_high])
    img_u8 = np.zeros((h, w), dtype=np.uint8)
    img_u8[valid] = np.clip((z[valid] - lo) / max(1e-9, hi - lo) * 255.0, 0, 255).astype(np.uint8)
    if method == "hist_eq":
        eq = cv2.equalizeHist(img_u8)
        extra = "cv2.equalizeHist"
    else:
        grid = max(2, int(PARAMS.get("clahe_grid",8)))
        clip = float(PARAMS.get("clahe_clip",2.5))
        clahe = cv2.createCLAHE(clipLimit=clip, tileGridSize=(grid, grid))
        eq = clahe.apply(img_u8)
        extra = f"clip={clip}, grid={grid}x{grid}"
    res_v = eq[valid].astype(np.float64) / 255.0
else:
    raise ValueError(f"未知增强方法: {method}")

res_v = np.clip(res_v, 0.0, 1.0) * hi_out
res = np.full_like(z, np.nan)
res[valid] = res_v
out_name = str(PARAMS.get("output_name") or "Enhanced_Raster")
studio.add_raster(res, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "gray"), opacity=0.9)

# 统计与图
dpi, lang = _setup_journal_style(PARAMS)
fig, axes = plt.subplots(1, 3, figsize=(12.2, 3.8))
axes[0].hist(v, bins=50, color="#94A3B8", edgecolor="#FFFFFF", lw=0.4)
axes[0].set_title("Before Enhancement" if lang == "en" else "增强前像元分布", fontsize=10, fontweight="bold")
axes[0].set_xlabel("DN / Reflectance" if lang == "en" else "原始值")
axes[0].set_ylabel("Pixel Count" if lang == "en" else "像元数")
axes[0].grid(True, linestyle="--")
axes[1].hist(res_v, bins=50, color="#10B981", edgecolor="#FFFFFF", lw=0.4)
axes[1].set_title(f"After ({method})" if lang == "en" else f"增强后 · {method}", fontsize=10, fontweight="bold")
axes[1].set_xlabel("Enhanced Value" if lang == "en" else "增强后数值")
axes[1].grid(True, linestyle="--")
step = max(1, int(max(res.shape) / 420))
axes[2].imshow(res[::step, ::step], cmap=str(PARAMS.get("cmap") or "gray"))
axes[2].set_title("Enhanced Preview" if lang == "en" else "增强效果预览", fontsize=10, fontweight="bold")
axes[2].axis("off")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

p_before = np.percentile(v, [p_low, 50, p_high])
p_after = np.percentile(res_v, [p_low, 50, p_high])
rows = [
    {"指标": "最小值", "增强前": round(float(v.min()), 4), "增强后": round(float(res_v.min()), 4)},
    {"指标": "P%d" % p_low, "增强前": round(float(p_before[0]), 4), "增强后": round(float(p_after[0]), 4)},
    {"指标": "中位数", "增强前": round(float(p_before[1]), 4), "增强后": round(float(p_after[1]), 4)},
    {"指标": "均值", "增强前": round(float(v.mean()), 4), "增强后": round(float(res_v.mean()), 4)},
    {"指标": "标准差", "增强前": round(float(v.std()), 4), "增强后": round(float(res_v.std()), 4)},
    {"指标": "P%d" % p_high, "增强前": round(float(p_before[2]), 4), "增强后": round(float(p_after[2]), 4)},
    {"指标": "最大值", "增强前": round(float(v.max()), 4), "增强后": round(float(res_v.max()), 4)},
]
studio.emit_analytics({
    "toolId": "rs_enhance",
    "toolName": "影像辐射增强与对比度拉伸",
    "title": f"影像增强 · {method} · {out_name}",
    "metrics": [
        {"label": "增强方法", "value": method, "tone": "accent"},
        {"label": "标准差变化", "value": f"{v.std():.4g} → {res_v.std():.4g}", "tone": "good"},
        {"label": "输出范围", "value": f"[0, {hi_out:g}]", "tone": "info"},
        {"label": "增强参数", "value": extra},
    ],
    "figures": [{"title": "增强前后直方图与预览", "dataUrl": fig_url}],
    "table": {"columns": ["指标", "增强前", "增强后"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Enhance 完成] 方法={method} | {extra} | 输出范围=[0, {hi_out:g}] | 输出={out_name}")
''',
    },

    # P6. Topographic correction
    {
        "id": "rs_topographic_correction",
        "category": "rs",
        "subcategory": "辐射定标与大气校正",
        "name": "地形辐射校正 (Cosine / C-Correction / Minnaert)",
        "nameEn": "Topographic Radiometric Correction",
        "desc": "消除山地地形起伏造成的阴阳坡辐射畸变：由 DEM 按 Horn 核计算坡度坡向与太阳入射角 cos i，支持余弦校正 (Civco)、C 校正 (Teillet，含自动/手动 C 因子回归)、Minnaert 幂次校正，支持多波段处理与 DEM 尺度自动对齐，输出校正前后反射率与太阳入射角相关性下降幅度（验证校正有效性）。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "band", "label": "处理波段 (0=全部波段)", "type": "number", "default": 0, "min": 0, "max": 32, "step": 1},
            {"key": "dem_layer", "label": "DEM 高程栅格 (与影像同范围)", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "DEM 波段号", "type": "number", "group": "DEM 设置", "advanced": True, "default": 1, "min": 1, "max": 8, "step": 1},
            {"key": "z_factor", "label": "DEM 高程缩放系数 (Z-Factor)", "type": "number", "group": "DEM 设置", "advanced": True, "default": 1.0, "min": 0.0001, "step": 0.1},
            {"key": "sun_azimuth", "label": "太阳方位角 (°，正北顺时针)", "type": "number", "group": "太阳几何", "default": 135.0, "min": 0.0, "max": 360.0, "step": 1.0},
            {"key": "sun_elevation", "label": "太阳高度角 (°)", "type": "number", "group": "太阳几何", "default": 45.0, "min": 5.0, "max": 90.0, "step": 0.5},
            {
                "key": "method",
                "label": "校正模型 (Correction Model)",
                "type": "select",
                "group": "校正模型",
                "default": "c_correction",
                "options": [
                    {"value": "cosine", "label": "余弦校正 Cosine (Civco 1989，简单但易过度校正)"},
                    {"value": "c_correction", "label": "C 校正 C-Correction (Teillet 1982，经验回归参数)"},
                    {"value": "minnaert", "label": "Minnaert 幂次校正 (Smith 1980，半经验地形调整)"},
                ],
            },
            {"key": "c_auto", "label": "C 因子自动回归估计 (C-Correction)", "type": "boolean", "group": "校正模型", "default": True},
            {"key": "c_value", "label": "手动 C 因子 (c_auto=False 时生效)", "type": "number", "group": "校正模型", "advanced": True, "default": 0.5, "min": 0.0, "max": 10.0, "step": 0.05},
            {"key": "minnaert_k", "label": "Minnaert 指数 k (0.5–1.0)", "type": "number", "group": "校正模型", "advanced": True, "default": 0.75, "min": 0.2, "max": 1.5, "step": 0.05},
            {"key": "min_slope_deg", "label": "统计相关性时最小坡度阈值 (°，排除平地)", "type": "number", "group": "输出控制", "advanced": True, "default": 5.0, "min": 0.0, "max": 30.0, "step": 1.0},
            {"key": "display_rgb", "label": "RGB 显示波段 (输出序号)", "type": "text", "group": "输出控制", "advanced": True, "default": "3,2,1"},
            {"key": "output_name", "label": "输出地形校正图层名称", "type": "text", "default": "Topo_Corrected"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 地形辐射校正 (Cosine / C-Correction / Minnaert)
# =============================================================================
import math
import numpy as np
import rasterio
from scipy.ndimage import convolve, zoom
from rasterio.transform import from_bounds
from results_vault import create_item_dir

arr0, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta.get("stack")
if stack is None or stack.ndim != 3:
    raise ValueError("无法读取多波段影像堆栈。")
nb, h, w = stack.shape
dem, _db, _dm = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("dem_band",1)))
from raster_grid import align
dem = align(dem,_db,bounds,"bilinear")
valid_dem = np.isfinite(dem) & np.isfinite(arr0)
if int(valid_dem.sum()) < 16:
    raise ValueError("DEM 与影像重叠的有效像元过少。")
z = np.where(np.isfinite(dem), dem, float(np.nanmedian(dem)))
z = z * float(PARAMS.get("z_factor",1.0))

w_lon, s_lat, e_lon, n_lat = bounds
mid_lat = (s_lat + n_lat) / 2.0
dx_m = abs(e_lon - w_lon) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
dy_m = abs(n_lat - s_lat) / max(1, h) * 110540.0
from pyproj import CRS
grid_crs = CRS.from_user_input(bounds.crs)
if grid_crs.is_projected:
    dx_m = abs(bounds.transform.a)*grid_crs.axis_info[0].unit_conversion_factor
    dy_m = abs(bounds.transform.e)*grid_crs.axis_info[1].unit_conversion_factor
if bounds.transform.b or bounds.transform.d:
    raise ValueError("地形校正需要北向上的栅格，请先重投影。")
from scipy.ndimage import correlate
dz_dx = correlate(z, np.array([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], dtype=float), mode="nearest") / (8.0 * dx_m)
dz_dy = correlate(z, np.array([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], dtype=float), mode="nearest") / (8.0 * dy_m)
slope = np.arctan(np.hypot(dz_dx, dz_dy))              # 坡度 (rad)
aspect_down = (np.degrees(np.arctan2(-dz_dx, dz_dy)) + 360.0) % 360.0  # 下坡方位角

sun_az = float(PARAMS.get("sun_azimuth",135.0))
sun_el = max(5.0, float(PARAMS.get("sun_elevation",45.0)))
zen = math.radians(90.0 - sun_el)
az = math.radians(sun_az)
# 入射角余弦：cos i = cos(zen)cos(slope) + sin(zen)sin(slope)cos(az - 下坡方位)
cos_i = math.cos(zen) * np.cos(slope) + math.sin(zen) * np.sin(slope) * np.cos(az - np.radians(aspect_down))
cos_i = np.clip(cos_i, 0.02, 1.0)
cos_z = math.cos(zen)

method = str(PARAMS.get("method") or "c_correction").lower()
slope_deg = np.degrees(slope)
min_slope = float(PARAMS.get("min_slope_deg",5.0))
stat_mask = valid_dem & (slope_deg >= min_slope) & (cos_i > 0.05)

band_req = int(PARAMS.get("band",0))
sel_bands = list(range(1, nb + 1)) if band_req <= 0 else [max(1, min(nb, band_req))]
orig_names = list(meta.get("bandNames") or [])
out_bands, out_names, stats_rows = [], [], []
vis_pairs = []

for bi in sel_bands:
    rho = stack[bi - 1].astype(np.float64)
    vmask = valid_dem & np.isfinite(rho)
    rv = rho[vmask]
    bname = str(orig_names[bi - 1]) if bi - 1 < len(orig_names) and orig_names[bi - 1] else f"Band_{bi}"
    if rv.size < 16:
        out_bands.append(rho.copy()); out_names.append(bname); continue
    corr_before = float(np.corrcoef(rv, cos_i[vmask])[0, 1])
    if method == "cosine":
        out = rho * (cos_z / cos_i)
        c_val, k_val = None, None
    elif method == "c_correction":
        if bool(PARAMS.get("c_auto", True)):
            reg = vmask & (slope_deg >= min_slope) & (cos_i > 0.05)
            if int(reg.sum()) > 10:
                xx = cos_i[reg]; yy = rho[reg]
                slope_fit, intercept = np.polyfit(xx, yy, 1)
                c_val = float(intercept / slope_fit) if abs(slope_fit) > 1e-9 else 1.0
                c_val = float(np.clip(c_val, 0.0, 10.0))
            else:
                c_val = float(PARAMS.get("c_value",0.5))
        else:
            c_val = float(PARAMS.get("c_value",0.5))
        out = rho * (cos_z + c_val) / (cos_i + c_val)
        k_val = None
    else:
        k_val = float(PARAMS.get("minnaert_k",0.75))
        out = rho * (cos_z / cos_i) ** k_val
        c_val = None
    out = np.where(vmask, out, np.nan)
    out_bands.append(out)
    out_names.append(bname)
    ov = out[vmask]
    corr_after = float(np.corrcoef(ov, cos_i[vmask])[0, 1])
    stats_rows.append({
        "Band": bi, "Band_Name": bname,
        "Before_Mean": round(float(rv.mean()), 5), "Before_Std": round(float(rv.std()), 5),
        "After_Mean": round(float(ov.mean()), 5), "After_Std": round(float(ov.std()), 5),
        "Corr_with_CosI_Before": round(corr_before, 4),
        "Corr_with_CosI_After": round(corr_after, 4),
        "Corr_Reduction": round(abs(corr_before) - abs(corr_after), 4),
        "C_Factor": None if c_val is None else round(float(c_val), 4),
        "Minnaert_k": k_val,
    })
    if not vis_pairs:
        vis_pairs = (rv, ov, cos_i[vmask], bname, corr_before, corr_after)

if not out_bands:
    raise ValueError("没有可校正的波段。")
out_stack = np.stack(out_bands, axis=0)
out_name = str(PARAMS.get("output_name") or "Topo_Corrected")
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="rs_topocorr")
out_tif = item_dir / f"{out_name}.tif"
with rasterio.open(
    out_tif, "w", driver="GTiff", height=h, width=w, count=len(out_bands), dtype="float32",
    crs=bounds.crs, transform=bounds.transform, nodata=-9999.0, compress="lzw",
) as dst:
    dst.write(np.where(np.isfinite(out_stack), out_stack, -9999.0).astype(np.float32))
    for i, nm in enumerate(out_names):
        dst.set_band_description(i + 1, nm)

if len(out_bands) >= 3:
    try:
        rgb = [max(1, min(len(out_bands), int(x.strip()))) for x in str(PARAMS.get("display_rgb") or "3,2,1").split(",")][:3]
        if len(rgb) != 3:
            rgb = [3, 2, 1]
    except Exception:
        rgb = [3, 2, 1]
    studio.add_raster(str(out_tif), name=out_name, rgb_bands=rgb, stretch="p2_98", opacity=0.88)
else:
    studio.add_raster(str(out_tif), name=out_name, cmap="RdYlGn", opacity=0.88)

dpi, lang = _setup_journal_style(PARAMS)
fig, axes = plt.subplots(1, 3, figsize=(12.4, 3.8))
if vis_pairs:
    rv, ov, ci, bn, cb, ca = vis_pairs
    n_sub = min(4000, rv.size)
    rng = np.random.default_rng(42)
    pick = rng.choice(rv.size, size=n_sub, replace=False) if rv.size > n_sub else slice(None)
    axes[0].scatter(ci[pick], rv[pick], s=5, alpha=0.35, color="#94A3B8")
    axes[0].set_title(f"Before: r = {cb:.3f}" if lang == "en" else f"校正前 · 与 cos i 相关 r={cb:.3f}", fontsize=9.5, fontweight="bold")
    axes[0].set_xlabel("cos i (Solar Incidence)" if lang == "en" else "太阳入射角余弦 cos i")
    axes[0].set_ylabel(f"{bn} Reflectance" if lang == "en" else f"{bn} 表观反射率")
    axes[0].grid(True, linestyle="--")
    axes[1].scatter(ci[pick], ov[pick], s=5, alpha=0.35, color="#10B981")
    axes[1].set_title(f"After: r = {ca:.3f}" if lang == "en" else f"校正后 · 与 cos i 相关 r={ca:.3f}", fontsize=9.5, fontweight="bold")
    axes[1].set_xlabel("cos i" if lang == "en" else "太阳入射角余弦 cos i")
    axes[1].set_ylabel(f"{bn} Corrected Reflectance" if lang == "en" else f"{bn} 校正后反射率")
    axes[1].grid(True, linestyle="--")
axes[2].bar([str(r["Band"]) + "·" + r["Band_Name"] for r in stats_rows], [r["Corr_Reduction"] for r in stats_rows], color="#F59E0B", edgecolor="#1E293B", lw=0.5)
axes[2].axhline(0, color="#475569", lw=0.8)
axes[2].set_title("Correlation Reduction" if lang == "en" else "地形-辐射相关性下降量", fontsize=9.5, fontweight="bold")
axes[2].set_ylabel("|r_before| − |r_after|")
axes[2].tick_params(axis="x", rotation=20)
axes[2].grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

first = stats_rows[0]
studio.emit_analytics({
    "toolId": "rs_topographic_correction",
    "toolName": "地形辐射校正",
    "title": f"地形校正 · {method} · {len(out_bands)} 波段",
    "metrics": [
        {"label": "校正模型", "value": method, "tone": "accent"},
        {"label": "平均相关性下降", "value": f"{float(np.mean([r['Corr_Reduction'] for r in stats_rows])):.4f}", "tone": "good"},
        {"label": "首波段 r 前 → 后", "value": f"{first['Corr_with_CosI_Before']:.3f} → {first['Corr_with_CosI_After']:.3f}", "tone": "info"},
        {"label": "C / k 参数", "value": (f"C={first['C_Factor']}" if first["C_Factor"] is not None else f"k={first['Minnaert_k']}") if method != "cosine" else "—"},
    ],
    "figures": [{"title": "校正前后反射率-入射角关系与相关性下降", "dataUrl": fig_url}],
    "table": {"columns": list(stats_rows[0].keys()), "rows": stats_rows},
    "mapLayer": out_name,
})
print(f"[Topographic Correction 完成] 模型={method} | 波段={len(out_bands)} | 首波段相关 r: {first['Corr_with_CosI_Before']:.3f} -> {first['Corr_with_CosI_After']:.3f} | 输出={out_name}")
''',
    },
]
