"""Category 3: 数据分析与空间统计 / GeoAI (13 Research-Grade PySAL / statsmodels / GeoDa Tools)."""

from __future__ import annotations
from typing import Any
from . import (
    JOURNAL_FIG_HELPER,
    JOURNAL_PLOT_PARAMS,
    PYSAL_WEIGHTS_HELPER,
    SPATIAL_WEIGHTS_PARAMS,
)

ANALYTICS_TOOLS: list[dict[str, Any]] = [
    # 27. Zonal Statistics (ArcGIS Pro Zonal Statistics as Table)
    {
        "id": "da_zonal_stats",
        "category": "analytics",
        "subcategory": "分区汇总与探索统计",
        "name": "栅格分区统计 (Zonal Statistics as Table)",
        "nameEn": "Zonal Statistics (Raster by Vector Zones)",
        "desc": "对标 ArcGIS Pro Zonal Statistics：精确按多边形掩膜提取栅格的均值、标准差、中位数、极值、分位数 (P10/P90) 与有效像元计数，回写矢量并生成科研排序图。",
        "paramsSchema": [
            {"key": "zone_layer", "label": "分区矢量面图层 (Zone Polygons)", "type": "vector_layer", "required": True},
            {"key": "raster_layer", "label": "统计值栅格图层 (Value Raster)", "type": "raster_layer", "required": True},
            {"key": "band", "label": "栅格波段号 (Band)", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "zone_id_field", "label": "分区标识字段 (Zone ID Field)", "type": "field", "sourceParam": "zone_layer"},
            {"key": "all_touched", "label": "包含边界接触像元 (All Touched)", "type": "boolean", "group": "提取选项", "advanced": True, "default": True},
            {"key": "field_prefix", "label": "输出统计字段前缀 (Prefix)", "type": "text", "group": "提取选项", "advanced": True, "default": "zonal"},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出分区矢量名称", "type": "text", "default": "Zonal_Stats_Result"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 科研级栅格分区统计 (Zonal Statistics — rasterio 精确多边形掩膜)
# =============================================================================
import numpy as np
import geopandas as gpd
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds

zones = studio.get_layer(PARAMS["zone_layer"]).copy().reset_index(drop=True)
band = int(PARAMS.get("band") or 1)
arr, bounds, _meta = studio.get_raster_array(PARAMS["raster_layer"], band=band)
h, w = arr.shape
tf = _meta["transform"]
zones_native = zones.to_crs(_meta["crs"])
all_touched = bool(PARAMS.get("all_touched", False))
pref = str(PARAMS.get("field_prefix") or "zonal").strip() or "zonal"
id_col = str(PARAMS.get("zone_id_field") or "").strip()

stats_rows = []
for idx, row in zones_native.iterrows():
    geom = row.geometry
    if geom is None or geom.is_empty:
        vals = np.array([])
    else:
        m = geometry_mask([geom], out_shape=(h, w), transform=tf, all_touched=all_touched, invert=True)
        vals = arr[m]
        vals = vals[np.isfinite(vals)]
    label = str(row[id_col]) if (id_col and id_col in zones.columns) else f"Zone_{idx + 1}"
    if vals.size > 0:
        p10, med, p90 = np.percentile(vals, [10, 50, 90])
        stats_rows.append({
            "Zone": label,
            f"{pref}_count": int(vals.size),
            f"{pref}_mean": round(float(np.mean(vals)), 4),
            f"{pref}_std": round(float(np.std(vals)), 4),
            f"{pref}_min": round(float(np.min(vals)), 4),
            f"{pref}_p10": round(float(p10), 4),
            f"{pref}_median": round(float(med), 4),
            f"{pref}_p90": round(float(p90), 4),
            f"{pref}_max": round(float(np.max(vals)), 4),
            f"{pref}_sum": round(float(np.sum(vals)), 4),
        })
    else:
        stats_rows.append({"Zone": label, f"{pref}_count": 0, f"{pref}_mean": np.nan, f"{pref}_std": np.nan, f"{pref}_min": np.nan, f"{pref}_p10": np.nan, f"{pref}_median": np.nan, f"{pref}_p90": np.nan, f"{pref}_max": np.nan, f"{pref}_sum": np.nan})

sdf = pd.DataFrame(stats_rows)
for c in sdf.columns:
    if c != "Zone":
        zones[c] = sdf[c].to_numpy()

out_name = PARAMS.get("output_name") or f"{PARAMS['zone_layer']}_Zonal"
mean_col = f"{pref}_mean"
studio.add_layer(zones, name=out_name, color_by=mean_col, cmap="Viridis", opacity=0.72)

top_df = sdf.dropna(subset=[mean_col]).sort_values(mean_col, ascending=False).head(15)
dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 4.0))
ax.barh(top_df["Zone"].astype(str)[::-1], top_df[mean_col][::-1], xerr=top_df[f"{pref}_std"][::-1], color="#4C72B0", alpha=0.86, capsize=3, ecolor="#334155")
ax.set_xlabel(f"{PARAMS['raster_layer']} Mean ± SD" if lang == "en" else f"{PARAMS['raster_layer']} 分区均值 ± 标准差")
ax.set_title("Zonal Statistics Top Zones (Mean ± SD)" if lang == "en" else "分区统计均值排名（含 ±1 SD 误差棒）", fontsize=11, fontweight="bold")
ax.grid(True, axis="x", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"栅格分区统计 (Zonal Stats) · {PARAMS['raster_layer']}",
    "metrics": [
        {"label": "统计分区数", "value": len(zones), "tone": "accent"},
        {"label": "分区均值极差", "value": f"{sdf[mean_col].min():.3f} – {sdf[mean_col].max():.3f}", "tone": "good"},
        {"label": "总有效像元", "value": f"{int(sdf[f'{pref}_count'].sum()):,}"},
    ],
    "figures": [{"title": "分区均值 ± 标准差排名图", "dataUrl": fig_url}],
    "table": {"columns": list(sdf.columns), "rows": sdf.head(120).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [{"field": mean_col, "label": "分区均值"}, {"field": f"{pref}_std", "label": "分区标准差"}, {"field": f"{pref}_median", "label": "分区中位数"}],
})
print(f"[Zonal Stats 完成] {len(zones)} 个分区 | 输出字段前缀={pref}")
''',
    },

    # 28. Descriptive Stats & Normality Tests
    {
        "id": "da_descriptive",
        "category": "analytics",
        "subcategory": "分区汇总与探索统计",
        "name": "描述性统计与正态性检验 (Shapiro-Wilk / Jarque-Bera)",
        "nameEn": "Descriptive Statistics & Normality Tests",
        "desc": "计算多变量均值、中位数、标准差、变异系数 (CV)、偏度、峰度、IQR 与 Shapiro-Wilk / Jarque-Bera 正态性检验 p 值，生成论文级箱线与直方分布图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "fields", "label": "统计数值字段 (留空=全部数值列)", "type": "fields_multi", "sourceParam": "layer"},
            {"key": "alpha", "label": "正态性检验显著性水平 α", "type": "number", "default": 0.05, "min": 0.001, "max": 0.2, "step": 0.01},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 多变量描述性统计与正态性检验 (Shapiro-Wilk / Jarque-Bera / CV / Skew / Kurt)
# =============================================================================
import numpy as np
import pandas as pd
from scipy import stats as sp_stats

df = studio.load_analysis_table(PARAMS.get("layer"), PARAMS.get("table_path"))
num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
chosen = [c for c in (PARAMS.get("fields") or []) if c in num_cols] or num_cols[:10]
if not chosen:
    raise ValueError("未找到可用的数值字段。")

alpha = float(PARAMS.get("alpha") or 0.05)
rows = []
for c in chosen:
    s = pd.to_numeric(df[c], errors="coerce").dropna().to_numpy(dtype=float)
    s = s[np.isfinite(s)]
    if s.size < 3:
        continue
    q1, med, q3 = np.percentile(s, [25, 50, 75])
    mean_v, std_v = float(np.mean(s)), float(np.std(s, ddof=1))
    cv = (std_v / abs(mean_v) * 100.0) if abs(mean_v) > 1e-9 else np.nan
    sw_stat, sw_p = sp_stats.shapiro(s[:5000])
    jb_stat, jb_p = sp_stats.jarque_bera(s)
    rows.append({
        "Variable": c, "N": int(s.size), "Mean": round(mean_v, 4), "SD": round(std_v, 4),
        "CV(%)": round(float(cv), 2) if np.isfinite(cv) else None,
        "Median": round(float(med), 4), "IQR": round(float(q3 - q1), 4),
        "Min": round(float(np.min(s)), 4), "Max": round(float(np.max(s)), 4),
        "Skew": round(float(sp_stats.skew(s)), 3), "Kurt": round(float(sp_stats.kurtosis(s)), 3),
        "Shapiro_p": round(float(sw_p), 5), "JB_p": round(float(jb_p), 5),
        "Normal": "Yes" if sw_p >= alpha else "No",
    })

dpi, lang = _setup_journal_style(PARAMS)
n_plot = min(6, len(rows))
fig, axes = plt.subplots(1, n_plot, figsize=(max(6.2, 2.2 * n_plot), 3.6))
if n_plot == 1:
    axes = [axes]
for ax, r in zip(axes, rows[:n_plot]):
    v = pd.to_numeric(df[r["Variable"]], errors="coerce").dropna().to_numpy(dtype=float)
    ax.hist(v, bins=min(20, max(6, len(v) // 3)), density=True, color="#4C72B0", alpha=0.65, edgecolor="#FFFFFF")
    xs = np.linspace(v.min(), v.max(), 120)
    if np.std(v) > 0:
        ax.plot(xs, sp_stats.norm.pdf(xs, np.mean(v), np.std(v)), color="#C44E52", lw=1.4)
    ax.set_title(f"{r['Variable']}\\n(p={r['Shapiro_p']:.3g})", fontsize=9.5, fontweight="bold")
    ax.grid(True, linestyle="--")
fig.suptitle("Variable Distributions & Normal Fit Curves" if lang == "en" else "多变量频数分布与正态拟合曲线", fontsize=11, fontweight="bold", y=1.02)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

norm_cnt = sum(1 for r in rows if r["Normal"] == "Yes")
studio.emit_analytics({
    "title": f"描述性统计与正态性检验 (α={alpha})",
    "metrics": [
        {"label": "检验变量数", "value": len(rows), "tone": "accent"},
        {"label": "符合正态分布", "value": f"{norm_cnt} / {len(rows)}", "tone": "good"},
        {"label": "样本量", "value": rows[0]["N"] if rows else 0},
    ],
    "figures": [{"title": "多变量分布与正态曲线", "dataUrl": fig_url}],
    "table": {"columns": list(rows[0].keys()) if rows else [], "rows": rows},
    "mapLayer": PARAMS.get("layer") or None,
    "mapFields": [{"field": c, "label": c} for c in chosen[:5]],
})
print(f"[描述统计完成] 检验 {len(rows)} 个变量 | 正态分布={norm_cnt}/{len(rows)}")
''',
    },

    # 29. Correlation Matrix with Significance Stars (Pearson / Spearman / Kendall)
    {
        "id": "da_correlation",
        "category": "analytics",
        "subcategory": "相关与共线性诊断",
        "name": "相关性矩阵与显著性检验热图 (Pearson / Spearman / Kendall)",
        "nameEn": "Correlation Matrix & Significance Heatmap",
        "desc": "计算 Pearson r / Spearman ρ / Kendall τ 相关矩阵及双尾检验 p 值，支持下三角/完整矩阵视图与学术星标 (* p<0.05, ** p<0.01, *** p<0.001) 标注。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "fields", "label": "参与相关分析字段 (≥2 个，留空=全部数值列)", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "method",
                "label": "相关系数方法 (Correlation Method)",
                "type": "select",
                "default": "pearson",
                "options": [
                    {"value": "pearson", "label": "Pearson 积矩相关 (参数法)"},
                    {"value": "spearman", "label": "Spearman 秩相关 (非参数/单调)"},
                    {"value": "kendall", "label": "Kendall τ 等级相关 (小样本稳健)"},
                ],
            },
            {
                "key": "triangle",
                "label": "热图矩阵展示形式 (Matrix Layout)",
                "type": "select",
                "group": "检验与显示设置",
                "advanced": True,
                "default": "lower",
                "options": [
                    {"value": "lower", "label": "下三角矩阵 (学术期刊经典排版)"},
                    {"value": "full", "label": "完整对称矩阵 (Full Matrix)"},
                ],
            },
            {"key": "show_stars", "label": "标注显著性星号 (* p<0.05, ** p<0.01, *** p<0.001)", "type": "boolean", "group": "检验与显示设置", "advanced": True, "default": True},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 科研级相关性矩阵与双尾显著性检验热图 (Pearson / Spearman / Kendall)
