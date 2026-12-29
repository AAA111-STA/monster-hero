"""Common GIS Vector Tools (projection, sampling, location selection, geometry repair, merge).

Category: vector — everyday operations that complement Buffer/Clip/Fishnet/Spatial Join:
  - 矢量投影转换与坐标变换 (Reproject / CRS Transform)
  - 随机采样 / 分层抽样 / 系统格网采样 (Random, Stratified & Systematic Sampling)
  - 按位置选择 (Select by Location, incl. distance-within)
  - 几何有效性检查、修复、多部件拆分与简化 (Check / Repair / Explode / Simplify)
  - 多图层合并追加 (Merge / Append)
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

VECTOR_EXTRA_TOOLS: list[dict[str, Any]] = [
    # V1. Reproject vector
    {
        "id": "vec_reproject",
        "category": "projection",
        "subcategory": "投影转换与坐标变换",
        "name": "投影转换 · 矢量 (Project)",
        "nameEn": "Vector Reprojection & CRS Transform",
        "desc": "对标 ArcGIS Pro Project / Project Raster：将矢量图层从源坐标系转换到目标坐标系（自动本地 UTM 或 ArcGIS Pro 原生坐标系库中的任意坐标系），并在投影坐标系下重新计算面积、周长与长度字段，同时附带质心经纬度。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {
                "key": "target_crs",
                "label": "目标坐标系 (Target CRS)",
                "type": "crs",
                "default": "auto_utm",
                "required": True,
                "specialOptions": [
                    {"value": "auto_utm", "label": "自动本地 UTM 投影 (Auto UTM)"},
                ],
                "help": "输出图层的坐标系（与 ArcGIS Pro「Project → Output Coordinate System」一致，使用本机 ArcGIS Pro 3.7.2 原生空间参考库）。",
            },
            {"key": "custom_crs", "label": "高级：自定义坐标系 (EPSG:xxxx / PROJ，优先于上方选择)", "type": "text", "advanced": True, "default": "", "placeholder": "如 EPSG:4547 或 +proj=...", "help": "可选手动输入；填写后将覆盖上方坐标系选择。"},
            {"key": "recalc_metrics", "label": "在投影坐标系下重算面积 (m²/km²) 与长度 (m/km)", "type": "boolean", "default": True},
            {"key": "coord_precision", "label": "输出坐标小数位 (-1=不取整)", "type": "number", "group": "几何输出选项", "advanced": True, "default": -1, "min": -1, "max": 10, "step": 1},
            {"key": "force_2d", "label": "强制转为二维几何 (移除 Z/M 值)", "type": "boolean", "group": "几何输出选项", "advanced": True, "default": False},
            {"key": "drop_invalid", "label": "移除空几何与无效几何", "type": "boolean", "group": "几何输出选项", "advanced": True, "default": False},
            {"key": "add_bbox", "label": "附加经纬度外包矩形字段 (bbox_minx/lat...)", "type": "boolean", "group": "属性输出选项", "advanced": True, "default": False},
            {"key": "add_source_crs", "label": "附加源坐标系字段 (source_crs)", "type": "boolean", "group": "属性输出选项", "advanced": True, "default": False},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Vector_Reprojected"},
        ],
        "defaultCode": '''# =============================================================================
# 矢量投影转换与坐标变换 (GeoPandas / PROJ)
# =============================================================================
import numpy as np
import pandas as pd
from shapely import force_2d as _force_2d
from shapely import transform as _shp_tf

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    raise ValueError("请先确认原始空间参考。")
src_crs = str(gdf.crs)
if bool(PARAMS.get("drop_invalid", False)):
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty & gdf.geometry.is_valid].reset_index(drop=True)
if bool(PARAMS.get("force_2d", False)):
    gdf = gdf.set_geometry(gdf.geometry.apply(_force_2d), crs=gdf.crs)
sel = str(PARAMS.get("target_crs") or "auto_utm").strip()
custom = str(PARAMS.get("custom_crs") or "").strip()
if custom:
    dst_crs = custom
elif sel == "auto_utm":
    dst_crs = gdf.estimate_utm_crs()
else:
    dst_crs = sel

from projection_tools import require_transform, check_output
check_output(studio, str(PARAMS.get("output_name") or "Reprojected"))
dst_crs=require_transform(gdf.crs,dst_crs)
out = gdf.to_crs(dst_crs)
meters=dst_crs.axis_info[0].unit_conversion_factor
is_proj = bool(getattr(out.crs, "is_projected", False))

if bool(PARAMS.get("recalc_metrics", True)) and is_proj:
    geom_types = set(out.geometry.geom_type.dropna().unique().tolist())
    is_poly = bool(geom_types & {"Polygon", "MultiPolygon"})
    is_line = bool(geom_types & {"LineString", "MultiLineString"})
    if is_poly:
        out["area_m2"] = (out.geometry.area * meters**2).round(2)
        out["area_km2"] = (out.geometry.area * meters**2 / 1e6).round(6)
    if is_line:
        out["length_m"] = (out.geometry.length * meters).round(2)
        out["length_km"] = (out.geometry.length * meters / 1000.0).round(5)

if bool(PARAMS.get("force_2d", False)):
    out = out.set_geometry(out.geometry.apply(_force_2d), crs=out.crs)

# 质心经纬度便于与底图核对
out_ll = out.to_crs("EPSG:4326")
c4326 = out.geometry.centroid.to_crs(4326) if is_proj else out.to_crs(out.estimate_utm_crs()).geometry.centroid.to_crs(4326)
out["centroid_lon"] = c4326.x.round(6)
out["centroid_lat"] = c4326.y.round(6)
if bool(PARAMS.get("add_bbox", False)):
    tb = out_ll.total_bounds
    out["bbox_min_lon"] = round(float(tb[0]), 6)
    out["bbox_min_lat"] = round(float(tb[1]), 6)
    out["bbox_max_lon"] = round(float(tb[2]), 6)
    out["bbox_max_lat"] = round(float(tb[3]), 6)
if bool(PARAMS.get("add_source_crs", False)):
    out["source_crs"] = src_crs
prec = int(PARAMS.get("coord_precision") if PARAMS.get("coord_precision") is not None else -1)
if prec >= 0 and len(out) > 0:
    out = out.set_geometry(out.geometry.apply(lambda g: _shp_tf(g, lambda c: np.round(c, prec), include_z=g.has_z) if g is not None else None), crs=out.crs)

out_name = str(PARAMS.get("output_name") or f"{PARAMS['layer']}_Reprojected")
color_by = "area_km2" if "area_km2" in out.columns else ("length_km" if "length_km" in out.columns else None)
studio.add_layer(out, name=out_name, color="#38BDF8", color_by=color_by, cmap="Viridis", opacity=0.55)

b_src = [float(v) for v in gdf.total_bounds]
b_dst = [float(v) for v in out.total_bounds]
unit = dst_crs.axis_info[0].unit_name
rows = [
    {"项目": "源坐标系", "值": src_crs},
    {"项目": "目标坐标系", "值": str(out.crs)},
    {"项目": "坐标系类型", "值": "投影坐标系 (Projected)" if is_proj else "地理坐标系 (Geographic)"},
    {"项目": "要素数量", "值": str(len(out))},
    {"项目": "源范围 (minx, miny, maxx, maxy)", "值": ", ".join(f"{v:.6f}" for v in b_src)},
    {"项目": "目标范围 (minx, miny, maxx, maxy)", "值": ", ".join(f"{v:.4f}" for v in b_dst)},
]
metrics = [
    {"label": "要素数量", "value": int(len(out)), "tone": "accent"},
    {"label": "源 → 目标 CRS", "value": f"{src_crs} → {out.crs}", "tone": "info"},
    {"label": "坐标单位 / 类型", "value": f"{unit} / {'投影' if is_proj else '地理'}", "tone": "good"},
]
if "area_km2" in out.columns:
    metrics.append({"label": "投影总面积 (km²)", "value": round(float(out["area_km2"].sum()), 4), "tone": "good"})
if "length_km" in out.columns:
    metrics.append({"label": "投影总长度 (km)", "value": round(float(out["length_km"].sum()), 4), "tone": "good"})

studio.emit_analytics({
    "toolId": "vec_reproject",
    "toolName": "矢量投影转换与坐标变换",
    "title": f"矢量投影转换 · {PARAMS['layer']} → {out.crs}",
    "metrics": metrics,
    "table": {"columns": ["项目", "值"], "rows": rows},
    "mapLayer": out_name,
    "mapFields": [{"field": "centroid_lon", "label": "质心经度"}, {"field": "centroid_lat", "label": "质心纬度"}],
})
print(f"[Vector Reproject 完成] {src_crs} → {out.crs} | 要素={len(out)} | 投影={is_proj} | 输出={out_name}")
''',
    },

    # V2. Random / stratified / systematic / spatially balanced sampling (ArcGIS Pro Create Random Points style)
    {
        "id": "vec_random_sample",
        "category": "vector",
        "subcategory": "随机采样与抽样调查",
        "name": "创建随机采样点 (简单随机 / 分层抽样 / 系统格网 / 空间均衡 / 沿线)",
        "nameEn": "Create Random Points (Simple, Stratified, Systematic, Spatially Balanced, Along Lines)",
        "desc": "复刻 ArcGIS Pro Create Random Points 与 QGIS Random Points 工具箱设计：在面要素内按面积加权生成随机点，支持按字段分层抽样（比例/等量/Neyman 最优分配与 Cochran 分层均值方差估计）、规则格网系统抽样、空间均衡抖动格网、沿线随机点；支持按总数 / 每要素固定点数 / 要素字段计数 / 面积密度 (点/km²) 确定样本量，并可设置最小点间距（含最大尝试次数）、随机种子、字段继承与设计权重，输出采样点图层、分层统计表与均值估计。",
        "paramsSchema": [
            {"key": "layer", "label": "输入总体图层 (面/线/点)", "type": "vector_layer", "required": True},
            {
                "key": "sampling_mode",
                "label": "采样方法 (Sampling Method)",
                "type": "select",
                "default": "simple_random",
                "options": [
                    {"value": "simple_random", "label": "面内简单随机点 (Simple Random — 按面积加权)"},
                    {"value": "stratified_random", "label": "分层随机抽样 (Stratified Random by Field)"},
                    {"value": "systematic_grid", "label": "系统格网抽样 (Systematic Grid — 可旋转/随机起点)"},
                    {"value": "spatially_balanced", "label": "空间均衡随机点 (Spatially Balanced — 抖动格网)"},
                    {"value": "along_lines", "label": "沿线随机点 (Random Points Along Lines)"},
                ],
            },
            {
                "key": "count_mode",
                "label": "样本量确定方式 (Count Mode)",
                "type": "select",
                "group": "样本量设置",
                "default": "total",
                "options": [
                    {"value": "total", "label": "指定样本总数 (Total Points)"},
                    {"value": "per_feature", "label": "每个要素固定点数 (Per Feature)"},
                    {"value": "per_feature_field", "label": "按要素字段值确定点数 (Feature Field)"},
                    {"value": "density", "label": "按面积密度 (Density per km²)"},
                ],
            },
            {"key": "n_points", "label": "样本总数 / 每要素点数 (Number of Points)", "type": "number", "group": "样本量设置", "default": 100, "min": 1, "max": 200000, "step": 10},
            {"key": "feature_count_field", "label": "点数计数字段 (count_mode=per_feature_field 生效)", "type": "field", "sourceParam": "layer", "group": "样本量设置", "advanced": True},
            {"key": "density_per_km2", "label": "面积采样密度 (点/km²，count_mode=density 生效)", "type": "number", "group": "样本量设置", "default": 10.0, "min": 0.001, "max": 100000.0, "step": 1.0},
            {"key": "strata_field", "label": "分层字段 (Stratified Field)", "type": "field", "sourceParam": "layer", "group": "分层设置"},
            {
                "key": "allocation_mode",
                "label": "层间样本分配方式 (Allocation)",
                "type": "select",
                "group": "分层设置",
                "default": "proportional",
                "options": [
                    {"value": "proportional", "label": "按规模比例分配 (Proportional — 按面积/要素数)"},
                    {"value": "equal", "label": "等量分配 (Equal — 每层样本数相同)"},
                    {"value": "neyman", "label": "Neyman 最优分配 (按规模×层内标准差)"},
                ],
            },
            {"key": "variance_field", "label": "Neyman 分层标准差辅助字段 (可选)", "type": "field", "sourceParam": "layer", "group": "分层设置", "advanced": True},
            {"key": "aux_field", "label": "辅助变量字段 (可选，用于分层均值/方差估计)", "type": "field", "sourceParam": "layer", "group": "分层设置", "advanced": True},
            {"key": "min_distance_m", "label": "最小点间距 (米，0=不限制)", "type": "number", "group": "空间约束与随机性", "default": 0.0, "min": 0.0, "step": 10.0},
            {"key": "max_attempts", "label": "每点最大尝试次数 (Maximum Attempts per Point)", "type": "number", "group": "空间约束与随机性", "default": 1000, "min": 10, "max": 100000, "step": 50},
            {"key": "systematic_random_offset", "label": "格网随机起点 (Systematic random origin)", "type": "boolean", "group": "空间约束与随机性", "advanced": True, "default": True},
            {"key": "rotation_deg", "label": "格网旋转角度 (°，系统/均衡采样生效)", "type": "number", "group": "空间约束与随机性", "advanced": True, "default": 0.0, "min": -90.0, "max": 90.0, "step": 5.0},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "空间约束与随机性", "advanced": True, "default": 42, "min": 0, "step": 1},
            {"key": "keep_source_attrs", "label": "继承源要素属性字段 (Keep Source Attributes)", "type": "boolean", "group": "输出选项", "default": True},
            {"key": "output_name", "label": "输出采样点图层名称", "type": "text", "default": "Random_Samples"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 创建随机采样点 (ArcGIS Pro Create Random Points / QGIS Random Points 复刻)
# 支持简单随机 / 分层随机 / 系统格网 / 空间均衡 / 沿线随机，多种样本量确定方式
# =============================================================================
import math
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import Point
from shapely.prepared import prep
from scipy.spatial import cKDTree

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
utm_crs = gdf.estimate_utm_crs()
g_utm = gdf.to_crs(utm_crs)
g_utm = g_utm[g_utm.geometry.notna() & ~g_utm.geometry.is_empty].reset_index(drop=True)
if g_utm.empty:
    raise ValueError("输入图层没有有效几何。")
geom_types = set(g_utm.geometry.geom_type.dropna().unique().tolist())
is_poly = bool(geom_types & {"Polygon", "MultiPolygon"})
is_line = bool(geom_types & {"LineString", "MultiLineString"})

mode = str(PARAMS.get("sampling_mode") or "simple_random").lower()
count_mode = str(PARAMS.get("count_mode") or "total").lower()
n_req = max(1, int(PARAMS.get("n_points") or 100))
density = max(0.001, float(PARAMS.get("density_per_km2") or 10.0))
max_attempts = max(10, int(PARAMS.get("max_attempts") or 1000))
min_d = max(0.0, float(PARAMS.get("min_distance_m") or 0.0))
seed = int(PARAMS.get("random_seed") or 42)
rng = np.random.default_rng(seed)
sf = str(PARAMS.get("strata_field") or "").strip()
if sf and (sf not in gdf.columns or sf == gdf.geometry.name):
    sf = ""
alloc_mode = str(PARAMS.get("allocation_mode") or "proportional").lower()
vf = str(PARAMS.get("variance_field") or "").strip()
if vf and vf not in gdf.columns:
    vf = ""
af = str(PARAMS.get("aux_field") or "").strip()
if af and af not in gdf.columns:
    af = ""
cf = str(PARAMS.get("feature_count_field") or "").strip()
if cf and cf not in gdf.columns:
    cf = ""
keep_attrs = bool(PARAMS.get("keep_source_attrs", True))
rotation_deg = float(PARAMS.get("rotation_deg") or 0.0)
random_offset = bool(PARAMS.get("systematic_random_offset", True))

areas = g_utm.geometry.area.to_numpy(dtype=float) if is_poly else np.zeros(len(g_utm))
valid_area_idx = np.flatnonzero(areas > 0) if is_poly else np.arange(len(g_utm))
if is_poly and valid_area_idx.size == 0:
    raise ValueError("面图层没有有效面积。")
total_area_m2 = float(areas.sum()) if is_poly else 0.0
total_area_km2 = total_area_m2 / 1e6

# 采样点全局最小距离哈希
_buckets = {}
def _cell_ok(pt):
    if min_d <= 0:
        return True
    cx, cy = int(math.floor(pt.x / min_d)), int(math.floor(pt.y / min_d))
    for ix in (-1, 0, 1):
        for iy in (-1, 0, 1):
            for q in _buckets.get((cx + ix, cy + iy), ()):
                if pt.distance(q) < min_d:
                    return False
    return True
def _cell_add(pt):
    if min_d > 0:
        key = (int(math.floor(pt.x / min_d)), int(math.floor(pt.y / min_d)))
        _buckets.setdefault(key, []).append(pt)

def _feature_targets():
    """Per-feature target counts for non-stratified polygon sampling."""
    idxs = valid_area_idx
    if count_mode == "per_feature":
        return {int(i): n_req for i in idxs}
    if count_mode == "per_feature_field" and cf:
        vals = pd.to_numeric(gdf[cf], errors="coerce").fillna(0).to_numpy()
        return {int(i): max(0, int(round(vals[i]))) for i in idxs}
    total_n = round(density * total_area_km2) if count_mode == "density" else n_req
    total_n = max(1, int(total_n))
    w = areas[idxs] / max(1e-9, areas[idxs].sum())
    raw = w * total_n
    alloc = np.floor(raw).astype(int)
    rem = total_n - int(alloc.sum())
    if rem > 0:
        order = np.argsort(-(raw - alloc))[:rem]
        alloc[order] += 1
    return {int(i): int(c) for i, c in zip(idxs, alloc) if c > 0}

def _sample_random_in_feature(fi, count):
    geom = g_utm.geometry.iloc[fi]
    prep_g = prep(geom)
    minx, miny, maxx, maxy = geom.bounds
    pts = []
    for _ in range(int(count)):
        got = False
        for _a in range(max_attempts):
            p = Point(rng.uniform(minx, maxx), rng.uniform(miny, maxy))
            if prep_g.covers(p) and _cell_ok(p):
                _cell_add(p)
                pts.append(p)
                got = True
                break
        if not got:
            break
    return pts

def _sample_grid_features(feature_indices, total_n, jitter=False):
    """系统格网/空间均衡：在若干要素的并集范围内按面积生成网格点并归属要素。"""
    if total_n <= 0 or not feature_indices:
        return []
    sub = g_utm.iloc[feature_indices]
    sub_idx = sub.sindex
    union_geom = sub.geometry.union_all() if hasattr(sub.geometry, "union_all") else sub.geometry.unary_union
    sup = prep(union_geom)
    area_h = float(sub.geometry.area.sum())
    xmin, ymin, xmax, ymax = union_geom.bounds
    cx, cy = (xmin + xmax) / 2.0, (ymin + ymax) / 2.0
    ang = math.radians(rotation_deg)
    ca, sa = math.cos(ang), math.sin(ang)
    # 旋转后范围
    corners = np.array([[xmin, ymin], [xmin, ymax], [xmax, ymin], [xmax, ymax]], dtype=float)
    corners = np.array([[cx + (x - cx) * ca - (y - cy) * sa, cy + (x - cx) * sa + (y - cy) * ca] for x, y in corners])
    rminx, rminy = corners.min(axis=0); rmaxx, rmaxy = corners.max(axis=0)
    spacing = math.sqrt(max(area_h, 1e-9) / total_n)
    if min_d > 0:
        spacing = max(spacing, min_d)
    collected = []
    for attempt in range(7):
        cols = int(math.ceil((rmaxx - rminx) / max(spacing, 1e-6))) + 2
        rows = int(math.ceil((rmaxy - rminy) / max(spacing, 1e-6))) + 2
        ox = rng.uniform(0.0, spacing) if random_offset else spacing / 2.0
        oy = rng.uniform(0.0, spacing) if random_offset else spacing / 2.0
        xs = rminx - spacing + ox + np.arange(cols) * spacing
        ys = rminy - spacing + oy + np.arange(rows) * spacing
        gx, gy = np.meshgrid(xs, ys)
        px = gx.ravel(); py = gy.ravel()
        if jitter:
            px = px + rng.uniform(-0.45 * spacing, 0.45 * spacing, px.size)
            py = py + rng.uniform(-0.45 * spacing, 0.45 * spacing, py.size)
        # 旋转回原坐标
        ux = cx + (px - cx) * ca + (py - cy) * sa
        uy = cy - (px - cx) * sa + (py - cy) * ca
        collected = []
        for x, y in zip(ux.tolist(), uy.tolist()):
            p = Point(x, y)
            if not sup.covers(p):
                continue
            hit = sub_idx.query(p, predicate="intersects")
            if len(hit) == 0:
                continue
            if not _cell_ok(p):
                continue
            _cell_add(p)
            collected.append((int(feature_indices[int(hit[0])]) if len(sub_idx) <= len(sub_idx) else int(hit[0]), p))
        if len(collected) >= max(1, int(total_n * 0.85)):
            break
        spacing *= 1.0 / 0.86
    if len(collected) > total_n:
        pick = rng.choice(len(collected), size=total_n, replace=False)
        collected = [collected[int(i)] for i in sorted(pick.tolist())]
    return collected

# records: (utm_point, source_row(0-based), stratum_label, chainage_m_or_None)
records = []
strata_info = []  # for table: label, size_km2, size_count, target, achieved, mean_aux
sampling_note = ""

if mode == "along_lines":
    if not is_line:
        raise ValueError("沿线随机采样需要线图层。")
    if count_mode == "density":
        n_total = max(1, int(round(density * float(g_utm.geometry.length.sum() / 1000.0))))
    else:
        n_total = n_req
    line_recs = []
    lines_df = g_utm.reset_index(drop=True)
    lengths = lines_df.geometry.length.to_numpy(dtype=float)
    strata_labels = lines_df[sf].astype(str).fillna("(空值)").to_numpy() if sf else np.array(["ALL"] * len(lines_df))
    strata_vals = sorted(set(strata_labels.tolist()))
    if sf and alloc_mode in ("proportional", "neyman"):
        weights = np.array([sum(lengths[strata_labels == v]) for v in strata_vals], dtype=float)
    elif sf and alloc_mode == "equal":
        weights = np.ones(len(strata_vals), dtype=float)
    else:
        weights = np.array([sum(lengths[strata_labels == v]) for v in strata_vals], dtype=float)
    wsum = max(1e-9, float(weights.sum()))
    raw = weights / wsum * n_total
    alloc = np.floor(raw).astype(int)
    rem = n_total - int(alloc.sum())
    if rem > 0:
        alloc[np.argsort(-(raw - alloc))[:rem]] += 1
    for sval, n_s in zip(strata_vals, alloc.tolist()):
        idxs = [i for i in range(len(lines_df)) if strata_labels[i] == sval]
        if n_s <= 0 or not idxs:
            strata_info.append((sval, None, len(idxs), n_s, 0, None))
            continue
        L = lengths[idxs]
        if L.sum() <= 0:
            continue
        raw_l = L / L.sum() * n_s
        alloc_l = np.floor(raw_l).astype(int)
        rem_l = n_s - int(alloc_l.sum())
        if rem_l > 0:
            alloc_l[np.argsort(-(raw_l - alloc_l))[:rem_l]] += 1
        n_got = 0
        for k, cnt in zip(idxs, alloc_l.tolist()):
            if cnt <= 0:
                continue
            geom = lines_df.geometry.iloc[k]
            Lk = float(geom.length)
            if Lk <= 0:
                continue
            for _ in range(cnt):
                d = rng.uniform(0.0, Lk)
                p = geom.interpolate(d)
                records.append((p, int(k), str(sval), round(float(d), 2)))
                n_got += 1
        strata_info.append((sval, float(L.sum() / 1000.0), len(idxs), n_s, n_got, None))
    sampling_note = "沿线随机点 (按线长加权分配)"
elif not is_poly:
    # 点要素：随机 / 分层随机选取要素本身
    n_total = round(density * len(g_utm)) if count_mode == "density" else n_req
    n_total = max(1, min(len(g_utm), int(n_total)))
    strata_labels = g_utm[sf].astype(str).fillna("(空值)").to_numpy() if sf else np.array(["ALL"] * len(g_utm))
    strata_vals = sorted(set(strata_labels.tolist()))
    if sf:
        counts = np.array([int((strata_labels == v).sum()) for v in strata_vals], dtype=float)
        if alloc_mode == "equal":
            weights = np.ones(len(strata_vals))
        else:
            weights = counts
        raw = weights / max(1e-9, weights.sum()) * n_total
        alloc = np.floor(raw).astype(int)
        rem = n_total - int(alloc.sum())
        if rem > 0:
            alloc[np.argsort(-(raw - alloc))[:rem]] += 1
        for sval, n_s in zip(strata_vals, alloc.tolist()):
            pool = np.flatnonzero(strata_labels == sval)
            n_take = min(int(n_s), pool.size)
            pick = rng.choice(pool, size=n_take, replace=False)
            for i in pick:
                records.append((g_utm.geometry.iloc[int(i)], int(i), str(sval), None))
            strata_info.append((sval, None, int(pool.size), int(n_s), int(n_take), None))
        sampling_note = "分层要素随机抽样"
    else:
        pick = rng.choice(len(g_utm), size=n_total, replace=False)
        for i in pick:
            records.append((g_utm.geometry.iloc[int(i)], int(i), "ALL", None))
        strata_info.append(("ALL", None, len(g_utm), n_total, int(n_total), None))
        sampling_note = "要素随机抽样"
else:
    # 面图层：按模式分层/不分层
    strata_labels = g_utm[sf].astype(str).fillna("(空值)").to_numpy() if sf else np.array(["ALL"] * len(g_utm))
    strata_vals = sorted(set(strata_labels.tolist())) if sf else ["ALL"]
    feat_targets = {}

    if mode in ("simple_random", "stratified_random") and (mode == "stratified_random" or sf):
        # 分层（或按字段分层）总样本量与层间分配
        area_total = float(areas.sum())
        strata_area = {}
        strata_feats = {}
        for v in strata_vals:
            idxs = [int(i) for i in np.flatnonzero((strata_labels == v) & (areas > 0))]
            strata_feats[v] = idxs
            strata_area[v] = float(areas[idxs].sum()) if idxs else 0.0
        if count_mode == "per_feature":
            total_n = n_req * sum(len(v) for v in strata_feats.values())
        elif count_mode == "per_feature_field" and cf:
            vals = pd.to_numeric(gdf[cf], errors="coerce").fillna(0).to_numpy()
            total_n = int(round(float(sum(vals[strata_feats[v]].sum() for v in strata_vals))))
        elif count_mode == "density":
            total_n = int(round(density * area_total / 1e6))
        else:
            total_n = n_req
        total_n = max(1, total_n)
        if alloc_mode == "equal":
            w = np.ones(len(strata_vals), dtype=float)
        elif alloc_mode == "neyman" and vf:
            w = []
            for v in strata_vals:
                idxs = strata_feats[v]
                if not idxs:
                    w.append(0.0); continue
                vv = pd.to_numeric(gdf[vf].iloc[idxs], errors="coerce").dropna()
                sd = float(vv.std(ddof=0)) if vv.size else 0.0
                w.append(strata_area[v] * (sd if sd > 0 else 1.0))
            w = np.array(w, dtype=float)
        else:
            w = np.array([strata_area[v] for v in strata_vals], dtype=float)
        if float(w.sum()) <= 0:
            w = np.array([len(strata_feats[v]) for v in strata_vals], dtype=float)
        raw = w / max(1e-9, float(w.sum())) * total_n
        alloc = np.floor(raw).astype(int)
        rem = total_n - int(alloc.sum())
        if rem > 0:
            alloc[np.argsort(-(raw - alloc))[:rem]] += 1
        for v, n_h in zip(strata_vals, alloc.tolist()):
            idxs = strata_feats[v]
            n_h = int(n_h)
            if not idxs or n_h <= 0:
                strata_info.append((v, round(strata_area[v] / 1e6, 5), len(idxs), n_h, 0, None))
                continue
            if mode == "stratified_random":
                # 层内按面积比例分配到各要素
                raw_f = areas[idxs] / max(1e-9, areas[idxs].sum()) * n_h
                al_f = np.floor(raw_f).astype(int)
                rem_f = n_h - int(al_f.sum())
                if rem_f > 0:
                    al_f[np.argsort(-(raw_f - al_f))[:rem_f]] += 1
                n_got = 0
                for fi, cnt in zip(idxs, al_f.tolist()):
                    if cnt <= 0:
                        continue
                    pts = _sample_random_in_feature(fi, cnt)
                    for p in pts:
                        records.append((p, int(fi), str(v), None))
                    n_got += len(pts)
            else:
                pairs = _sample_grid_features(idxs, n_h, jitter=False)
                for fi, p in pairs:
                    records.append((p, int(fi), str(v), None))
                n_got = len(pairs)
            strata_info.append((v, round(strata_area[v] / 1e6, 5), len(idxs), n_h, n_got, None))
        sampling_note = "分层抽样" if mode == "stratified_random" or sf else "面内随机点"
    else:
        idxs = [int(i) for i in valid_area_idx]
        if count_mode == "density":
            total_n = max(1, int(round(density * total_area_km2)))
        elif count_mode == "per_feature":
            total_n = n_req * len(idxs)
        elif count_mode == "per_feature_field" and cf:
            vals = pd.to_numeric(gdf[cf], errors="coerce").fillna(0).to_numpy()
            total_n = max(1, int(round(float(vals[idxs].sum()))))
        else:
            total_n = n_req
        if mode in ("systematic_grid", "spatially_balanced"):
            pairs = _sample_grid_features(idxs, total_n, jitter=(mode == "spatially_balanced"))
            for fi, p in pairs:
                records.append((p, int(fi), "ALL", None))
            strata_info.append(("ALL", round(total_area_km2, 5), len(idxs), total_n, len(pairs), None))
            sampling_note = "空间均衡抖动格网" if mode == "spatially_balanced" else "系统格网抽样"
        else:
            feat_targets = _feature_targets()
            n_got = 0
            for fi, cnt in feat_targets.items():
                pts = _sample_random_in_feature(fi, cnt)
                for p in pts:
                    records.append((p, int(fi), "ALL", None))
                n_got += len(pts)
            strata_info.append(("ALL", round(total_area_km2, 5), len(idxs), sum(feat_targets.values()), n_got, None))
            sampling_note = "面内简单随机点"

if not records:
    raise ValueError("未生成任何采样点，请检查参数（最小间距可能过大、最大尝试次数过小或图层类型不匹配）。")

# 构建采样点 GeoDataFrame
rec_rows = []
src_cols = [c for c in gdf.columns if c != gdf.geometry.name]
for si, rec in enumerate(records):
    p, src_i, sval, chain = rec
    row = {"sample_id": si + 1, "source_row": int(src_i) + 1, "stratum": str(sval)}
    if chain is not None:
        row["chainage_m"] = chain
    if keep_attrs:
        for c in src_cols:
            v = gdf.iloc[int(src_i)][c]
            if hasattr(v, "item"):
                try:
                    v = v.item()
                except Exception:
                    pass
            row[c] = v
    rec_rows.append(row)
pts_utm = gpd.GeoDataFrame(rec_rows, geometry=[r[0] for r in records], crs=utm_crs)
pts_utm["lon"] = pts_utm.geometry.x.round(6)
pts_utm["lat"] = pts_utm.geometry.y.round(6)

# 设计权重 (每个样点代表的规模)：面按面积 km²，要素抽样按要素数
is_area_sample = is_poly and mode in ("simple_random", "stratified_random", "systematic_grid", "spatially_balanced")
area_km2_lookup = {r[0]: r[1] for r in strata_info if r[1] is not None}
count_lookup = {r[0]: r[2] for r in strata_info}
achieved_lookup = {r[0]: r[4] for r in strata_info}
weights = []
for _, r in pts_utm.iterrows():
    sv = str(r["stratum"])
    n_h = achieved_lookup.get(sv, 0)
    if n_h <= 0:
        weights.append(np.nan); continue
    size = area_km2_lookup.get(sv) if is_area_sample else count_lookup.get(sv)
    weights.append(float(size) / n_h if size is not None else np.nan)
pts_utm["design_weight"] = np.round(weights, 6)

# 辅助变量分层估计 (Cochran 分层抽样均值/方差)
est_rows = []
est_mean, est_se, est_ci, rel_err = None, None, None, None
if af and len(pts_utm) >= 2:
    num = 0.0; var_sum = 0.0; W_total = 0.0; used_any = False
    for (v, size_km2, size_cnt, n_tgt, n_got, _m) in strata_info:
        sub = pts_utm[pts_utm["stratum"].astype(str) == str(v)]
        vals = pd.to_numeric(sub[af], errors="coerce").dropna().to_numpy(dtype=float)
        if vals.size < 2:
            continue
        size = size_km2 if is_area_sample else float(size_cnt)
        if not size or size <= 0:
            continue
        W_total += size
    if W_total > 0:
        for (v, size_km2, size_cnt, n_tgt, n_got, _m) in strata_info:
            sub = pts_utm[pts_utm["stratum"].astype(str) == str(v)]
            vals = pd.to_numeric(sub[af], errors="coerce").dropna().to_numpy(dtype=float)
            size = size_km2 if is_area_sample else float(size_cnt)
            if vals.size < 2 or not size or size <= 0:
                continue
            W_h = size / W_total
            mean_h = float(vals.mean()); var_h = float(vals.var(ddof=1))
            fpc = 1.0 if is_area_sample else max(0.0, 1.0 - vals.size / max(1.0, size))
            num += W_h * mean_h
            var_sum += (W_h ** 2) * fpc * var_h / vals.size
            used_any = True
            est_rows.append({"分层": v, "层均值": round(mean_h, 5), "层内标准差": round(math.sqrt(var_h), 5), "层权重": round(W_h, 4)})
        if used_any:
            est_mean = float(num)
            est_se = float(math.sqrt(max(var_sum, 0.0)))
            est_ci = 1.96 * est_se
            rel_err = abs(est_ci) / max(1e-12, abs(est_mean)) * 100.0

out_name = str(PARAMS.get("output_name") or "Random_Samples")
color_by = "stratum" if len(pts_utm["stratum"].unique()) > 1 else None
studio.add_layer(pts_utm.to_crs("EPSG:4326"), name=out_name, color=color_by, cmap="Spectral", opacity=0.92)

# 统计与图
xy = np.column_stack([pts_utm.geometry.x, pts_utm.geometry.y])
nn_mean = float("nan")
if len(xy) >= 2:
    d_nn, _ = cKDTree(xy).query(xy, k=2)
    nn_mean = float(np.mean(d_nn[:, 1]))
sampling_density = len(pts_utm) / total_area_km2 if is_area_sample and total_area_km2 > 0 else (len(pts_utm) / max(1e-9, float(g_utm.geometry.length.sum() / 1000.0)) if mode == "along_lines" else None)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.0, 4.2))
if is_poly:
    g_utm.boundary.plot(ax=ax1, color="#94A3B8", linewidth=0.7)
elif is_line:
    g_utm.plot(ax=ax1, color="#94A3B8", linewidth=0.8)
cat_vals = sorted(pts_utm["stratum"].astype(str).unique().tolist())
cmap = plt.get_cmap("tab10")
for ci, cv in enumerate(cat_vals[:10]):
    sub = pts_utm[pts_utm["stratum"].astype(str) == cv]
    ax1.scatter(sub.geometry.x, sub.geometry.y, s=13, color=cmap(ci % 10), alpha=0.88, label=f"{cv} ({len(sub)})")
if len(cat_vals) > 1:
    ax1.legend(fontsize=7.5, loc="best", frameon=False)
ax1.set_aspect("equal")
ax1.set_title(f"{sampling_note} (N={len(pts_utm)})" if lang == "en" else f"{sampling_note} (N={len(pts_utm)})", fontsize=10, fontweight="bold")
ax1.grid(True, linestyle="--", alpha=0.4)

labels = [str(r[0]) for r in strata_info]
targets = [r[3] for r in strata_info]
achieved = [r[4] for r in strata_info]
xx = np.arange(len(labels))
ax2.bar(xx - 0.2, targets, width=0.4, color="#94A3B8", edgecolor="#1E293B", lw=0.5, label="Target" if lang == "en" else "目标样本数")
ax2.bar(xx + 0.2, achieved, width=0.4, color="#0EA5E9", edgecolor="#1E293B", lw=0.5, label="Achieved" if lang == "en" else "实际样本数")
ax2.set_xticks(xx)
ax2.set_xticklabels(labels, rotation=20 if len(labels) > 3 else 0, fontsize=8)
ax2.set_ylabel("Sample Count" if lang == "en" else "样本点数")
ax2.set_title("Target vs Achieved" if lang == "en" else "分层目标样本与实际样本", fontsize=10, fontweight="bold")
ax2.legend(fontsize=8, frameon=False)
ax2.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

stat_rows = []
for (v, size_km2, size_cnt, n_tgt, n_got, _m) in strata_info:
    sr = round(n_got / n_tgt * 100.0, 1) if n_tgt > 0 else 0.0
    stat_rows.append({
        "分层": str(v),
        "总体规模": round(size_km2, 5) if (is_area_sample and size_km2 is not None) else f"{size_cnt} 要素",
        "目标样本数": int(n_tgt),
        "实际样本数": int(n_got),
        "抽样比(%)": sr,
        "代表规模/点": (round(size_km2 / n_got, 5) if (is_area_sample and n_got and size_km2 is not None) else (round(size_cnt / n_got, 3) if n_got else None)),
    })
if est_rows:
    stat_rows_est = est_rows
else:
    stat_rows_est = []

metrics = [
    {"label": "采样点总数", "value": int(len(pts_utm)), "tone": "accent"},
    {"label": "采样方法", "value": sampling_note, "tone": "info"},
    {"label": "平均最近邻间距", "value": f"{nn_mean:.2f} m" if np.isfinite(nn_mean) else "—", "tone": "good"},
]
if sampling_density is not None:
    metrics.append({"label": "采样密度 (点/km 或 点/km²)", "value": round(sampling_density, 2), "tone": "info"})
if est_mean is not None:
    metrics.append({"label": f"分层估计均值 ({af})", "value": f"{est_mean:.4f} ± {est_ci:.4f}", "tone": "good"})

studio.emit_analytics({
    "toolId": "vec_random_sample",
    "toolName": "创建随机采样点 (原生工具箱复刻)",
    "title": f"随机采样 · {sampling_note} · N={len(pts_utm)}",
    "metrics": metrics,
    "figures": [{"title": "采样点空间分布与分层样本量", "dataUrl": fig_url}],
    "table": {"columns": ["分层", "总体规模", "目标样本数", "实际样本数", "抽样比(%)", "代表规模/点"], "rows": stat_rows},
    "mapLayer": out_name,
    "mapFields": ([{"field": "stratum", "label": "分层"}] if len(pts_utm["stratum"].unique()) > 1 else []),
})
est_note = f" | 分层估计均值={est_mean:.4f}±{est_ci:.4f} (SE={est_se:.4f})" if est_mean is not None else ""
print(f"[Vector Sampling 完成] 方法={sampling_note} | 样本={len(pts_utm)} | 平均最近邻={nn_mean:.2f} m{est_note} | 输出={out_name}")
''',
    },

    # V3. Select by location
    {
        "id": "vec_select_location",
        "category": "vector",
        "subcategory": "空间查询与位置选择",
        "name": "按位置选择要素 (Select by Location)",
        "nameEn": "Select by Location (Spatial Query)",
        "desc": "对标 ArcGIS Pro Select by Location / QGIS Select by Location：按空间关系（相交、包含、位于内部、相离、接触、相交穿越、重叠、距离范围内）从目标图层筛选要素并输出为新矢量图层，支持反向选择与距离阈值 (米)。",
        "paramsSchema": [
            {"key": "target_layer", "label": "目标图层 (Input Features)", "type": "vector_layer", "required": True},
            {"key": "select_layer", "label": "选择依据图层 (Selecting Features)", "type": "vector_layer", "required": True},
            {
                "key": "relation",
                "label": "空间关系谓词 (Spatial Relationship)",
                "type": "select",
                "default": "intersects",
                "options": [
                    {"value": "intersects", "label": "相交 (Intersects)"},
                    {"value": "within", "label": "位于依据要素内部 (Within)"},
                    {"value": "contains", "label": "包含依据要素 (Contains)"},
                    {"value": "overlaps", "label": "部分重叠 (Overlaps)"},
                    {"value": "touches", "label": "边界接触 (Touches)"},
                    {"value": "crosses", "label": "穿越 (Crosses)"},
                    {"value": "disjoint", "label": "相离 / 不相交 (Disjoint)"},
                    {"value": "distance_within", "label": "距离范围内 (Within Distance)"},
                ],
            },
            {"key": "distance_m", "label": "距离阈值 (米，仅 distance_within 生效)", "type": "number", "group": "距离与选择控制", "default": 500, "min": 0, "step": 50},
            {"key": "max_distance_m", "label": "最大距离上限 (米，0=不限，distance_within 生效)", "type": "number", "group": "距离与选择控制", "advanced": True, "default": 0, "min": 0, "step": 50},
            {"key": "dissolve_selector", "label": "先融合依据图层全部几何再判断", "type": "boolean", "group": "距离与选择控制", "advanced": True, "default": False},
            {"key": "invert", "label": "反向选择 (Invert Selection)", "type": "boolean", "group": "距离与选择控制", "default": False},
            {"key": "add_distance_field", "label": "输出最近距离字段 (distance_to_selector_m)", "type": "boolean", "group": "距离与选择控制", "advanced": True, "default": True},
            {"key": "keep_unselected", "label": "保留未选中要素并添加 selected 标记列", "type": "boolean", "group": "输出选项", "default": False},
            {"key": "output_name", "label": "输出选中要素图层名称", "type": "text", "default": "Selected_Features"},
        ],
        "defaultCode": '''# =============================================================================
# 按位置选择要素 (Spatial Index + Shapely 谓词 / 距离缓冲)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

target = studio.get_layer(PARAMS["target_layer"]).copy()
selector = studio.get_layer(PARAMS["select_layer"]).copy()
if target.crs is None:
    target = target.set_crs("EPSG:4326")
if selector.crs is None:
    selector = selector.set_crs("EPSG:4326")
orig_crs = target.crs
if str(selector.crs).upper() != str(orig_crs).upper():
    selector = selector.to_crs(orig_crs)

utm_crs = target.estimate_utm_crs()
t_utm = target.to_crs(utm_crs).reset_index(drop=True)
s_utm = selector.to_crs(utm_crs).reset_index(drop=True)
relation = str(PARAMS.get("relation") or "intersects").lower()
distance = max(0.0, float(PARAMS.get("distance_m") or 0))
invert = bool(PARAMS.get("invert", False))

s_geoms = [g for g in s_utm.geometry if g is not None and not g.is_empty]
if not s_geoms:
    raise ValueError("依据图层没有有效几何，无法执行位置选择。")
if bool(PARAMS.get("dissolve_selector", False)):
    from shapely.ops import unary_union as _uunion
    _merged_s = _uunion(s_geoms)
    s_utm = gpd.GeoDataFrame({"geometry": [_merged_s]}, geometry="geometry", crs=utm_crs)
    s_geoms = [g for g in s_utm.geometry if g is not None and not g.is_empty]
tree = s_utm.sindex
from shapely.ops import unary_union as _uunion_all
s_union = _uunion_all(s_geoms)
max_distance = max(0.0, float(PARAMS.get("max_distance_m") or 0.0))
selected = []
dist_col = {}
for i, geom in enumerate(t_utm.geometry):
    if geom is None or geom.is_empty:
        hit = False
    elif relation == "disjoint":
        cand = tree.query(geom, predicate="intersects")
        hit = len(cand) == 0
    elif relation == "distance_within":
        probe = geom if distance <= 0 else geom.buffer(distance)
        cand = tree.query(probe, predicate="intersects")
        hit = len(cand) > 0
        if hit:
            d = min(float(geom.distance(s_utm.geometry.iloc[int(j)])) for j in cand)
            dist_col[i] = round(d, 3)
            if max_distance > 0 and d > max_distance:
                hit = False
    else:
        cand = tree.query(geom, predicate=relation)
        hit = len(cand) > 0
    if hit:
        selected.append(i)

if invert:
    chosen = [i for i in range(len(t_utm)) if i not in set(selected)]
else:
    chosen = selected

keep_unselected = bool(PARAMS.get("keep_unselected", False))
add_dist = bool(PARAMS.get("add_distance_field", True))
if not chosen and not keep_unselected:
    raise ValueError(f"按关系 '{relation}' 未选中任何要素，请调整空间关系、距离阈值或是否反向选择。")

if keep_unselected:
    out = target.copy().reset_index(drop=True)
    chosen_set = set(chosen)
    out["selected"] = [i in chosen_set for i in range(len(target))]
    if add_dist:
        out["distance_to_selector_m"] = [round(float(g.distance(s_union)), 3) if g is not None and not g.is_empty else np.nan for g in t_utm.geometry]
else:
    out = target.iloc[chosen].copy().reset_index(drop=True)
    if add_dist:
        if relation == "distance_within" and not invert and dist_col:
            out["distance_to_selector_m"] = [dist_col.get(int(i), np.nan) for i in chosen]
        else:
            out["distance_to_selector_m"] = [round(float(t_utm.geometry.iloc[int(i)].distance(s_union)), 3) for i in chosen]

out_name = str(PARAMS.get("output_name") or "Selected_Features")
studio.add_layer(out, name=out_name, color="#EF4444", opacity=0.6)

ratio = len(out) / max(1, len(target)) * 100.0
rel_label = {
    "intersects": "相交 Intersects", "within": "位于内部 Within", "contains": "包含 Contains",
    "overlaps": "重叠 Overlaps", "touches": "边界接触 Touches", "crosses": "穿越 Crosses",
    "disjoint": "相离 Disjoint", "distance_within": f"距离 ≤ {distance:g} m",
}.get(relation, relation)
rows = [
    {"指标": "目标图层总要素", "值": len(target)},
    {"指标": "依据图层要素", "值": len(selector)},
    {"指标": "空间关系", "值": rel_label},
    {"指标": "反向选择", "值": str(invert)},
    {"指标": "选中要素数", "值": len(out)},
    {"指标": "选中比例 (%)", "值": round(ratio, 2)},
]
studio.emit_analytics({
    "toolId": "vec_select_location",
    "toolName": "按位置选择要素",
    "title": f"按位置选择 · {rel_label}",
    "metrics": [
        {"label": "选中要素数", "value": int(len(out)), "tone": "accent"},
        {"label": "选中比例", "value": f"{ratio:.2f}%", "tone": "good"},
        {"label": "空间关系", "value": rel_label, "tone": "info"},
        {"label": "目标 / 依据要素", "value": f"{len(target)} / {len(selector)}"},
    ],
    "table": {"columns": ["指标", "值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Select by Location] 关系={rel_label} | 选中={len(out)}/{len(target)} ({ratio:.2f}%) | 输出={out_name}")
''',
    },

    # V4. Geometry validity check / repair / explode / simplify
    {
        "id": "vec_geometry_repair",
        "category": "vector",
        "subcategory": "几何与拓扑处理",
        "name": "几何有效性检查、修复、多部件拆分与简化 (Repair / Explode / Simplify)",
        "nameEn": "Geometry Validity Check, Repair, Explode & Simplify",
        "desc": "对标 ArcGIS Pro Repair Geometry / Multipart To Singlepart / Simplify：自动检测无效几何（自相交、环方向错误、空几何等），使用 Shapely make_valid 修复，可拆分多部件为单部件、删除空几何，并支持按米制容差进行拓扑保形 Douglas-Peucker 简化与面积/周长统计。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {
                "key": "action",
                "label": "几何处理动作 (Geometry Action)",
                "type": "select",
                "default": "repair",
                "options": [
                    {"value": "repair", "label": "仅修复无效几何 (make_valid)"},
                    {"value": "explode", "label": "多部件拆分为单部件 (Multipart to Singlepart)"},
                    {"value": "both", "label": "先修复再拆分多部件"},
                ],
            },
            {"key": "drop_empty", "label": "删除空几何要素", "type": "boolean", "default": True},
            {"key": "simplify_m", "label": "拓扑保形简化容差 (米，0=不简化)", "type": "number", "group": "简化与拓扑", "advanced": True, "default": 0, "min": 0, "step": 1},
            {"key": "force_2d", "label": "强制转为二维几何 (移除 Z/M)", "type": "boolean", "group": "简化与拓扑", "advanced": True, "default": False},
            {"key": "remove_duplicate_geoms", "label": "删除几何完全重复的要素", "type": "boolean", "group": "简化与拓扑", "advanced": True, "default": False},
            {"key": "fill_holes_max_m2", "label": "填充小于该面积的孔洞 (m²，0=不填充)", "type": "number", "group": "简化与拓扑", "advanced": True, "default": 0.0, "min": 0.0, "step": 10.0},
            {"key": "min_part_area_m2", "label": "删除小于该面积的多部件碎块 (m²，0=不删除)", "type": "number", "group": "简化与拓扑", "advanced": True, "default": 0.0, "min": 0.0, "step": 10.0},
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Geometry_Repaired"},
        ],
        "defaultCode": '''# =============================================================================
# 几何有效性检查、修复、多部件拆分与拓扑保形简化
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

gdf = studio.get_layer(PARAMS["layer"]).copy().reset_index(drop=True)
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
n_before = len(gdf)
geom_types_before = sorted(set(gdf.geometry.geom_type.dropna().unique().tolist()))
invalid_before = int((~gdf.geometry.is_valid).sum() + gdf.geometry.isna().sum())

action = str(PARAMS.get("action") or "repair").lower()
if action in ("repair", "both"):
    try:
        from shapely.validation import make_valid
    except Exception:
        make_valid = None
    fixed = []
    n_fixed = 0
    for g in gdf.geometry:
        if g is None or g.is_empty:
            fixed.append(g)
            continue
        if not g.is_valid:
            try:
                g2 = make_valid(g) if make_valid is not None else g.buffer(0)
                if g2 is None or g2.is_empty:
                    g2 = g.buffer(0)
                n_fixed += 1
                fixed.append(g2)
            except Exception:
                fixed.append(g.buffer(0))
        else:
            fixed.append(g)
    gdf = gdf.set_geometry(gpd.GeoSeries(fixed, index=gdf.index, crs=gdf.crs))

if action in ("explode", "both"):
    gdf = gdf.explode(index_parts=False).reset_index(drop=True)

if bool(PARAMS.get("drop_empty", True)):
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty].reset_index(drop=True)

if bool(PARAMS.get("force_2d", False)) and len(gdf) > 0:
    from shapely import force_2d as _f2d
    gdf = gdf.set_geometry(gdf.geometry.apply(_f2d), crs=gdf.crs)
if bool(PARAMS.get("remove_duplicate_geoms", False)) and len(gdf) > 0:
    _wkb = gdf.geometry.to_wkb()
    gdf = gdf[~_wkb.duplicated(keep="first")].reset_index(drop=True)

fill_holes_m2 = float(PARAMS.get("fill_holes_max_m2") or 0.0)
min_part_m2 = float(PARAMS.get("min_part_area_m2") or 0.0)
if (fill_holes_m2 > 0 or min_part_m2 > 0) and len(gdf) > 0:
    from shapely.geometry import Polygon, MultiPolygon
    _utm0 = gdf.estimate_utm_crs()
    _gu = gdf.to_crs(_utm0)

    def _clean_polygon(p):
        holes = []
        for r in p.interiors:
            if fill_holes_m2 > 0 and Polygon(r).area < fill_holes_m2:
                continue
            holes.append(r)
        return Polygon(p.exterior, holes)

    def _clean_geom(g):
        if g is None or g.is_empty:
            return g
        if g.geom_type == "Polygon":
            g2 = _clean_polygon(g)
            if min_part_m2 > 0 and g2.area < min_part_m2:
                return None
            return g2
        if g.geom_type == "MultiPolygon":
            parts = []
            for p in g.geoms:
                p2 = _clean_polygon(p)
                if min_part_m2 > 0 and p2.area < min_part_m2:
                    continue
                parts.append(p2)
            if not parts:
                return None
            return parts[0] if len(parts) == 1 else MultiPolygon(parts)
        return g

    _cleaned = _gu.geometry.apply(_clean_geom)
    _keep = _cleaned.notna() & ~_cleaned.is_empty
    _gu = _gu[_keep].copy()
    _gu = _gu.set_geometry(_cleaned[_keep].to_crs(gdf.crs), crs=gdf.crs)
    gdf = _gu

simplify_m = float(PARAMS.get("simplify_m") or 0.0)
if simplify_m > 0 and len(gdf) > 0:
    utm = gdf.estimate_utm_crs()
    g_utm = gdf.to_crs(utm)
    simp_utm = g_utm.geometry.simplify(simplify_m, preserve_topology=True)
    gdf = gdf.set_geometry(simp_utm.to_crs(gdf.crs).to_numpy())

invalid_after = int((~gdf.geometry.is_valid).sum() + gdf.geometry.isna().sum())
geom_types_after = sorted(set(gdf.geometry.geom_type.dropna().unique().tolist()))

if len(gdf) > 0:
    gdf_utm = gdf.to_crs(gdf.estimate_utm_crs())
    is_poly = bool(set(geom_types_after) & {"Polygon", "MultiPolygon"})
    if is_poly:
        gdf["area_m2"] = gdf_utm.geometry.area.round(2).to_numpy()
    if bool(set(geom_types_after) & {"LineString", "MultiLineString"}):
        gdf["length_m"] = gdf_utm.geometry.length.round(2).to_numpy()

out_name = str(PARAMS.get("output_name") or "Geometry_Repaired")
studio.add_layer(gdf, name=out_name, color="#10B981", color_by=("area_m2" if "area_m2" in gdf.columns else None), cmap="Viridis", opacity=0.55)

rows = [
    {"检查项": "输入要素数", "修复前": n_before, "修复后": len(gdf)},
    {"检查项": "无效/空几何数", "修复前": invalid_before, "修复后": invalid_after},
    {"检查项": "几何类型", "修复前": ", ".join(geom_types_before), "修复后": ", ".join(geom_types_after)},
    {"检查项": "处理动作", "修复前": "—", "修复后": action},
    {"检查项": "简化容差 (m)", "修复前": "—", "修复后": simplify_m},
]
metrics = [
    {"label": "无效几何 (修复前 → 后)", "value": f"{invalid_before} → {invalid_after}", "tone": "good" if invalid_after == 0 else "warn"},
    {"label": "要素数 (前 → 后)", "value": f"{n_before} → {len(gdf)}", "tone": "accent"},
    {"label": "处理动作", "value": action, "tone": "info"},
]
if "area_m2" in gdf.columns and len(gdf) > 0:
    metrics.append({"label": "总面积 (km²)", "value": round(float(gdf["area_m2"].sum() / 1e6), 4), "tone": "good"})

studio.emit_analytics({
    "toolId": "vec_geometry_repair",
    "toolName": "几何有效性检查与修复",
    "title": f"几何修复 / 拆分 / 简化 · {PARAMS['layer']}",
    "metrics": metrics,
    "table": {"columns": ["检查项", "修复前", "修复后"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Geometry Repair] 动作={action} | 无效几何 {invalid_before} → {invalid_after} | 要素 {n_before} → {len(gdf)} | 输出={out_name}")
''',
    },

    # V5. Merge / append vector layers
    {
        "id": "vec_merge",
        "category": "vector",
        "subcategory": "矢量数据组织与转换",
        "name": "矢量图层合并追加 (Merge / Append)",
        "nameEn": "Vector Layer Merge / Append",
        "desc": "对标 ArcGIS Pro Merge / QGIS Merge Vector Layers：将 2–3 个矢量图层按字段并集合并为单一图层，自动统一到目标坐标系、保留各图层来源标识、补齐缺失字段为 Null，并输出要素数、面积等统计。",
        "paramsSchema": [
            {"key": "layer_a", "label": "输入图层 A (基准 CRS)", "type": "vector_layer", "required": True},
            {"key": "layer_b", "label": "输入图层 B", "type": "vector_layer", "required": True},
            {"key": "layer_c", "label": "可选：输入图层 C", "type": "vector_layer", "advanced": True},
            {
                "key": "target_crs",
                "label": "输出坐标系 (Output CRS)",
                "type": "crs",
                "default": "layer_a",
                "specialOptions": [
                    {"value": "layer_a", "label": "沿用图层 A 坐标系"},
                    {"value": "auto_utm", "label": "自动本地 UTM 投影 (Auto UTM)"},
                ],
                "help": "合并结果的输出坐标系（ArcGIS Pro Merge → 输出坐标系，使用本机 ArcGIS Pro 3.7.2 原生空间参考库）。",
            },
            {"key": "add_source", "label": "添加来源图层与来源字段标识列", "type": "boolean", "group": "字段合并选项", "default": True},
            {"key": "field_mode", "label": "字段处理模式 (Field Mode)", "type": "select", "group": "字段合并选项", "default": "union", "options": [{"value": "union", "label": "字段并集（缺失填 Null）"}, {"value": "intersection", "label": "仅保留所有图层共有字段"}]},
            {"key": "add_sequence_id", "label": "添加合并序号列 merge_id", "type": "boolean", "group": "字段合并选项", "advanced": True, "default": True},
            {"key": "force_2d", "label": "强制二维几何 (移除 Z/M)", "type": "boolean", "group": "几何选项", "advanced": True, "default": False},
            {"key": "drop_invalid", "label": "移除空几何与无效几何", "type": "boolean", "group": "几何选项", "advanced": True, "default": False},
            {"key": "deduplicate", "label": "按几何去重", "type": "boolean", "group": "几何选项", "advanced": True, "default": False},
            {"key": "output_name", "label": "输出合并图层名称", "type": "text", "default": "Merged_Vector"},
        ],
        "defaultCode": '''# =============================================================================
# 多矢量图层合并追加 (Merge / Append)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

layer_names = [PARAMS["layer_a"], PARAMS["layer_b"]]
if str(PARAMS.get("layer_c") or "").strip():
    layer_names.append(str(PARAMS["layer_c"]).strip())
target_sel = str(PARAMS.get("target_crs") or "layer_a")
add_source = bool(PARAMS.get("add_source", True))

gdfs = []
for nm in layer_names:
    g = studio.get_layer(nm).copy()
    if g.crs is None:
        g = g.set_crs("EPSG:4326")
    if add_source:
        g["source_layer"] = nm
        if "_fid" in g.columns:
            g["source_fid"] = g["_fid"]
    gdfs.append(g)

base_crs = gdfs[0].crs
if target_sel == "layer_a":
    dst_crs = base_crs
elif target_sel == "auto_utm":
    dst_crs = gdfs[0].estimate_utm_crs()
else:
    dst_crs = target_sel

aligned = []
for g in gdfs:
    aligned.append(g.to_crs(dst_crs))
shared_fields = set(aligned[0].columns)
for _g in aligned[1:]:
    shared_fields &= set(_g.columns)
merged = pd.concat(aligned, ignore_index=True, sort=False)
geom_col = merged.geometry.name
field_mode = str(PARAMS.get("field_mode") or "union").lower()
if field_mode == "intersection":
    keep_cols = [c for c in aligned[0].columns if c in shared_fields or c == geom_col]
    merged = merged[keep_cols].copy()
if len(merged) > 0:
    merged = gpd.GeoDataFrame(merged, geometry=geom_col, crs=dst_crs)
    if bool(PARAMS.get("force_2d", False)):
        from shapely import force_2d as _f2d
        merged = merged.set_geometry(merged.geometry.apply(_f2d), crs=merged.crs)
    if bool(PARAMS.get("drop_invalid", False)):
        merged = merged[merged.geometry.notna() & ~merged.geometry.is_empty & merged.geometry.is_valid].reset_index(drop=True)
    if bool(PARAMS.get("deduplicate", False)):
        _wkb = merged.geometry.to_wkb()
        merged = merged[~_wkb.duplicated(keep="first")].reset_index(drop=True)
    if bool(PARAMS.get("add_sequence_id", True)):
        merged.insert(0, "merge_id", np.arange(1, len(merged) + 1))
else:
    merged = gpd.GeoDataFrame(merged, geometry=geom_col, crs=dst_crs)

out_name = str(PARAMS.get("output_name") or "Merged_Vector")
color_by = "source_layer" if add_source else None
studio.add_layer(merged, name=out_name, color="#6366F1", color_by=color_by, cmap="tab10", opacity=0.55)

counts = merged["source_layer"].value_counts() if add_source else pd.Series({"merged": len(merged)})
rows = [{"来源图层": str(k), "要素数": int(v), "占比(%)": round(float(v) / max(1, len(merged)) * 100.0, 2)} for k, v in counts.items()]
rows.append({"来源图层": "字段并集", "要素数": "—", "占比(%)": "—"})
geom_types = sorted(set(merged.geometry.geom_type.dropna().unique().tolist()))
field_cols = [c for c in merged.columns if c != merged.geometry.name]
metrics = [
    {"label": "合并后要素总数", "value": int(len(merged)), "tone": "accent"},
    {"label": "参与图层数", "value": len(layer_names), "tone": "info"},
    {"label": "字段总数 (并集)", "value": len(field_cols)},
    {"label": "输出坐标系", "value": str(dst_crs), "tone": "good"},
    {"label": "几何类型", "value": ", ".join(geom_types)},
]
studio.emit_analytics({
    "toolId": "vec_merge",
    "toolName": "矢量图层合并追加",
    "title": f"矢量图层合并 · {len(layer_names)} 个图层 · {len(merged)} 要素",
    "metrics": metrics,
    "table": {"columns": ["来源图层", "要素数", "占比(%)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Vector Merge 完成] 图层={layer_names} | 要素={len(merged)} | 字段={len(field_cols)} | CRS={dst_crs} | 输出={out_name}")
''',
    },
]
