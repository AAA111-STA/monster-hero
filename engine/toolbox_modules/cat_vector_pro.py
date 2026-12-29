"""Advanced Common GIS Vector Analysis Tools (Kriging interpolation, geometry attributes,
field calculator, group statistics, multi-ring buffer, split by attribute, network analysis,
format conversion, points along lines, convex hull / minimum bounding geometry).

Category: vector — everyday ArcGIS Pro / QGIS analysis toolbox equivalents beyond the core tools.
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS


VECTOR_PRO_TOOLS: list[dict[str, Any]] = [
    # G1. Ordinary Kriging
    {
        "id": "vec_kriging",
        "category": "vector",
        "subcategory": "空间密度与插值",
        "name": "普通克里金空间插值 (Ordinary Kriging + 半变异函数拟合)",
        "nameEn": "Ordinary Kriging Interpolation",
        "desc": "对标 ArcGIS Pro Geostatistical Analyst Kriging：支持球状/指数/高斯/线性半变异函数模型、自动实验半变异函数分箱与非线性最小二乘拟合、手动块金值/基台值/变程、局部 K 邻域普通克里金求解，输出插值表面、可选克里金方差表面、留一法交叉验证 (RMSE/MAE/R²) 与半变异函数拟合图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入采样点图层 (Input Points)", "type": "vector_layer", "required": True},
            {"key": "field", "label": "插值目标字段 (Z Value Field)", "type": "field", "sourceParam": "layer", "required": True},
            {
                "key": "model",
                "label": "半变异函数模型 (Variogram Model)",
                "type": "select",
                "default": "spherical",
                "options": [
                    {"value": "spherical", "label": "球状模型 Spherical (最常用)"},
                    {"value": "exponential", "label": "指数模型 Exponential"},
                    {"value": "gaussian", "label": "高斯模型 Gaussian (平滑表面)"},
                    {"value": "linear", "label": "线性模型 Linear"},
                ],
            },
            {"key": "auto_variogram", "label": "自动拟合半变异函数参数 (Auto Fit)", "type": "boolean", "group": "变异函数参数", "default": True},
            {"key": "n_lags", "label": "实验半变异函数分箱数 (Lags)", "type": "number", "group": "变异函数参数", "advanced": True, "default": 10, "min": 4, "max": 30, "step": 1},
            {"key": "max_lag_m", "label": "最大滞后距离 (米，0=自动取最大点距一半)", "type": "number", "group": "变异函数参数", "advanced": True, "default": 0, "min": 0, "step": 500},
            {"key": "nugget", "label": "块金值 Nugget (手动时生效)", "type": "number", "group": "变异函数参数", "advanced": True, "default": 0.0, "min": 0, "step": 0.01},
            {"key": "sill", "label": "基台值 Sill (手动时生效)", "type": "number", "group": "变异函数参数", "advanced": True, "default": 0.0, "min": 0, "step": 0.01},
            {"key": "range_m", "label": "变程 Range (米，手动时生效)", "type": "number", "group": "变异函数参数", "advanced": True, "default": 0, "min": 0, "step": 100},
            {"key": "k_neighbors", "label": "局部搜索邻域点数 (K Neighbors)", "type": "number", "group": "插值设置", "default": 10, "min": 3, "max": 50, "step": 1},
            {"key": "grid_size", "label": "输出栅格尺寸 (最长边像元数)", "type": "number", "group": "插值设置", "default": 100, "min": 30, "max": 220, "step": 10},
            {"key": "padding_pct", "label": "插值范围外扩 (%)", "type": "number", "group": "插值设置", "advanced": True, "default": 2.0, "min": 0.0, "max": 20.0, "step": 0.5},
            {"key": "output_variance", "label": "同时输出克里金方差表面", "type": "boolean", "group": "输出设置", "default": False},
            {"key": "variance_name", "label": "方差表面图层名", "type": "text", "group": "输出设置", "advanced": True, "default": "Kriging_Variance"},
            {"key": "cmap", "label": "表面渲染色带", "type": "select", "group": "输出设置", "advanced": True, "default": "RdYlBu_r", "options": ["RdYlBu_r", "RdYlGn", "viridis", "YlOrRd", "coolwarm", "terrain"]},
            {"key": "output_name", "label": "输出插值表面名称", "type": "text", "default": "Kriging_Surface"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 普通克里金插值 (Ordinary Kriging + 实验半变异函数拟合 + LOOCV)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from scipy.spatial import cKDTree
from scipy.spatial.distance import pdist
from scipy.optimize import least_squares
from shapely.geometry import box as sbox

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
f = PARAMS["field"]
gdf["_z"] = pd.to_numeric(gdf[f], errors="coerce")
gdf = gdf[gdf["_z"].notna() & gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()
if len(gdf) < 4:
    raise ValueError("普通克里金至少需要 4 个有效采样点。")
utm_crs = gdf.estimate_utm_crs()
utm = gdf.to_crs(utm_crs)
pts = utm.geometry.centroid
xy = np.column_stack([pts.x.to_numpy(), pts.y.to_numpy()])
z = utm["_z"].to_numpy(dtype=float)
n = len(z)
model = str(PARAMS.get("model") or "spherical").lower()
n_lags = max(4, int(PARAMS.get("n_lags") or 10))
k_nb = max(3, min(int(PARAMS.get("k_neighbors") or 10), n - 1))

d_all = pdist(xy)
v_all = pdist(z.reshape(-1, 1), "sqeuclidean") / 2.0
max_dist = float(d_all.max()) if d_all.size else 1.0
max_lag = float(PARAMS.get("max_lag_m") or 0.0)
if max_lag <= 0:
    max_lag = max_dist * 0.5
max_lag = min(max_lag, max_dist) if max_dist > 0 else 1.0

# 1) 实验半变异函数
edges = np.linspace(0.0, max_lag, n_lags + 1)
lag_c, gamma_c, pair_n = [], [], []
for i in range(n_lags):
    sel = (d_all >= edges[i]) & (d_all < edges[i + 1] if i < n_lags - 1 else d_all <= edges[i + 1])
    if np.any(sel):
        lag_c.append(float(d_all[sel].mean()))
        gamma_c.append(float(v_all[sel].mean()))
        pair_n.append(int(sel.sum()))
lag_c = np.array(lag_c, dtype=float)
gamma_c = np.array(gamma_c, dtype=float)
z_var = float(np.var(z, ddof=0))

def _corr(h, rng_v, mdl):
    hr = np.asarray(h, dtype=float) / max(rng_v, 1e-9)
    if mdl == "spherical":
        return np.where(hr < 1.0, 1.5 * hr - 0.5 * hr ** 3, 1.0)
    if mdl == "exponential":
        return 1.0 - np.exp(-3.0 * hr)
    if mdl == "gaussian":
        return 1.0 - np.exp(-3.0 * hr ** 2)
    return np.minimum(hr, 1.0)

def _semivar(h, nug, psill, rng_v, mdl):
    return np.where(np.asarray(h) > 0, nug + psill * _corr(h, rng_v, mdl), 0.0)

auto = bool(PARAMS.get("auto_variogram", True))
if auto and lag_c.size >= 3:
    def _resid(p):
        nug, psill, rng_v = p
        return _semivar(lag_c, nug, psill, rng_v, model) - gamma_c
    p0 = [max(1e-6, 0.05 * z_var), max(1e-6, 0.90 * z_var), max(max_lag * 0.5, 1e-3)]
    lb = [0.0, 1e-9, max(1e-3, max_lag * 0.02)]
    ub = [max(z_var * 3.0, 1e-6), max(z_var * 5.0, 1e-6), max(max_dist * 2.0, max_lag * 2.0)]
    try:
        fit = least_squares(_resid, p0, bounds=(lb, ub), max_nfev=400)
        nugget, psill, range_v = [float(v) for v in fit.x]
        fit_note = "自动拟合 (非线性最小二乘)"
    except Exception:
        nugget, psill, range_v = p0
        fit_note = "自动拟合失败，使用默认初值"
else:
    nugget = max(0.0, float(PARAMS.get("nugget") or 0.0))
    sill_in = float(PARAMS.get("sill") or 0.0)
    rng_in = float(PARAMS.get("range_m") or 0.0)
    if sill_in <= nugget:
        sill_in = max(z_var, nugget + 1e-6)
    if rng_in <= 0:
        rng_in = max(max_lag * 0.5, 1e-3)
    psill = max(sill_in - nugget, 1e-9)
    range_v = rng_in
    fit_note = "手动参数"
sill_total = nugget + psill

# 2) 普通克里金求解器
def _krige_one(q, tree, nb_idx, all_xy, all_z, nug, ps, rng_v, mdl):
    d, idx = tree.query(q, k=min(len(all_xy), nb_idx))
    d = np.atleast_1d(d); idx = np.atleast_1d(idx)
    if d[0] < 1e-9:
        return float(all_z[idx[0]]), 0.0
    coords = all_xy[idx]
    dm = np.sqrt(((coords[:, None, :] - coords[None, :, :]) ** 2).sum(axis=2))
    Gm = _semivar(dm, nug, ps, rng_v, mdl)
    np.fill_diagonal(Gm, 0.0)
    kk = len(idx)
    A = np.ones((kk + 1, kk + 1), dtype=float)
    A[:kk, :kk] = Gm
    A[kk, kk] = 0.0
    b = np.ones(kk + 1, dtype=float)
    b[:kk] = _semivar(d, nug, ps, rng_v, mdl)
    try:
        sol = np.linalg.solve(A, b)
        if not np.all(np.isfinite(sol)):
            raise np.linalg.LinAlgError
    except Exception:
        sol = np.linalg.lstsq(A, b, rcond=None)[0]
    w = sol[:kk]
    pred = float(np.dot(w, all_z[idx]))
    var = float(max(0.0, np.dot(w, b[:kk]) + sol[kk]))
    return pred, var

tree = cKDTree(xy)

# 3) 留一法交叉验证 (LOOCV)
k_cv = min(k_nb + 1, n)
d_cv, i_cv = tree.query(xy, k=k_cv)
if d_cv.ndim == 1:
    d_cv, i_cv = d_cv[:, None], i_cv[:, None]
loo_pred = np.zeros(n, dtype=float)
for i in range(n):
    others = i_cv[i][i_cv[i] != i]
    if others.size == 0:
        loo_pred[i] = z[i]
        continue
    sub_tree = None
    dm = np.sqrt(((xy[others][:, None, :] - xy[others][None, :, :]) ** 2).sum(axis=2))
    Gm = _semivar(dm, nugget, psill, range_v, model)
    np.fill_diagonal(Gm, 0.0)
    kk = others.size
    A = np.ones((kk + 1, kk + 1), dtype=float)
    A[:kk, :kk] = Gm
    A[kk, kk] = 0.0
    b = np.ones(kk + 1, dtype=float)
    b[:kk] = _semivar(np.sqrt(((xy[others] - xy[i]) ** 2).sum(axis=1)), nugget, psill, range_v, model)
    try:
        sol = np.linalg.solve(A, b)
    except Exception:
        sol = np.linalg.lstsq(A, b, rcond=None)[0]
    loo_pred[i] = float(np.dot(sol[:kk], z[others]))
rmse = float(np.sqrt(np.mean((z - loo_pred) ** 2)))
mae = float(np.mean(np.abs(z - loo_pred)))
r2 = float(1.0 - np.sum((z - loo_pred) ** 2) / max(1e-12, np.sum((z - z.mean()) ** 2)))

# 4) 栅格表面插值
minx, miny, maxx, maxy = utm.total_bounds
pad = float(PARAMS.get("padding_pct") or 0.0) / 100.0
dx = (maxx - minx) * pad; dy = (maxy - miny) * pad
minx, maxx, miny, maxy = minx - dx, maxx + dx, miny - dy, maxy + dy
gn = int(PARAMS.get("grid_size") or 100)
aspect = (maxy - miny) / max(1e-9, maxx - minx)
if aspect >= 1:
    nr, nc = gn, max(10, int(round(gn / aspect)))
else:
    nr, nc = max(10, int(round(gn * aspect))), gn
gx = np.linspace(minx, maxx, nc)
gy = np.linspace(maxy, miny, nr)
surf = np.full((nr, nc), np.nan, dtype=float)
vsurf = np.full((nr, nc), np.nan, dtype=float)
for r in range(nr):
    for c in range(nc):
        pred, vv = _krige_one(np.array([gx[c], gy[r]]), tree, k_nb, xy, z, nugget, psill, range_v, model)
        surf[r, c] = pred
        vsurf[r, c] = vv

b4326 = gpd.GeoSeries([sbox(minx, miny, maxx, maxy)], crs=utm_crs).to_crs("EPSG:4326").total_bounds.tolist()
out_name = str(PARAMS.get("output_name") or f"Kriging_{f}")
studio.add_raster(surf, bounds=b4326, name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlBu_r"), opacity=0.80)
if bool(PARAMS.get("output_variance", False)):
    studio.add_raster(vsurf, bounds=b4326, name=str(PARAMS.get("variance_name") or "Kriging_Variance"), cmap="magma", opacity=0.72)

# 5) 半变异函数拟合图 + LOOCV 验证图
dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.2, 4.0))
ax1.scatter(lag_c, gamma_c, s=34, color="#334155", zorder=3, label="Experimental" if lang == "en" else "实验半变异函数")
hh = np.linspace(0, max_lag, 160)
ax1.plot(hh, _semivar(hh, nugget, psill, range_v, model), color="#DC2626", lw=1.8, label=f"{model} fit")
ax1.axhline(sill_total, color="#94A3B8", ls=":", lw=1.0)
ax1.axvline(range_v, color="#94A3B8", ls=":", lw=1.0)
ax1.set_xlabel("Lag Distance h (m)" if lang == "en" else "滞后距离 h (m)")
ax1.set_ylabel("Semivariance γ(h)" if lang == "en" else "半变异函数 γ(h)")
ax1.set_title(f"Variogram (nugget={nugget:.3g}, sill={sill_total:.3g}, range={range_v:.0f}m)", fontsize=9.2, fontweight="bold")
ax1.legend(fontsize=8, frameon=False); ax1.grid(True, linestyle="--")
ax2.scatter(z, loo_pred, s=30, color="#4C72B0", alpha=0.80, edgecolors="#FFFFFF", linewidths=0.5)
lo, hi = float(min(z.min(), loo_pred.min())), float(max(z.max(), loo_pred.max()))
ax2.plot([lo, hi], [lo, hi], color="#C44E52", ls="--", lw=1.2)
ax2.set_xlabel(f"Observed {f}" if lang == "en" else f"实测值 ({f})")
ax2.set_ylabel(f"LOOCV Predicted {f}" if lang == "en" else f"留一法预测值 ({f})")
ax2.set_title(f"LOOCV (R²={r2:.3f}, RMSE={rmse:.3g})", fontsize=9.5, fontweight="bold")
ax2.text(0.05, 0.86, f"MAE = {mae:.4g}\\nN = {n}", transform=ax2.transAxes, fontsize=9, bbox=dict(boxstyle="round,pad=0.3", facecolor="#F8FAFC", edgecolor="#CBD5E1"))
ax2.grid(True, linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

var_rows = [
    {"参数": "半变异函数模型", "值": model},
    {"参数": "拟合方式", "值": fit_note},
    {"参数": "块金值 Nugget", "值": round(nugget, 5)},
    {"参数": "偏基台值 Partial Sill", "值": round(psill, 5)},
    {"参数": "总基台值 Total Sill", "值": round(sill_total, 5)},
    {"参数": "变程 Range (m)", "值": round(range_v, 2)},
    {"参数": "块金效应 Nugget/Sill", "值": round(nugget / max(1e-9, sill_total), 4)},
    {"参数": "LOOCV RMSE", "值": round(rmse, 5)},
    {"参数": "LOOCV MAE", "值": round(mae, 5)},
    {"参数": "LOOCV R²", "值": round(r2, 4)},
]
studio.emit_analytics({
    "toolId": "vec_kriging",
    "toolName": "普通克里金空间插值",
    "title": f"普通克里金插值 · {model} · {f}",
    "metrics": [
        {"label": "LOOCV R²", "value": f"{r2:.4f}", "tone": "good" if r2 > 0.5 else "accent"},
        {"label": "LOOCV RMSE", "value": f"{rmse:.4g}", "tone": "accent"},
        {"label": "变程 Range", "value": f"{range_v:.0f} m", "tone": "info"},
        {"label": "块金效应", "value": f"{nugget / max(1e-9, sill_total) * 100:.1f}%"},
    ],
    "figures": [{"title": "半变异函数拟合与 LOOCV 验证", "dataUrl": fig_url}],
    "table": {"columns": ["参数", "值"], "rows": var_rows},
    "mapLayer": out_name,
})
print(f"[Kriging 完成] 模型={model} | 块金={nugget:.4g} 基台={sill_total:.4g} 变程={range_v:.1f}m | LOOCV R²={r2:.4f} RMSE={rmse:.4g} | 输出={out_name}")
''',
    },

    # G2. Geometry attributes
    {
        "id": "vec_geometry_attributes",
        "category": "vector",
        "subcategory": "矢量属性与字段计算",
        "name": "几何属性批量计算 (面积/周长/长度/质心/顶点/包围盒)",
        "nameEn": "Calculate Geometry Attributes",
        "desc": "对标 ArcGIS Pro Calculate Geometry Attributes：在米制投影下批量计算并回写面积 (m²/km²/公顷)、周长、长度 (m/km)、紧凑度、部件数、孔洞数、顶点数、包围盒宽高、质心经纬度与米制坐标，自动处理多部件与无效几何。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {
                "key": "metric_crs",
                "label": "量算投影坐标系 (Metric CRS)",
                "type": "crs",
                "default": "auto_utm",
                "specialOptions": [
                    {"value": "auto_utm", "label": "自动本地 UTM 米制投影 (Auto UTM)"},
                ],
                "help": "面积/周长/长度的米制量算坐标系（ArcGIS Pro Calculate Geometry Attributes → Coordinate System，使用本机 ArcGIS Pro 3.7.2 原生空间参考库）。",
            },
            {"key": "custom_crs", "label": "高级：自定义量算坐标系 (EPSG:xxxx，优先于上方选择)", "type": "text", "advanced": True, "default": "", "help": "可选手动输入；填写后将覆盖上方坐标系选择。"},
            {"key": "include_area", "label": "计算面积 (m² / km² / 公顷)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_length", "label": "计算周长与线长度 (m / km)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_compactness", "label": "计算紧凑度 (4πA/P²)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_centroid", "label": "计算质心经纬度 (centroid_lon / lat)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_metric_xy", "label": "计算质心米制坐标 (centroid_x_m / y_m)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_vertices", "label": "统计顶点数/部件数/孔洞数", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_validity", "label": "输出几何有效性标记 (is_valid)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "include_bbox", "label": "统计包围盒宽高 (m)", "type": "boolean", "group": "输出字段", "default": True},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Geometry_Attributes"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 几何属性批量计算 (米制投影下计算面积/周长/长度/质心/顶点/包围盒)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
custom = str(PARAMS.get("custom_crs") or "").strip()
sel = str(PARAMS.get("metric_crs") or "auto_utm")
metric_crs = custom if custom else (gdf.estimate_utm_crs() if sel == "auto_utm" else sel)
g_utm = gdf.to_crs(metric_crs)
g_ll = gdf.to_crs("EPSG:4326")

def _n_parts(g):
    if g is None or g.is_empty:
        return 0
    return len(g.geoms) if hasattr(g, "geoms") else 1

def _n_vertices(g):
    if g is None or g.is_empty:
        return 0
    if hasattr(g, "geoms"):
        return int(sum(_n_vertices(x) for x in g.geoms))
    if g.geom_type == "Polygon":
        return int(len(g.exterior.coords) + sum(len(r.coords) for r in g.interiors))
    if g.geom_type in ("LineString", "LinearRing"):
        return int(len(g.coords))
    if g.geom_type == "Point":
        return 1
    return 0

def _n_holes(g):
    if g is None or g.is_empty:
        return 0
    if g.geom_type == "Polygon":
        return len(g.interiors)
    if g.geom_type == "MultiPolygon":
        return int(sum(len(p.interiors) for p in g.geoms))
    return 0

gtypes = g_utm.geom_type.fillna("Empty")
is_poly = g_utm.geometry.apply(lambda g: g is not None and g.geom_type in ("Polygon", "MultiPolygon"))
is_line = g_utm.geometry.apply(lambda g: g is not None and g.geom_type in ("LineString", "MultiLineString"))
is_pt = g_utm.geometry.apply(lambda g: g is not None and g.geom_type in ("Point", "MultiPoint"))

area = np.where(is_poly, g_utm.geometry.area.to_numpy(), 0.0)
perim = np.where(is_poly, g_utm.geometry.length.to_numpy(), 0.0)
length = np.where(is_line, g_utm.geometry.length.to_numpy(), 0.0)
bounds_arr = g_utm.geometry.bounds.to_numpy()
bb_w = np.where(is_poly | is_line, bounds_arr[:, 2] - bounds_arr[:, 0], 0.0)
bb_h = np.where(is_poly | is_line, bounds_arr[:, 3] - bounds_arr[:, 1], 0.0)
cent_m = g_utm.geometry.centroid
cent_ll = g_ll.geometry.centroid

out = gdf.copy()
out["metric_crs"] = str(metric_crs)
if bool(PARAMS.get("include_area", True)):
    out["area_m2"] = np.round(area, 2)
    out["area_km2"] = np.round(area / 1e6, 6)
    out["area_ha"] = np.round(area / 1e4, 4)
if bool(PARAMS.get("include_length", True)):
    out["perimeter_m"] = np.round(perim, 2)
    out["length_m"] = np.round(length, 2)
    out["length_km"] = np.round(length / 1000.0, 5)
if bool(PARAMS.get("include_compactness", True)):
    out["compactness"] = np.round(np.where(perim > 0, 4.0 * np.pi * area / np.maximum(perim ** 2, 1e-12), 0.0), 4)
if bool(PARAMS.get("include_centroid", True)):
    out["centroid_lon"] = np.round(cent_ll.x.to_numpy(), 6)
    out["centroid_lat"] = np.round(cent_ll.y.to_numpy(), 6)
if bool(PARAMS.get("include_metric_xy", True)):
    out["centroid_x_m"] = np.round(cent_m.x.to_numpy(), 2)
    out["centroid_y_m"] = np.round(cent_m.y.to_numpy(), 2)
if bool(PARAMS.get("include_vertices", True)):
    out["num_parts"] = [int(_n_parts(g)) for g in gdf.geometry]
    out["num_vertices"] = [int(_n_vertices(g)) for g in gdf.geometry]
    out["num_holes"] = [int(_n_holes(g)) for g in gdf.geometry]
if bool(PARAMS.get("include_validity", True)):
    out["is_valid"] = [bool(g is not None and not g.is_empty and g.is_valid) for g in gdf.geometry]
if bool(PARAMS.get("include_bbox", True)):
    out["bbox_w_m"] = np.round(bb_w, 2)
    out["bbox_h_m"] = np.round(bb_h, 2)

out_name = str(PARAMS.get("output_name") or "Geometry_Attributes")
studio.add_layer(out, name=out_name, opacity=0.45)

n_poly = int(is_poly.sum()); n_line = int(is_line.sum()); n_pt = int(is_pt.sum())
invalid_n = int((~gdf.geometry.is_valid.fillna(False)).sum()) if len(gdf) else 0
rows = [
    {"指标": "要素总数", "数值": int(len(out))},
    {"指标": "面要素数", "数值": n_poly},
    {"指标": "线要素数", "数值": n_line},
    {"指标": "点要素数", "数值": n_pt},
    {"指标": "总面积 (km²)", "数值": round(float(area.sum() / 1e6), 6)},
    {"指标": "总长度 (km)", "数值": round(float(length.sum() / 1000.0), 5)},
    {"指标": "平均紧凑度 (面)", "数值": round(float(np.mean(np.where(perim[is_poly.to_numpy()] > 0, 4.0 * np.pi * area[is_poly.to_numpy()] / np.maximum(perim[is_poly.to_numpy()] ** 2, 1e-12), 0.0))) if n_poly else 0.0, 4)},
    {"指标": "无效几何数", "数值": invalid_n},
    {"指标": "量算坐标系", "数值": str(metric_crs)},
]
preview = out.drop(columns=[out.geometry.name]).head(15).fillna("").astype(str).to_dict(orient="records")
studio.emit_analytics({
    "toolId": "vec_geometry_attributes",
    "toolName": "几何属性批量计算",
    "title": f"几何属性计算 · {len(out)} 要素 · {metric_crs}",
    "metrics": [
        {"label": "要素数量", "value": int(len(out)), "tone": "accent"},
        {"label": "总面积", "value": f"{area.sum() / 1e6:.4f} km²", "tone": "good"},
        {"label": "总长度", "value": f"{length.sum() / 1000.0:.3f} km", "tone": "info"},
        {"label": "量算坐标系", "value": str(metric_crs)},
    ],
    "table": {"columns": ["指标", "数值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Geometry Attributes 完成] 要素={len(out)} | 面积合计={area.sum()/1e6:.4f} km² | 长度合计={length.sum()/1000:.3f} km | CRS={metric_crs}")
''',
    },

    # G3. Field calculator
    {
        "id": "vec_field_calculator",
        "category": "vector",
        "subcategory": "矢量属性与字段计算",
        "name": "字段计算器 (Field Calculator — 表达式与几何变量)",
        "nameEn": "Field Calculator (Attribute Expressions)",
        "desc": "对标 ArcGIS Pro Calculate Field：用 Python 表达式批量计算属性字段，可直接引用任意原字段名，并内置几何变量 AREA_M2 / AREA_KM2 / PERIMETER_M / LENGTH_M / LENGTH_KM / CENTROID_X / CENTROID_Y / X / Y / NUM_PARTS / NUM_VERTICES 及 sqrt/sin/cos/log/exp/abs/min/max/round/where 等数学函数，输出类型支持浮点/整型/文本。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "new_field", "label": "结果字段名 (New Field)", "type": "text", "required": True, "default": "calc_value"},
            {"key": "expression", "label": "计算表达式 (Python Expression)", "type": "text", "required": True, "default": "AREA_M2 / 1e6", "placeholder": "如 sqrt(AREA_M2) 或 ndvi * 100 或 NAME + '_区'"},
            {"key": "field_type", "label": "输出字段类型 (Field Type)", "type": "select", "group": "输出选项", "default": "double", "options": [{"value": "double", "label": "双精度浮点 Double"}, {"value": "int", "label": "整型 Long"}, {"value": "text", "label": "文本 Text"}]},
            {"key": "overwrite", "label": "若字段已存在则覆盖", "type": "boolean", "group": "输出选项", "default": False},
            {"key": "filter_expr", "label": "仅对满足条件的要素计算 (过滤表达式，可留空)", "type": "text", "group": "计算选项", "advanced": True, "default": "", "placeholder": "如 AREA_KM2 > 1 或 lulc_id == 1"},
            {"key": "round_decimals", "label": "结果四舍五入小数位 (-1=不取整)", "type": "number", "group": "计算选项", "advanced": True, "default": -1, "min": -1, "max": 8, "step": 1},
            {"key": "on_error", "label": "计算异常处理策略 (On Error)", "type": "select", "group": "计算选项", "advanced": True, "default": "raise", "options": [{"value": "raise", "label": "报错中止并提示行号"}, {"value": "skip", "label": "跳过该行（保留原字段值）"}, {"value": "null", "label": "写入空值/备用值"}]},
            {"key": "fallback_value", "label": "备用值 (on_error=null 或字段不存在时使用)", "type": "text", "group": "计算选项", "advanced": True, "default": ""},
            {"key": "preview_rows", "label": "结果表预览行数", "type": "number", "group": "输出选项", "advanced": True, "default": 20, "min": 3, "max": 100, "step": 1},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Field_Calculated"},
        ],
        "defaultCode": '''# =============================================================================
# 字段计算器 (Python 表达式 + 几何变量)
# =============================================================================
import math
import numpy as np
import pandas as pd
import geopandas as gpd

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
expr = str(PARAMS.get("expression") or "").strip()
if not expr:
    raise ValueError("计算表达式不能为空。")
low = expr.lower()
for bad in ("__", "import ", "open(", "exec(", "eval(", "os.", "sys.", "subprocess"):
    if bad in low:
        raise ValueError(f"表达式包含不允许的内容: {bad}")
field_name = str(PARAMS.get("new_field") or "calc_value").strip()
if not field_name:
    raise ValueError("结果字段名不能为空。")
if field_name in gdf.columns and not bool(PARAMS.get("overwrite", False)):
    raise ValueError(f"字段 '{field_name}' 已存在，请勾选覆盖或改用新字段名。")
ftype = str(PARAMS.get("field_type") or "double").lower()

g_utm = gdf.to_crs(gdf.estimate_utm_crs())
g_ll = gdf.to_crs("EPSG:4326")
cent_m = g_utm.geometry.centroid
cent_ll = g_ll.geometry.centroid

def _parts(g):
    if g is None or g.is_empty: return 0
    return len(g.geoms) if hasattr(g, "geoms") else 1

def _verts(g):
    if g is None or g.is_empty: return 0
    if hasattr(g, "geoms"): return int(sum(_verts(x) for x in g.geoms))
    if g.geom_type == "Polygon":
        return int(len(g.exterior.coords) + sum(len(r.coords) for r in g.interiors))
    if g.geom_type in ("LineString", "LinearRing"): return int(len(g.coords))
    return 1 if g.geom_type == "Point" else 0

safe_funcs = {
    "sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "tan": math.tan,
    "asin": math.asin, "acos": math.acos, "atan": math.atan, "atan2": math.atan2,
    "log": math.log, "log10": math.log10, "exp": math.exp, "fabs": math.fabs,
    "floor": math.floor, "ceil": math.ceil, "pow": math.pow,
    "abs": abs, "min": min, "max": max, "round": round, "int": int, "float": float, "str": str,
    "len": len, "sum": sum, "np": np, "pi": math.pi, "e": math.e,
    "where": np.where, "isnan": math.isnan, "radians": math.radians, "degrees": math.degrees,
}
base_cols = [c for c in gdf.columns if c != gdf.geometry.name and str(c).isidentifier()]

filter_expr = str(PARAMS.get("filter_expr") or "").strip()
if filter_expr:
    for bad in ("__", "import ", "open(", "exec(", "eval(", "os.", "sys."):
        if bad in filter_expr.lower():
            raise ValueError(f"过滤表达式包含不允许的内容: {bad}")
round_dec = int(PARAMS.get("round_decimals") if PARAMS.get("round_decimals") is not None else -1)
on_error = str(PARAMS.get("on_error") or "raise").lower()
fallback_txt = str(PARAMS.get("fallback_value") or "").strip()

def _fallback_val(i):
    if on_error == "skip" and field_name in gdf.columns:
        return gdf.iloc[i][field_name]
    if fallback_txt != "":
        if ftype == "int":
            return int(float(fallback_txt))
        if ftype == "double":
            return float(fallback_txt)
        return fallback_txt
    if ftype == "int":
        return None
    return np.nan if ftype == "double" else ""

results = []
failed = 0
skipped = 0
first_error = None
for i in range(len(gdf)):
    row = gdf.iloc[i]
    geom_u = g_utm.geometry.iloc[i]
    ctx = {c: row[c] for c in base_cols}
    ctx.update({
        "AREA_M2": float(geom_u.area) if geom_u.geom_type in ("Polygon", "MultiPolygon") else 0.0,
        "AREA_KM2": float(geom_u.area) / 1e6 if geom_u.geom_type in ("Polygon", "MultiPolygon") else 0.0,
        "PERIMETER_M": float(geom_u.length) if geom_u.geom_type in ("Polygon", "MultiPolygon") else 0.0,
        "LENGTH_M": float(geom_u.length) if geom_u.geom_type in ("LineString", "MultiLineString") else 0.0,
        "LENGTH_KM": float(geom_u.length) / 1000.0 if geom_u.geom_type in ("LineString", "MultiLineString") else 0.0,
        "CENTROID_X": float(cent_m.x.iloc[i]), "CENTROID_Y": float(cent_m.y.iloc[i]),
        "X": float(cent_ll.x.iloc[i]), "Y": float(cent_ll.y.iloc[i]),
        "NUM_PARTS": int(_parts(gdf.geometry.iloc[i])),
        "NUM_VERTICES": int(_verts(gdf.geometry.iloc[i])),
    })
    if filter_expr:
        try:
            keep_row = bool(eval(filter_expr, {"__builtins__": {}}, {**safe_funcs, **ctx}))
        except Exception as exc:
            raise ValueError(f"过滤表达式在第 {i + 1} 行求值失败: {exc}")
        if not keep_row:
            skipped += 1
            results.append(gdf.iloc[i][field_name] if field_name in gdf.columns else _fallback_val(i))
            continue
    try:
        val = eval(expr, {"__builtins__": {}}, {**safe_funcs, **ctx})
        if isinstance(val, (np.generic,)):
            val = val.item()
        if ftype == "int":
            if val is None or (isinstance(val, float) and (math.isnan(val) or math.isinf(val))):
                val = None
            else:
                val = int(round(float(val)))
        elif ftype == "double":
            if val is None:
                val = np.nan
            else:
                val = float(val)
                if math.isnan(val) or math.isinf(val):
                    val = np.nan
                elif round_dec >= 0 and np.isfinite(val):
                    val = round(val, round_dec)
        else:
            val = "" if val is None else str(val)
        results.append(val)
    except Exception as exc:
        failed += 1
        if first_error is None:
            first_error = f"第 {i + 1} 行计算失败: {exc}"
        results.append(_fallback_val(i))

if failed and first_error and on_error == "raise":
    raise ValueError(f"{first_error}（共 {failed} 行失败，请检查表达式与字段类型）")

gdf[field_name] = results
out_name = str(PARAMS.get("output_name") or "Field_Calculated")
studio.add_layer(gdf, name=out_name, color_by=field_name if ftype != "text" else None, cmap="Viridis", opacity=0.55)

non_null = [v for v in results if not (isinstance(v, float) and (math.isnan(v) or math.isinf(v)))]
rows = []
n_prev = int(PARAMS.get("preview_rows") or 20)
for i in range(min(n_prev, len(gdf))):
    rows.append({"序号": i + 1, "字段": field_name, "计算结果": results[i]})
studio.emit_analytics({
    "toolId": "vec_field_calculator",
    "toolName": "字段计算器",
    "title": f"字段计算 · {field_name} = {expr[:50]}",
    "metrics": [
        {"label": "计算要素数", "value": int(len(gdf) - skipped), "tone": "accent"},
        {"label": "有效结果数", "value": int(len(non_null)), "tone": "good"},
        {"label": "过滤跳过 / 异常行", "value": f"{skipped} / {failed}", "tone": "info"},
        {"label": "输出字段类型", "value": ftype, "tone": "info"},
        {"label": "字段名", "value": field_name},
    ],
    "table": {"columns": ["序号", "字段", "计算结果"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Field Calculator 完成] 字段={field_name} | 表达式={expr} | 成功={len(non_null)}/{len(gdf)} | 输出={out_name}")
''',
    },

    # G4. Group statistics
    {
        "id": "vec_group_stats",
        "category": "vector",
        "subcategory": "矢量属性与字段计算",
        "name": "分组统计分析 (Group Statistics by Attribute)",
        "nameEn": "Group Statistics / Summary Statistics by Field",
        "desc": "对标 ArcGIS Pro Summary Statistics：按分类字段分组，对一个或多个数值字段计算计数、求和、均值、最小值、最大值、标准差、中位数与变异系数，输出分组统计表与分组均值/数量图，适用于社会经济分区汇总与采样统计。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "group_field", "label": "分组字段 (Group Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "value_fields", "label": "统计数值字段 (可多选)", "type": "fields_multi", "sourceParam": "layer"},
            {"key": "stats", "label": "统计量 (逗号分隔：count,sum,mean,min,max,std,median,cv)", "type": "text", "advanced": True, "default": "count,sum,mean,min,max,std,median"},
            {"key": "sort_by", "label": "排序方式 (Sort By)", "type": "select", "group": "输出选项", "default": "count", "options": [{"value": "count", "label": "按要素数量降序"}, {"value": "group", "label": "按分组字段升序"}, {"value": "first_mean", "label": "按首个数值字段均值降序"}]},
            {"key": "top_n", "label": "图表展示前 N 组", "type": "number", "group": "输出选项", "advanced": True, "default": 15, "min": 3, "max": 60, "step": 1},
            {"key": "output_name", "label": "输出图层名称 (含统计字段的表格另列)", "type": "text", "advanced": True, "default": "Group_Statistics"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 分组统计分析 (Summary Statistics by Group)
# =============================================================================
import numpy as np
import pandas as pd

gdf = studio.get_layer(PARAMS["layer"]).copy()
gf = str(PARAMS.get("group_field") or "").strip()
if not gf or gf not in gdf.columns:
    raise ValueError(f"分组字段无效: {gf}")
vfs = PARAMS.get("value_fields") or []
if isinstance(vfs, str):
    vfs = [x.strip() for x in vfs.split(",") if x.strip()]
vfs = [v for v in vfs if v in gdf.columns and v != gf]
stats_req = [s.strip().lower() for s in str(PARAMS.get("stats") or "count,sum,mean,min,max,std,median").split(",") if s.strip()]
valid_stats = [s for s in stats_req if s in {"count", "sum", "mean", "min", "max", "std", "median", "cv"}]
if not valid_stats:
    valid_stats = ["count", "mean", "std"]

df = pd.DataFrame(gdf.drop(columns=[gdf.geometry.name], errors="ignore")).copy()
df["_grp"] = df[gf].astype(str).fillna("(空值)")
rows = []
for gval, sub in df.groupby("_grp", sort=True):
    rec = {"分组": gval, "要素数": int(len(sub))}
    for vf in vfs:
        s = pd.to_numeric(sub[vf], errors="coerce").dropna()
        for st in valid_stats:
            key = f"{vf}_{st}"
            if st == "count":
                rec[key] = int(s.size)
            elif s.size == 0:
                rec[key] = None
            elif st == "sum":
                rec[key] = round(float(s.sum()), 6)
            elif st == "mean":
                rec[key] = round(float(s.mean()), 6)
            elif st == "min":
                rec[key] = round(float(s.min()), 6)
            elif st == "max":
                rec[key] = round(float(s.max()), 6)
            elif st == "std":
                rec[key] = round(float(s.std(ddof=0)), 6)
            elif st == "median":
                rec[key] = round(float(s.median()), 6)
            elif st == "cv":
                mu = float(s.mean())
                rec[key] = round(float(s.std(ddof=0) / mu), 4) if abs(mu) > 1e-12 else None
    rows.append(rec)

stats_df = pd.DataFrame(rows)
sort_by = str(PARAMS.get("sort_by") or "count").lower()
if sort_by == "group":
    stats_df = stats_df.sort_values("分组").reset_index(drop=True)
elif sort_by == "first_mean" and vfs and f"{vfs[0]}_mean" in stats_df.columns:
    stats_df = stats_df.sort_values(f"{vfs[0]}_mean", ascending=False).reset_index(drop=True)
else:
    stats_df = stats_df.sort_values("要素数", ascending=False).reset_index(drop=True)

out_name = str(PARAMS.get("output_name") or "Group_Statistics")
# 输出分组统计表 CSV 到结果目录
from results_vault import create_item_dir
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="vec_groupstats")
csv_path = item_dir / f"{out_name}.csv"
stats_df.to_csv(csv_path, index=False, encoding="utf-8-sig")

# 也将统计值回写到图层的首个要素上？不修改几何，仅输出表与图；若有分组统计字段则生成汇总表图层不在本节。
dpi, lang = _setup_journal_style(PARAMS)
top_n = min(int(PARAMS.get("top_n") or 15), len(stats_df))
top = stats_df.head(top_n)
fig, axes = plt.subplots(1, 2, figsize=(10.6, max(3.8, 0.32 * top_n + 1.4)))
axes[0].barh(top["分组"][::-1].astype(str), top["要素数"][::-1], color="#0EA5E9", edgecolor="#1E293B", lw=0.5)
axes[0].set_xlabel("Feature Count" if lang == "en" else "要素数量")
axes[0].set_title("Features per Group" if lang == "en" else "各分组要素数量", fontsize=10, fontweight="bold")
axes[0].grid(True, axis="x", linestyle="--")
if vfs and f"{vfs[0]}_mean" in stats_df.columns:
    axes[1].barh(top["分组"][::-1].astype(str), top[f"{vfs[0]}_mean"][::-1], color="#10B981", edgecolor="#1E293B", lw=0.5)
    axes[1].set_xlabel(f"Mean {vfs[0]}" if lang == "en" else f"{vfs[0]} 均值")
    axes[1].set_title(f"Mean {vfs[0]} by Group" if lang == "en" else f"各分组 {vfs[0]} 均值", fontsize=10, fontweight="bold")
    axes[1].grid(True, axis="x", linestyle="--")
else:
    pct = top["要素数"] / max(1, len(df)) * 100.0
    axes[1].barh(top["分组"][::-1].astype(str), pct[::-1], color="#F59E0B", edgecolor="#1E293B", lw=0.5)
    axes[1].set_xlabel("Share (%)" if lang == "en" else "要素占比 (%)")
    axes[1].set_title("Group Share" if lang == "en" else "各分组要素占比", fontsize=10, fontweight="bold")
    axes[1].grid(True, axis="x", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

cols = list(stats_df.columns)
rows_out = [{c: (None if pd.isna(stats_df.iloc[i][c]) else stats_df.iloc[i][c]) for c in cols} for i in range(min(60, len(stats_df)))]
metrics = [
    {"label": "分组数量", "value": int(len(stats_df)), "tone": "accent"},
    {"label": "要素总数", "value": int(len(df)), "tone": "info"},
    {"label": "统计字段数", "value": len(vfs)},
    {"label": "统计量表", "value": f"{len(stats_df)} 行 × {len(cols)} 列"},
]
if vfs and f"{vfs[0]}_mean" in stats_df.columns:
    metrics.append({"label": f"{vfs[0]} 总均值", "value": round(float(pd.to_numeric(df[vfs[0]], errors="coerce").mean()), 4), "tone": "good"})
studio.emit_analytics({
    "toolId": "vec_group_stats",
    "toolName": "分组统计分析",
    "title": f"分组统计 · 按 {gf} · {len(stats_df)} 组",
    "metrics": metrics,
    "figures": [{"title": "分组要素数量与均值对比", "dataUrl": fig_url}],
    "table": {"columns": cols, "rows": rows_out},
})
print(f"[Group Statistics 完成] 分组字段={gf} | 组数={len(stats_df)} | 字段={vfs} | 统计表={csv_path}")
''',
    },

    # G5. Multi-ring buffer
    {
        "id": "vec_multibuffer",
        "category": "vector",
        "subcategory": "矢量叠加与邻近分析",
        "name": "多环缓冲区分析 (Multiple Ring Buffer)",
        "nameEn": "Multiple Ring Buffer",
        "desc": "对标 ArcGIS Pro Multiple Ring Buffer：按一组距离生成同心环状缓冲区（环模式：内环挖空；或累积模式），支持全图层融合 (Dissolve)、圆弧分段数、端点/拐角样式与米制面积统计，输出带 ring_id / distance_m / area_m2 的多环面图层。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "distances", "label": "缓冲距离列表 (米，逗号分隔)", "type": "text", "required": True, "default": "500,1000,2000"},
            {"key": "ring_mode", "label": "缓冲模式 (Ring Mode)", "type": "select", "group": "缓冲参数", "default": "ring", "options": [{"value": "ring", "label": "环状（逐环扣除内环，不重叠）"}, {"value": "cumulative", "label": "累积（每级为完整缓冲，可重叠）"}]},
            {"key": "dissolve", "label": "同环要素融合 (Dissolve)", "type": "boolean", "group": "缓冲参数", "default": True},
            {"key": "segments", "label": "圆弧分段数 (每 90° 段数×4 近似)", "type": "number", "group": "缓冲参数", "advanced": True, "default": 32, "min": 8, "max": 128, "step": 8},
            {"key": "cap_style", "label": "线端点样式 (Cap Style)", "type": "select", "group": "缓冲参数", "advanced": True, "default": "round", "options": [{"value": "round", "label": "Round 圆头"}, {"value": "flat", "label": "Flat 平头"}, {"value": "square", "label": "Square 方头"}]},
            {"key": "join_style", "label": "拐角样式 (Join Style)", "type": "select", "group": "缓冲参数", "advanced": True, "default": "round", "options": [{"value": "round", "label": "Round 圆角"}, {"value": "mitre", "label": "Mitre 尖角"}, {"value": "bevel", "label": "Bevel 斜角"}]},
            {"key": "output_name", "label": "输出多环面图层名", "type": "text", "default": "Multi_Ring_Buffer"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 多环缓冲区分析 (Multiple Ring Buffer)
# =============================================================================
import numpy as np
import geopandas as gpd
from shapely.ops import unary_union
from shapely.geometry import MultiPolygon, Polygon

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
utm_crs = gdf.estimate_utm_crs()
g_utm = gdf.to_crs(utm_crs)
dists = []
for tok in str(PARAMS.get("distances") or "").replace("，", ",").split(","):
    try:
        dv = float(tok.strip())
        if dv > 0:
            dists.append(dv)
    except Exception:
        pass
dists = sorted(set(dists))
if not dists:
    raise ValueError("请提供至少一个正的缓冲距离（米）。")
segments = max(8, int(PARAMS.get("segments") or 32))
quad_segs = max(2, int(round(segments / 4.0)))
cap_map = {"round": "round", "flat": "flat", "square": "square"}
join_map = {"round": "round", "mitre": "mitre", "bevel": "bevel"}
cap = cap_map.get(str(PARAMS.get("cap_style") or "round").lower(), "round")
join = join_map.get(str(PARAMS.get("join_style") or "round").lower(), "round")
ring_mode = str(PARAMS.get("ring_mode") or "ring").lower()
dissolve = bool(PARAMS.get("dissolve", True))

def _buf(geom, d):
    return geom.buffer(d, quad_segs=quad_segs, cap_style=cap, join_style=join)

records = []
cum_parts = []
for i, d in enumerate(dists):
    if ring_mode == "ring":
        parts = []
        for geom in g_utm.geometry:
            if geom is None or geom.is_empty:
                continue
            if i == 0:
                ring = _buf(geom, d)
            else:
                outer = _buf(geom, d)
                inner = _buf(geom, dists[i - 1])
                ring = outer.difference(inner)
            if not ring.is_empty:
                parts.append(ring)
    else:
        parts = []
        for geom in g_utm.geometry:
            if geom is None or geom.is_empty:
                continue
            b = _buf(geom, d)
            if not b.is_empty:
                parts.append(b)
    if not parts:
        continue
    merged = unary_union(parts)
    if not dissolve:
        for p in parts:
            records.append({"ring_id": i + 1, "distance_m": float(d), "geometry": p})
    else:
        gs = [merged] if merged.geom_type == "Polygon" else list(getattr(merged, "geoms", [merged]))
        for p in gs:
            if p.geom_type == "Polygon" and not p.is_empty:
                records.append({"ring_id": i + 1, "distance_m": float(d), "geometry": p})

if not records:
    raise ValueError("缓冲结果为空。")
buf = gpd.GeoDataFrame(records, crs=utm_crs)
buf["area_m2"] = buf.geometry.area.round(1)
buf["area_km2"] = (buf.geometry.area / 1e6).round(5)
# 合并同环（dissolve=True 时同环可能有多个不相连 Polygon）
summary = buf.groupby(["ring_id", "distance_m"], as_index=False).agg(area_m2=("area_m2", "sum"), area_km2=("area_km2", "sum"), parts=("area_m2", "size"))
summary["ring_width_m"] = summary["distance_m"].diff().fillna(summary["distance_m"]).astype(float)
buf_4326 = buf.to_crs("EPSG:4326")
out_name = str(PARAMS.get("output_name") or "Multi_Ring_Buffer")
studio.add_layer(buf_4326, name=out_name, color_by="ring_id", cmap="Spectral", opacity=0.30)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.0, 4.1))
g_utm.boundary.plot(ax=ax1, color="#0F172A", linewidth=0.9)
_cmap_b = plt.get_cmap("Spectral")
for _rid, _grp in buf.groupby("ring_id"):
    _grp.boundary.plot(ax=ax1, color=_cmap_b((_rid - 1) / max(1, len(dists))), linewidth=1.2)
ax1.set_title(f"Multiple Ring Buffer (N={len(dists)})", fontsize=10, fontweight="bold")
ax1.set_aspect("equal"); ax1.grid(True, linestyle="--", alpha=0.4)
labels = [f"≤{d:g}m" if ring_mode == "cumulative" else f"{d - (dists[i - 1] if i > 0 else 0):g}–{d:g}m" for i, d in enumerate(summary["distance_m"])]
ax2.bar(labels, summary["area_km2"], color="#0EA5E9", edgecolor="#1E293B", lw=0.5)
ax2.set_ylabel("Area (km²)" if lang == "en" else "面积 (km²)")
ax2.set_title("Ring Area Composition" if lang == "en" else "各缓冲区面积构成", fontsize=10, fontweight="bold")
ax2.tick_params(axis="x", rotation=20)
ax2.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = []
cum = 0.0
for i, row in summary.iterrows():
    cum = float(row["area_km2"]) if ring_mode == "ring" else cum + float(row["area_km2"])
    rows.append({
        "环编号": int(row["ring_id"]),
        "外包距离 (m)": float(row["distance_m"]),
        "环宽 (m)": float(row["ring_width_m"]),
        "面积 (km²)": round(float(row["area_km2"]), 5),
        "图斑数": int(row["parts"]),
    })
total_ring_area = float(summary["area_km2"].sum()) if ring_mode == "ring" else float(buf.dissolve().geometry.area.sum() / 1e6)
studio.emit_analytics({
    "toolId": "vec_multibuffer",
    "toolName": "多环缓冲区分析",
    "title": f"多环缓冲 · {len(dists)} 环 · {ring_mode}",
    "metrics": [
        {"label": "缓冲环数", "value": len(dists), "tone": "accent"},
        {"label": "最大距离", "value": f"{dists[-1]:g} m", "tone": "info"},
        {"label": "覆盖/环状总面积", "value": f"{total_ring_area:.3f} km²", "tone": "good"},
        {"label": "缓冲模式", "value": "环状" if ring_mode == "ring" else "累积"},
    ],
    "figures": [{"title": "多环缓冲区分布与面积构成", "dataUrl": fig_url}],
    "table": {"columns": ["环编号", "外包距离 (m)", "环宽 (m)", "面积 (km²)", "图斑数"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Multiple Ring Buffer 完成] {len(dists)} 环 | 最大距离={dists[-1]:g}m | 面积合计={total_ring_area:.3f} km² | 输出={out_name}")
''',
    },

    # G6. Split layer by attribute
    {
        "id": "vec_split_layer",
        "category": "vector",
        "subcategory": "矢量属性与字段计算",
        "name": "按字段拆分图层 (Split by Attribute / Subset Features)",
        "nameEn": "Split Layer by Attribute Values",
        "desc": "对标 ArcGIS Pro Split By Attributes：按指定字段的唯一值将输入图层拆分为多个独立子图层（可限制最多拆分数与保留原属性字段），逐子图层加载到地图并输出各类别要素数与面积统计表。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "split_field", "label": "拆分字段 (Split Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "prefix", "label": "输出图层名称前缀 (Prefix，空=原图层名)", "type": "text", "advanced": True, "default": ""},
            {"key": "max_groups", "label": "最大拆分数量上限 (安全阈值)", "type": "number", "advanced": True, "default": 30, "min": 1, "max": 200, "step": 1},
            {"key": "sort_by_count", "label": "仅拆分要素数最多的前 max_groups 类", "type": "boolean", "advanced": True, "default": False},
            {"key": "output_name", "label": "统计分析输出对象名", "type": "text", "advanced": True, "default": "Split_Layers"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 按字段拆分图层 (Split By Attributes)
# =============================================================================
import re
import numpy as np
import pandas as pd

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
sf = str(PARAMS.get("split_field") or "").strip()
if not sf or sf not in gdf.columns:
    raise ValueError(f"拆分字段无效: {sf}")
prefix = str(PARAMS.get("prefix") or "").strip() or str(PARAMS["layer"])
max_g = max(1, int(PARAMS.get("max_groups") or 30))

group_vals = gdf[sf].astype(str).fillna("(空值)")
counts = group_vals.value_counts()
if counts.size > max_g:
    if bool(PARAMS.get("sort_by_count", False)):
        keep_vals = counts.head(max_g).index.tolist()
        dropped = int(counts.size - max_g)
    else:
        raise ValueError(f"拆分字段共有 {counts.size} 个唯一值，超过上限 {max_g}；请提高上限或开启仅拆分前 max_groups 类。")
else:
    keep_vals = counts.index.tolist()
    dropped = 0

valid_utm = gdf.to_crs(gdf.estimate_utm_crs())
rows = []
for v in sorted(keep_vals, key=lambda x: -int(counts.get(x, 0))):
    sub = gdf[group_vals == v].copy()
    if sub.empty:
        continue
    safe = re.sub(r"[^0-9A-Za-z\\u4e00-\\u9fff_-]+", "_", str(v)).strip("_")[:32] or "empty"
    lname = f"{prefix}_{safe}"
    studio.add_layer(sub, name=lname, opacity=0.45)
    sub_utm = valid_utm.loc[sub.index]
    area_km2 = float(sub_utm.geometry.area.sum() / 1e6) if sub_utm.geom_type.isin(["Polygon", "MultiPolygon"]).any() else 0.0
    length_km = float(sub_utm.geometry.length.sum() / 1000.0) if sub_utm.geom_type.isin(["LineString", "MultiLineString"]).any() else 0.0
    rows.append({"类别值": v, "图层名称": lname, "要素数": int(len(sub)), "面积(km²)": round(area_km2, 5), "长度(km)": round(length_km, 4)})

if not rows:
    raise ValueError("没有可拆分的有效类别。")

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(7.2, max(3.2, 0.32 * len(rows) + 1.2)))
show = rows[:25][::-1]
ax.barh([r["类别值"] for r in show], [r["要素数"] for r in show], color="#8B5CF6", edgecolor="#1E293B", lw=0.5)
ax.set_xlabel("Feature Count" if lang == "en" else "要素数量")
ax.set_title(f"Split Layers by {sf} ({len(rows)} groups)", fontsize=10, fontweight="bold")
ax.grid(True, axis="x", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "vec_split_layer",
    "toolName": "按字段拆分图层",
    "title": f"图层拆分 · {sf} → {len(rows)} 个子图层",
    "metrics": [
        {"label": "拆分子图层数", "value": len(rows), "tone": "accent"},
        {"label": "要素总数", "value": int(sum(r["要素数"] for r in rows)), "tone": "info"},
        {"label": "拆分字段", "value": sf, "tone": "good"},
        {"label": "超限舍弃类别数", "value": dropped},
    ],
    "figures": [{"title": "各子图层要素数量", "dataUrl": fig_url}],
    "table": {"columns": ["类别值", "图层名称", "要素数", "面积(km²)", "长度(km)"], "rows": rows},
})
print(f"[Split Layer 完成] 字段={sf} | 子图层={len(rows)} 个: {', '.join(r['图层名称'] for r in rows[:8])}")
''',
    },

    # G7. Network analysis
    {
        "id": "vec_network_analysis",
        "category": "vector",
        "subcategory": "矢量叠加与邻近分析",
        "name": "路网网络分析 (最短路径 / 服务区分析)",
        "nameEn": "Network Analysis (Shortest Path / Service Area)",
        "desc": "对标 ArcGIS Pro Network Analyst：以线要素构建拓扑网络（端点按捕捉容差融合为节点，权重可用长度字段或指定阻抗字段），支持起点到终点的最短路径 (Dijkstra) 与基于阻抗阈值的服务区 (Service Area) 分析，输出路径/可达网络图层、节点捕捉距离、总阻抗与路段表。",
        "paramsSchema": [
            {"key": "network_layer", "label": "路网线图层 (Network Lines)", "type": "vector_layer", "required": True},
            {"key": "impedance_field", "label": "阻抗字段 (空=使用几何长度 米)", "type": "field", "sourceParam": "network_layer"},
            {"key": "analysis_type", "label": "分析类型 (Analysis Type)", "type": "select", "group": "分析设置", "default": "shortest_path", "options": [{"value": "shortest_path", "label": "最短路径 (Shortest Path / Route)"}, {"value": "service_area", "label": "服务区 (Service Area / 可达网络)"}]},
            {"key": "start_layer", "label": "起点图层 (点，取首个要素)", "type": "vector_layer"},
            {"key": "end_layer", "label": "终点图层 (点，最短路径用，取首个要素)", "type": "vector_layer"},
            {"key": "start_lon", "label": "起点经度 (备用，无起点图层时生效)", "type": "number", "group": "备用坐标", "advanced": True, "default": 0.0, "min": -180.0, "max": 180.0, "step": 0.001},
            {"key": "start_lat", "label": "起点纬度 (备用)", "type": "number", "group": "备用坐标", "advanced": True, "default": 0.0, "min": -90.0, "max": 90.0, "step": 0.001},
            {"key": "end_lon", "label": "终点经度 (备用)", "type": "number", "group": "备用坐标", "advanced": True, "default": 0.0, "min": -180.0, "max": 180.0, "step": 0.001},
            {"key": "end_lat", "label": "终点纬度 (备用)", "type": "number", "group": "备用坐标", "advanced": True, "default": 0.0, "min": -90.0, "max": 90.0, "step": 0.001},
            {"key": "split_at_intersections", "label": "在交叉口自动打断并生成连通节点 (Planarize)", "type": "boolean", "group": "网络设置", "default": True},
            {"key": "snap_tolerance_m", "label": "节点捕捉容差 (米，端点融合)", "type": "number", "group": "网络设置", "default": 50.0, "min": 0.0, "max": 2000.0, "step": 5.0},
            {"key": "cutoff_m", "label": "服务区阻抗阈值 (米/成本，service_area 生效)", "type": "number", "group": "网络设置", "default": 2000.0, "min": 1.0, "step": 100.0},
            {"key": "directed", "label": "有向网络 (按线方向单向通行)", "type": "boolean", "group": "网络设置", "advanced": True, "default": False},
            {"key": "output_name", "label": "输出网络结果图层名", "type": "text", "default": "Network_Result"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 路网网络分析 (最短路径 Dijkstra / 服务区 Service Area)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
import networkx as nx
from scipy.spatial import cKDTree
from shapely.geometry import Point, LineString
from shapely.ops import linemerge

net = studio.get_layer(PARAMS["network_layer"]).copy()
if net.crs is None:
    net = net.set_crs("EPSG:4326")
utm_crs = net.estimate_utm_crs()
lines = net.to_crs(utm_crs)
lines = lines[lines.geometry.notna() & ~lines.geometry.is_empty].explode(index_parts=False).reset_index(drop=True)
lines = lines[lines.geometry.geom_type == "LineString"].copy()
if lines.empty:
    raise ValueError("路网图层没有有效线要素。")

imp_field = str(PARAMS.get("impedance_field") or "").strip()

# 1) 线要素在交叉口打断 (unary_union noding)，确保真实路网交叉处可连通
if bool(PARAMS.get("split_at_intersections", True)):
    from shapely.ops import unary_union
    noded = unary_union(lines.geometry.tolist())
    seg_geoms = []
    def _collect_lines(g):
        if g is None or g.is_empty:
            return
        if g.geom_type == "LineString":
            seg_geoms.append(g)
        elif hasattr(g, "geoms"):
            for sub in g.geoms:
                _collect_lines(sub)
    _collect_lines(noded)
    if seg_geoms:
        seg_df = gpd.GeoDataFrame({"geometry": seg_geoms}, crs=utm_crs)
        src = lines.reset_index(drop=True).copy()
        src["_orig_len"] = src.geometry.length
        if imp_field and imp_field in src.columns:
            orig_w = pd.to_numeric(src[imp_field], errors="coerce")
            orig_w = orig_w.where(orig_w > 0, src["_orig_len"])
        else:
            orig_w = src["_orig_len"]
        src["_orig_w"] = orig_w.astype(float)
        seg_df["_seg_len"] = seg_df.geometry.length
        joined = gpd.sjoin_nearest(seg_df[["geometry"]], src[["geometry", "_orig_len", "_orig_w"]], how="left", distance_col="_snap_d")
        joined = joined[~joined.index.duplicated(keep="first")].reindex(seg_df.index)
        seg_w = joined["_orig_w"].to_numpy(dtype=float) * (seg_df["_seg_len"].to_numpy(dtype=float) / np.maximum(joined["_orig_len"].to_numpy(dtype=float), 1e-9))
        lines = seg_df.copy()
        lines["_w"] = np.where(np.isfinite(seg_w) & (seg_w > 0), seg_w, seg_df["_seg_len"].to_numpy(dtype=float))
    else:
        lines["_w"] = lines.geometry.length
    w_vals = lines["_w"].to_numpy(dtype=float)
    weight_note = f"阻抗字段 {imp_field}（交叉口打断后按长度比例分摊）" if (imp_field and imp_field in lines.columns) else "几何长度 (米)"
else:
    if imp_field and imp_field in lines.columns:
        w_vals = pd.to_numeric(lines[imp_field], errors="coerce").to_numpy(dtype=float)
        w_vals = np.where(np.isfinite(w_vals) & (w_vals > 0), w_vals, lines.geometry.length.to_numpy(dtype=float))
        weight_note = f"阻抗字段 {imp_field}"
    else:
        w_vals = lines.geometry.length.to_numpy(dtype=float)
        weight_note = "几何长度 (米)"
lines = lines.reset_index(drop=True)

tol = max(0.0, float(PARAMS.get("snap_tolerance_m") or 0.0))
# 1) 端点聚类融合为拓扑节点 (并查集)
end_pts = []
for g in lines.geometry:
    cs = list(g.coords)
    end_pts.append((cs[0][0], cs[0][1]))
    end_pts.append((cs[-1][0], cs[-1][1]))
ep = np.array(end_pts, dtype=float)
m_ep = len(ep)
parent = list(range(m_ep))
def _find(a):
    while parent[a] != a:
        parent[a] = parent[parent[a]]
        a = parent[a]
    return a
def _union(a, b):
    ra, rb = _find(a), _find(b)
    if ra != rb:
        parent[rb] = ra
if tol > 0 and m_ep > 1:
    tree_ep = cKDTree(ep)
    for a, b in tree_ep.query_pairs(tol, output_type="ndarray"):
        _union(int(a), int(b))
cluster_pts = {}
for i in range(m_ep):
    cluster_pts.setdefault(_find(i), []).append(i)
node_coords = {}
node_id_of_ep = np.zeros(m_ep, dtype=int)
for nid, (root, idxs) in enumerate(cluster_pts.items()):
    coords = ep[idxs]
    node_coords[nid] = (float(coords[:, 0].mean()), float(coords[:, 1].mean()))
    for i in idxs:
        node_id_of_ep[i] = nid

directed = bool(PARAMS.get("directed", False))
G = nx.DiGraph() if directed else nx.Graph()
for nid, xy in node_coords.items():
    G.add_node(nid, x=xy[0], y=xy[1])
edge_geom = {}
for i, row in lines.iterrows():
    u, v = int(node_id_of_ep[2 * i]), int(node_id_of_ep[2 * i + 1])
    if u == v:
        continue
    w = float(w_vals[i])
    geom = row.geometry
    if G.has_edge(u, v) and G[u][v]["weight"] <= w:
        continue
    G.add_edge(u, v, weight=w, geom=geom, edge_idx=int(i))
    if not directed:
        G.add_edge(v, u, weight=w, geom=geom, edge_idx=int(i))

node_ids = list(G.nodes())
xy_nodes = np.array([[G.nodes[nid]["x"], G.nodes[nid]["y"]] for nid in node_ids], dtype=float)
tree_nodes = cKDTree(xy_nodes)

def _read_point(layer_key, lon_key, lat_key):
    lname = str(PARAMS.get(layer_key) or "").strip()
    if lname:
        pg = studio.get_layer(lname).to_crs("EPSG:4326")
        pg = pg[pg.geometry.notna() & ~pg.geometry.is_empty]
        if len(pg) > 0:
            pt = pg.geometry.iloc[0]
            if pt.geom_type != "Point":
                pt = pt.centroid
            return float(pt.x), float(pt.y), f"图层 {lname}"
    lon_v, lat_v = float(PARAMS.get(lon_key) or 0.0), float(PARAMS.get(lat_key) or 0.0)
    if lon_v == 0.0 and lat_v == 0.0:
        raise ValueError(f"未提供 {layer_key} 或有效备用经纬度。")
    return lon_v, lat_v, "备用经纬度坐标"

def _snap(lon, lat):
    pg = gpd.GeoSeries([Point(lon, lat)], crs="EPSG:4326").to_crs(utm_crs)
    x, y = float(pg.iloc[0].x), float(pg.iloc[0].y)
    d, idx = tree_nodes.query([x, y])
    nid = node_ids[int(idx)]
    return nid, float(d)

start_lon, start_lat, start_src = _read_point("start_layer", "start_lon", "start_lat")
s_node, s_snap = _snap(start_lon, start_lat)
atype = str(PARAMS.get("analysis_type") or "shortest_path").lower()
out_name = str(PARAMS.get("output_name") or "Network_Result")

def _oriented_geom(geom, from_xy, to_xy):
    cs = list(geom.coords)
    d0 = (cs[0][0] - from_xy[0]) ** 2 + (cs[0][1] - from_xy[1]) ** 2
    d1 = (cs[-1][0] - from_xy[0]) ** 2 + (cs[-1][1] - from_xy[1]) ** 2
    if d1 < d0:
        cs = cs[::-1]
    return cs

if atype == "service_area":
    cutoff = max(1.0, float(PARAMS.get("cutoff_m") or 2000.0))
    try:
        dist_map = nx.single_source_dijkstra_path_length(G, s_node, cutoff=cutoff, weight="weight")
    except Exception:
        dist_map = {s_node: 0.0}
    reached = set(dist_map.keys())
    recs = []
    seen = set()
    for u, v, data in G.edges(data=True):
        if u in reached and v in reached:
            key = tuple(sorted((u, v))) + (data["edge_idx"],)
            if key in seen:
                continue
            seen.add(key)
            recs.append({"from_node": int(u), "to_node": int(v), "weight": round(float(data["weight"]), 2), "geometry": data["geom"]})
    if not recs:
        raise ValueError("服务区内没有可达路段，请增大 cutoff_m 或检查起点位置。")
    out_gdf = gpd.GeoDataFrame(recs, crs=utm_crs).to_crs("EPSG:4326")
    studio.add_layer(out_gdf, name=out_name, color="#0EA5E9", opacity=0.85)
    total_len = float(sum(r["weight"] for r in recs))
    rows = [{"指标": "起点坐标 (WGS84)", "值": f"{start_lon:.5f}, {start_lat:.5f}"},
            {"指标": "起点捕捉距离 (m)", "值": round(s_snap, 2)},
            {"指标": "阻抗阈值", "值": cutoff},
            {"指标": "可达节点数", "值": len(reached)},
            {"指标": "可达路段数", "值": len(recs)},
            {"指标": "可达网络总阻抗", "值": round(total_len, 2)},
            {"指标": "权重定义", "值": weight_note}]
    dpi, lang = _setup_journal_style(PARAMS)
    fig, ax = plt.subplots(figsize=(6.4, 4.8))
    lines.plot(ax=ax, color="#CBD5E1", linewidth=1.0)
    out_gdf.to_crs(utm_crs).plot(ax=ax, color="#0EA5E9", linewidth=2.2)
    sx, sy = node_coords[s_node]
    ax.scatter([sx], [sy], s=55, color="#DC2626", zorder=5, label="Origin" if lang == "en" else "起点")
    ax.set_title(f"Service Area (cutoff={cutoff:g} m, edges={len(recs)})" if lang == "en" else f"服务区分析 (阈值={cutoff:g}, 可达路段={len(recs)})", fontsize=10, fontweight="bold")
    ax.legend(fontsize=8); ax.set_aspect("equal"); ax.axis("off")
    fig.tight_layout()
    fig_url = _fig_to_data_url(fig, dpi=dpi)
    studio.emit_analytics({
        "toolId": "vec_network_analysis",
        "toolName": "路网网络分析 (服务区)",
        "title": f"服务区分析 · 阈值 {cutoff:g} · 可达路段 {len(recs)}",
        "metrics": [
            {"label": "可达节点数", "value": len(reached), "tone": "accent"},
            {"label": "可达路段数", "value": len(recs), "tone": "good"},
            {"label": "网络总阻抗", "value": round(total_len, 1), "tone": "info"},
            {"label": "起点捕捉距离", "value": f"{s_snap:.1f} m"},
        ],
        "figures": [{"title": "服务区可达网络", "dataUrl": fig_url}],
        "table": {"columns": ["指标", "值"], "rows": rows},
        "mapLayer": out_name,
    })
    print(f"[Network Service Area 完成] 阈值={cutoff:g} | 可达路段={len(recs)} | 总阻抗={total_len:.1f} | 输出={out_name}")
else:
    end_lon, end_lat, end_src = _read_point("end_layer", "end_lon", "end_lat")
    t_node, t_snap = _snap(end_lon, end_lat)
    if s_node == t_node:
        raise ValueError("起点与终点捕捉到同一网络节点，请调整点位或减小捕捉容差。")
    try:
        path = nx.shortest_path(G, s_node, t_node, weight="weight")
    except Exception:
        raise ValueError("起点与终点之间不存在连通路径（路网不连通）。")
    coords = []
    total_cost = 0.0
    seg_rows = []
    for a, b in zip(path[:-1], path[1:]):
        data = G[a][b]
        xy_a, xy_b = node_coords[a], node_coords[b]
        cs = _oriented_geom(data["geom"], xy_a, xy_b)
        if coords:
            cs = cs[1:]
        coords.extend(cs)
        total_cost += float(data["weight"])
        seg_rows.append({"序号": len(seg_rows) + 1, "起点节点": int(a), "终点节点": int(b), "路段阻抗": round(float(data["weight"]), 2)})
    path_geom = LineString(coords)
    path_len_m = float(path_geom.length)
    out_gdf = gpd.GeoDataFrame([{
        "from_node": int(s_node), "to_node": int(t_node),
        "cost": round(total_cost, 3), "length_m": round(path_len_m, 2), "segments": len(path) - 1,
    }], geometry=[path_geom], crs=utm_crs).to_crs("EPSG:4326")
    studio.add_layer(out_gdf, name=out_name, color="#EF4444", opacity=0.95, stroke_width=3.0)

    dpi, lang = _setup_journal_style(PARAMS)
    fig, ax = plt.subplots(figsize=(6.4, 4.8))
    lines.plot(ax=ax, color="#CBD5E1", linewidth=1.0)
    out_gdf.to_crs(utm_crs).plot(ax=ax, color="#EF4444", linewidth=2.6)
    sx, sy = node_coords[s_node]; ex, ey = node_coords[t_node]
    ax.scatter([sx], [sy], s=60, color="#16A34A", zorder=5, label="Start" if lang == "en" else "起点")
    ax.scatter([ex], [ey], s=60, color="#DC2626", zorder=5, label="End" if lang == "en" else "终点")
    ax.set_title(f"Shortest Path (cost={total_cost:.1f})" if lang == "en" else f"最短路径分析 (总阻抗={total_cost:.1f})", fontsize=10, fontweight="bold")
    ax.legend(fontsize=8); ax.set_aspect("equal"); ax.axis("off")
    fig.tight_layout()
    fig_url = _fig_to_data_url(fig, dpi=dpi)

    studio.emit_analytics({
        "toolId": "vec_network_analysis",
        "toolName": "路网网络分析 (最短路径)",
        "title": f"最短路径 · 阻抗 {total_cost:.1f} · {len(path) - 1} 路段",
        "metrics": [
            {"label": "总阻抗 (Cost)", "value": round(total_cost, 2), "tone": "accent"},
            {"label": "经过路段数", "value": len(path) - 1, "tone": "info"},
            {"label": "路径几何长度", "value": f"{path_len_m:.1f} m", "tone": "good"},
            {"label": "起/终点捕捉距离", "value": f"{s_snap:.1f} / {t_snap:.1f} m"},
        ],
        "figures": [{"title": "最短路径结果", "dataUrl": fig_url}],
        "table": {"columns": ["序号", "起点节点", "终点节点", "路段阻抗"], "rows": seg_rows[:60]},
        "mapLayer": out_name,
    })
    print(f"[Network Shortest Path 完成] 阻抗={total_cost:.2f} | 路段={len(path)-1} | 长度={path_len_m:.1f}m | 捕捉=({s_snap:.1f},{t_snap:.1f})m | 输出={out_name}")
''',
    },

    # G8. Format conversion
    {
        "id": "vec_format_convert",
        "category": "vector",
        "subcategory": "矢量投影与格式转换",
        "name": "矢量格式转换 (GeoJSON / GeoPackage / Shapefile / CSV-WKT)",
        "nameEn": "Vector Format Conversion",
        "desc": "对标 ArcGIS Pro Feature Class To Feature Class / Export Features：将当前矢量图层导出为 GeoJSON、GeoPackage (GPKG)、ESRI Shapefile 或带 WKT 几何的 CSV，可选导出坐标系与字段筛选，写出到结果目录并输出文件大小、要素数与字段清单。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "format", "label": "输出格式 (Output Format)", "type": "select", "default": "geojson", "options": [{"value": "geojson", "label": "GeoJSON (.geojson)"}, {"value": "gpkg", "label": "GeoPackage (.gpkg)"}, {"value": "shp", "label": "ESRI Shapefile (.shp)"}, {"value": "csv", "label": "CSV + WKT 几何 (.csv)"}]},
            {
                "key": "export_crs",
                "label": "导出坐标系 (Export CRS)",
                "type": "crs",
                "group": "导出设置",
                "advanced": True,
                "default": "",
                "specialOptions": [
                    {"value": "", "label": "保持原坐标系（不转换）"},
                ],
                "help": "导出文件的坐标系（与 ArcGIS Pro Export Features → Output Coordinate System 一致）；留空则保持图层原坐标系。",
            },
            {"key": "keep_fields", "label": "仅保留字段 (逗号分隔，留空=全部)", "type": "text", "group": "导出设置", "advanced": True, "default": ""},
            {"key": "layer_name", "label": "GPKG 图层名 (留空=文件名)", "type": "text", "group": "导出设置", "advanced": True, "default": ""},
            {"key": "precision", "label": "坐标保留小数位 (-1=不取整)", "type": "number", "group": "几何处理", "advanced": True, "default": 6, "min": -1, "max": 10, "step": 1},
            {"key": "repair_geometry", "label": "导出前修复无效几何 (make_valid)", "type": "boolean", "group": "几何处理", "default": True},
            {"key": "simplify_m", "label": "导出前拓扑简化容差 (米，0=不简化)", "type": "number", "group": "几何处理", "advanced": True, "default": 0.0, "min": 0.0, "step": 1.0},
            {"key": "drop_empty_geometry", "label": "移除空几何/无几何要素", "type": "boolean", "group": "几何处理", "default": True},
            {"key": "csv_wkt_column", "label": "CSV 几何 WKT 列名", "type": "text", "group": "CSV 选项", "advanced": True, "default": "WKT"},
            {"key": "csv_encoding", "label": "CSV 输出编码", "type": "select", "group": "CSV 选项", "advanced": True, "default": "utf-8-sig", "options": [{"value": "utf-8-sig", "label": "UTF-8 with BOM (Excel 中文兼容)"}, {"value": "utf-8", "label": "UTF-8"}, {"value": "gbk", "label": "GBK"}]},
            {"key": "output_name", "label": "输出文件名 (不含扩展名)", "type": "text", "default": "export_vector"},
        ],
        "defaultCode": '''# =============================================================================
# 矢量格式转换 (GeoJSON / GPKG / Shapefile / CSV-WKT)
# =============================================================================
import re
import numpy as np
from pathlib import Path
from results_vault import create_item_dir
from shapely import transform as _shp_tf
from shapely.validation import make_valid

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
_geom = gdf.geometry.name
if bool(PARAMS.get("drop_empty_geometry", True)):
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()
if bool(PARAMS.get("repair_geometry", True)):
    def _fix(g):
        if g is None or g.is_empty or g.is_valid:
            return g
        try:
            return make_valid(g)
        except Exception:
            return g
    gdf[_geom] = gdf[_geom].apply(_fix)
fmt = str(PARAMS.get("format") or "geojson").lower()
out_crs = str(PARAMS.get("export_crs") or "").strip()
if out_crs:
    gdf = gdf.to_crs(out_crs)
simp_m = float(PARAMS.get("simplify_m") or 0.0)
if simp_m > 0 and len(gdf) > 0:
    g_utm = gdf.to_crs(gdf.estimate_utm_crs())
    simp = g_utm.geometry.simplify(simp_m, preserve_topology=True)
    gdf = gdf.set_geometry(simp.to_crs(gdf.crs).to_numpy(), crs=gdf.crs)
prec = int(PARAMS.get("precision") if PARAMS.get("precision") is not None else 6)
if prec >= 0 and len(gdf) > 0:
    def _round_geom(g):
        if g is None or g.is_empty:
            return g
        try:
            return _shp_tf(g, lambda c: np.round(c, prec))
        except Exception:
            return g
    gdf[gdf.geometry.name] = gdf[gdf.geometry.name].apply(_round_geom)
keep = [c.strip() for c in str(PARAMS.get("keep_fields") or "").replace("，", ",").split(",") if c.strip()]
geom_col = gdf.geometry.name
if keep:
    valid_keep = [c for c in keep if c in gdf.columns and c != geom_col]
    if valid_keep:
        gdf = gdf[valid_keep + [geom_col]].copy()

raw_name = str(PARAMS.get("output_name") or "export_vector").strip()
safe_name = re.sub(r"[^0-9A-Za-z\\u4e00-\\u9fff_.-]+", "_", raw_name).strip("_") or "export_vector"
item_id, item_dir = create_item_dir(SCRIPTS_DIR, prefix="vec_convert")

if fmt == "csv":
    df = gdf.copy()
    wkt_col = str(PARAMS.get("csv_wkt_column") or "WKT").strip() or "WKT"
    df[wkt_col] = df.geometry.apply(lambda g: g.wkt if g is not None and not g.is_empty else "")
    df = df.drop(columns=[geom_col])
    out_path = item_dir / f"{safe_name}.csv"
    csv_enc = str(PARAMS.get("csv_encoding") or "utf-8-sig")
    df.to_csv(out_path, index=False, encoding=csv_enc)
    export_crs = str(gdf.crs)
else:
    ext_map = {"geojson": ".geojson", "gpkg": ".gpkg", "shp": ".shp"}
    ext = ext_map.get(fmt, ".geojson")
    out_path = item_dir / f"{safe_name}{ext}"
    if out_path.exists():
        out_path.unlink()
    drv = {"geojson": "GeoJSON", "gpkg": "GPKG", "shp": "ESRI Shapefile"}.get(fmt, "GeoJSON")
    if fmt == "gpkg":
        lyr_nm = (str(PARAMS.get("layer_name") or "").strip() or safe_name)[:60]
        gdf.to_file(out_path, driver=drv, layer=lyr_nm, index=False, encoding="utf-8")
    else:
        gdf.to_file(out_path, driver=drv, index=False, encoding="utf-8")
    export_crs = str(gdf.crs)

size_kb = float(out_path.stat().st_size / 1024.0) if out_path.exists() else 0.0
fields = [str(c) for c in gdf.columns if c != geom_col]
rows = [
    {"项目": "输出格式", "值": fmt.upper()},
    {"项目": "输出路径", "值": str(out_path)},
    {"项目": "要素数量", "值": int(len(gdf))},
    {"项目": "字段数量", "值": len(fields)},
    {"项目": "字段列表", "值": ", ".join(fields[:20]) + (" …" if len(fields) > 20 else "")},
    {"项目": "输出坐标系", "值": export_crs},
    {"项目": "文件大小 (KB)", "值": round(size_kb, 2)},
    {"项目": "几何类型", "值": ", ".join(sorted(set(gdf.geom_type.dropna().unique().tolist())))},
]
studio.emit_analytics({
    "toolId": "vec_format_convert",
    "toolName": "矢量格式转换",
    "title": f"矢量格式转换 · {fmt.upper()} · {len(gdf)} 要素",
    "metrics": [
        {"label": "输出格式", "value": fmt.upper(), "tone": "accent"},
        {"label": "要素数量", "value": int(len(gdf)), "tone": "good"},
        {"label": "文件大小", "value": f"{size_kb:.1f} KB", "tone": "info"},
        {"label": "坐标系", "value": export_crs},
    ],
    "table": {"columns": ["项目", "值"], "rows": rows},
})
print(f"[Format Convert 完成] {fmt.upper()} | 要素={len(gdf)} | 字段={len(fields)} | 文件={out_path} ({size_kb:.1f} KB)")
''',
    },

    # G9. Points along lines
    {
        "id": "vec_points_along_line",
        "category": "vector",
        "subcategory": "矢量叠加与邻近分析",
        "name": "沿线生成采样点 (等距 / 随机 / 含顶点)",
        "nameEn": "Generate Points Along Lines (Interval / Random)",
        "desc": "对标 ArcGIS Pro Generate Points Along Lines / QGIS 沿线随机点：沿线要素按等距间隔（可设起点/终点偏移）或按随机数量生成采样点，可附加线顶点，计算里程 (chainage_m)、线编号与可选原线属性，适用于样线调查、剖面采样与道路桩号。",
        "paramsSchema": [
            {"key": "line_layer", "label": "输入线图层 (Lines)", "type": "vector_layer", "required": True},
            {"key": "mode", "label": "生成模式 (Mode)", "type": "select", "group": "采样设置", "default": "interval", "options": [{"value": "interval", "label": "等距间隔采样 (按 interval_m)"}, {"value": "random", "label": "随机沿线采样 (按 n_points 总数)"}]},
            {"key": "interval_m", "label": "采样间隔 (米，等距模式)", "type": "number", "group": "采样设置", "default": 500.0, "min": 0.1, "step": 50.0},
            {"key": "start_offset_m", "label": "起点偏移 (米)", "type": "number", "group": "采样设置", "advanced": True, "default": 0.0, "min": 0.0, "step": 10.0},
            {"key": "end_offset_m", "label": "终点留空 (米)", "type": "number", "group": "采样设置", "advanced": True, "default": 0.0, "min": 0.0, "step": 10.0},
            {"key": "n_points", "label": "随机采样总点数 (随机模式，按线长比例分配)", "type": "number", "group": "采样设置", "default": 50, "min": 1, "max": 100000, "step": 10},
            {"key": "include_vertices", "label": "额外包含线顶点", "type": "boolean", "group": "采样设置", "default": False},
            {"key": "keep_line_attrs", "label": "继承源线属性字段", "type": "boolean", "group": "采样设置", "advanced": True, "default": False},
            {"key": "random_seed", "label": "随机种子", "type": "number", "group": "采样设置", "advanced": True, "default": 42, "min": 0, "step": 1},
            {"key": "output_name", "label": "输出点图层名称", "type": "text", "default": "Points_Along_Lines"},
        ],
        "defaultCode": '''# =============================================================================
# 沿线生成采样点 (等距 / 随机 / 顶点) — 线性参考 chainage
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import Point

gdf = studio.get_layer(PARAMS["line_layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
utm_crs = gdf.estimate_utm_crs()
lines = gdf.to_crs(utm_crs)
mode = str(PARAMS.get("mode") or "interval").lower()
interval = max(0.1, float(PARAMS.get("interval_m") or 500.0))
off_s = max(0.0, float(PARAMS.get("start_offset_m") or 0.0))
off_e = max(0.0, float(PARAMS.get("end_offset_m") or 0.0))
n_total = max(1, int(PARAMS.get("n_points") or 50))
seed = int(PARAMS.get("random_seed") or 42)
rng = np.random.default_rng(seed)
include_verts = bool(PARAMS.get("include_vertices", False))
keep_attrs = bool(PARAMS.get("keep_line_attrs", False))

records = []
line_geoms = [g for g in lines.geometry if g is not None and not g.is_empty]
if not line_geoms:
    raise ValueError("线图层没有有效几何。")
lengths = np.array([g.length for g in line_geoms], dtype=float)
total_len = float(lengths.sum())

if mode == "random":
    # 按线长比例分配总采样点（保证总数为 n_total，尽量每线至少 1 个）
    alloc = np.zeros(len(line_geoms), dtype=int)
    if n_total >= len(line_geoms) and total_len > 0:
        raw = n_total * lengths / total_len
        alloc = np.maximum(1, np.floor(raw).astype(int))
        while alloc.sum() < n_total:
            j = int(np.argmax(lengths - alloc * (total_len / max(1, n_total))))
            alloc[j] += 1
        while alloc.sum() > n_total:
            j = int(np.argmax(alloc))
            alloc[j] -= 1
    else:
        idx_pick = rng.choice(len(line_geoms), size=min(n_total, len(line_geoms)), replace=False)
        alloc[idx_pick] = 1
    for li, cnt in enumerate(alloc):
        if cnt <= 0:
            continue
        usable = max(0.0, lengths[li] - off_s - off_e)
        if usable <= 0:
            continue
        ds = np.sort(rng.uniform(off_s, off_s + usable, size=int(cnt))) if cnt > 1 else np.array([off_s + usable * 0.5])
        for d in ds:
            records.append({"line_id": int(li + 1), "chainage_m": round(float(d), 2), "point_type": "random", "geometry": line_geoms[li].interpolate(float(d))})
else:
    for li, g in enumerate(line_geoms):
        L = float(g.length)
        usable_end = L - off_e
        if usable_end < off_s:
            continue
        ds = np.arange(off_s, usable_end + 1e-9, interval)
        if ds.size == 0:
            ds = np.array([off_s])
        for d in ds:
            records.append({"line_id": int(li + 1), "chainage_m": round(float(d), 2), "point_type": "interval", "geometry": g.interpolate(float(d))})

if include_verts:
    for li, g in enumerate(line_geoms):
        cs = list(g.coords)
        cum = 0.0
        for k in range(len(cs)):
            if k > 0:
                cum += float(np.hypot(cs[k][0] - cs[k - 1][0], cs[k][1] - cs[k - 1][1]))
            records.append({"line_id": int(li + 1), "chainage_m": round(cum, 2), "point_type": "vertex", "geometry": Point(cs[k])})

if not records:
    raise ValueError("没有生成任何采样点，请检查间隔/偏移/筛选条件。")

rec_df = pd.DataFrame(records)
rec_df["sample_id"] = np.arange(1, len(rec_df) + 1)
utm_points = gpd.GeoDataFrame(rec_df, geometry="geometry", crs=utm_crs)
ll = utm_points.to_crs("EPSG:4326")
utm_points["lon"] = ll.geometry.x.round(6).to_numpy()
utm_points["lat"] = ll.geometry.y.round(6).to_numpy()
if keep_attrs:
    src_cols = [c for c in gdf.columns if c != gdf.geometry.name]
    for c in src_cols:
        utm_points[str(c)] = utm_points["line_id"].map(lambda i: gdf.iloc[int(i) - 1][c] if 0 < int(i) <= len(gdf) else None)
out_gdf = utm_points.to_crs("EPSG:4326")
out_name = str(PARAMS.get("output_name") or "Points_Along_Lines")
studio.add_layer(out_gdf, name=out_name, color="#F59E0B", opacity=0.92)

seg_len = np.diff(utm_points["chainage_m"].to_numpy()) if len(utm_points) > 1 else np.array([])
rows = [
    {"指标": "输入线要素数", "值": int(len(line_geoms))},
    {"指标": "总长度 (km)", "值": round(total_len / 1000.0, 3)},
    {"指标": "生成采样点数", "值": int(len(out_gdf))},
    {"指标": "生成模式", "值": mode},
    {"指标": "等距间隔 (m)", "值": interval if mode == "interval" else "—"},
    {"指标": "平均点密度 (点/km)", "值": round(len(out_gdf) / max(1e-9, total_len / 1000.0), 2)},
]
preview = out_gdf.drop(columns=["geometry"]).head(20).to_dict(orient="records")
studio.emit_analytics({
    "toolId": "vec_points_along_line",
    "toolName": "沿线生成采样点",
    "title": f"沿线采样点 · {len(out_gdf)} 点 · {mode}",
    "metrics": [
        {"label": "采样点总数", "value": int(len(out_gdf)), "tone": "accent"},
        {"label": "输入线总长", "value": f"{total_len / 1000.0:.2f} km", "tone": "info"},
        {"label": "平均点间距", "value": f"{total_len / max(1, len(out_gdf)):.1f} m" if len(out_gdf) else "—", "tone": "good"},
        {"label": "模式", "value": "随机沿线" if mode == "random" else "等距间隔"},
    ],
    "table": {"columns": ["指标", "值"], "rows": rows},
    "mapLayer": out_name,
    "mapFields": [{"field": "chainage_m", "label": "沿线里程 (m)"}],
})
print(f"[Points Along Lines 完成] 点={len(out_gdf)} | 模式={mode} | 线总长={total_len/1000:.2f} km | 输出={out_name}")
''',
    },

    # G10. Hull / bounding geometry
    {
        "id": "vec_hull",
        "category": "vector",
        "subcategory": "空间分布度量",
        "name": "凸包与最小外接几何 (Convex Hull / Minimum Bounding Geometry)",
        "nameEn": "Convex Hull / Minimum Bounding Geometry",
        "desc": "对标 ArcGIS Pro Minimum Bounding Geometry：支持凸包 (Convex Hull)、最小面积旋转外接矩形 (Rotated Rectangle)、外包矩形与凹包 (Concave Hull，可调收缩比例)，可按字段分组计算每组外包多边形，输出面积、周长、长宽边长与分组统计。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层 (点/线/面)", "type": "vector_layer", "required": True},
            {
                "key": "mode",
                "label": "几何类型 (Geometry Type)",
                "type": "select",
                "default": "convex_hull",
                "options": [
                    {"value": "convex_hull", "label": "凸包 (Convex Hull)"},
                    {"value": "min_rotated_rect", "label": "最小面积旋转矩形 (Rotated Rectangle)"},
                    {"value": "envelope", "label": "外包矩形 (Envelope)"},
                    {"value": "concave_hull", "label": "凹包 (Concave Hull)"},
                ],
            },
            {"key": "concave_ratio", "label": "凹包收缩比例 (0–1，越小越贴合)", "type": "number", "group": "凹包参数", "advanced": True, "default": 0.35, "min": 0.0, "max": 1.0, "step": 0.05},
            {"key": "group_field", "label": "分组字段 (可选，按组生成外包)", "type": "field", "sourceParam": "layer"},
            {"key": "output_name", "label": "输出外包多边形图层名称", "type": "text", "default": "Bounding_Geometry"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 凸包与最小外接几何 (凸包 / 最小旋转矩形 / 外包矩形 / 凹包)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import MultiPoint, Polygon
from shapely.ops import unary_union

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()
if gdf.empty:
    raise ValueError("图层没有有效几何。")
utm_crs = gdf.estimate_utm_crs()
g_utm = gdf.to_crs(utm_crs)
mode = str(PARAMS.get("mode") or "convex_hull").lower()
ratio = float(PARAMS.get("concave_ratio") or 0.35)
gf = str(PARAMS.get("group_field") or "").strip()
if gf and gf not in gdf.columns:
    gf = ""

def _hull_one(geoms):
    merged = unary_union([g for g in geoms if g is not None and not g.is_empty])
    if merged.is_empty:
        return None, None, None
    if mode == "envelope":
        h = merged.envelope
    elif mode == "min_rotated_rect":
        h = merged.minimum_rotated_rectangle
    elif mode == "concave_hull":
        try:
            # shapely >= 2.0: concave_hull(geometry, ratio)
            target = merged if merged.geom_type in ("Polygon", "MultiPolygon", "LineString", "MultiLineString") else MultiPoint([p for p in merged.geoms])
            h = merged.concave_hull(ratio=ratio)
            if h.is_empty:
                h = merged.convex_hull
        except Exception:
            h = merged.convex_hull
    else:
        h = merged.convex_hull
    w_m, h_m = None, None
    if h.geom_type == "Polygon":
        cs = list(h.exterior.coords)
        if len(cs) >= 4:
            e1 = float(np.hypot(cs[1][0] - cs[0][0], cs[1][1] - cs[0][1]))
            e2 = float(np.hypot(cs[2][0] - cs[1][0], cs[2][1] - cs[1][1]))
            w_m, h_m = max(e1, e2), min(e1, e2)
    return h, w_m, h_m

groups = [(str(v), sub) for v, sub in g_utm.groupby(gdf[gf].astype(str))] if gf else [("ALL", g_utm)]
records = []
for gval, sub in groups:
    hull, w_m, h_m = _hull_one(sub.geometry.tolist())
    if hull is None or hull.is_empty:
        continue
    records.append({
        "group": gval,
        "source_features": int(len(sub)),
        "area_m2": round(float(hull.area), 2),
        "area_km2": round(float(hull.area / 1e6), 5),
        "perimeter_m": round(float(hull.length), 2),
        "length_m": round(w_m, 2) if w_m is not None else None,
        "width_m": round(h_m, 2) if h_m is not None else None,
        "geometry": hull,
    })
if not records:
    raise ValueError("无法生成外包几何。")
out = gpd.GeoDataFrame(records, crs=utm_crs)
out_4326 = out.to_crs("EPSG:4326")
out_name = str(PARAMS.get("output_name") or "Bounding_Geometry")
studio.add_layer(out_4326, name=out_name, color="#8B5CF6", opacity=0.28)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.4, 4.8))
g_utm.plot(ax=ax, color="#CBD5E1", markersize=10, linewidth=0.8)
out.plot(ax=ax, facecolor="none", edgecolor="#8B5CF6", linewidth=1.8)
for _, row in out.iterrows():
    c = row.geometry.representative_point()
    ax.text(c.x, c.y, f"{row['group']}\\n{row['area_km2']:.2f} km²", fontsize=7, ha="center", color="#4C1D95")
ax.set_title(f"{mode.replace('_', ' ').title()} (n={len(out)})", fontsize=10, fontweight="bold")
ax.set_aspect("equal"); ax.axis("off")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [{"分组": r["group"], "源要素数": r["source_features"], "面积(km²)": r["area_km2"], "周长(m)": r["perimeter_m"], "长边(m)": r["length_m"], "短边(m)": r["width_m"]} for _, r in out.iterrows()]
studio.emit_analytics({
    "toolId": "vec_hull",
    "toolName": "凸包与最小外接几何",
    "title": f"外包几何 · {mode} · {len(out)} 个",
    "metrics": [
        {"label": "外包多边形数", "value": len(out), "tone": "accent"},
        {"label": "总面积 (km²)", "value": round(float(out["area_km2"].sum()), 4), "tone": "good"},
        {"label": "几何类型", "value": mode, "tone": "info"},
        {"label": "源要素数", "value": int(len(gdf))},
    ],
    "figures": [{"title": "外包几何与源要素叠加", "dataUrl": fig_url}],
    "table": {"columns": ["分组", "源要素数", "面积(km²)", "周长(m)", "长边(m)", "短边(m)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Bounding Geometry 完成] 模式={mode} | 分组={len(out)} | 总面积={out['area_km2'].sum():.4f} km² | 输出={out_name}")
''',
    },
]