# =============================================================================
import numpy as np
import pandas as pd
from scipy import stats as sp_stats

df = studio.load_analysis_table(PARAMS.get("layer"), PARAMS.get("table_path"))
num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
chosen = [c for c in (PARAMS.get("fields") or []) if c in num_cols] or num_cols[:10]
if len(chosen) < 2:
    raise ValueError("相关分析至少需要 2 个数值字段。")

sub = df[chosen].apply(pd.to_numeric, errors="coerce").dropna()
method = str(PARAMS.get("method") or "pearson").lower()
p_fn = {"pearson": sp_stats.pearsonr, "spearman": sp_stats.spearmanr, "kendall": sp_stats.kendalltau}.get(method, sp_stats.pearsonr)
n_v = len(chosen)
R = np.ones((n_v, n_v), dtype=float)
P = np.zeros((n_v, n_v), dtype=float)
pair_rows = []

for i in range(n_v):
    for j in range(i + 1, n_v):
        stat, pv = p_fn(sub.iloc[:, i], sub.iloc[:, j])
        R[i, j] = R[j, i] = float(stat)
        P[i, j] = P[j, i] = float(pv)
        sig = "***" if pv < 0.001 else ("**" if pv < 0.01 else ("*" if pv < 0.05 else "ns"))
        pair_rows.append({"Var_X": chosen[i], "Var_Y": chosen[j], "Coeff": round(float(stat), 4), "p_value": round(float(pv), 6), "Sig": sig})

pair_rows.sort(key=lambda r: abs(r["Coeff"]), reverse=True)
mask_upper = (str(PARAMS.get("triangle") or "lower") == "lower")
plot_R = np.ma.masked_where(np.triu(np.ones_like(R, dtype=bool), k=1), R) if mask_upper else R

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(max(5.2, 0.72 * n_v + 1.8), max(4.5, 0.65 * n_v + 1.4)))
im = ax.imshow(plot_R, cmap="RdBu_r", vmin=-1, vmax=1)
show_stars = bool(PARAMS.get("show_stars", True))
for i in range(n_v):
    for j in range(n_v):
        if mask_upper and j > i:
            continue
        rv, pv = R[i, j], P[i, j]
        star = "" if (i == j or not show_stars) else ("***" if pv < 0.001 else ("**" if pv < 0.01 else ("*" if pv < 0.05 else "")))
        txt_col = "#FFFFFF" if abs(rv) > 0.58 else "#0F172A"
        ax.text(j, i, f"{rv:.2f}{star}", ha="center", va="center", color=txt_col, fontsize=8.5, fontweight=("bold" if star else "normal"))

ax.set_xticks(range(n_v)); ax.set_xticklabels(chosen, rotation=32, ha="right", fontsize=9)
ax.set_yticks(range(n_v)); ax.set_yticklabels(chosen, fontsize=9)
ax.spines["top"].set_visible(False); ax.spines["right"].set_visible(False)
lbl_m = {"pearson": "Pearson r", "spearman": "Spearman ρ", "kendall": "Kendall τ"}.get(method, method)
ax.set_title(f"Correlation Matrix ({lbl_m}, n={len(sub)})" if lang == "en" else f"多变量相关性与显著性检验矩阵 ({lbl_m}, n={len(sub)})", fontsize=11, fontweight="bold")
cb = fig.colorbar(im, ax=ax, shrink=0.82); cb.set_label(lbl_m)
fig_url = _fig_to_data_url(fig, dpi=dpi)

