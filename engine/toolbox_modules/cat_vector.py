"""Category 1: 矢量与空间分析 (14 Research-Grade Native-GIS Tools matching ArcGIS Pro / QGIS)."""

from __future__ import annotations
from typing import Any
from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS, VECTOR_ENV_PARAMS

VECTOR_TOOLS: list[dict[str, Any]] = [
    # 1. Buffer (ArcGIS Pro Buffer / QGIS Fixed & Variable Distance Buffer)
    {
        "id": "vec_buffer",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "缓冲区分析 (Buffer)",
        "nameEn": "Metric Buffer Analysis",
        "desc": "对标 ArcGIS Pro / QGIS 缓冲区工具：支持固定距离或属性字段距离、米/千米/度单位、端头/拐角样式、弧段精度、单侧缓冲与按字段融合。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层 (Input Features)", "type": "vector_layer", "required": True},
            {
                "key": "distance_mode",
                "label": "缓冲距离来源 (Distance Source)",
                "type": "select",
                "default": "fixed",
                "options": [
                    {"value": "fixed", "label": "固定距离值 (Fixed Distance)"},
                    {"value": "field", "label": "属性字段值 (From Field)"},
                ],
            },
            {"key": "distance_value", "label": "固定缓冲距离 (Distance)", "type": "number", "default": 500, "min": 0.01, "step": 50},
            {"key": "distance_field", "label": "距离字段 (Field Mode 时生效)", "type": "field", "sourceParam": "layer"},
            {
                "key": "unit",
                "label": "距离单位 (Linear Unit)",
                "type": "select",
                "default": "meters",
                "options": [
                    {"value": "meters", "label": "米 (Meters)"},
                    {"value": "kilometers", "label": "千米 (Kilometers)"},
                    {"value": "degrees", "label": "经纬度 (Decimal Degrees)"},
                ],
            },
            {
                "key": "dissolve_mode",
                "label": "融合类型 (Dissolve Type)",
                "type": "select",
                "default": "none",
                "options": [
                    {"value": "none", "label": "不融合 — 保留每个要素 (NONE)"},
                    {"value": "all", "label": "全部融合为单一多边形 (ALL)"},
                    {"value": "field", "label": "按指定属性字段分组融合 (LIST)"},
                ],
            },
            {"key": "dissolve_field", "label": "融合分组字段 (LIST 时生效)", "type": "field", "sourceParam": "layer"},
            {
                "key": "cap_style",
                "label": "端点样式 (End Cap Style)",
                "type": "select",
                "group": "几何样式与精度",
                "advanced": True,
                "default": "round",
                "options": [
                    {"value": "round", "label": "圆形端点 (ROUND)"},
                    {"value": "flat", "label": "平头端点 (FLAT)"},
                    {"value": "square", "label": "方形端点 (SQUARE)"},
                ],
            },
            {
                "key": "join_style",
                "label": "拐角样式 (Join Style)",
                "type": "select",
                "group": "几何样式与精度",
                "advanced": True,
                "default": "round",
                "options": [
                    {"value": "round", "label": "圆弧拐角 (ROUND)"},
                    {"value": "mitre", "label": "尖角斜接 (MITRE)"},
                    {"value": "bevel", "label": "斜切平角 (BEVEL)"},
                ],
            },
            {"key": "mitre_limit", "label": "斜接限制比 (Mitre Limit)", "type": "number", "group": "几何样式与精度", "advanced": True, "default": 5.0, "min": 1.0, "max": 20.0, "step": 0.5},
            {"key": "quad_segs", "label": "1/4 圆弧段数 (Segments)", "type": "number", "group": "几何样式与精度", "advanced": True, "default": 128, "min": 4, "max": 256, "step": 4},
            {
                "key": "side_type",
                "label": "缓冲侧向 (Side Type，线要素生效)",
                "type": "select",
                "group": "几何样式与精度",
                "advanced": True,
                "default": "full",
                "options": [
                    {"value": "full", "label": "双侧完整缓冲 (FULL)"},
                    {"value": "left", "label": "仅左侧缓冲 (LEFT)"},
                    {"value": "right", "label": "仅右侧缓冲 (RIGHT)"},
                ],
            },
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称 (Output Layer)", "type": "text", "default": "Buffer_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 缓冲区分析 (Metric Buffer) — 对标 ArcGIS Pro / QGIS 原生规范
# =============================================================================
import geopandas as gpd
import pandas as pd
import numpy as np
from shapely import make_valid

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if PARAMS.get("make_valid", True):
    gdf["geometry"] = gdf.geometry.apply(lambda g: make_valid(g) if g is not None else None)
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()

unit = str(PARAMS.get("unit") or "meters")
target_crs = str(PARAMS.get("target_crs") or "auto_utm")
import pyproj
work_crs = "EPSG:4326" if unit == "degrees" else (gdf.estimate_utm_crs() if target_crs == "auto_utm" else target_crs)
crs_info = pyproj.CRS.from_user_input(work_crs)
if unit != "degrees" and (not crs_info.is_projected or not crs_info.axis_info or abs(crs_info.axis_info[0].unit_conversion_factor-1)>1e-9):
    raise ValueError("米或千米缓冲要求以米为单位的投影坐标系，请选择自动 UTM 或合适的米制投影。")
work = gdf.to_crs(work_crs).copy()

# 1. 计算缓冲距离（支持固定值与字段驱动）
scale = 1000.0 if unit == "kilometers" else 1.0
if PARAMS.get("distance_mode") == "field":
    dist_vals = pd.to_numeric(work[PARAMS["distance_field"]], errors="coerce").fillna(0.0).to_numpy(dtype=float) * scale
else:
    dist_vals = np.full(len(work), float(PARAMS["distance_value"]) * scale, dtype=float)

if not np.isfinite(dist_vals).all() or np.any(dist_vals <= 0):
    raise ValueError("缓冲距离须为正数。请检查固定值或距离字段。")
side = str(PARAMS.get("side_type") or "full")
single_sided = side in ("left", "right")
if side == "right":
    dist_vals = -np.abs(dist_vals)

cap_style = str(PARAMS.get("cap_style") or "round")
join_style = str(PARAMS.get("join_style") or "round")
mitre_limit = float(PARAMS.get("mitre_limit") or 5.0)
quad_segs = int(PARAMS.get("quad_segs",128))

# 2. 执行 GEOS 高精度几何缓冲
work["geometry"] = [
    geom.buffer(
        float(d),
        quad_segs=quad_segs,
        cap_style=cap_style,
        join_style=join_style,
        mitre_limit=mitre_limit,
        single_sided=single_sided,
    )
    for geom, d in zip(work.geometry, dist_vals)
]
work["buffer_dist"] = np.round(np.abs(dist_vals), 3)

# 3. 融合方式处理 (NONE / ALL / LIST)
dissolve_mode = str(PARAMS.get("dissolve_mode") or "none")
if dissolve_mode == "all":
    work = gpd.GeoDataFrame(
        {"source_count": [len(work)], "buffer_unit": [unit]},
        geometry=[work.geometry.union_all()],
        crs=work.crs,
    )
elif dissolve_mode == "field" and PARAMS.get("dissolve_field") in work.columns:
    work = work.dissolve(by=PARAMS["dissolve_field"], as_index=False)

# 4. 计算精确平面面积 (km²) 与周长 (km)
utm_area = work.to_crs(work.estimate_utm_crs()) if work.crs.is_geographic else work
work["area_km2"] = (utm_area.geometry.area / 1e6).round(5)
work["perim_km"] = (utm_area.geometry.length / 1e3).round(4)

out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Buffer"
res = work
studio.add_layer(res, name=out_name, color="#38BDF8", opacity=0.38, stroke_width=1.8)
print(f"[Buffer 完成] 投影={work_crs} | 端头={cap_style} | 拐角={join_style} | 融合={dissolve_mode}")
print(f"输出要素={len(res)} | 总面积={res['area_km2'].sum():.4f} km²")
''',
    },

    # 2. Clip (ArcGIS Pro Pairwise Clip / QGIS Clip)
    {
        "id": "vec_clip",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "空间裁剪 (Clip)",
        "nameEn": "Vector Spatial Clip",
        "desc": "使用研究区边界/掩膜多边形精确裁剪目标矢量图层，支持拓扑修复、碎斑面积过滤及裁剪前后面积/长度对比统计。",
        "paramsSchema": [
            {"key": "layer", "label": "被裁剪输入图层 (Input Features)", "type": "vector_layer", "required": True},
            {"key": "mask_layer", "label": "裁剪边界掩膜图层 (Clip Features)", "type": "vector_layer", "required": True},
            {"key": "keep_geom_type", "label": "保持原始几何类型 (Keep Geom Type)", "type": "boolean", "default": True},
            {"key": "drop_slivers_m2", "label": "过滤碎斑最小面积 (m²，0=不过滤)", "type": "number", "group": "拓扑清洗与面积统计", "advanced": True, "default": 0, "min": 0, "step": 10},
            {"key": "calc_retention_ratio", "label": "计算面积保留比例字段", "type": "boolean", "group": "拓扑清洗与面积统计", "advanced": True, "default": True},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称 (Output Layer)", "type": "text", "default": "Clipped_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 空间裁剪 (Pairwise Clip) — 含拓扑修复、碎斑清洗与面积保留比计算
# =============================================================================
import geopandas as gpd
import numpy as np
from shapely import make_valid

src = studio.get_layer(PARAMS["layer"]).copy()
mask = studio.get_layer(PARAMS["mask_layer"]).copy()
if src.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if mask.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

target_crs = str(PARAMS.get("target_crs") or "auto_utm")
work_crs = src.estimate_utm_crs() if target_crs == "auto_utm" else target_crs
src_p = src.to_crs(work_crs)
mask_p = mask.to_crs(work_crs)

if PARAMS.get("make_valid", True):
    src_p["geometry"] = src_p.geometry.apply(lambda g: make_valid(g) if g is not None else None)
    mask_p["geometry"] = mask_p.geometry.apply(lambda g: make_valid(g) if g is not None else None)

is_poly = all(gt in ("Polygon", "MultiPolygon") for gt in src_p.geometry.geom_type)
if is_poly and PARAMS.get("calc_retention_ratio", True):
    src_p["_orig_area_m2"] = src_p.geometry.area

clipped = gpd.clip(src_p, mask_p, keep_geom_type=bool(PARAMS.get("keep_geom_type", True)))
sliver = float(PARAMS.get("drop_slivers_m2") or 0)
if is_poly:
    clipped["clip_area_km2"] = (clipped.geometry.area / 1e6).round(5)
    if sliver > 0:
        clipped = clipped[clipped.geometry.area >= sliver].copy()
    if "_orig_area_m2" in clipped.columns:
        clipped["retain_pct"] = (clipped.geometry.area / clipped["_orig_area_m2"].replace(0, np.nan) * 100.0).round(2)
        clipped = clipped.drop(columns=["_orig_area_m2"])

out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Clip"
studio.add_layer(clipped, name=out_name, color="#22C55E", opacity=0.45)
print(f"[Clip 完成] 投影={work_crs} | 保留要素 {len(clipped)} / {len(src)} | 碎斑阈值={sliver} m²")
''',
    },

    # 3. Intersect (ArcGIS Pro Intersect)
    {
        "id": "vec_intersect",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "空间相交叠加 (Intersect)",
        "nameEn": "Spatial Intersect Overlay",
        "desc": "计算两图层的严格几何交集并合并双方属性，支持碎斑剔除、几何类型约束与交集面积占比核算。",
        "paramsSchema": [
            {"key": "layer_a", "label": "输入图层 A (Input A)", "type": "vector_layer", "required": True},
            {"key": "layer_b", "label": "叠加图层 B (Input B)", "type": "vector_layer", "required": True},
            {"key": "keep_geom_type", "label": "仅保留主几何类型 (Keep Geom Type)", "type": "boolean", "default": True},
            {"key": "drop_slivers_m2", "label": "过滤碎斑面积阈值 (m²)", "type": "number", "group": "拓扑清洗与属性", "advanced": True, "default": 1.0, "min": 0, "step": 10},
            {"key": "explode_multipart", "label": "多部件要素拆分为单部件 (Explode)", "type": "boolean", "group": "拓扑清洗与属性", "advanced": True, "default": False},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Intersect_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 空间相交叠加 (Intersect) — 米制投影高精度拓扑求交 + 碎斑清洗
# =============================================================================
import geopandas as gpd
from shapely import make_valid

a = studio.get_layer(PARAMS["layer_a"]).copy()
b = studio.get_layer(PARAMS["layer_b"]).copy()
if a.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if b.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

target_crs = str(PARAMS.get("target_crs") or "auto_utm")
work_crs = a.estimate_utm_crs() if target_crs == "auto_utm" else target_crs
ap, bp = a.to_crs(work_crs), b.to_crs(work_crs)
if PARAMS.get("make_valid", True):
    ap["geometry"] = ap.geometry.apply(lambda g: make_valid(g) if g is not None else None)
    bp["geometry"] = bp.geometry.apply(lambda g: make_valid(g) if g is not None else None)

res = gpd.overlay(ap, bp, how="intersection", keep_geom_type=bool(PARAMS.get("keep_geom_type", True)))
if PARAMS.get("explode_multipart", False) and len(res):
    res = res.explode(index_parts=False).reset_index(drop=True)

sliver = float(PARAMS.get("drop_slivers_m2") or 0)
if len(res) and all(gt in ("Polygon", "MultiPolygon") for gt in res.geometry.geom_type):
    if sliver > 0:
        res = res[res.geometry.area >= sliver].copy()
    res["inter_area_km2"] = (res.geometry.area / 1e6).round(5)

out_name = PARAMS.get("output_name") or "Intersect_Result"
studio.add_layer(res, name=out_name, color="#F59E0B", opacity=0.48)
print(f"[Intersect 完成] 交集要素={len(res)} | 投影={work_crs}")
''',
    },

    # 4. Union (ArcGIS Pro Union)
    {
        "id": "vec_union",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "空间联合叠加 (Union)",
        "nameEn": "Spatial Union Overlay",
        "desc": "计算两个面图层的拓扑联合，完整保留重叠区与各自独有区及双方属性，支持对称差集与碎斑过滤。",
        "paramsSchema": [
            {"key": "layer_a", "label": "输入面图层 A", "type": "vector_layer", "required": True},
            {"key": "layer_b", "label": "输入面图层 B", "type": "vector_layer", "required": True},
            {
                "key": "overlay_mode",
                "label": "拓扑运算模式 (Overlay Operation)",
                "type": "select",
                "default": "union",
                "options": [
                    {"value": "union", "label": "全集联合 (Union)"},
                    {"value": "symmetric_difference", "label": "对称差集 — 仅保留非重叠区 (SymDiff)"},
                    {"value": "identity", "label": "标识叠加 — 保留 A 范围并切分 (Identity)"},
                ],
            },
            {"key": "drop_slivers_m2", "label": "过滤碎斑面积阈值 (m²)", "type": "number", "group": "拓扑清洗", "advanced": True, "default": 1.0, "min": 0, "step": 10},
            {"key": "explode_multipart", "label": "拆分为单部件要素", "type": "boolean", "group": "拓扑清洗", "advanced": True, "default": False},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Union_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 空间联合 / 对称差集 / 标识叠加 (Union / SymDiff / Identity)
# =============================================================================
import geopandas as gpd
from shapely import make_valid

a = studio.get_layer(PARAMS["layer_a"]).copy()
b = studio.get_layer(PARAMS["layer_b"]).copy()
if a.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if b.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

work_crs = a.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
ap, bp = a.to_crs(work_crs), b.to_crs(work_crs)
if PARAMS.get("make_valid", True):
    ap["geometry"] = ap.geometry.apply(lambda g: make_valid(g) if g is not None else None)
    bp["geometry"] = bp.geometry.apply(lambda g: make_valid(g) if g is not None else None)

how = str(PARAMS.get("overlay_mode") or "union")
res = gpd.overlay(ap, bp, how=how, keep_geom_type=False)
if PARAMS.get("explode_multipart", False) and len(res):
    res = res.explode(index_parts=False).reset_index(drop=True)
sliver = float(PARAMS.get("drop_slivers_m2") or 0)
if sliver > 0 and len(res):
    res = res[res.geometry.area >= sliver].copy()
res["area_km2"] = (res.geometry.area / 1e6).round(5)

out_name = PARAMS.get("output_name") or f"{how.title()}_Result"
studio.add_layer(res, name=out_name, color="#8B5CF6", opacity=0.42)
print(f"[{how.upper()} 完成] 输出要素={len(res)} | 总面积={res['area_km2'].sum():.4f} km²")
''',
    },

    # 5. Erase / Difference
    {
        "id": "vec_erase",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "空间擦除 / 差集 (Erase)",
        "nameEn": "Spatial Erase / Difference",
        "desc": "从输入图层中精确挖除与擦除图层重叠的区域（如剔除水体/保护区/禁建区），支持擦除前缓冲扩展与碎斑清洗。",
        "paramsSchema": [
            {"key": "layer", "label": "输入图层 (Input Features)", "type": "vector_layer", "required": True},
            {"key": "erase_layer", "label": "擦除范围图层 (Erase Features)", "type": "vector_layer", "required": True},
            {"key": "erase_buffer_m", "label": "擦除区外扩安全距离 (米，0=不外扩)", "type": "number", "default": 0, "min": 0, "step": 50},
            {"key": "drop_slivers_m2", "label": "过滤碎斑面积阈值 (m²)", "type": "number", "group": "拓扑清洗", "advanced": True, "default": 1.0, "min": 0, "step": 10},
            {"key": "explode_multipart", "label": "拆分为单部件要素", "type": "boolean", "group": "拓扑清洗", "advanced": True, "default": False},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Erase_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 空间擦除 / 拓扑差集 (Erase / Difference)
# =============================================================================
import geopandas as gpd
from shapely import make_valid

a = studio.get_layer(PARAMS["layer"]).copy()
b = studio.get_layer(PARAMS["erase_layer"]).copy()
if a.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if b.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

work_crs = a.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
ap, bp = a.to_crs(work_crs), b.to_crs(work_crs)
if PARAMS.get("make_valid", True):
    ap["geometry"] = ap.geometry.apply(lambda g: make_valid(g) if g is not None else None)
    bp["geometry"] = bp.geometry.apply(lambda g: make_valid(g) if g is not None else None)

ebuf = float(PARAMS.get("erase_buffer_m") or 0)
if ebuf > 0:
    bp["geometry"] = bp.geometry.buffer(ebuf)

res = gpd.overlay(ap, bp, how="difference", keep_geom_type=False)
if PARAMS.get("explode_multipart", False) and len(res):
    res = res.explode(index_parts=False).reset_index(drop=True)
sliver = float(PARAMS.get("drop_slivers_m2") or 0)
if sliver > 0 and len(res):
    res = res[res.geometry.area >= sliver].copy()
res["remain_area_km2"] = (res.geometry.area / 1e6).round(5)

out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Erase"
studio.add_layer(res, name=out_name, color="#EC4899", opacity=0.45)
print(f"[Erase 完成] 剩余要素={len(res)} | 剩余总面积={res['remain_area_km2'].sum():.4f} km²")
''',
    },

    # 6. Dissolve (ArcGIS Pro Pairwise Dissolve)
    {
        "id": "vec_dissolve",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "按属性融合 (Dissolve)",
        "nameEn": "Attribute Dissolve & Aggregate",
        "desc": "对标 ArcGIS Pro 融合工具：按指定属性字段合并几何，同时对所选数值字段执行均值/求和/中位数/标准差/计数统计，支持单部件拆分。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "by_field", "label": "融合分组字段 (Dissolve Field，留空=全部融合)", "type": "field", "sourceParam": "layer"},
            {"key": "stat_fields", "label": "聚合统计数值字段 (Statistics Fields)", "type": "fields_multi", "sourceParam": "layer"},
            {
                "key": "aggfunc",
                "label": "聚合统计方法 (Statistic Type)",
                "type": "select",
                "default": "mean",
                "options": [
                    {"value": "mean", "label": "均值 (MEAN)"},
                    {"value": "sum", "label": "求和 (SUM)"},
                    {"value": "median", "label": "中位数 (MEDIAN)"},
                    {"value": "min", "label": "最小值 (MIN)"},
                    {"value": "max", "label": "最大值 (MAX)"},
                    {"value": "std", "label": "标准差 (STD)"},
                    {"value": "first", "label": "首值 (FIRST)"},
                ],
            },
            {"key": "create_multipart", "label": "允许生成多部件要素 (Create Multipart)", "type": "boolean", "group": "几何与面积", "advanced": True, "default": True},
            {"key": "calc_area", "label": "自动核算融合后面积 (km²) 与要素计数", "type": "boolean", "group": "几何与面积", "advanced": True, "default": True},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Dissolved_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 按属性融合与多字段统计聚合 (Pairwise Dissolve)
# =============================================================================
import geopandas as gpd
import pandas as pd
from shapely import make_valid

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
work = gdf.to_crs(work_crs)
if PARAMS.get("make_valid", True):
    work["geometry"] = work.geometry.apply(lambda g: make_valid(g) if g is not None else None)

by_field = str(PARAMS.get("by_field") or "").strip()
aggfunc = str(PARAMS.get("aggfunc") or "mean")
stat_fields = [c for c in (PARAMS.get("stat_fields") or []) if c in work.columns and c != by_field]
work["_feat_cnt"] = 1

if by_field and by_field in work.columns:
    agg_dict = {"_feat_cnt": "sum"}
    for sf in stat_fields:
        work[sf] = pd.to_numeric(work[sf], errors="coerce")
        agg_dict[sf] = aggfunc
    res = work[[by_field, "geometry"] + list(agg_dict.keys())].dissolve(by=by_field, aggfunc=agg_dict, as_index=False)
    res = res.rename(columns={"_feat_cnt": "merged_count"})
else:
    attrs = {"merged_count": [len(work)]}
    for sf in stat_fields:
        s = pd.to_numeric(work[sf], errors="coerce").dropna()
        attrs[f"{sf}_{aggfunc}"] = [round(float(getattr(s, aggfunc)()), 4) if len(s) and hasattr(s, aggfunc) else None]
    res = gpd.GeoDataFrame(attrs, geometry=[work.geometry.union_all()], crs=work.crs)

if not PARAMS.get("create_multipart", True):
    res = res.explode(index_parts=False).reset_index(drop=True)
if PARAMS.get("calc_area", True):
    res["area_km2"] = (res.geometry.area / 1e6).round(5)

out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Dissolve"
studio.add_layer(res, name=out_name, color="#06B6D4", opacity=0.48)
print(f"[Dissolve 完成] {len(gdf)} 要素 -> {len(res)} 融合单元 | 统计方式={aggfunc}")
''',
    },

    # 7. Create Fishnet / Hex Grid (ArcGIS Pro Generate Tessellation + Zonal Extract)
    {
        "id": "vec_fishnet",
        "category": "vector",
        "subcategory": "格网与抽样建模",
        "name": "规则渔网 / 六边形蜂窝格网 (Tessellation)",
        "nameEn": "Fishnet / Hexagonal Grid & Zonal Extract",
        "desc": "对标 ArcGIS Pro Generate Tessellation：按精确米制像元构建正方形/六边形/三角形格网，支持边界裁剪、偏移原点、并同步提取栅格/点密度属性。",
        "paramsSchema": [
            {"key": "boundary_layer", "label": "研究区参考图层 (Extent / Mask)", "type": "layer", "required": True},
            {
                "key": "grid_shape",
                "label": "格网形状 (Tessellation Shape)",
                "type": "select",
                "default": "square",
                "options": [
                    {"value": "square", "label": "正方形规则渔网 (Square Fishnet)"},
                    {"value": "hex", "label": "正六边形蜂窝格网 (Hexagon)"},
                    {"value": "diamond", "label": "菱形交错格网 (Diamond)"},
                ],
            },
            {"key": "cell_size_m", "label": "网格边长 / 直径 (米)", "type": "number", "default": 1000, "min": 50, "max": 50000, "step": 100},
            {"key": "clip_to_boundary", "label": "仅保留与研究区相交的网格 (Clip to Study Area)", "type": "boolean", "default": True},
            {"key": "extract_raster", "label": "可选：同步分区提取栅格均值 (Zonal Raster)", "type": "raster_layer"},
            {"key": "expand_m", "label": "外扩研究区边界距离 (米)", "type": "number", "group": "格网参数与环境", "advanced": True, "default": 0, "min": 0, "step": 100},
            {"key": "include_centroids", "label": "写入格网中心经纬度 (lon/lat) 与行列号", "type": "boolean", "group": "格网参数与环境", "advanced": True, "default": True},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出格网图层名称", "type": "text", "default": "Study_Fishnet_Grid"},
        ],
        "defaultCode": '''# =============================================================================
# 科研级空间格网生成 (Square / Hexagon / Diamond) + 同步栅格分区提取
# =============================================================================
import math
import numpy as np
import geopandas as gpd
from shapely.geometry import Polygon, box

ref = studio.get_layer(PARAMS["boundary_layer"]).copy()
if ref.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = ref.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
ref_utm = ref.to_crs(work_crs)

expand = float(PARAMS.get("expand_m") or 0)
minx, miny, maxx, maxy = ref_utm.total_bounds
minx -= expand; miny -= expand; maxx += expand; maxy += expand
step = max(20.0, float(PARAMS.get("cell_size_m") or 1000.0))
shape = str(PARAMS.get("grid_shape") or "square")

geoms, rows, cols = [], [], []
if shape == "hex":
    r = step / math.sqrt(3.0)
    dx = 1.5 * r
    dy = math.sqrt(3.0) * r
    ci = 0
    x = minx
    while x <= maxx + r:
        ri = 0
        y = miny + (dy / 2.0 if ci % 2 == 1 else 0.0)
        while y <= maxy + r:
            pts = [(x + r * math.cos(math.radians(60 * k)), y + r * math.sin(math.radians(60 * k))) for k in range(6)]
            geoms.append(Polygon(pts))
            rows.append(ri); cols.append(ci)
            y += dy; ri += 1
        x += dx; ci += 1
elif shape == "diamond":
    half = step / 2.0
    ci = 0
    x = minx
    while x <= maxx + step:
        ri = 0
        y = miny + (half if ci % 2 == 1 else 0.0)
        while y <= maxy + step:
            geoms.append(Polygon([(x, y + half), (x + half, y), (x, y - half), (x - half, y)]))
            rows.append(ri); cols.append(ci)
            y += step; ri += 1
        x += half; ci += 1
else:
    xs = np.arange(minx, maxx, step)
    ys = np.arange(miny, maxy, step)
    for ci, x in enumerate(xs):
        for ri, y in enumerate(ys):
            geoms.append(box(x, y, x + step, y + step))
            rows.append(ri); cols.append(ci)

grid = gpd.GeoDataFrame(
    {"cell_id": [f"C_{r}_{c}" for r, c in zip(rows, cols)], "row_idx": rows, "col_idx": cols},
    geometry=geoms,
    crs=work_crs,
)
if PARAMS.get("clip_to_boundary", True):
    union_mask = ref_utm.geometry.union_all()
    grid = grid[grid.geometry.intersects(union_mask)].reset_index(drop=True)

grid["area_km2"] = (grid.geometry.area / 1e6).round(5)
result_grid = grid.copy()
if PARAMS.get("include_centroids", True):
    cent = grid.geometry.centroid.to_crs("EPSG:4326")
    result_grid["lon"] = cent.x.round(6)
    result_grid["lat"] = cent.y.round(6)

# 可选：同步从栅格提取像元均值
rst_name = str(PARAMS.get("extract_raster") or "").strip()
if rst_name:
    arr, bnds, _meta = studio.get_raster_array(rst_name, band=1)
    h, w = arr.shape
    from rasterio.features import geometry_mask, geometry_window
    from rasterio.windows import transform as window_transform
    from rasterio.errors import WindowError
    from types import SimpleNamespace
    raster = SimpleNamespace(height=h,width=w,transform=bnds.transform)
    means = []
    for geom in grid.to_crs(bnds.crs).geometry:
        try:
            win=geometry_window(raster,[geom])
        except WindowError:
            means.append(np.nan)
            continue
        sub=arr[win.toslices()]
        inside=geometry_mask([geom],out_shape=sub.shape,transform=window_transform(win,bnds.transform),invert=True)
        sub=sub[inside & np.isfinite(sub)]
        means.append(round(float(np.mean(sub)), 4) if sub.size else np.nan)
    result_grid[f"{rst_name}_mean"] = means

out_name = PARAMS.get("output_name") or f"Fishnet_{shape}_{int(step)}m"
color_col = f"{rst_name}_mean" if rst_name else None
studio.add_layer(result_grid, name=out_name, color="#38BDF8", color_by=color_col, cmap="Viridis", opacity=0.45)
print(f"[Fishnet 完成] 形状={shape} | 步长={step}m | 生成格网={len(result_grid)} 个 | 投影={work_crs}")
''',
    },

    # 8. Spatial Join (ArcGIS Pro Spatial Join)
    {
        "id": "vec_spatial_join",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "空间连接 (Spatial Join)",
        "nameEn": "Spatial Join & Field Aggregation",
        "desc": "对标 ArcGIS Pro Spatial Join：支持 6 种空间关系谓词与最近邻连接、一对一字段聚合汇总 (Sum/Mean/Median/Count) 或一对多展开。",
        "paramsSchema": [
            {"key": "target_layer", "label": "目标图层 (Target Features)", "type": "vector_layer", "required": True},
            {"key": "join_layer", "label": "连接来源图层 (Join Features)", "type": "vector_layer", "required": True},
            {
                "key": "predicate",
                "label": "空间匹配选项 (Match Option)",
                "type": "select",
                "default": "intersects",
                "options": [
                    {"value": "intersects", "label": "相交 (INTERSECTS)"},
                    {"value": "contains", "label": "完全包含 (CONTAINS)"},
                    {"value": "within", "label": "位于内部 (WITHIN)"},
                    {"value": "touches", "label": "边界接触 (TOUCHES)"},
                    {"value": "crosses", "label": "穿越 (CROSSES)"},
                    {"value": "nearest", "label": "最近邻匹配 (CLOSEST / NEAREST)"},
                ],
            },
            {
                "key": "join_operation",
                "label": "连接基数 (Join Operation)",
                "type": "select",
                "default": "one_to_one",
                "options": [
                    {"value": "one_to_one", "label": "一对一并聚合统计 (JOIN_ONE_TO_ONE)"},
                    {"value": "one_to_many", "label": "一对多保留全部匹配 (JOIN_ONE_TO_MANY)"},
                ],
            },
            {
                "key": "how",
                "label": "保留未匹配目标 (Keep All Target)",
                "type": "select",
                "default": "left",
                "options": [
                    {"value": "left", "label": "保留全部目标要素 (LEFT)"},
                    {"value": "inner", "label": "仅保留成功匹配要素 (INNER)"},
                ],
            },
            {"key": "agg_field", "label": "一对一聚合数值字段 (可选)", "type": "field", "sourceParam": "join_layer"},
            {
                "key": "agg_func",
                "label": "聚合规则 (Merge Rule)",
                "type": "select",
                "group": "聚合与搜索半径",
                "advanced": True,
                "default": "mean",
                "options": [
                    {"value": "mean", "label": "均值 (Mean)"},
                    {"value": "sum", "label": "求和 (Sum)"},
                    {"value": "median", "label": "中位数 (Median)"},
                    {"value": "max", "label": "最大值 (Max)"},
                    {"value": "min", "label": "最小值 (Min)"},
                ],
            },
            {"key": "max_distance_m", "label": "最近邻最大搜索半径 (米，0=不限)", "type": "number", "group": "聚合与搜索半径", "advanced": True, "default": 0, "min": 0, "step": 100},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "SpatialJoin_Result"},
        ],
        "defaultCode": '''# =============================================================================
# 空间连接 (Spatial Join) — 支持空间谓词 / 最近邻 / 一对一聚合计数与统计
# =============================================================================
import geopandas as gpd
import pandas as pd

tgt = studio.get_layer(PARAMS["target_layer"]).copy().reset_index(drop=True)
jn = studio.get_layer(PARAMS["join_layer"]).copy().reset_index(drop=True)
if tgt.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if jn.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

work_crs = tgt.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
tgt_p, jn_p = tgt.to_crs(work_crs), jn.to_crs(work_crs)
tgt_p["_tgt_idx"] = tgt_p.index

pred = str(PARAMS.get("predicate") or "intersects")
how = str(PARAMS.get("how") or "left")
max_d = float(PARAMS.get("max_distance_m") or 0)

if pred == "nearest":
    joined = gpd.sjoin_nearest(
        tgt_p, jn_p, how=how,
        max_distance=(max_d if max_d > 0 else None),
        distance_col="join_dist_m",
    )
else:
    joined = gpd.sjoin(tgt_p, jn_p, how=how, predicate=pred)

if PARAMS.get("join_operation") == "one_to_one":
    counts = joined.groupby("_tgt_idx")["index_right"].apply(lambda s: int(s.notna().sum()))
    out = tgt_p.copy()
    out["Join_Count"] = out["_tgt_idx"].map(counts).fillna(0).astype(int)
    agg_f = str(PARAMS.get("agg_field") or "").strip()
    agg_fn = str(PARAMS.get("agg_func") or "mean")
    cand = agg_f if agg_f in joined.columns else (f"{agg_f}_right" if f"{agg_f}_right" in joined.columns else "")
    if cand:
        vals = pd.to_numeric(joined[cand], errors="coerce")
        grouped = vals.groupby(joined["_tgt_idx"]).agg(agg_fn)
        out[f"{agg_f}_{agg_fn}"] = out["_tgt_idx"].map(grouped).round(4)
    if "join_dist_m" in joined.columns:
        out["join_dist_m"] = out["_tgt_idx"].map(joined.groupby("_tgt_idx")["join_dist_m"].min()).round(2)
    if how == "inner":
        out = out[out["Join_Count"] > 0].copy()
    out = out.drop(columns=["_tgt_idx"])
else:
    out = joined.drop(columns=["_tgt_idx", "index_right"], errors="ignore").reset_index(drop=True)

out_name = PARAMS.get("output_name") or "SpatialJoin_Result"
color_col = "Join_Count" if "Join_Count" in out.columns else None
studio.add_layer(out.to_crs(tgt.crs), name=out_name, color="#F59E0B", color_by=color_col, cmap="YlOrRd", opacity=0.72)
print(f"[Spatial Join 完成] 谓词={pred} | 基数={PARAMS.get('join_operation')} | 输出要素={len(out)}")
''',
    },

    # 9. Feature to Point / Centroids
    {
        "id": "vec_centroids",
        "category": "vector",
        "subcategory": "几何构造与量算",
        "name": "要素转质心 / 内部点 (Feature to Point)",
        "nameEn": "Centroids & Representative Points",
        "desc": "对标 ArcGIS Pro Feature to Point：支持几何质心、强制内部代表点 (Inside) 与外包络中心，同时自动计算米制面积、周长与中心经纬度。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {
                "key": "point_location",
                "label": "点生成方式 (Point Location)",
                "type": "select",
                "default": "centroid",
                "options": [
                    {"value": "centroid", "label": "几何质心 (Centroid)"},
                    {"value": "inside", "label": "强制多边形内部点 (Representative / Inside)"},
                    {"value": "bbox_center", "label": "外包矩形中心 (Envelope Center)"},
                ],
            },
            {"key": "append_coords", "label": "写入经纬度 (lon / lat) 与投影坐标 (x_m / y_m)", "type": "boolean", "default": True},
            {"key": "append_geom_metrics", "label": "保留原要素面积 (km²) 与紧凑度指数", "type": "boolean", "group": "几何量算属性", "advanced": True, "default": True},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出点图层名称", "type": "text", "default": "Feature_Centroids"},
        ],
        "defaultCode": '''# =============================================================================
# 要素转质心 / 内部代表点 (Feature to Point)
# =============================================================================
import math
import numpy as np
import geopandas as gpd

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
work = gdf.to_crs(work_crs)

if PARAMS.get("append_geom_metrics", True):
    area = work.geometry.area
    perim = work.geometry.length
    work["orig_area_km2"] = (area / 1e6).round(5)
    work["orig_perim_km"] = (perim / 1e3).round(4)
    # Polsby-Popper 紧凑度指数 4πA/P²
    work["compactness"] = np.where(perim > 0, (4.0 * math.pi * area / (perim ** 2)).round(4), 0.0)

mode = str(PARAMS.get("point_location") or "centroid")
if mode == "inside":
    work["geometry"] = work.geometry.representative_point()
elif mode == "bbox_center":
    work["geometry"] = work.geometry.envelope.centroid
else:
    work["geometry"] = work.geometry.centroid

res = work.to_crs("EPSG:4326")
if PARAMS.get("append_coords", True):
    res["x_m"] = work.geometry.x.round(2).to_numpy()
    res["y_m"] = work.geometry.y.round(2).to_numpy()
    res["lon"] = res.geometry.x.round(6)
    res["lat"] = res.geometry.y.round(6)

out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Points"
studio.add_layer(res.to_crs(gdf.crs), name=out_name, color="#EC4899", opacity=0.92)
print(f"[Feature to Point 完成] 模式={mode} | 输出点数={len(res)}")
''',
    },

    # 10. Nearest Neighbor / Near Analysis
    {
        "id": "vec_nearest",
        "category": "vector",
        "subcategory": "邻域与叠加分析",
        "name": "最近邻距离与平均最近邻检验 (Near & ANN)",
        "nameEn": "Near Distance & Average Nearest Neighbor",
        "desc": "对标 ArcGIS Pro Near + Average Nearest Neighbor：计算各要素到目标设施的最近米制距离、方位角与目标 ID，并可输出最近邻距离分布科研图。",
        "paramsSchema": [
            {"key": "source_layer", "label": "起始要素图层 (Input Features)", "type": "vector_layer", "required": True},
            {"key": "near_layer", "label": "邻近目标图层 (Near Features)", "type": "vector_layer", "required": True},
            {"key": "search_radius_m", "label": "最大搜索半径 (米，0=不限)", "type": "number", "default": 0, "min": 0, "step": 200},
            {"key": "calc_azimuth", "label": "计算方位角 (0–360° Bearing)", "type": "boolean", "default": True},
            {"key": "draw_spider_lines", "label": "生成最近邻连线图层 (Spider Lines)", "type": "boolean", "group": "输出与可视化", "advanced": True, "default": False},
            *VECTOR_ENV_PARAMS,
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出图层名称", "type": "text", "default": "Nearest_Distance_Result"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 最近邻距离与空间可达性分析 (Near Analysis + Distance Distribution)
# =============================================================================
import math
import numpy as np
import geopandas as gpd
from shapely.geometry import LineString
from scipy.spatial import cKDTree

src = studio.get_layer(PARAMS["source_layer"]).copy().reset_index(drop=True)
tgt = studio.get_layer(PARAMS["near_layer"]).copy().reset_index(drop=True)
if src.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
if tgt.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")

work_crs = src.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
sp, tp = src.to_crs(work_crs), tgt.to_crs(work_crs)
sc, tc = sp.geometry.centroid, tp.geometry.centroid
s_xy = np.column_stack([sc.x.to_numpy(), sc.y.to_numpy()])
t_xy = np.column_stack([tc.x.to_numpy(), tc.y.to_numpy()])

tree = cKDTree(t_xy)
same_layer = PARAMS["source_layer"] == PARAMS["near_layer"] and len(sp) > 1
if same_layer:
    dists, idxs = tree.query(s_xy, k=2)
    dists, idxs = dists[:, 1], idxs[:, 1]
else:
    dists, idxs = tree.query(s_xy, k=1)

max_r = float(PARAMS.get("search_radius_m") or 0)
valid_mask = (dists <= max_r) if max_r > 0 else np.ones(len(dists), dtype=bool)

sp["near_fid"] = np.where(valid_mask, idxs, -1)
sp["near_dist_m"] = np.where(valid_mask, np.round(dists, 2), np.nan)
sp["near_dist_km"] = np.where(valid_mask, np.round(dists / 1000.0, 4), np.nan)
if PARAMS.get("calc_azimuth", True):
    dx = t_xy[idxs, 0] - s_xy[:, 0]
    dy = t_xy[idxs, 1] - s_xy[:, 1]
    az = (np.degrees(np.arctan2(dx, dy)) + 360.0) % 360.0
    sp["near_azimuth"] = np.where(valid_mask, np.round(az, 1), np.nan)

out_name = PARAMS.get("output_name") or f"{PARAMS['source_layer']}_Near"
studio.add_layer(sp.to_crs(src.crs), name=out_name, color_by="near_dist_m", cmap="YlOrRd", opacity=0.78)

if PARAMS.get("draw_spider_lines", False):
    lines = [LineString([s_xy[i], t_xy[idxs[i]]]) for i in range(len(sp)) if valid_mask[i]]
    if lines:
        lgdf = gpd.GeoDataFrame({"dist_m": np.round(dists[valid_mask], 2)}, geometry=lines, crs=work_crs)
        studio.add_layer(lgdf.to_crs(src.crs), name=f"{out_name}_Lines", color="#38BDF8", opacity=0.65, stroke_width=1.2)

v = dists[valid_mask]
dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.2, 3.8))
ax.hist(v, bins=min(25, max(8, len(v) // 3)), color="#4C72B0", edgecolor="#FFFFFF", alpha=0.85)
ax.axvline(float(np.mean(v)), color="#C44E52", linestyle="--", lw=1.4, label=f"Mean = {np.mean(v):.1f} m")
ax.axvline(float(np.median(v)), color="#55A868", linestyle=":", lw=1.4, label=f"Median = {np.median(v):.1f} m")
ax.set_xlabel("Nearest Distance (m)" if lang == "en" else "最近邻距离 (m)")
ax.set_ylabel("Count" if lang == "en" else "要素频数")
ax.set_title("Nearest Neighbor Distance Distribution" if lang == "en" else "最近邻距离分布直方图", fontsize=11, fontweight="bold")
ax.grid(True, linestyle="--"); ax.legend(frameon=True, facecolor="#FFFFFF", edgecolor="#CBD5E1")
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"最近邻距离分析 · {PARAMS['source_layer']} → {PARAMS['near_layer']}",
    "metrics": [
        {"label": "平均最近距离", "value": f"{np.mean(v):.1f} m", "tone": "accent"},
        {"label": "中位数距离", "value": f"{np.median(v):.1f} m", "tone": "good"},
        {"label": "标准差", "value": f"{np.std(v):.1f} m"},
        {"label": "有效匹配数", "value": f"{int(valid_mask.sum())} / {len(sp)}"},
    ],
    "figures": [{"title": "最近邻距离分布图", "dataUrl": fig_url}],
    "table": {"columns": ["near_fid", "near_dist_m", "near_dist_km"], "rows": sp[["near_fid", "near_dist_m", "near_dist_km"]].head(100).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [{"field": "near_dist_m", "label": "最近邻距离(m)", "ramp": "YlOrRd"}],
})
print(f"[Near 完成] 平均距离={np.mean(v):.2f}m | 中位数={np.median(v):.2f}m | 最大={np.max(v):.2f}m")
''',
    },

    # 11. Voronoi / Thiessen Polygons
    {
        "id": "vec_voronoi",
        "category": "vector",
        "subcategory": "几何构造与量算",
        "name": "泰森多边形 / 服务区划分 (Thiessen / Voronoi)",
        "nameEn": "Thiessen / Voronoi Polygons",
        "desc": "对标 ArcGIS Pro Create Thiessen Polygons：基于空间点构造泰森多边形，支持自定义裁剪边界图层、外扩缓冲比例及原属性完整继承。",
        "paramsSchema": [
            {"key": "layer", "label": "输入点图层 (Input Points)", "type": "vector_layer", "required": True},
            {"key": "clip_layer", "label": "可选：裁剪边界图层 (Clip Extent)", "type": "vector_layer"},
            {"key": "buffer_pct", "label": "无边界时外扩比例 (%)", "type": "number", "default": 15, "min": 0, "max": 100, "step": 5},
            {"key": "inherit_attributes", "label": "继承原采样点全部属性字段", "type": "boolean", "default": True},
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出泰森多边形名称", "type": "text", "default": "Voronoi_ServiceAreas"},
        ],
        "defaultCode": '''# =============================================================================
# 泰森多边形 / 势力范围划分 (Create Thiessen / Voronoi Polygons)
# =============================================================================
import geopandas as gpd
from shapely.ops import voronoi_diagram
from shapely.geometry import MultiPoint, box

gdf = studio.get_layer(PARAMS["layer"]).copy().reset_index(drop=True)
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
pts = gdf.to_crs(work_crs)
pts["geometry"] = pts.geometry.centroid

clip_name = str(PARAMS.get("clip_layer") or "").strip()
if clip_name:
    env_poly = studio.get_layer(clip_name).to_crs(work_crs).geometry.union_all()
else:
    minx, miny, maxx, maxy = pts.total_bounds
    pct = float(PARAMS.get("buffer_pct") or 15) / 100.0
    dx, dy = max(100.0, (maxx - minx) * pct), max(100.0, (maxy - miny) * pct)
    env_poly = box(minx - dx, miny - dy, maxx + dx, maxy + dy)

mp = MultiPoint(list(pts.geometry))
diagram = voronoi_diagram(mp, envelope=env_poly.envelope.buffer(max(env_poly.bounds[2] - env_poly.bounds[0], 100.0)))
polys = [g.intersection(env_poly) for g in diagram.geoms if not g.intersection(env_poly).is_empty]
vdf = gpd.GeoDataFrame({"voronoi_id": range(len(polys))}, geometry=polys, crs=work_crs)

if PARAMS.get("inherit_attributes", True):
    vdf = gpd.sjoin(vdf, pts, how="left", predicate="contains").drop(columns=["index_right"], errors="ignore")
    vdf = vdf.drop_duplicates(subset=["voronoi_id"]).reset_index(drop=True)

vdf["service_area_km2"] = (vdf.geometry.area / 1e6).round(5)
out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_Voronoi"
studio.add_layer(vdf.to_crs(gdf.crs), name=out_name, color_by="service_area_km2", cmap="Viridis", opacity=0.48)
print(f"[Voronoi 完成] 生成 {len(vdf)} 个泰森服务区 | 总面积={vdf['service_area_km2'].sum():.4f} km²")
''',
    },

    # 12. Kernel Density Estimation (ArcGIS Pro Kernel Density)
    {
        "id": "vec_kde",
        "category": "vector",
        "subcategory": "空间密度与插值",
        "name": "核密度估计 (Kernel Density Estimation)",
        "nameEn": "Kernel Density (KDE Raster)",
        "desc": "对标 ArcGIS Pro Kernel Density：支持加权人口字段、Silverman/Scott/自定义米制带宽、高斯/四次方核、输出像元分辨率及单位换算 (每 km²)。",
        "paramsSchema": [
            {"key": "layer", "label": "输入点图层 (Input Point Features)", "type": "vector_layer", "required": True},
            {"key": "weight_field", "label": "可选：权重字段 (Population Field)", "type": "field", "sourceParam": "layer"},
            {
                "key": "bw_method",
                "label": "搜索带宽策略 (Bandwidth Method)",
                "type": "select",
                "default": "silverman",
                "options": [
                    {"value": "silverman", "label": "Silverman 经验规则 (ArcGIS 默认)"},
                    {"value": "scott", "label": "Scott 最优带宽"},
                    {"value": "custom_m", "label": "自定义搜索半径 (米)"},
                ],
            },
            {"key": "bandwidth_m", "label": "自定义带宽半径 (米，Custom 时生效)", "type": "number", "default": 1500, "min": 50, "step": 100},
            {"key": "grid_size", "label": "输出栅格网格尺寸 (px)", "type": "number", "default": 180, "min": 60, "max": 512, "step": 20},
            {
                "key": "cmap",
                "label": "伪彩色带 (Color Ramp)",
                "type": "select",
                "group": "渲染与环境",
                "advanced": True,
                "default": "inferno",
                "options": ["inferno", "magma", "plasma", "YlOrRd", "viridis", "turbo"],
            },
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出核密度栅格名称", "type": "text", "default": "KDE_Density_km2"},
        ],
        "defaultCode": '''# =============================================================================
# 空间核密度估计 (Kernel Density Estimation — 每平方千米密度表面)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from scipy.stats import gaussian_kde

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
utm = gdf.to_crs(work_crs)
pts = utm.geometry.centroid
xy = np.vstack([pts.x.to_numpy(), pts.y.to_numpy()])

wf = str(PARAMS.get("weight_field") or "").strip()
weights = pd.to_numeric(utm[wf], errors="coerce").fillna(1.0).clip(lower=0).to_numpy(dtype=float) if (wf and wf in utm.columns) else np.ones(len(utm))
total_w = float(np.sum(weights))

bw_mode = str(PARAMS.get("bw_method") or "silverman")
if bw_mode == "custom_m":
    bw_m = float(PARAMS.get("bandwidth_m") or 1500.0)
    std_ref = max(1.0, float(np.sqrt(np.mean(np.var(xy, axis=1)))))
    bw_arg = max(0.05, bw_m / std_ref)
else:
    bw_arg = bw_mode

kde = gaussian_kde(xy, weights=weights, bw_method=bw_arg)
n_grid = int(PARAMS.get("grid_size") or 180)
minx, miny, maxx, maxy = utm.total_bounds
pad_x, pad_y = (maxx - minx) * 0.08, (maxy - miny) * 0.08
gx = np.linspace(minx - pad_x, maxx + pad_x, n_grid)
gy = np.linspace(maxy + pad_y, miny - pad_y, n_grid)
xx, yy = np.meshgrid(gx, gy)
# 概率密度 (1/m²) × 总权重 × 1e6 -> 每 km² 核密度值
z_km2 = kde(np.vstack([xx.ravel(), yy.ravel()])).reshape(xx.shape) * total_w * 1e6

# gx/gy are pixel centres in the working projection, not outer edges.
hx,hy=abs(gx[1]-gx[0])/2,abs(gy[1]-gy[0])/2
native_extent=[gx[0]-hx,gy[-1]-hy,gx[-1]+hx,gy[0]+hy]
out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_KDE"
studio.add_raster(z_km2, bounds=native_extent, crs=work_crs, name=out_name, cmap=str(PARAMS.get("cmap") or "inferno"), opacity=0.78)
print(f"[KDE 完成] 带宽策略={bw_mode} | 网格={n_grid}×{n_grid} | 峰值密度={np.max(z_km2):.2f} /km²")
''',
    },

    # 13. IDW Spatial Interpolation (ArcGIS Pro IDW + LOOCV Validation)
    {
        "id": "vec_idw",
        "category": "vector",
        "subcategory": "空间密度与插值",
        "name": "IDW 反距离权重空间插值 (+ 交叉验证)",
        "nameEn": "IDW Interpolation with LOOCV",
        "desc": "对标 ArcGIS Pro IDW 插值：支持幂次 (Power)、K 邻域点数、最大搜索半径、栅格分辨率，并自动执行留一法交叉验证 (LOOCV RMSE/MAE/R²) 输出学术验证图。",
        "paramsSchema": [
            {"key": "layer", "label": "输入采样点图层 (Input Points)", "type": "vector_layer", "required": True},
            {"key": "field", "label": "插值目标字段 (Z Value Field)", "type": "field", "sourceParam": "layer", "required": True},
            {"key": "power", "label": "距离衰减幂次 (Power p)", "type": "number", "default": 2.0, "min": 0.5, "max": 6.0, "step": 0.5},
            {"key": "k_neighbors", "label": "搜索邻域点数 (Search Neighbors)", "type": "number", "default": 12, "min": 3, "max": 50, "step": 1},
            {"key": "grid_size", "label": "输出插值栅格分辨率 (px)", "type": "number", "default": 160, "min": 50, "max": 400, "step": 20},
            {"key": "max_radius_m", "label": "最大搜索半径 (米，0=不限)", "type": "number", "group": "插值控制与渲染", "advanced": True, "default": 0, "min": 0, "step": 200},
            {
                "key": "cmap",
                "label": "色带 (Color Ramp)",
                "type": "select",
                "group": "插值控制与渲染",
                "advanced": True,
                "default": "RdYlBu_r",
                "options": ["RdYlBu_r", "RdYlGn", "viridis", "YlOrRd", "coolwarm", "terrain"],
            },
            *VECTOR_ENV_PARAMS,
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出插值栅格名称", "type": "text", "default": "IDW_Surface"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# IDW 反距离权重空间插值 + 留一法交叉验证 (LOOCV)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from scipy.spatial import cKDTree
from shapely.geometry import box as sbox

gdf = studio.get_layer(PARAMS["layer"]).copy()
f = PARAMS["field"]
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
gdf["_z"] = pd.to_numeric(gdf[f], errors="coerce")
gdf = gdf[gdf["_z"].notna()].copy()
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
utm = gdf.to_crs(work_crs)
pts = utm.geometry.centroid
xy = np.column_stack([pts.x.to_numpy(), pts.y.to_numpy()])
z = utm["_z"].to_numpy(dtype=float)

p = float(PARAMS.get("power") or 2.0)
k = max(2, min(int(PARAMS.get("k_neighbors") or 12), len(z)))
max_r = float(PARAMS.get("max_radius_m") or 0)
tree = cKDTree(xy)

# 1. 栅格表面插值
n_grid = int(PARAMS.get("grid_size") or 160)
minx, miny, maxx, maxy = utm.total_bounds
gx = np.linspace(minx, maxx, n_grid)
gy = np.linspace(maxy, miny, n_grid)
xx, yy = np.meshgrid(gx, gy)
q_pts = np.column_stack([xx.ravel(), yy.ravel()])
dists, idxs = tree.query(q_pts, k=k, distance_upper_bound=(max_r if max_r > 0 else np.inf))
if k == 1:
    dists, idxs = dists[:, None], idxs[:, None]
valid = np.isfinite(dists) & (idxs < len(z))
w = np.where(valid, 1.0 / np.maximum(dists, 1e-6) ** p, 0.0)
z_vals = np.where(valid, z[np.minimum(idxs, len(z) - 1)], 0.0)
w_sum = np.sum(w, axis=1)
pred_grid = np.where(w_sum > 0, np.sum(w * z_vals, axis=1) / np.where(w_sum > 0, w_sum, 1.0), np.nan).reshape(xx.shape)

# 2. 留一法交叉验证 (LOOCV)
k_cv = min(k + 1, len(z))
d_cv, i_cv = tree.query(xy, k=k_cv)
d_cv, i_cv = d_cv[:, 1:], i_cv[:, 1:]
w_cv = 1.0 / np.maximum(d_cv, 1e-6) ** p
z_hat = np.sum(w_cv * z[i_cv], axis=1) / np.sum(w_cv, axis=1)
rmse = float(np.sqrt(np.mean((z - z_hat) ** 2)))
mae = float(np.mean(np.abs(z - z_hat)))
r2 = float(1.0 - np.sum((z - z_hat) ** 2) / max(1e-12, np.sum((z - np.mean(z)) ** 2)))

# gx/gy are pixel centres in the working projection, not outer edges.
hx,hy=abs(gx[1]-gx[0])/2,abs(gy[1]-gy[0])/2
native_extent=[gx[0]-hx,gy[-1]-hy,gx[-1]+hx,gy[0]+hy]
out_name = PARAMS.get("output_name") or f"IDW_{f}"
studio.add_raster(pred_grid, bounds=native_extent, crs=work_crs, name=out_name, cmap=str(PARAMS.get("cmap") or "RdYlBu_r"), opacity=0.78)

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(5.4, 4.4))
ax.scatter(z, z_hat, s=28, color="#4C72B0", alpha=0.78, edgecolors="#FFFFFF", linewidths=0.5)
lo, hi = float(min(z.min(), z_hat.min())), float(max(z.max(), z_hat.max()))
ax.plot([lo, hi], [lo, hi], color="#C44E52", linestyle="--", lw=1.3, label="1:1 Line")
ax.set_xlabel(f"Observed {f}" if lang == "en" else f"实测值 ({f})")
ax.set_ylabel(f"LOOCV Predicted {f}" if lang == "en" else f"留一法交叉验证预测值 ({f})")
ax.set_title(f"IDW Cross-Validation (p={p}, k={k})" if lang == "en" else f"IDW 留一法交叉验证 (p={p}, k={k})", fontsize=11, fontweight="bold")
ax.text(0.05, 0.88, f"$R^2$ = {r2:.4f}\\nRMSE = {rmse:.4f}\\nMAE = {mae:.4f}", transform=ax.transAxes, fontsize=9.5, bbox=dict(boxstyle="round,pad=0.35", facecolor="#F8FAFC", edgecolor="#CBD5E1"))
ax.grid(True, linestyle="--"); ax.legend(loc="lower right", frameon=True)
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "title": f"IDW 空间插值与 LOOCV 精度验证 · {f}",
    "metrics": [
        {"label": "LOOCV R²", "value": f"{r2:.4f}", "tone": "good" if r2 > 0.6 else "accent"},
        {"label": "LOOCV RMSE", "value": f"{rmse:.4f}", "tone": "accent"},
        {"label": "LOOCV MAE", "value": f"{mae:.4f}"},
        {"label": "幂次 / 邻域", "value": f"p={p} / k={k}"},
    ],
    "figures": [{"title": "LOOCV 实测 vs 预测验证图", "dataUrl": fig_url}],
    "table": {"columns": ["Observed", "Predicted", "Residual"], "rows": [{"Observed": round(float(a), 4), "Predicted": round(float(b), 4), "Residual": round(float(a - b), 4)} for a, b in zip(z[:80], z_hat[:80])]},
    "mapLayer": out_name,
})
print(f"[IDW 完成] p={p}, k={k} | LOOCV R²={r2:.4f}, RMSE={rmse:.4f}, MAE={mae:.4f}")
''',
    },

    # 14. Standard Deviational Ellipse (ArcGIS Pro Directional Distribution)
    {
        "id": "vec_sde",
        "category": "vector",
        "subcategory": "空间分布度量",
        "name": "标准差椭圆与空间重心 (Directional Distribution / SDE)",
        "nameEn": "Standard Deviational Ellipse (SDE)",
        "desc": "对标 ArcGIS Pro Directional Distribution：支持权重字段、分组字段（如多时相重心迁移）、1σ/2σ/3σ 置信水平，精确输出长短半轴、方位角、扁率与面积。",
        "paramsSchema": [
            {"key": "layer", "label": "输入矢量图层", "type": "vector_layer", "required": True},
            {"key": "weight_field", "label": "可选：加权字段 (Weight Field)", "type": "field", "sourceParam": "layer"},
            {"key": "case_field", "label": "可选：分组字段 (Case Field，如年份/分区)", "type": "field", "sourceParam": "layer"},
            {
                "key": "ellipse_size",
                "label": "椭圆置信尺度 (Ellipse Size)",
                "type": "select",
                "default": "1",
                "options": [
                    {"value": "1", "label": "1 倍标准差 (1_STANDARD_DEVIATION ≈ 68%)"},
                    {"value": "2", "label": "2 倍标准差 (2_STANDARD_DEVIATIONS ≈ 95%)"},
                    {"value": "3", "label": "3 倍标准差 (3_STANDARD_DEVIATIONS ≈ 99%)"},
                ],
            },
            *VECTOR_ENV_PARAMS,
            {"key": "output_name", "label": "输出标准差椭圆图层名称", "type": "text", "default": "SDE_Ellipse"},
        ],
        "defaultCode": '''# =============================================================================
# 标准差椭圆与加权空间重心 (ArcGIS Pro Directional Distribution 算法)
# =============================================================================
import math
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import Polygon, Point

gdf = studio.get_layer(PARAMS["layer"]).copy()
if gdf.crs is None: raise ValueError("缺少源坐标系，请先确认图层空间参考。")
work_crs = gdf.estimate_utm_crs() if str(PARAMS.get("target_crs") or "auto_utm") == "auto_utm" else PARAMS["target_crs"]
utm = gdf.to_crs(work_crs)

wf = str(PARAMS.get("weight_field") or "").strip()
cf = str(PARAMS.get("case_field") or "").strip()
k_sig = float(PARAMS.get("ellipse_size") or 1.0)
# Chi-square 2-DOF scaling matching ArcGIS Pro SDE (1σ: sqrt(2), 2σ: sqrt(5.991), 3σ: sqrt(9.210))
chi_scale = {1.0: math.sqrt(2.0), 2.0: math.sqrt(5.9915), 3.0: math.sqrt(9.2103)}.get(k_sig, math.sqrt(2.0) * k_sig)

groups = [(str(k), grp) for k, grp in utm.groupby(cf)] if (cf and cf in utm.columns) else [("All", utm)]
ell_rows, ell_geoms, ctr_geoms = [], [], []

for gname, sub in groups:
    if len(sub) < 3:
        continue
    c = sub.geometry.centroid
    x = c.x.to_numpy(dtype=float); y = c.y.to_numpy(dtype=float)
    w = pd.to_numeric(sub[wf], errors="coerce").fillna(1.0).clip(lower=0).to_numpy(dtype=float) if (wf and wf in sub.columns) else np.ones(len(sub))
    w_sum = max(1e-12, float(np.sum(w)))
    mx, my = float(np.sum(w * x) / w_sum), float(np.sum(w * y) / w_sum)
    dx, dy = x - mx, y - my
    A = float(np.sum(w * dx ** 2) - np.sum(w * dy ** 2))
    C = float(2.0 * np.sum(w * dx * dy))
    B = math.sqrt(A ** 2 + C ** 2)
    theta = math.atan2(A + B, C) if abs(C) > 1e-12 else 0.0  # 自正北顺时针的椭圆长轴方位角
    # 长轴单位向量 (sinθ, cosθ)，短轴单位向量 (cosθ, -sinθ)（东北坐标系 y 轴朝北）
    u_major = (math.sin(theta), math.cos(theta))
    u_minor = (math.cos(theta), -math.sin(theta))
    t_major = dx * u_major[0] + dy * u_major[1]
    t_minor = dx * u_minor[0] + dy * u_minor[1]
    sx = math.sqrt(max(1e-6, float(np.sum(w * t_major ** 2) / w_sum))) * chi_scale
    sy = math.sqrt(max(1e-6, float(np.sum(w * t_minor ** 2) / w_sum))) * chi_scale
    major, minor = max(sx, sy), min(sx, sy)
    az_deg = (math.degrees(theta) + 360.0) % 180.0
    oblateness = (major - minor) / max(1e-9, major)

    t_ang = np.linspace(0, 2 * math.pi, 144)
    a_ax, b_ax = sx, sy
    ex = a_ax * np.cos(t_ang); ey = b_ax * np.sin(t_ang)
    rx = mx + ex * u_major[0] + ey * u_minor[0]
    ry = my + ex * u_major[1] + ey * u_minor[1]
    poly = Polygon(np.column_stack([rx, ry]))
    ell_geoms.append(poly)
    ctr_geoms.append(Point(mx, my))
    ell_rows.append({
        "group": gname, "n": len(sub),
        "major_km": round(major / 1000.0, 4), "minor_km": round(minor / 1000.0, 4),
        "azimuth_deg": round(az_deg, 2), "oblateness": round(oblateness, 4),
        "area_km2": round(poly.area / 1e6, 4),
    })

out_ell = gpd.GeoDataFrame(ell_rows, geometry=ell_geoms, crs=work_crs).to_crs(gdf.crs)
out_ctr = gpd.GeoDataFrame(ell_rows, geometry=ctr_geoms, crs=work_crs).to_crs(gdf.crs)
out_name = PARAMS.get("output_name") or f"{PARAMS['layer']}_SDE"
studio.add_layer(out_ell, name=out_name, color="#F59E0B", opacity=0.35, stroke_width=2.2)
studio.add_layer(out_ctr, name=f"{out_name}_Center", color="#EF4444", opacity=0.95)
studio.emit_analytics({
    "title": f"标准差椭圆与空间重心度量 ({int(k_sig)}σ)",
    "metrics": [
        {"label": "椭圆分组数", "value": len(ell_rows), "tone": "accent"},
        {"label": "主轴方向角", "value": f"{ell_rows[0]['azimuth_deg']}°" if ell_rows else "—"},
        {"label": "长/短半轴", "value": f"{ell_rows[0]['major_km']}/{ell_rows[0]['minor_km']} km" if ell_rows else "—"},
        {"label": "扁率", "value": f"{ell_rows[0]['oblateness']}" if ell_rows else "—"},
    ],
    "figures": [],
    "table": {"columns": ["group", "n", "major_km", "minor_km", "azimuth_deg", "oblateness", "area_km2"], "rows": ell_rows},
    "mapLayer": out_name,
    "mapFields": [{"field": "area_km2", "label": "椭圆面积(km²)"}],
})
print(f"[SDE 完成] 生成 {len(ell_rows)} 个标准差椭圆 ({int(k_sig)}σ)")
''',
    },
]