top_p = pair_rows[0] if pair_rows else {"Var_X": "-", "Var_Y": "-", "Coeff": 0, "Sig": ""}
sig_cnt = sum(1 for r in pair_rows if r["Sig"] != "ns")
studio.emit_analytics({
    "title": f"相关性矩阵与显著性检验 ({lbl_m})",
    "metrics": [
        {"label": "最强相关变量对", "value": f"{top_p['Var_X']} × {top_p['Var_Y']}", "tone": "accent"},
        {"label": "最大相关系数", "value": f"{top_p['Coeff']} {top_p['Sig']}", "tone": "good"},
        {"label": "显著相关对 (p<0.05)", "value": f"{sig_cnt} / {len(pair_rows)}"},
        {"label": "完整配对样本 n", "value": len(sub)},
    ],
    "figures": [{"title": f"{lbl_m} 显著性相关热图", "dataUrl": fig_url}],
    "table": {"columns": ["Var_X", "Var_Y", "Coeff", "p_value", "Sig"], "rows": pair_rows},
    "mapLayer": PARAMS.get("layer") or None,
    "mapFields": [{"field": c, "label": c} for c in chosen[:5]],
})
print(f"[相关矩阵完成] 方法={lbl_m} | n={len(sub)} | 显著变量对={sig_cnt}/{len(pair_rows)}")
''',
    },

    # 30. VIF Multicollinearity Diagnostics (official statsmodels)
    {
        "id": "da_vif",
        "category": "analytics",
        "subcategory": "相关与共线性诊断",
        "name": "VIF 多重共线性与条件数诊断 (statsmodels VIF)",
        "nameEn": "VIF & Condition Number Diagnostics",
        "desc": "调用 statsmodels 官方 variance_inflation_factor 计算各驱动因子 VIF、容忍度 (1/VIF) 及设计矩阵条件数，辅助地理加权回归与机器学习建模前特征筛选。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "fields", "label": "待诊断解释变量 (≥2 个)", "type": "fields_multi", "sourceParam": "layer"},
            {"key": "vif_threshold", "label": "共线性警戒阈值 (ArcGIS 默认 7.5 / 经典 10)", "type": "number", "default": 7.5, "min": 2.0, "max": 20.0, "step": 0.5},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# VIF 多重共线性与矩阵条件数诊断 (statsmodels 官方实现)
# =============================================================================
import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.stats.outliers_influence import variance_inflation_factor

df = studio.load_analysis_table(PARAMS.get("layer"), PARAMS.get("table_path"))
num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
chosen = [c for c in (PARAMS.get("fields") or []) if c in num_cols] or num_cols[:10]
if len(chosen) < 2:
    raise ValueError("VIF 诊断至少需要 2 个解释变量。")

X = df[chosen].apply(pd.to_numeric, errors="coerce").dropna()
Xc = sm.add_constant(X, has_constant="add")
thresh = float(PARAMS.get("vif_threshold") or 7.5)
# Condition number on standardized predictors
Xz = (X - X.mean()) / X.std(ddof=0).replace(0, 1.0)
cond_num = float(np.linalg.cond(Xz.to_numpy()))

rows = []
for idx, col in enumerate(chosen, start=1):
    vif_v = float(variance_inflation_factor(Xc.to_numpy(), idx))
    tol = 1.0 / vif_v if vif_v > 0 else 0.0
    status = "严重共线性 (建议剔除)" if vif_v >= thresh else ("中等相关" if vif_v >= 5.0 else "安全通过")
    rows.append({"Feature": col, "VIF": round(vif_v, 3), "Tolerance": round(tol, 4), "Status": status})
rows.sort(key=lambda r: r["VIF"], reverse=True)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.2, max(3.6, 0.42 * len(rows) + 1.2)))
colors = ["#C44E52" if r["VIF"] >= thresh else ("#DD8452" if r["VIF"] >= 5.0 else "#55A868") for r in rows[::-1]]
ax.barh([r["Feature"] for r in rows[::-1]], [r["VIF"] for r in rows[::-1]], color=colors, edgecolor="#1E293B", lw=0.6)
ax.axvline(thresh, color="#C44E52", linestyle="--", lw=1.3, label=f"Threshold = {thresh}")
ax.axvline(5.0, color="#DD8452", linestyle=":", lw=1.1, label="Caution = 5.0")
ax.set_xlabel("Variance Inflation Factor (VIF)")
ax.set_title("Multicollinearity VIF Diagnostics" if lang == "en" else "解释变量 VIF 多重共线性诊断", fontsize=11, fontweight="bold")
ax.grid(True, axis="x", linestyle="--"); ax.legend()
fig_url = _fig_to_data_url(fig, dpi=dpi)

over_cnt = sum(1 for r in rows if r["VIF"] >= thresh)
studio.emit_analytics({
    "title": f"VIF 多重共线性诊断 (阈值={thresh})",
    "metrics": [
        {"label": "最大 VIF", "value": f"{rows[0]['VIF']:.3f}", "tone": "warn" if rows[0]["VIF"] >= thresh else "good"},
        {"label": "超阈值变量数", "value": f"{over_cnt} / {len(rows)}", "tone": "warn" if over_cnt else "good"},
        {"label": "矩阵条件数 κ", "value": f"{cond_num:.2f}"},
        {"label": "有效样本量", "value": len(X)},
    ],
    "figures": [{"title": "VIF 因子共线性诊断条形图", "dataUrl": fig_url}],
    "table": {"columns": ["Feature", "VIF", "Tolerance", "Status"], "rows": rows},
    "mapLayer": PARAMS.get("layer") or None,
})
print(f"[VIF 完成] 最大 VIF={rows[0]['VIF']} ({rows[0]['Feature']}) | 条件数={cond_num:.2f}")
''',
    },

    # 31. Global Moran's I (OFFICIAL libpysal + esda.Moran)
    {
        "id": "da_global_moran",
        "category": "analytics",
        "subcategory": "空间自相关与集聚",
        "name": "全局莫兰指数 (PySAL Global Moran's I)",
        "nameEn": "Global Moran's I (PySAL / esda)",
        "desc": "调用官方 PySAL (libpysal + esda.Moran) 计算全局空间自相关：完整支持 Queen/Rook/KNN/固定距离带/IDW 空间权重矩阵、行标准化与蒙特卡洛置换检验，输出莫兰散点图与置换参考分布双联科研图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "field", "label": "目标数值字段 (Analysis Field)", "type": "field", "sourceParam": "layer", "required": True},
            *SPATIAL_WEIGHTS_PARAMS,
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + PYSAL_WEIGHTS_HELPER + '''

# =============================================================================
# 全局莫兰指数 (Official PySAL: libpysal.weights + esda.Moran)
# =============================================================================
import numpy as np
import pandas as pd
from esda.moran import Moran

gdf = studio.get_layer(PARAMS["layer"]).copy()
f = PARAMS["field"]
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
gdf["_val"] = pd.to_numeric(gdf[f], errors="coerce")
sub = gdf[gdf["_val"].notna()].copy().reset_index(drop=True)
if len(sub) < 5:
    raise ValueError("有效样本数不足 5 个，无法计算全局莫兰指数。")

utm = sub.to_crs(sub.estimate_utm_crs())
w, w_desc = _build_spatial_weights(utm, PARAMS)
y = sub["_val"].to_numpy(dtype=float)
perms = int(PARAMS.get("permutations") or 499)
np.random.seed(int(PARAMS.get("random_seed") or 42))

mi = Moran(y, w, permutations=perms)
z_vals = (y - y.mean()) / max(1e-12, y.std())
wz = w.sparse.dot(z_vals)
pattern = "显著空间正集聚 (Clustered)" if (mi.p_sim < 0.05 and mi.I > 0) else ("显著空间离散 (Dispersed)" if (mi.p_sim < 0.05 and mi.I < 0) else "空间随机分布 (Random)")

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 4.1))
# Left: Moran Scatterplot
ax1.axhline(0, color="#64748B", lw=0.8, ls="--")
ax1.axvline(0, color="#64748B", lw=0.8, ls="--")
ax1.scatter(z_vals, wz, s=26, color="#4C72B0", alpha=0.8, edgecolors="#FFFFFF", lw=0.4)
xs = np.linspace(z_vals.min(), z_vals.max(), 100)
ax1.plot(xs, mi.I * xs, color="#C44E52", lw=1.6, label=f"Slope = Moran's I ({mi.I:.4f})")
ax1.text(0.95, 0.93, "HH", transform=ax1.transAxes, ha="right", fontsize=9, color="#C44E52", fontweight="bold")
ax1.text(0.05, 0.07, "LL", transform=ax1.transAxes, ha="left", fontsize=9, color="#2563EB", fontweight="bold")
ax1.set_xlabel(f"Standardized {f} (Z)" if lang == "en" else f"标准化 {f} (Z)")
ax1.set_ylabel("Spatial Lag (WZ)" if lang == "en" else "空间滞后项 (WZ)")
ax1.set_title("Moran Scatterplot" if lang == "en" else f"莫兰散点图 (I = {mi.I:.4f})", fontsize=10.5, fontweight="bold")
ax1.grid(True, linestyle="--"); ax1.legend(loc="upper left", fontsize=8.5)

# Right: Monte Carlo Permutation Reference Distribution
ax2.hist(mi.sim, bins=28, color="#94A3B8", alpha=0.72, edgecolor="#FFFFFF", label=f"Permutations (n={perms})")
ax2.axvline(mi.EI, color="#334155", ls=":", lw=1.2, label=f"E[I] = {mi.EI:.4f}")
ax2.axvline(mi.I, color="#C44E52", ls="--", lw=1.8, label=f"Observed I = {mi.I:.4f}")
ax2.set_xlabel("Simulated Moran's I" if lang == "en" else "蒙特卡洛模拟莫兰指数")
ax2.set_ylabel("Frequency" if lang == "en" else "模拟频数")
ax2.set_title(f"Reference Distribution (p_sim={mi.p_sim:.4f})" if lang == "en" else f"置换检验参考分布 (p={mi.p_sim:.4f})", fontsize=10.5, fontweight="bold")
ax2.grid(True, linestyle="--"); ax2.legend(fontsize=8)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

table_rows = [
    {"Metric": "Global Moran's I", "Value": round(float(mi.I), 5)},
    {"Metric": "Expected E[I]", "Value": round(float(mi.EI), 5)},
    {"Metric": "Z-Score (Randomization)", "Value": round(float(mi.z_rand), 4)},
    {"Metric": "p-value (Analytical)", "Value": round(float(mi.p_rand), 6)},
    {"Metric": "Z-Score (Permutation)", "Value": round(float(mi.z_sim), 4)},
    {"Metric": "Pseudo p-value (Permutation)", "Value": round(float(mi.p_sim), 5)},
    {"Metric": "Spatial Weights W", "Value": f"{w_desc} (row_std={PARAMS.get('row_standardize', True)})"},
]
studio.emit_analytics({
    "title": f"全局莫兰指数 (PySAL Moran's I) · {f}",
    "metrics": [
        {"label": "Moran's I", "value": f"{mi.I:.4f}", "tone": "accent"},
        {"label": "Z 得分 (置换)", "value": f"{mi.z_sim:.2f}", "tone": "good" if abs(mi.z_sim) > 1.96 else "info"},
        {"label": "伪 p 值", "value": f"{mi.p_sim:.4f}", "tone": "good" if mi.p_sim < 0.05 else "warn"},
        {"label": "空间权重 / 格局", "value": f"{w_desc} · {pattern[:6]}"},
    ],
    "figures": [{"title": "莫兰散点图 + 置换参考分布", "dataUrl": fig_url}],
    "table": {"columns": ["Metric", "Value"], "rows": table_rows},
    "mapLayer": PARAMS["layer"],
    "mapFields": [{"field": f, "label": f, "ramp": "RdYlBu_r"}],
})
print(f"[Global Moran 完成] I={mi.I:.4f} | Z_sim={mi.z_sim:.3f} | p_sim={mi.p_sim:.4f} | W={w_desc} | {pattern}")
''',
    },

    # 32. Local Moran's I / LISA (OFFICIAL libpysal + esda.Moran_Local + Benjamini-Hochberg FDR)
    {
        "id": "da_lisa",
        "category": "analytics",
        "subcategory": "空间自相关与集聚",
        "name": "局部莫兰与 LISA 空间聚类 (PySAL Moran_Local + FDR)",
        "nameEn": "Local Moran's I / LISA Clusters (PySAL)",
        "desc": "调用官方 PySAL (esda.Moran_Local) 识别高-高 (HH)、低-低 (LL)、高-低 (HL) 与低-高 (LH) 局部聚类，支持 Queen/Rook/KNN/距离带权重及 Benjamini-Hochberg FDR 多重检验校正。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "field", "label": "目标数值字段 (Analysis Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "alpha", "label": "显著性水平 α (Significance Level)", "type": "select", "default": "0.05", "options": [{"value": "0.05", "label": "α = 0.05 (95% 置信)"}, {"value": "0.01", "label": "α = 0.01 (99% 置信)"}, {"value": "0.1", "label": "α = 0.10 (90% 置信)"}]},
            {"key": "fdr_correction", "label": "Benjamini-Hochberg FDR 多重检验校正", "type": "boolean", "group": "空间权重与检验", "advanced": True, "default": False},
            *SPATIAL_WEIGHTS_PARAMS,
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出 LISA 聚类图层名", "type": "text", "default": ""},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + PYSAL_WEIGHTS_HELPER + '''

# =============================================================================
# 局部莫兰指数与 LISA 聚类 (Official PySAL esda.Moran_Local + FDR 多重检验校正)
# =============================================================================
import numpy as np
import pandas as pd
from esda.moran import Moran_Local

gdf = studio.get_layer(PARAMS["layer"]).copy()
f = PARAMS["field"]
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
gdf["_val"] = pd.to_numeric(gdf[f], errors="coerce")
sub = gdf[gdf["_val"].notna()].copy().reset_index(drop=True)
if len(sub) < 6:
    raise ValueError("有效样本数不足 6 个，无法计算 LISA。")

utm = sub.to_crs(sub.estimate_utm_crs())
w, w_desc = _build_spatial_weights(utm, PARAMS)
y = sub["_val"].to_numpy(dtype=float)
alpha = float(PARAMS.get("alpha") or 0.05)
perms = int(PARAMS.get("permutations") or 499)
seed = int(PARAMS.get("random_seed") or 42)

lisa = Moran_Local(y, w, permutations=perms, seed=seed)
p_use = lisa.p_sim.copy()
if PARAMS.get("fdr_correction", False):
    # Benjamini-Hochberg FDR adjusted p-values
    n = len(p_use)
    order = np.argsort(p_use)
    ranked = p_use[order]
    adj = np.minimum.accumulate((ranked * n / np.arange(1, n + 1))[::-1])[::-1]
    p_use = np.empty_like(adj)
    p_use[order] = np.clip(adj, 0.0, 1.0)

# esda quadrants: 1=HH, 2=LH, 3=LL, 4=HL
quad_map = {1: ("HH (高-高集聚)", 2), 3: ("LL (低-低集聚)", -2), 4: ("HL (高-低异常)", 1), 2: ("LH (低-高异常)", -1)}
clusters, codes = [], []
for q, pv in zip(lisa.q, p_use):
    if pv < alpha:
        lbl, cd = quad_map[int(q)]
    else:
        lbl, cd = "Not Significant", 0
    clusters.append(lbl); codes.append(cd)

sub["lisa_I"] = np.round(lisa.Is, 4)
sub["lisa_z"] = np.round(lisa.z_sim, 3)
sub["lisa_p"] = np.round(p_use, 4)
sub["lisa_code"] = codes
sub["lisa_cluster"] = clusters
sub = sub.drop(columns=["_val"])

out_name = PARAMS.get("output_name") or f"LISA_{f}"
studio.add_layer(sub, name=out_name, color_by="lisa_code", cmap="RdBu_r", opacity=0.76)

order_lbls = ["HH (高-高集聚)", "LL (低-低集聚)", "HL (高-低异常)", "LH (低-高异常)", "Not Significant"]
pal = ["#DC2626", "#2563EB", "#F59E0B", "#38BDF8", "#94A3B8"]
cnts = [int(sum(c == lbl for c in clusters)) for lbl in order_lbls]

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.2, 3.8))
bars = ax.barh(order_lbls[::-1], cnts[::-1], color=pal[::-1], edgecolor="#1E293B", lw=0.6)
for b, c in zip(bars, cnts[::-1]):
    ax.text(b.get_width() + max(cnts) * 0.02, b.get_y() + b.get_height() / 2, str(c), va="center", fontsize=9)
ax.set_xlabel("Feature Count" if lang == "en" else "空间单元要素数")
fdr_tag = " + FDR" if PARAMS.get("fdr_correction") else ""
ax.set_title(f"LISA Spatial Cluster Counts (W={w_desc}, α={alpha}{fdr_tag})" if lang == "en" else f"LISA 局部空间聚类统计 (W={w_desc}, α={alpha}{fdr_tag})", fontsize=10.5, fontweight="bold")
ax.grid(True, axis="x", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"局部莫兰与 LISA 聚类 (PySAL) · {f}",
    "metrics": [
        {"label": "HH 高-高集聚", "value": cnts[0], "tone": "warn"},
        {"label": "LL 低-低集聚", "value": cnts[1], "tone": "accent"},
        {"label": "HL / LH 空间异常", "value": cnts[2] + cnts[3], "tone": "good"},
        {"label": "空间权重 W", "value": w_desc},
    ],
    "figures": [{"title": "LISA 空间聚类分布图", "dataUrl": fig_url}],
    "table": {"columns": [f, "lisa_I", "lisa_z", "lisa_p", "lisa_cluster"], "rows": sub[[f, "lisa_I", "lisa_z", "lisa_p", "lisa_cluster"]].head(100).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [
        {"field": "lisa_code", "label": "LISA 聚类编码", "ramp": "RdBu_r"},
        {"field": "lisa_I", "label": "局部 Moran I", "ramp": "RdYlBu_r"},
        {"field": f, "label": f, "ramp": "YlOrRd"},
    ],
})
print(f"[LISA 完成] W={w_desc} | HH={cnts[0]}, LL={cnts[1]}, HL={cnts[2]}, LH={cnts[3]} | 输出={out_name}")
''',
    },

    # 33. Getis-Ord Gi* Hot Spot Analysis (OFFICIAL esda.G_Local)
    {
        "id": "da_hotspots_gi",
        "category": "analytics",
        "subcategory": "空间自相关与集聚",
        "name": "冷热点分析 (ArcGIS / PySAL Getis-Ord Gi*)",
        "nameEn": "Hot Spot Analysis (Getis-Ord Gi*)",
        "desc": "对标 ArcGIS Pro Hot Spot Analysis (Getis-Ord Gi*)：调用官方 esda.G_Local 计算 Gi* Z 得分与 99%/95%/90% 置信冷热点分级 (Gi_Bin -3..+3)，支持 FDR 校正。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "field", "label": "分析数值字段 (Input Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "include_self", "label": "包含要素自身 (Gi* Star=True，ArcGIS 默认)", "type": "boolean", "default": True},
            {"key": "fdr_correction", "label": "Benjamini-Hochberg FDR 多重检验校正", "type": "boolean", "group": "空间权重与检验", "advanced": True, "default": False},
            *SPATIAL_WEIGHTS_PARAMS,
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出冷热点图层名称", "type": "text", "default": ""},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + PYSAL_WEIGHTS_HELPER + '''

# =============================================================================
# Getis-Ord Gi* 冷热点分析 (Official PySAL esda.G_Local — ArcGIS Gi_Bin -3..+3)
# =============================================================================
import numpy as np
import pandas as pd
from esda.getisord import G_Local

gdf = studio.get_layer(PARAMS["layer"]).copy()
f = PARAMS["field"]
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
gdf["_val"] = pd.to_numeric(gdf[f], errors="coerce")
sub = gdf[gdf["_val"].notna()].copy().reset_index(drop=True)
utm = sub.to_crs(sub.estimate_utm_crs())
w, w_desc = _build_spatial_weights(utm, PARAMS)
y = sub["_val"].to_numpy(dtype=float)

# G_Local requires non-negative values; shift safely if negative exists
y_pos = y - y.min() + 1e-4 if y.min() < 0 else y
gl = G_Local(y_pos, w, transform=("R" if PARAMS.get("row_standardize", True) else "B"), permutations=int(PARAMS.get("permutations") or 499), star=bool(PARAMS.get("include_self", True)), seed=int(PARAMS.get("random_seed") or 42))

z = gl.Zs
p = gl.p_sim.copy()
if PARAMS.get("fdr_correction", False):
    n = len(p); order = np.argsort(p)
    adj = np.minimum.accumulate((p[order] * n / np.arange(1, n + 1))[::-1])[::-1]
    p = np.empty_like(adj); p[order] = np.clip(adj, 0.0, 1.0)

gi_bins, gi_labels = [], []
for zv, pv in zip(z, p):
    if pv < 0.01:
        b = 3 if zv > 0 else -3
    elif pv < 0.05:
        b = 2 if zv > 0 else -2
    elif pv < 0.10:
        b = 1 if zv > 0 else -1
    else:
        b = 0
    gi_bins.append(b)
    gi_labels.append({3: "热点 99%", 2: "热点 95%", 1: "热点 90%", 0: "不显著", -1: "冷点 90%", -2: "冷点 95%", -3: "冷点 99%"}[b])

sub["GiZScore"] = np.round(z, 4)
sub["GiPValue"] = np.round(p, 4)
sub["Gi_Bin"] = gi_bins
sub["HotSpot_Class"] = gi_labels
sub = sub.drop(columns=["_val"])

out_name = PARAMS.get("output_name") or f"HotSpots_{f}"
studio.add_layer(sub, name=out_name, color_by="Gi_Bin", cmap="RdBu_r", opacity=0.78)

bins_ord = [-3, -2, -1, 0, 1, 2, 3]
lbls = ["Cold 99%", "Cold 95%", "Cold 90%", "NS", "Hot 90%", "Hot 95%", "Hot 99%"]
pal = ["#1D4ED8", "#3B82F6", "#93C5FD", "#CBD5E1", "#FCA5A5", "#EF4444", "#B91C1C"]
cnts = [int(sum(x == b for x in gi_bins)) for b in bins_ord]

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 3.8))
ax.bar(lbls, cnts, color=pal, edgecolor="#1E293B", lw=0.6)
ax.set_ylabel("Feature Count" if lang == "en" else "要素数量")
ax.set_title(f"Getis-Ord Gi* Confidence Bins (W={w_desc})" if lang == "en" else f"Getis-Ord Gi* 冷热点置信区间分布 (W={w_desc})", fontsize=10.5, fontweight="bold")
ax.grid(True, axis="y", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

hot_n = sum(1 for b in gi_bins if b > 0)
cold_n = sum(1 for b in gi_bins if b < 0)
studio.emit_analytics({
    "title": f"Getis-Ord Gi* 冷热点分析 · {f}",
    "metrics": [
        {"label": "显著热点区 (≥90%)", "value": hot_n, "tone": "warn"},
        {"label": "显著冷点区 (≥90%)", "value": cold_n, "tone": "accent"},
        {"label": "最高 Gi* Z 值", "value": f"{np.max(z):.2f}"},
        {"label": "空间权重 W", "value": w_desc},
    ],
    "figures": [{"title": "冷热点置信分级统计图", "dataUrl": fig_url}],
    "table": {"columns": [f, "GiZScore", "GiPValue", "Gi_Bin", "HotSpot_Class"], "rows": sub[[f, "GiZScore", "GiPValue", "Gi_Bin", "HotSpot_Class"]].head(100).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [{"field": "Gi_Bin", "label": "Gi* 置信分级(-3..+3)", "ramp": "RdBu_r"}, {"field": "GiZScore", "label": "Gi* Z 得分", "ramp": "RdYlBu_r"}],
})
print(f"[Gi* 冷热点完成] 热点={hot_n} | 冷点={cold_n} | W={w_desc}")
''',
    },

    # 34. Optimal Parameters GeoDetector (OPGD: Factor + Interaction Detector, Wang et al. 2010/2016)
    {
        "id": "da_geodetector",
        "category": "analytics",
        "subcategory": "空间分异与归因",
        "name": "最优参数地理探测器 (OPGD 因子探测 + 交互探测)",
        "nameEn": "Optimal Parameters GeoDetector (Wang et al.)",
        "desc": "严格按王劲峰院士地理探测器理论 (Wang et al. 2010/2016) 与 OPGD 实现：支持分位数/等间隔/K-Means 离散化或自动最优离散寻优，计算精确因子 q 值、非中心 F 检验 p 值及双因子交互探测 (非线性增强/双因子增强/独立/减弱)。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "target", "label": "因变量 Y (Dependent Variable)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "factors", "label": "探测自变量因子 X (留空=自动选用其余数值列)", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "disc_method",
                "label": "连续因子离散化方法 (Discretization)",
                "type": "select",
                "default": "optimal",
                "options": [
                    {"value": "optimal", "label": "OPGD 自动寻优 (比较 Quantile/Equal/KMeans 取最大 q)"},
                    {"value": "quantile", "label": "分位数分层 (Quantile)"},
                    {"value": "equal", "label": "等间隔分层 (Equal Interval)"},
                    {"value": "kmeans", "label": "一维 K-Means 聚类分层"},
                ],
            },
            {"key": "n_strata", "label": "分层数量 (3–8，自动寻优时作为最大层数)", "type": "number", "default": 5, "min": 3, "max": 8, "step": 1},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 最优参数地理探测器 (OPGD: Factor Detector q + Non-Central F p + Interaction Detector)
# =============================================================================
import numpy as np
import pandas as pd
from scipy.stats import ncf
from sklearn.cluster import KMeans

df = studio.load_analysis_table(PARAMS.get("layer"), PARAMS.get("table_path"))
target = PARAMS["target"]
num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
factors = [c for c in (PARAMS.get("factors") or []) if c in df.columns and c != target]
if not factors:
    factors = [c for c in num_cols if c != target][:8]
if not factors:
    raise ValueError("至少需要 1 个探测自变量因子。")

sub = df[[target] + factors].dropna().copy()
y = pd.to_numeric(sub[target], errors="coerce").to_numpy(dtype=float)
ok_y = np.isfinite(y)
sub, y = sub.iloc[ok_y].reset_index(drop=True), y[ok_y]
N = len(y)
sst = float(np.sum((y - y.mean()) ** 2))
if N < 10 or sst <= 0:
    raise ValueError("有效样本不足或因变量方差为 0。")

def _discretize(series, method, k):
    if not pd.api.types.is_numeric_dtype(series) or series.nunique() <= k:
        return series.astype(str).to_numpy()
    v = pd.to_numeric(series, errors="coerce").to_numpy(dtype=float)
    if method == "equal":
        return pd.cut(v, bins=k, labels=False, duplicates="drop").astype(str)
    if method == "kmeans":
        km = KMeans(n_clusters=min(k, len(np.unique(v))), n_init=5, random_state=42)
        return km.fit_predict(v.reshape(-1, 1)).astype(str)
    return pd.qcut(v, q=k, labels=False, duplicates="drop").astype(str)

def _q_stat(y_arr, strata):
    ssw = 0.0
    means, ns = [], []
    uniq = np.unique(strata)
    L = len(uniq)
    if L < 2 or L >= len(y_arr):
        return 0.0, 1.0
    for s in uniq:
        ys = y_arr[strata == s]
        if len(ys) > 0:
            ssw += float(np.sum((ys - ys.mean()) ** 2))
            means.append(float(ys.mean())); ns.append(len(ys))
    q = max(0.0, min(1.0, 1.0 - ssw / sst))
    # Wang et al. (2016) 非中心 F 检验：λ = [Σ n_h μ_h² − (Σ n_h μ_h)²/N] / σ²
    var_y = sst / len(y_arr)
    lam = (
        sum(n * m ** 2 for n, m in zip(ns, means))
        - (sum(n * m for n, m in zip(ns, means)) ** 2) / len(y_arr)
    ) / max(1e-12, var_y)
    f_val = (len(y_arr) - L) / (L - 1) * q / max(1e-12, 1.0 - q)
    p_val = float(1.0 - ncf.cdf(f_val, L - 1, len(y_arr) - L, max(0.0, lam)))
    return q, p_val

disc_mode = str(PARAMS.get("disc_method") or "optimal")
k_max = int(PARAMS.get("n_strata") or 5)

strata_map = {}
factor_rows = []
for fac in factors:
    best = (-1.0, 1.0, disc_mode, k_max, None)
    methods_try = ["quantile", "equal", "kmeans"] if disc_mode == "optimal" else [disc_mode]
    ks_try = range(3, k_max + 1) if disc_mode == "optimal" else [k_max]
    for m_try in methods_try:
        for k_try in ks_try:
            try:
                st = _discretize(sub[fac], m_try, k_try)
                qv, pv = _q_stat(y, st)
                if qv > best[0]:
                    best = (qv, pv, m_try, k_try, st)
            except Exception:
                pass
    qv, pv, bm, bk, bst = best
    strata_map[fac] = bst
    factor_rows.append({"Factor": fac, "q_stat": round(qv, 4), "p_value": round(pv, 5), "Method": bm, "Strata_k": bk})

factor_rows.sort(key=lambda r: r["q_stat"], reverse=True)
nf = len(factor_rows)
ord_facs = [r["Factor"] for r in factor_rows]
q_lookup = {r["Factor"]: r["q_stat"] for r in factor_rows}

# Interaction Detector q(X1 ∩ X2)
inter_mat = np.zeros((nf, nf), dtype=float)
inter_rows = []
for i in range(nf):
    inter_mat[i, i] = q_lookup[ord_facs[i]]
    for j in range(i + 1, nf):
        f1, f2 = ord_facs[i], ord_facs[j]
        comb = np.array([f"{a}__{b}" for a, b in zip(strata_map[f1], strata_map[f2])])
        q12, _ = _q_stat(y, comb)
        inter_mat[i, j] = inter_mat[j, i] = q12
        q1, q2 = q_lookup[f1], q_lookup[f2]
        # 王劲峰交互探测判别：独立 / 非线性增强 / 双因子增强 / 单因子非线性减弱 / 非线性减弱
        if abs(q12 - (q1 + q2)) <= 1e-6:
            itype = "Independent (相互独立)"
        elif q12 > q1 + q2:
            itype = "Nonlinear-Enhance (非线性增强)"
        elif q12 > max(q1, q2):
            itype = "Bi-Enhance (双因子增强)"
        elif q12 < min(q1, q2):
            itype = "Nonlinear-Weaken (非线性减弱)"
        else:
            itype = "Uni-Weaken (单因子非线性减弱)"
        inter_rows.append({"Pair": f"{f1} ∩ {f2}", "q1": q1, "q2": q2, "q_inter": round(q12, 4), "Interaction": itype})

dpi, lang = _setup_journal_style(PARAMS)
# Figure 1: Factor q ranking
fig1, ax1 = plt.subplots(figsize=(6.2, max(3.6, 0.42 * nf + 1.2)))
bars = ax1.barh(ord_facs[::-1], [q_lookup[f] for f in ord_facs[::-1]], color="#4C72B0", edgecolor="#1E293B", lw=0.6)
for b, r in zip(bars, factor_rows[::-1]):
    star = "***" if r["p_value"] < 0.001 else ("**" if r["p_value"] < 0.01 else ("*" if r["p_value"] < 0.05 else ""))
    ax1.text(b.get_width() + 0.012, b.get_y() + b.get_height() / 2, f"{r['q_stat']:.3f}{star}", va="center", fontsize=8.8)
ax1.set_xlim(0, min(1.08, max(0.25, factor_rows[0]["q_stat"] * 1.24)))
ax1.set_xlabel("Explanatory Power (q-statistic)" if lang == "en" else "空间分异解释力 q 值")
ax1.set_title(f"OPGD Factor Detector (Target: {target})" if lang == "en" else f"最优参数地理探测器 — 单因子解释力 q ({target})", fontsize=10.5, fontweight="bold")
ax1.grid(True, axis="x", linestyle="--")
fig1_url = _fig_to_data_url(fig1, dpi=dpi)

# Figure 2: Interaction Detector Heatmap
fig2, ax2 = plt.subplots(figsize=(max(4.8, 0.72 * nf + 1.5), max(4.2, 0.65 * nf + 1.2)))
mask_u = np.triu(np.ones_like(inter_mat, dtype=bool), k=1)
im = ax2.imshow(np.ma.masked_where(mask_u, inter_mat), cmap="YlOrRd", vmin=0, vmax=max(0.5, float(inter_mat.max())))
for i in range(nf):
    for j in range(i + 1):
        ax2.text(j, i, f"{inter_mat[i, j]:.2f}", ha="center", va="center", fontsize=8.5, color=("#FFFFFF" if inter_mat[i, j] > inter_mat.max() * 0.62 else "#0F172A"))
ax2.set_xticks(range(nf)); ax2.set_xticklabels(ord_facs, rotation=28, ha="right", fontsize=8.8)
ax2.set_yticks(range(nf)); ax2.set_yticklabels(ord_facs, fontsize=8.8)
ax2.spines["top"].set_visible(False); ax2.spines["right"].set_visible(False)
ax2.set_title("GeoDetector Interaction Matrix q(X1 ∩ X2)" if lang == "en" else "双因子交互探测解释力矩阵 q(X1 ∩ X2)", fontsize=10.5, fontweight="bold")
fig2.colorbar(im, ax=ax2, shrink=0.8)
fig2_url = _fig_to_data_url(fig2, dpi=dpi)

top_inter = max(inter_rows, key=lambda r: r["q_inter"]) if inter_rows else None
studio.emit_analytics({
    "title": f"最优参数地理探测器 (OPGD) · {target}",
    "metrics": [
        {"label": "主导驱动因子", "value": f"{factor_rows[0]['Factor']} (q={factor_rows[0]['q_stat']:.3f})", "tone": "accent"},
        {"label": "最强双因子交互", "value": f"{top_inter['Pair']} ({top_inter['q_inter']:.3f})" if top_inter else "—", "tone": "good"},
        {"label": "离散寻优方式", "value": disc_mode},
        {"label": "有效样本量 N", "value": N},
    ],
    "figures": [
        {"title": "单因子解释力 q 排名", "dataUrl": fig1_url},
        {"title": "双因子交互探测矩阵", "dataUrl": fig2_url},
    ],
    "table": {"columns": ["Factor", "q_stat", "p_value", "Method", "Strata_k"], "rows": factor_rows},
    "mapLayer": PARAMS.get("layer") or None,
    "mapFields": [{"field": target, "label": target, "ramp": "YlOrRd"}] + [{"field": f, "label": f} for f in ord_facs[:3]],
})
print(f"[OPGD 完成] 主导因子={factor_rows[0]['Factor']} (q={factor_rows[0]['q_stat']:.4f}, p={factor_rows[0]['p_value']:.4f})")
''',
    },

    # 35. OLS Regression + Full Spatial Econometric Diagnostics (statsmodels + esda.Moran on Residuals)
    {
        "id": "da_ols",
        "category": "analytics",
        "subcategory": "空间回归与计量",
        "name": "OLS 线性回归与空间残差诊断 (statsmodels + Residual Moran)",
        "nameEn": "OLS Regression & Spatial Diagnostics",
        "desc": "对标 ArcGIS Pro OLS Regression：调用 statsmodels.OLS 完整输出 R²/Adj-R²/AICc/F检验、HC3稳健标准误、VIF、Breusch-Pagan异方差检验、Jarque-Bera正态性及残差 Moran's I 空间自相关诊断。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "target", "label": "因变量 Y (Dependent Variable)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "features", "label": "自变量 X (Explanatory Variables)", "type": "fields_multi", "sourceParam": "layer"},
            {"key": "robust_se", "label": "使用 White HC3 异方差稳健标准误 (Robust SE)", "type": "boolean", "default": True},
            {"key": "standardize_beta", "label": "同时计算标准化回归系数 (Standardized β)", "type": "boolean", "group": "计量诊断选项", "advanced": True, "default": True},
            *SPATIAL_WEIGHTS_PARAMS,
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出残差空间图层名称", "type": "text", "default": ""},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + PYSAL_WEIGHTS_HELPER + '''

# =============================================================================
# OLS 多元线性回归 + 完整 ArcGIS Pro 计量与残差空间自相关诊断
# =============================================================================
import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.stats.diagnostic import het_breuschpagan
from statsmodels.stats.stattools import jarque_bera
from statsmodels.stats.outliers_influence import variance_inflation_factor
from esda.moran import Moran

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
target = PARAMS["target"]
num_cols = [c for c in gdf.columns if c != gdf.geometry.name and pd.api.types.is_numeric_dtype(gdf[c])]
feats = [c for c in (PARAMS.get("features") or []) if c in num_cols and c != target] or [c for c in num_cols if c != target][:6]
if not feats:
    raise ValueError("至少需要 1 个数值自变量。")

sub = gdf.dropna(subset=[target] + feats).copy().reset_index(drop=True)
y = pd.to_numeric(sub[target], errors="coerce").to_numpy(dtype=float)
X = sub[feats].apply(pd.to_numeric, errors="coerce")
Xc = sm.add_constant(X, has_constant="add")

ols_raw = sm.OLS(y, Xc).fit()
ols = ols_raw.get_robustcov_results(cov_type="HC3") if PARAMS.get("robust_se", True) else ols_raw
n, k_p = len(y), len(feats) + 1
aicc = float(ols_raw.aic + (2 * k_p * (k_p + 1)) / max(1, n - k_p - 1))

# Diagnostics: Breusch-Pagan, Jarque-Bera, Residual Global Moran's I
bp_stat, bp_p, _, _ = het_breuschpagan(ols_raw.resid, Xc)
jb_stat, jb_p, _, _ = jarque_bera(ols_raw.resid)
utm = sub.to_crs(sub.estimate_utm_crs())
w, w_desc = _build_spatial_weights(utm, PARAMS)
mi_res = Moran(ols_raw.resid, w, permutations=int(PARAMS.get("permutations") or 499))

# Standardized Beta
z_betas = {}
if PARAMS.get("standardize_beta", True):
    y_z = (y - y.mean()) / max(1e-12, y.std())
    X_z = (X - X.mean()) / X.std(ddof=0).replace(0, 1.0)
    b_z = sm.OLS(y_z, X_z).fit().params
    z_betas = {c: round(float(b_z[c]), 4) for c in feats}

sub["ols_pred"] = np.round(ols_raw.fittedvalues, 4)
sub["ols_resid"] = np.round(ols_raw.resid, 4)
sub["ols_std_resid"] = np.round(ols_raw.resid / max(1e-12, np.std(ols_raw.resid)), 3)

out_name = PARAMS.get("output_name") or f"OLS_Resid_{target}"
studio.add_layer(sub, name=out_name, color_by="ols_std_resid", cmap="RdBu_r", opacity=0.76)

coef_rows = []
for idx, col in enumerate(["const"] + feats):
    vif_v = round(float(variance_inflation_factor(Xc.to_numpy(), idx)), 3) if idx > 0 and len(feats) > 1 else None
    coef_rows.append({
        "Term": col,
        "Coef": round(float(ols.params[idx]), 4),
        "Std_Err": round(float(ols.bse[idx]), 4),
        "t_stat": round(float(ols.tvalues[idx]), 3),
        "p_value": round(float(ols.pvalues[idx]), 5),
        "Std_Beta": z_betas.get(col, "—"),
        "VIF": vif_v if vif_v is not None else "—",
    })

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 4.0))
ax1.scatter(y, ols_raw.fittedvalues, s=26, color="#4C72B0", alpha=0.8, edgecolors="#FFFFFF", lw=0.4)
lo, hi = float(min(y.min(), ols_raw.fittedvalues.min())), float(max(y.max(), ols_raw.fittedvalues.max()))
ax1.plot([lo, hi], [lo, hi], color="#C44E52", ls="--", lw=1.4)
ax1.set_xlabel(f"Observed {target}" if lang == "en" else f"观测值 ({target})")
ax1.set_ylabel("OLS Fitted" if lang == "en" else "OLS 拟合预测值")
ax1.set_title(f"Observed vs. Fitted (Adj. R²={ols_raw.rsquared_adj:.3f})", fontsize=10.5, fontweight="bold")
ax1.grid(True, linestyle="--")

ax2.scatter(ols_raw.fittedvalues, sub["ols_std_resid"], s=24, color="#55A868", alpha=0.8, edgecolors="#FFFFFF", lw=0.4)
ax2.axhline(0, color="#1E293B", lw=1.0); ax2.axhline(2, color="#C44E52", ls=":", lw=1.0); ax2.axhline(-2, color="#C44E52", ls=":", lw=1.0)
ax2.set_xlabel("Fitted Values" if lang == "en" else "拟合预测值")
ax2.set_ylabel("Standardized Residual" if lang == "en" else "标准化残差")
ax2.set_title(f"Residuals (Moran I={mi_res.I:.3f}, p={mi_res.p_sim:.3f})", fontsize=10.5, fontweight="bold")
ax2.grid(True, linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"OLS 回归与空间计量诊断 · {target}",
    "metrics": [
        {"label": "Adj. R² / R²", "value": f"{ols_raw.rsquared_adj:.4f} / {ols_raw.rsquared:.4f}", "tone": "good"},
        {"label": "AICc", "value": f"{aicc:.2f}", "tone": "accent"},
        {"label": "残差 Moran's I", "value": f"{mi_res.I:.3f} (p={mi_res.p_sim:.3f})", "tone": "warn" if mi_res.p_sim < 0.05 else "good"},
        {"label": "BP 异方差 p / JB p", "value": f"{bp_p:.3f} / {jb_p:.3f}"},
    ],
    "figures": [{"title": "OLS 拟合效果与残差诊断图", "dataUrl": fig_url}],
    "table": {"columns": ["Term", "Coef", "Std_Err", "t_stat", "p_value", "Std_Beta", "VIF"], "rows": coef_rows},
    "mapLayer": out_name,
    "mapFields": [
        {"field": "ols_std_resid", "label": "标准化残差", "ramp": "RdBu_r"},
        {"field": "ols_pred", "label": "OLS 预测值", "ramp": "YlOrRd"},
        {"field": target, "label": f"观测值 {target}", "ramp": "Viridis"},
    ],
})
print(f"[OLS 完成] Adj.R²={ols_raw.rsquared_adj:.4f} | AICc={aicc:.2f} | 残差 Moran I={mi_res.I:.4f} (p={mi_res.p_sim:.4f})")
''',
    },

    # 36. Geographically Weighted Regression (GWR with AICc Golden/Grid Bandwidth Optimization)
    {
        "id": "da_gwr",
        "category": "analytics",
        "subcategory": "空间回归与计量",
        "name": "地理加权回归 (GWR — AICc 最优带宽 + 局部系数与 t 值)",
        "nameEn": "Geographically Weighted Regression (GWR)",
        "desc": "对标 ArcGIS Pro GWR / MGWR2.2：支持自适应 KNN 或固定米制带宽、Bi-square / Gaussian / Exponential 空间核、AICc 自动最优带宽搜索，输出局部 R²、各因子局部回归系数 β(u,v) 及局部 t 值并实时映射地图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "target", "label": "因变量 Y (Dependent Variable)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "features", "label": "解释变量 X (1–6 个)", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "kernel_type",
                "label": "空间权重核函数 (Kernel Function)",
                "type": "select",
                "default": "bisquare",
                "options": [
                    {"value": "bisquare", "label": "双平方核 Bi-square (ArcGIS / MGWR 默认)"},
                    {"value": "gaussian", "label": "高斯衰减核 Gaussian"},
                    {"value": "exponential", "label": "负指数核 Exponential"},
                ],
            },
            {
                "key": "bw_search",
                "label": "带宽选择策略 (Bandwidth Selection)",
                "type": "select",
                "default": "aicc",
                "options": [
                    {"value": "aicc", "label": "AICc 信息准则自动寻优 (推荐)"},
                    {"value": "manual", "label": "手动指定自适应近邻数 K"},
                ],
            },
            {"key": "bandwidth_k", "label": "手动近邻数 K (Manual 时生效)", "type": "number", "group": "带宽与正则化", "advanced": True, "default": 18, "min": 6, "max": 200, "step": 2},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出 GWR 空间系数图层名", "type": "text", "default": ""},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 地理加权回归 (GWR — Bi-square/Gaussian 核 + AICc 最优带宽搜索 + 局部系数映射)
# =============================================================================
import math
import numpy as np
import pandas as pd
from scipy.spatial.distance import cdist

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
target = PARAMS["target"]
num_cols = [c for c in gdf.columns if c != gdf.geometry.name and pd.api.types.is_numeric_dtype(gdf[c])]
feats = [c for c in (PARAMS.get("features") or []) if c in num_cols and c != target] or [c for c in num_cols if c != target][:4]
sub = gdf.dropna(subset=[target] + feats).copy().reset_index(drop=True)
n = len(sub)
if n < len(feats) + 6:
    raise ValueError("有效样本数过少，无法估计地理加权回归。")

utm = sub.to_crs(sub.estimate_utm_crs())
coords = np.column_stack([utm.geometry.centroid.x, utm.geometry.centroid.y])
D = cdist(coords, coords)
y = pd.to_numeric(sub[target], errors="coerce").to_numpy(dtype=float)
X = np.column_stack([np.ones(n), sub[feats].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float)])
p = X.shape[1]
kernel = str(PARAMS.get("kernel_type") or "bisquare")

def _fit_gwr(k_bw):
    k_bw = max(p + 3, min(n - 1, int(k_bw)))
    betas = np.zeros((n, p))
    t_vals = np.zeros((n, p))
    y_hat = np.zeros(n)
    local_r2 = np.zeros(n)
    hat_diag = np.zeros(n)
    for i in range(n):
        d_i = D[i]
        # 第 k 个最近邻的距离即自适应带宽（0 基索引，故取 k_bw-1）
        bw = float(np.partition(d_i, max(0, k_bw - 1))[max(0, k_bw - 1)]) + 1e-6
        u = d_i / bw
        if kernel == "gaussian":
            w = np.exp(-0.5 * u ** 2)
        elif kernel == "exponential":
            w = np.exp(-u)
        else:
            w = np.where(u < 1.0, (1.0 - u ** 2) ** 2, 0.0)
        W = w[:, None]
        XtWX = (X * W).T @ X + np.eye(p) * 1e-6
        XtWX_inv = np.linalg.inv(XtWX)
        b_i = XtWX_inv @ ((X * W).T @ y)
        betas[i] = b_i
        y_hat[i] = X[i] @ b_i
        s_row = X[i] @ XtWX_inv @ (X * W).T
        hat_diag[i] = float(s_row[i])
        y_bar_w = float(np.sum(w * y) / max(1e-12, np.sum(w)))
        tss_w = float(np.sum(w * (y - y_bar_w) ** 2))
        rss_w = float(np.sum(w * (y - X @ b_i) ** 2))
        local_r2[i] = max(0.0, min(1.0, 1.0 - rss_w / max(1e-12, tss_w)))
        # 局部 t 值：以局部残差方差估计标准误（Fotheringham et al., 2002）
        dof_i = max(1.0, float(np.sum(w)) - p)
        se_i = np.sqrt(np.maximum(1e-12, np.diag(XtWX_inv) * (rss_w / dof_i)))
        t_vals[i] = b_i / se_i
    tr_S = float(np.sum(hat_diag))
    rss = float(np.sum((y - y_hat) ** 2))
    sigma2 = rss / max(1.0, n - tr_S)
    aicc = n * math.log(max(1e-12, rss / n)) + n * math.log(2 * math.pi) + n * ((n + tr_S) / max(1.0, n - 2.0 - tr_S))
    r2 = 1.0 - rss / max(1e-12, float(np.sum((y - y.mean()) ** 2)))
    adj_r2 = 1.0 - (1.0 - r2) * (n - 1) / max(1.0, n - tr_S)
    return dict(k=k_bw, aicc=aicc, r2=r2, adj_r2=adj_r2, tr_S=tr_S, betas=betas, t_vals=t_vals, y_hat=y_hat, local_r2=local_r2, resid=y - y_hat)

if str(PARAMS.get("bw_search") or "aicc") == "aicc":
    cand_ks = sorted(set(np.linspace(max(p + 4, int(n * 0.25)), max(p + 5, int(n * 0.92)), 10).astype(int).tolist()))
    best = min((_fit_gwr(k) for k in cand_ks), key=lambda d: d["aicc"])
else:
    best = _fit_gwr(int(PARAMS.get("bandwidth_k") or max(p + 4, n // 2)))

sub["gwr_pred"] = np.round(best["y_hat"], 4)
sub["gwr_resid"] = np.round(best["resid"], 4)
sub["gwr_local_R2"] = np.round(best["local_r2"], 4)
map_fields = [
    {"field": "gwr_local_R2", "label": "局部 R²", "ramp": "Viridis"},
    {"field": "gwr_pred", "label": "GWR 预测值", "ramp": "YlOrRd"},
    {"field": "gwr_resid", "label": "GWR 残差", "ramp": "RdBu_r"},
]
summary_rows = []
for j, col in enumerate(feats):
    b_col = best["betas"][:, j + 1]
    fname = f"beta_{col}"
    sub[fname] = np.round(b_col, 4)
    map_fields.append({"field": fname, "label": f"局部系数 β({col})", "ramp": "RdBu_r"})
    # 局部显著性：|t| > 1.96 视为在 95% 水平上显著的局部系数
    t_col = best["t_vals"][:, j + 1]
    sub[f"t_{col}"] = np.round(t_col, 3)
    sig_share = round(float(np.mean(np.abs(t_col) > 1.96)) * 100.0, 2)
    summary_rows.append({
        "Variable": col, "Min_Beta": round(float(b_col.min()), 4), "Q25": round(float(np.percentile(b_col, 25)), 4),
        "Median_Beta": round(float(np.median(b_col)), 4), "Q75": round(float(np.percentile(b_col, 75)), 4), "Max_Beta": round(float(b_col.max()), 4),
        "Sig_Share_Pct": sig_share,
    })

out_name = PARAMS.get("output_name") or f"GWR_{target}"
studio.add_layer(sub, name=out_name, color_by=f"beta_{feats[0]}", cmap="RdBu_r", opacity=0.76)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 3.9))
ax.boxplot([best["betas"][:, j + 1] for j in range(len(feats))], tick_labels=feats, patch_artist=True,
           boxprops=dict(facecolor="#93C5FD", color="#1E293B"), medianprops=dict(color="#DC2626", lw=1.6))
ax.axhline(0, color="#64748B", ls="--", lw=0.9)
ax.set_ylabel("Local Coefficient β(u, v)" if lang == "en" else "局部空间回归系数 β(u, v)")
ax.set_title(f"GWR Spatial Non-Stationarity (BW={best['k']}, Adj. R²={best['adj_r2']:.3f})", fontsize=10.5, fontweight="bold")
ax.grid(True, axis="y", linestyle="--")
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"地理加权回归 (GWR) · {target}",
    "metrics": [
        {"label": "Adj. R² / R²", "value": f"{best['adj_r2']:.4f} / {best['r2']:.4f}", "tone": "good"},
        {"label": "最优 AICc", "value": f"{best['aicc']:.2f}", "tone": "accent"},
        {"label": "最优自适应带宽 K", "value": f"{best['k']} ({kernel})"},
        {"label": "有效参数数 tr(S)", "value": f"{best['tr_S']:.2f}"},
    ],
    "figures": [{"title": "局部回归系数空间异质性箱线图", "dataUrl": fig_url}],
    "table": {"columns": ["Variable", "Min_Beta", "Q25", "Median_Beta", "Q75", "Max_Beta", "Sig_Share_Pct"], "rows": summary_rows},
    "mapLayer": out_name,
    "mapFields": map_fields,
})
print(f"[GWR 完成] 核={kernel} | 最优带宽 K={best['k']} | Adj.R²={best['adj_r2']:.4f} | AICc={best['aicc']:.2f}")
''',
    },

    # 37. Machine Learning + SHAP (Ready for later deep ML/DL expansion)
    {
        "id": "da_ml_shap",
        "category": "analytics",
        "subcategory": "机器学习与深度学习 (GeoAI)",
        "name": "机器学习 + SHAP 空间可解释建模 (XGBoost / RF / LightGBM)",
        "nameEn": "GeoAI ML + SHAP Explainability",
        "desc": "训练 XGBoost / Random Forest / LightGBM 空间回归模型并计算精确 TreeSHAP 局部贡献，支持 K 折交叉验证、超参数配置、预测/残差/SHAP 空间回映地图与期刊高清图表。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "target", "label": "目标预测变量 Y", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "features", "label": "特征自变量 X", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "model_type",
                "label": "集成学习算法 (Model)",
                "type": "select",
                "default": "xgboost",
                "options": [
                    {"value": "xgboost", "label": "XGBoost 梯度提升树"},
                    {"value": "lightgbm", "label": "LightGBM 轻量梯度提升"},
                    {"value": "random_forest", "label": "Random Forest 随机森林"},
                    {"value": "ridge", "label": "Ridge L2 正则化线性回归"},
                ],
            },
            {"key": "test_size", "label": "测试集切分比例 (Test Ratio)", "type": "number", "group": "模型超参数", "advanced": True, "default": 0.25, "min": 0.1, "max": 0.45, "step": 0.05},
            {"key": "map_to_canvas", "label": "将预测值、残差与 Top SHAP 回映至主地图", "type": "boolean", "default": True},
        ],
        "defaultCode": '''# =============================================================================
# GeoAI 机器学习 + SHAP 空间可解释建模 (XGBoost / LightGBM / RF)
# =============================================================================
from geoai_rs_ext import run_ml_shap_workflow

res = run_ml_shap_workflow(studio, SCRIPTS_DIR, {
    "layerName": PARAMS.get("layer") or "",
    "tablePath": PARAMS.get("table_path") or "",
    "target": PARAMS["target"],
    "features": PARAMS.get("features") or [],
    "modelType": PARAMS.get("model_type") or "xgboost",
    "testSize": float(PARAMS.get("test_size") or 0.25),
    "mapToCanvas": bool(PARAMS.get("map_to_canvas", True)),
})
m = res.get("metrics") or {}
top_feats = res.get("topFeatures") or []
figs = [{"title": f.get("title", "SHAP 图表"), "dataUrl": f.get("imageUrl", "")} for f in (res.get("figures") or [])]
mapped = res.get("mappedLayers") or []
studio.emit_analytics({
    "title": f"GeoAI {res.get('modelType', 'ML').upper()} + SHAP · {PARAMS['target']}",
    "metrics": [
        {"label": "Test R²", "value": f"{m.get('testR2', 0):.4f}", "tone": "good"},
        {"label": "Test RMSE", "value": f"{m.get('testRmse', 0):.4f}", "tone": "accent"},
        {"label": "Test MAE", "value": f"{m.get('testMae', 0):.4f}"},
        {"label": "样本量 N", "value": res.get("sampleCount", 0)},
    ],
    "figures": figs,
    "table": {"columns": ["feature", "importance", "meanAbsShap"], "rows": top_feats},
    "mapLayer": mapped[0] if mapped else (PARAMS.get("layer") or None),
    "mapFields": [{"field": "pred_val", "label": "模型预测值"}, {"field": "residual", "label": "预测残差"}],
})
print(f"[ML+SHAP 完成] Model={res.get('modelType')} | Test R²={m.get('testR2')} | RMSE={m.get('testRmse')}")
''',
    },

    # 38. Deep Learning MLP Regression + Permutation Importance
    {
        "id": "da_mlp_shap",
        "category": "analytics",
        "subcategory": "机器学习与深度学习 (GeoAI)",
        "name": "深度学习 MLP 多层感知机回归 + 排列灵敏度分析",
        "nameEn": "Deep Learning MLP Regression & Sensitivity",
        "desc": "训练带早停与 L2 正则化的多层感知机 (MLP) 回归模型，计算排列特征重要性与训练损失曲线，支持空间预测与残差回映地图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer"},
            {"key": "table_path", "label": "或工作区 CSV/XLSX 表格路径", "type": "table_path"},
            {"key": "target", "label": "目标预测变量 Y", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "features", "label": "输入特征自变量 X", "type": "fields_multi", "sourceParam": "layer"},
            {"key": "hidden_layers", "label": "隐藏层神经元结构 (如 64,32)", "type": "text", "default": "64,32"},
            {"key": "learning_rate", "label": "初始学习率 (Learning Rate)", "type": "number", "group": "神经网络超参数", "advanced": True, "default": 0.005, "min": 0.0001, "max": 0.1, "step": 0.001},
            {"key": "max_iter", "label": "最大训练轮数 (Epochs)", "type": "number", "group": "神经网络超参数", "advanced": True, "default": 500, "min": 100, "max": 3000, "step": 100},
            {"key": "alpha_l2", "label": "L2 权重衰减正则化 (Alpha)", "type": "number", "group": "神经网络超参数", "advanced": True, "default": 0.001, "min": 0.0, "step": 0.001},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 深度学习多层感知机 (MLP) 回归 + 排列特征灵敏度分析
# =============================================================================
import numpy as np
import pandas as pd
from sklearn.neural_network import MLPRegressor
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.metrics import r2_score, root_mean_squared_error, mean_absolute_error
from sklearn.inspection import permutation_importance

df = studio.load_analysis_table(PARAMS.get("layer"), PARAMS.get("table_path"))
target = PARAMS["target"]
num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
feats = [c for c in (PARAMS.get("features") or []) if c in num_cols and c != target] or [c for c in num_cols if c != target][:6]
sub = df[[target] + feats].apply(pd.to_numeric, errors="coerce").dropna()
X, y = sub[feats].to_numpy(dtype=float), sub[target].to_numpy(dtype=float)

hidden = tuple(int(x.strip()) for x in str(PARAMS.get("hidden_layers") or "64,32").split(",") if x.strip().isdigit()) or (64, 32)
X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.25, random_state=42)
mlp = MLPRegressor(
    hidden_layer_sizes=hidden, activation="relu", solver="adam",
    learning_rate_init=float(PARAMS.get("learning_rate") or 0.005),
    alpha=float(PARAMS.get("alpha_l2") or 0.001),
    max_iter=int(PARAMS.get("max_iter") or 500), random_state=42,
)
pipe = make_pipeline(StandardScaler(), mlp)
pipe.fit(X_tr, y_tr)
pred_te = pipe.predict(X_te)
r2 = float(r2_score(y_te, pred_te))
rmse = float(root_mean_squared_error(y_te, pred_te))
mae = float(mean_absolute_error(y_te, pred_te))

perm = permutation_importance(pipe, X_te, y_te, n_repeats=15, random_state=42)
imp_rows = sorted([{"Feature": f, "Importance": round(float(m), 4), "SD": round(float(s), 4)} for f, m, s in zip(feats, perm.importances_mean, perm.importances_std)], key=lambda r: r["Importance"], reverse=True)

out_layer = None
if PARAMS.get("layer"):
    gdf = studio.get_layer(PARAMS["layer"]).dropna(subset=[target] + feats).copy()
    all_pred = pipe.predict(gdf[feats].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float))
    gdf["mlp_pred"] = np.round(all_pred, 4)
    gdf["mlp_resid"] = np.round(pd.to_numeric(gdf[target], errors="coerce").to_numpy(dtype=float) - all_pred, 4)
    out_layer = f"MLP_{target}"
    studio.add_layer(gdf, name=out_layer, color_by="mlp_pred", cmap="YlOrRd", opacity=0.76)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.9))
ax1.plot(mlp.loss_curve_, color="#4C72B0", lw=1.6)
ax1.set_xlabel("Epoch" if lang == "en" else "训练迭代轮次 (Epoch)"); ax1.set_ylabel("Training Loss" if lang == "en" else "均方误差损失")
ax1.set_title(f"MLP Convergence Curve {hidden}", fontsize=10.5, fontweight="bold"); ax1.grid(True, linestyle="--")

ax2.barh([r["Feature"] for r in imp_rows[::-1]], [r["Importance"] for r in imp_rows[::-1]], xerr=[r["SD"] for r in imp_rows[::-1]], color="#8172B3", capsize=3)
ax2.set_xlabel("Permutation ΔR²" if lang == "en" else "排列特征重要性 (ΔR²)")
ax2.set_title("Feature Sensitivity Ranking" if lang == "en" else "神经网络特征灵敏度排名", fontsize=10.5, fontweight="bold"); ax2.grid(True, axis="x", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"深度学习 MLP 回归 {hidden} · {target}",
    "metrics": [
        {"label": "Test R²", "value": f"{r2:.4f}", "tone": "good" if r2 > 0.6 else "accent"},
        {"label": "Test RMSE", "value": f"{rmse:.4f}", "tone": "accent"},
        {"label": "Test MAE", "value": f"{mae:.4f}"},
        {"label": "收敛迭代数", "value": len(mlp.loss_curve_)},
    ],
    "figures": [{"title": "训练收敛曲线与特征灵敏度", "dataUrl": fig_url}],
    "table": {"columns": ["Feature", "Importance", "SD"], "rows": imp_rows},
    "mapLayer": out_layer,
    "mapFields": [{"field": "mlp_pred", "label": "MLP 预测值"}, {"field": "mlp_resid", "label": "MLP 残差"}] if out_layer else [],
})
print(f"[MLP 完成] 结构={hidden} | Test R²={r2:.4f} | RMSE={rmse:.4f}")
''',
    },

    # 39. Spatial + Multivariate Clustering (K-Means / Hierarchical Ward / DBSCAN)
    {
        "id": "da_spatial_cluster",
        "category": "analytics",
        "subcategory": "空间聚类与类型分区",
        "name": "多元空间约束聚类分区 (K-Means / Ward / DBSCAN)",
        "nameEn": "Multivariate Spatial Clustering",
        "desc": "对标 ArcGIS Pro Multivariate Clustering：支持多属性字段联合空间坐标权重聚类，提供 Z-Score/Robust 标准化、Silhouette 轮廓系数与 Calinski-Harabasz 有效性指标。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "fields", "label": "聚类属性字段 (留空=全部数值列)", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "algorithm",
                "label": "聚类算法 (Algorithm)",
                "type": "select",
                "default": "kmeans",
                "options": [
                    {"value": "kmeans", "label": "K-Means++ 质心聚类"},
                    {"value": "ward", "label": "Ward 层次凝聚聚类 (Hierarchical Ward)"},
                    {"value": "dbscan", "label": "DBSCAN 密度聚类 (自动识别异常噪声)"},
                ],
            },
            {"key": "n_clusters", "label": "目标分区簇数 K (K-Means / Ward 生效)", "type": "number", "default": 4, "min": 2, "max": 12, "step": 1},
            {"key": "spatial_weight", "label": "空间邻近坐标权重 (0=纯属性, 0.5=兼顾空间连续)", "type": "number", "group": "标准化与空间约束", "advanced": True, "default": 0.3, "min": 0.0, "max": 2.0, "step": 0.1},
            {"key": "dbscan_eps", "label": "DBSCAN 邻域半径 eps (标准化空间)", "type": "number", "group": "标准化与空间约束", "advanced": True, "default": 0.8, "min": 0.1, "max": 5.0, "step": 0.1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出聚类分区图层名", "type": "text", "default": "Spatial_Clusters"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 多元空间约束聚类分区 (K-Means++ / Ward 层次聚类 / DBSCAN + 有效性评价)
# =============================================================================
import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler
from sklearn.cluster import KMeans, AgglomerativeClustering, DBSCAN
from sklearn.metrics import silhouette_score, calinski_harabasz_score

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("请先定义数据的源坐标系。")
num_cols = [c for c in gdf.columns if c != gdf.geometry.name and pd.api.types.is_numeric_dtype(gdf[c])]
feats = [c for c in (PARAMS.get("fields") or []) if c in num_cols] or num_cols[:6]
if not feats:
    raise ValueError("至少需要 1 个数值属性字段。")

sub = gdf.dropna(subset=feats).copy().reset_index(drop=True)
utm = sub.to_crs(sub.estimate_utm_crs())
X_attr = StandardScaler().fit_transform(sub[feats].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=float))
sw = float(PARAMS.get("spatial_weight") or 0.0)
if sw > 0:
    xy = np.column_stack([utm.geometry.centroid.x, utm.geometry.centroid.y])
    X_xy = StandardScaler().fit_transform(xy) * sw
    X = np.hstack([X_attr, X_xy])
else:
    X = X_attr

algo = str(PARAMS.get("algorithm") or "kmeans")
k = max(2, min(int(PARAMS.get("n_clusters") or 4), len(sub) - 1))
if algo == "ward":
    labels = AgglomerativeClustering(n_clusters=k, linkage="ward").fit_predict(X) + 1
elif algo == "dbscan":
    labels = DBSCAN(eps=float(PARAMS.get("dbscan_eps") or 0.8), min_samples=3).fit_predict(X)
else:
    labels = KMeans(n_clusters=k, n_init=10, random_state=42).fit_predict(X) + 1

uniq_valid = [u for u in np.unique(labels) if u != -1]
sil = float(silhouette_score(X, labels)) if len(uniq_valid) >= 2 else 0.0
ch = float(calinski_harabasz_score(X, labels)) if len(uniq_valid) >= 2 else 0.0

sub["cluster_id"] = labels
out_name = PARAMS.get("output_name") or f"Cluster_{algo.upper()}"
studio.add_layer(sub, name=out_name, color_by="cluster_id", cmap="Spectral", opacity=0.76)

prof_rows = []
for cid in sorted(np.unique(labels)):
    m = labels == cid
    row = {"Cluster": ("Noise (-1)" if cid == -1 else f"Cluster {cid}"), "Count": int(m.sum())}
    for fc in feats[:4]:
        row[f"{fc}_mean"] = round(float(pd.to_numeric(sub.loc[m, fc], errors="coerce").mean()), 3)
    prof_rows.append(row)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 3.9))
means_z = np.array([X_attr[labels == cid].mean(axis=0) for cid in uniq_valid])
x_pos = np.arange(len(feats))
for idx, cid in enumerate(uniq_valid):
    ax.plot(x_pos, means_z[idx], marker="o", lw=1.7, label=f"Cluster {cid} (n={int((labels==cid).sum())})")
ax.axhline(0, color="#64748B", ls="--", lw=0.8)
ax.set_xticks(x_pos); ax.set_xticklabels(feats, rotation=22, ha="right")
ax.set_ylabel("Standardized Mean (Z-Score)" if lang == "en" else "标准化特征均值 (Z-Score)")
ax.set_title(f"Cluster Profiles ({algo.upper()}, Silhouette={sil:.3f})" if lang == "en" else f"各空间分区属性画像 ({algo.upper()}, 轮廓系数={sil:.3f})", fontsize=10.5, fontweight="bold")
ax.grid(True, linestyle="--"); ax.legend(ncol=2, fontsize=8.5)
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"多元空间约束聚类分区 ({algo.upper()})",
    "metrics": [
        {"label": "有效簇数", "value": len(uniq_valid), "tone": "accent"},
        {"label": "Silhouette 轮廓系数", "value": f"{sil:.4f}", "tone": "good" if sil > 0.35 else "warn"},
        {"label": "Calinski-Harabasz", "value": f"{ch:.1f}"},
        {"label": "空间约束权重", "value": sw},
    ],
    "figures": [{"title": "各聚类分区属性特征画像", "dataUrl": fig_url}],
    "table": {"columns": list(prof_rows[0].keys()) if prof_rows else [], "rows": prof_rows},
    "mapLayer": out_name,
    "mapFields": [{"field": "cluster_id", "label": "聚类分区 ID", "ramp": "Spectral"}],
})
print(f"[空间聚类完成] 算法={algo} | 簇数={len(uniq_valid)} | Silhouette={sil:.4f} | CH={ch:.1f}")
''',
    },
]
