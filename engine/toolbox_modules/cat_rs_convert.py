"""Raster <-> Vector Conversion Tools (Raster to Point, Point to Raster,
Polygon to Raster, Raster to Polygon).

Category: rs — matches ArcGIS Pro / QGIS conversion toolbox workflows.
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS


RS_CONVERT_TOOLS: list[dict[str, Any]] = [
    # C1. Raster to Point
    {
        "id": "rs_raster_to_point",
        "category": "rs",
        "subcategory": "栅格矢量转换",
        "name": "栅格转点 (Raster to Point)",
        "nameEn": "Raster to Point",
        "desc": "对标 ArcGIS Pro Raster to Point：将栅格每个有效像元转换为点要素，点位于像元中心并携带像元值，可选排除 0 值、附加行列号与经纬度字段；输出点图层、值统计与采样分布图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "转换波段号", "type": "number", "default": 1, "min": 1, "max": 32, "step": 1},
            {"key": "field_name", "label": "输出像元值字段名 (Field)", "type": "text", "default": "VALUE"},
            {"key": "exclude_zero", "label": "排除值 = 0 的像元 (如背景值)", "type": "boolean", "group": "转换选项", "default": False},
            {"key": "keep_rowcol", "label": "附加像元行列号 (row / col)", "type": "boolean", "group": "转换选项", "advanced": True, "default": False},
            {"key": "keep_lonlat", "label": "附加点经纬度字段 (lon / lat)", "type": "boolean", "group": "转换选项", "advanced": True, "default": False},
            {"key": "round_decimals", "label": "像元值保留小数位 (0=不取整)", "type": "number", "group": "转换选项", "advanced": True, "default": 6, "min": 0, "max": 10, "step": 1},
            {"key": "max_points", "label": "最大输出点数上限 (安全阈值)", "type": "number", "group": "转换选项", "advanced": True, "default": 500000, "min": 100, "max": 5000000, "step": 1000},
            {"key": "cmap", "label": "点值渲染色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "Viridis", "options": ["Viridis", "Spectral", "RdYlGn", "Blues", "YlOrRd"]},
            {"key": "output_name", "label": "输出点图层名称", "type": "text", "default": "Raster_Points"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 栅格转点 (Raster to Point — 像元中心转点要素)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

arr, bounds, _meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
mask = np.isfinite(arr)
if bool(PARAMS.get("exclude_zero", False)):
    mask &= (arr != 0)
rr, cc = np.nonzero(mask)
if rr.size == 0:
    raise ValueError("栅格没有满足条件的有效像元。")
max_pts = int(PARAMS.get("max_points") or 500000)
if rr.size > max_pts:
    raise ValueError(f"有效像元数 {rr.size:,} 超过上限 {max_pts:,}，请先重采样/聚合或提高上限。")

minx, miny, maxx, maxy = bounds
from raster_grid import pixel_lonlat
lons,lats = pixel_lonlat(bounds,cc+0.5,rr+0.5)
vals = arr[rr, cc].astype(np.float64)
dec = int(PARAMS.get("round_decimals") or 0)
if dec > 0:
    vals = np.round(vals, dec)
field = str(PARAMS.get("field_name") or "VALUE").strip() or "VALUE"
data = {field: vals}
if bool(PARAMS.get("keep_rowcol", False)):
    data["row"] = rr.astype(int)
    data["col"] = cc.astype(int)
if bool(PARAMS.get("keep_lonlat", False)):
    data["lon"] = np.round(lons, 6)
    data["lat"] = np.round(lats, 6)
gdf = gpd.GeoDataFrame(data, geometry=gpd.points_from_xy(lons, lats), crs="EPSG:4326")

out_name = str(PARAMS.get("output_name") or "Raster_Points")
cmap_map = {"viridis": "Viridis", "spectral": "Spectral", "rdylgn": "RdYlGn", "blues": "Blues", "ylorrd": "YlOrRd"}
cmap_lc = str(PARAMS.get("cmap") or "viridis").lower()
cmap_plt = cmap_lc if cmap_lc in ("viridis", "spectral", "rdylgn", "blues", "ylorrd") else "viridis"
studio.add_layer(gdf, name=out_name, color_by=field if len(np.unique(vals)) > 1 else None, cmap=cmap_map.get(cmap_lc, "Viridis"), opacity=0.88)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 4.0))
step = max(1, int(max(h, w) / 420))
show = np.where(mask, arr, np.nan)
ax1.imshow(show[::step, ::step], cmap=cmap_plt)
ax1.set_title("Source Raster" if lang == "en" else "源栅格", fontsize=10, fontweight="bold")
ax1.axis("off")
sc = ax2.scatter(lons, lats, c=vals, s=5, cmap=cmap_plt, linewidths=0)
ax2.set_xlabel("Longitude"); ax2.set_ylabel("Latitude")
ax2.set_title(f"Generated Points (N={len(gdf):,})" if lang == "en" else f"转换生成点要素 (N={len(gdf):,})", fontsize=10, fontweight="bold")
ax2.grid(True, linestyle="--", alpha=0.4)
fig.colorbar(sc, ax=ax2, fraction=0.046, pad=0.03, label=field)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "rs_raster_to_point",
    "toolName": "栅格转点",
    "title": f"栅格转点 · {PARAMS['raster_layer']} · N={len(gdf):,}",
    "metrics": [
        {"label": "生成点数", "value": f"{len(gdf):,}", "tone": "accent"},
        {"label": "像元值均值", "value": round(float(vals.mean()), 5), "tone": "good"},
        {"label": "值域", "value": f"{float(vals.min()):.4g} – {float(vals.max()):.4g}"},
        {"label": "值字段", "value": field, "tone": "info"},
    ],
    "figures": [{"title": "源栅格与转换点分布", "dataUrl": fig_url}],
    "table": {"columns": ["统计量", "值"], "rows": [
        {"统计量": "点数", "值": int(len(gdf))},
        {"统计量": "最小值", "值": round(float(vals.min()), 5)},
        {"统计量": "均值", "值": round(float(vals.mean()), 5)},
        {"统计量": "标准差", "值": round(float(vals.std()), 5)},
        {"统计量": "最大值", "值": round(float(vals.max()), 5)},
    ]},
    "mapLayer": out_name,
    "mapFields": [{"field": field, "label": "像元值", "ramp": "Viridis"}],
})
print(f"[Raster to Point 完成] 点数={len(gdf):,} | 字段={field} | 输出={out_name}")
''',
    },

    # C2. Point to Raster
    {
        "id": "rs_point_to_raster",
        "category": "rs",
        "subcategory": "栅格矢量转换",
        "name": "点转栅格 (Point to Raster)",
        "nameEn": "Point to Raster",
        "desc": "对标 ArcGIS Pro Point to Raster：将点要素按字段值栅格化到指定参考栅格或自动网格（可设置网格列数与边界留白），支持像元内有多个点时按 First / Max / Min / Mean / Sum / Count 聚合，输出浮点栅格与聚合统计。",
        "paramsSchema": [
            {"key": "point_layer", "label": "输入点图层 (Input Points)", "type": "vector_layer", "required": True},
            {"key": "value_field", "label": "像元值字段 (Value Field)", "type": "field", "sourceParam": "point_layer", "required": True},
            {"key": "template_raster", "label": "参考栅格模板 (可选，对齐其范围与分辨率)", "type": "raster_layer"},
            {"key": "n_cols", "label": "自动网格列数 (无模板时生效)", "type": "number", "group": "网格设置", "default": 120, "min": 10, "max": 2000, "step": 10},
            {"key": "padding_pct", "label": "点范围外扩比例 (%，无模板时生效)", "type": "number", "group": "网格设置", "advanced": True, "default": 2.0, "min": 0.0, "max": 20.0, "step": 0.5},
            {
                "key": "cell_assignment",
                "label": "像元聚合方式 (Cell Assignment — 多点在像元内)",
                "type": "select",
                "group": "网格设置",
                "default": "mean",
                "options": [
                    {"value": "first", "label": "First — 取首个落入点"},
                    {"value": "max", "label": "Maximum — 取最大值"},
                    {"value": "min", "label": "Minimum — 取最小值"},
                    {"value": "mean", "label": "Mean — 平均值"},
                    {"value": "sum", "label": "Sum — 求和"},
                    {"value": "count", "label": "Count — 计数"},
                ],
            },
            {"key": "cmap", "label": "色带 (Color Ramp)", "type": "select", "group": "渲染选项", "advanced": True, "default": "viridis", "options": ["viridis", "RdYlGn", "YlOrRd", "Blues", "coolwarm", "terrain"]},
            {"key": "output_name", "label": "输出栅格图层名称", "type": "text", "default": "Point_Raster"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 点转栅格 (Point to Raster — 多点在像元内聚合)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd

gdf = studio.get_layer(PARAMS["point_layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
if not PARAMS.get("template_raster"):
    gdf = gdf.to_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
field = PARAMS["value_field"]
gdf["_val"] = pd.to_numeric(gdf[field], errors="coerce")
gdf = gdf[gdf["_val"].notna() & gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()
if len(gdf) == 0:
    raise ValueError("点图层缺少有效数值或几何。")

tpl = str(PARAMS.get("template_raster") or "").strip()
if tpl:
    tarr, bounds, tmeta = studio.get_raster_array(tpl, band=1)
    h, w = tarr.shape
else:
    minx, miny, maxx, maxy = gdf.total_bounds
    pad = float(PARAMS.get("padding_pct") or 0.0) / 100.0
    dx = (maxx - minx) * pad if maxx > minx else 1e-4
    dy = (maxy - miny) * pad if maxy > miny else 1e-4
    minx, maxx = minx - dx, maxx + dx
    miny, maxy = miny - dy, maxy + dy
    w = int(PARAMS.get("n_cols") or 120)
    aspect = abs(maxy - miny) / max(1e-9, abs(maxx - minx))
    h = int(max(8, min(2000, round(w * aspect))))
    bounds = [minx, miny, maxx, maxy]

from rasterio.transform import from_bounds
if not gdf.geom_type.eq("Point").all():
    raise ValueError("点转栅格需要单点要素。")
pts = gdf.to_crs(bounds.crs).geometry if tpl else gdf.geometry
tf = bounds.transform if tpl else from_bounds(*bounds,w,h)
cc,rr = (~tf)*(pts.x.to_numpy(),pts.y.to_numpy())
def cell_index(position):
    # ArcGIS boundary rules use the upper/left cell at internal edges.
    nearest = np.rint(position)
    p = np.where(np.abs(position-nearest)<1e-9,nearest,position)
    return np.where(p==0,0,np.ceil(p)-1).astype(int)
cols,rows = cell_index(cc),cell_index(rr)
inb = (cols >= 0) & (cols < w) & (rows >= 0) & (rows < h)
cols, rows = cols[inb], rows[inb]
vals = gdf["_val"].to_numpy(dtype=float)[inb]
if vals.size == 0:
    raise ValueError("所有点均落在栅格范围之外。")

rule = str(PARAMS.get("cell_assignment") or "mean").lower()
out = np.full((h, w), np.nan, dtype=np.float64)
if rule == "count":
    cnt = np.zeros((h, w), dtype=float)
    np.add.at(cnt, (rows, cols), 1.0)
    out = np.where(cnt > 0, cnt, np.nan)
else:
    flat_idx = rows * w + cols
    order = np.argsort(flat_idx, kind="mergesort")
    f_sorted = flat_idx[order]
    v_sorted = vals[order]
    uniq, starts, counts = np.unique(f_sorted, return_index=True, return_counts=True)
    for u, st, ct in zip(uniq, starts, counts):
        seg = v_sorted[st:st + ct]
        if rule == "first":
            agg = seg[0]
        elif rule == "max":
            agg = float(np.max(seg))
        elif rule == "min":
            agg = float(np.min(seg))
        elif rule == "sum":
            agg = float(np.sum(seg))
        else:
            agg = float(np.mean(seg))
        out[u // w, u % w] = agg

n_cells = int(np.isfinite(out).sum())
cell_w_m = abs(bounds[2] - bounds[0]) / w * 111320.0 * np.cos(np.radians((bounds[1] + bounds[3]) / 2.0))
cell_h_m = abs(bounds[3] - bounds[1]) / h * 110540.0
out_name = str(PARAMS.get("output_name") or "Point_Raster")
studio.add_raster(out, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "viridis"), opacity=0.86)

valid = out[np.isfinite(out)]
dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 4.0))
im = ax1.imshow(out, cmap=str(PARAMS.get("cmap") or "viridis"))
ax1.set_title(f"Point to Raster ({rule}, {w}×{h})", fontsize=10, fontweight="bold")
ax1.axis("off")
fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.03, label=field)
ax2.hist(valid, bins=30, color="#0EA5E9", edgecolor="#FFFFFF")
ax2.set_xlabel(field); ax2.set_ylabel("Cell Count" if lang == "en" else "像元数")
ax2.set_title("Rasterized Cell Values" if lang == "en" else "栅格化像元值分布", fontsize=10, fontweight="bold")
ax2.grid(True, linestyle="--", alpha=0.4)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "rs_point_to_raster",
    "toolName": "点转栅格",
    "title": f"点转栅格 · {rule} · {w}×{h}",
    "metrics": [
        {"label": "网格尺寸", "value": f"{w} × {h}", "tone": "accent"},
        {"label": "占用像元数", "value": f"{n_cells:,}", "tone": "good"},
        {"label": "聚合方式", "value": rule, "tone": "info"},
        {"label": "像元分辨率 (约)", "value": f"{cell_w_m:.1f} × {cell_h_m:.1f} m"},
    ],
    "figures": [{"title": "点转栅格结果与值分布", "dataUrl": fig_url}],
    "table": {"columns": ["参数", "值"], "rows": [
        {"参数": "输入点数 (有效)", "值": int(vals.size)},
        {"参数": "占用像元数", "值": n_cells},
        {"参数": "像元均值", "值": round(float(valid.mean()), 5) if valid.size else None},
        {"参数": "像元值范围", "值": f"{float(valid.min()):.4g} – {float(valid.max()):.4g}" if valid.size else "—"},
    ]},
    "mapLayer": out_name,
})
print(f"[Point to Raster 完成] 方式={rule} | 点数={vals.size} | 占用像元={n_cells} | 网格={w}×{h} | 输出={out_name}")
''',
    },

    # C3. Polygon to Raster
    {
        "id": "rs_polygon_to_raster",
        "category": "rs",
        "subcategory": "栅格矢量转换",
        "name": "面转栅格 (Polygon to Raster)",
        "nameEn": "Polygon to Raster",
        "desc": "对标 ArcGIS Pro Polygon to Raster：将面要素按指定字段栅格化到参考栅格或自动网格（可设列数、边界留白、是否包含边界像元 all_touched），支持像元值字段指定与背景 NoData，输出栅格、覆盖面积与分类统计表。",
        "paramsSchema": [
            {"key": "polygon_layer", "label": "输入面图层 (Input Polygons)", "type": "vector_layer", "required": True},
            {"key": "value_field", "label": "像元赋值字段 (Value Field)", "type": "field", "sourceParam": "polygon_layer", "required": True},
            {"key": "template_raster", "label": "参考栅格模板 (可选，对齐其范围与分辨率)", "type": "raster_layer"},
            {"key": "n_cols", "label": "自动网格列数 (无模板时生效)", "type": "number", "group": "网格设置", "default": 200, "min": 10, "max": 3000, "step": 10},
            {"key": "padding_pct", "label": "范围外扩比例 (%)", "type": "number", "group": "网格设置", "advanced": True, "default": 0.0, "min": 0.0, "max": 20.0, "step": 0.5},
            {"key": "all_touched", "label": "包含边界接触像元 (All Touched)", "type": "boolean", "group": "网格设置", "default": False},
            {"key": "fill_value", "label": "背景像元值 (NoData 填充)", "type": "number", "group": "网格设置", "advanced": True, "default": -9999.0},
            {"key": "categorical", "label": "分类编码栅格（按类别精确渲染）", "type": "boolean", "group": "渲染选项", "default": False},
            {"key": "cmap", "label": "渲染色带", "type": "select", "group": "渲染选项", "advanced": True, "default": "YlOrRd", "options": ["YlOrRd", "viridis", "RdYlGn", "Blues", "Spectral", "terrain"]},
            {"key": "output_name", "label": "输出栅格图层名称", "type": "text", "default": "Polygon_Raster"},
        ],
        "defaultCode": '''# =============================================================================
# 面转栅格 (Polygon to Raster — rasterio.features.rasterize)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from rasterio.features import rasterize
from rasterio.transform import from_bounds

gdf = studio.get_layer(PARAMS["polygon_layer"]).copy()
if gdf.crs is None:
    gdf = gdf.set_crs("EPSG:4326")
if not PARAMS.get("template_raster"):
    gdf = gdf.to_crs("EPSG:4326")
gdf = gdf.reset_index(drop=True)
field = PARAMS["value_field"]
gdf["_val"] = pd.to_numeric(gdf[field], errors="coerce")
gdf = gdf[gdf["_val"].notna() & gdf.geometry.notna() & ~gdf.geometry.is_empty].copy()
if len(gdf) == 0:
    raise ValueError("面图层缺少有效数值或几何。")

tpl = str(PARAMS.get("template_raster") or "").strip()
if tpl:
    tarr, bounds, _tmeta = studio.get_raster_array(tpl, band=1)
    h, w = tarr.shape
else:
    minx, miny, maxx, maxy = gdf.total_bounds
    pad = float(PARAMS.get("padding_pct") or 0.0) / 100.0
    dx = (maxx - minx) * pad if maxx > minx else 1e-4
    dy = (maxy - miny) * pad if maxy > miny else 1e-4
    minx, maxx = minx - dx, maxx + dx
    miny, maxy = miny - dy, maxy + dy
    w = int(PARAMS.get("n_cols") or 200)
    aspect = abs(maxy - miny) / max(1e-9, abs(maxx - minx))
    h = int(max(8, min(2500, round(w * aspect))))
    bounds = [minx, miny, maxx, maxy]

tf = bounds.transform if tpl else from_bounds(*bounds,w,h)
if tpl:
    gdf = gdf.to_crs(bounds.crs)
fill = float(PARAMS.get("fill_value") if PARAMS.get("fill_value") is not None else -9999.0)
shapes = [(geom, float(val)) for geom, val in zip(gdf.geometry, gdf["_val"])]
out = rasterize(
    shapes, out_shape=(h, w), transform=tf, fill=fill, dtype="float64",
    all_touched=bool(PARAMS.get("all_touched", False)),
)
covered_mask = rasterize([(g,1) for g,_ in shapes],out_shape=(h,w),transform=tf,fill=0,
                         all_touched=bool(PARAMS.get("all_touched",False)),dtype="uint8").astype(bool)
out_render = np.where(covered_mask, out, np.nan)
out_name = str(PARAMS.get("output_name") or "Polygon_Raster")
if bool(PARAMS.get("categorical", False)):
    cls_map = {int(v): str(v) for v in np.unique(out[covered_mask]).tolist()}
    studio.add_raster(out_render.astype(np.float32), bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "tab10"), render_mode="categorical", class_names=cls_map, opacity=0.86)
else:
    studio.add_raster(out_render, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "YlOrRd"), opacity=0.86)

n_cov = int(covered_mask.sum())
cover_pct = n_cov / max(1, h * w) * 100.0
cell_w_m = abs(bounds[2] - bounds[0]) / w * 111320.0 * np.cos(np.radians((bounds[1] + bounds[3]) / 2.0))
cell_h_m = abs(bounds[3] - bounds[1]) / h * 110540.0
rows = []
uniq_vals = np.unique(out[covered_mask])
for v in uniq_vals[:60]:
    cnt = int((np.isclose(out, v) & covered_mask).sum())
    rows.append({"像元值": float(v), "像元数": cnt, "面积(km²)": round(cnt * cell_w_m * cell_h_m / 1e6, 4)})

studio.emit_analytics({
    "toolId": "rs_polygon_to_raster",
    "toolName": "面转栅格",
    "title": f"面转栅格 · {w}×{h} · 覆盖 {cover_pct:.1f}%",
    "metrics": [
        {"label": "网格尺寸", "value": f"{w} × {h}", "tone": "accent"},
        {"label": "有效覆盖像元", "value": f"{n_cov:,}", "tone": "good"},
        {"label": "覆盖率", "value": f"{cover_pct:.2f}%", "tone": "info"},
        {"label": "像元尺度 (约)", "value": f"{cell_w_m:.1f} × {cell_h_m:.1f} m"},
    ],
    "table": {"columns": ["像元值", "像元数", "面积(km²)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Polygon to Raster 完成] 图斑={len(gdf)} | 网格={w}×{h} | 覆盖率={cover_pct:.2f}% | 输出={out_name}")
''',
    },

    # C4. Raster to Polygon
    {
        "id": "rs_raster_to_polygon",
        "category": "rs",
        "subcategory": "栅格矢量转换",
        "name": "栅格转面 (Raster to Polygon 矢量化)",
        "nameEn": "Raster to Polygon",
        "desc": "对标 ArcGIS Pro Raster to Polygon：将分类/离散栅格按同值连通区矢量化面要素，支持小数位取整聚合、最小图斑像元过滤、按值融合 (Dissolve) 与简化容差，输出面图层、图斑数量、面积统计与各值像元占比表。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入栅格图层 (分类/离散)", "type": "raster_layer", "required": True},
            {"key": "band", "label": "转换波段号", "type": "number", "default": 1, "min": 1, "max": 32, "step": 1},
            {"key": "round_decimals", "label": "值取整小数位 (0=整数分类，-1=不取整)", "type": "number", "group": "矢量化选项", "default": 0, "min": -1, "max": 6, "step": 1},
            {"key": "min_area_px", "label": "最小图斑面积 (像元数，过滤碎斑)", "type": "number", "group": "矢量化选项", "default": 4, "min": 0, "max": 5000, "step": 1},
            {"key": "dissolve", "label": "按值融合为多部件面 (Dissolve by Value)", "type": "boolean", "group": "矢量化选项", "default": False},
            {"key": "simplify_px", "label": "边界简化容差 (像元，0=不简化)", "type": "number", "group": "矢量化选项", "advanced": True, "default": 0.0, "min": 0.0, "max": 5.0, "step": 0.1},
            {"key": "value_filter", "label": "仅矢量化指定栅格值 (逗号分隔，留空=全部)", "type": "text", "group": "矢量化选项", "advanced": True, "default": ""},
            {"key": "fill_holes", "label": "填充面内部孔洞 (仅保留外环)", "type": "boolean", "group": "矢量化选项", "advanced": True, "default": False},
            {"key": "min_vertices", "label": "保留多边形最小顶点数", "type": "number", "group": "矢量化选项", "advanced": True, "default": 4, "min": 4, "max": 100, "step": 1},
            {"key": "coord_precision", "label": "输出坐标小数位 (经纬度)", "type": "number", "group": "矢量化选项", "advanced": True, "default": 6, "min": 2, "max": 8, "step": 1},
            {"key": "output_name", "label": "输出面图层名称", "type": "text", "default": "Raster_Polygons"},
        ],
        "defaultCode": '''# =============================================================================
# 栅格转面 (Raster to Polygon — 连通区矢量化 / 融合 / 简化)
# =============================================================================
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import shape, Polygon, MultiPolygon
from rasterio.features import shapes as rio_shapes
from rasterio.transform import from_bounds

arr, bounds, _meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
valid = np.isfinite(arr)
if int(valid.sum()) == 0:
    raise ValueError("栅格没有有效像元。")
dec = int(PARAMS.get("round_decimals") if PARAMS.get("round_decimals") is not None else 0)
data = arr.copy()
if dec >= 0:
    data = np.rint(np.where(valid, data, 0.0)) if dec == 0 else np.round(np.where(valid, data, 0.0), dec)
    valid = np.isfinite(arr)
    data = np.where(valid, data, np.nan)
vfilter_txt = str(PARAMS.get("value_filter") or "").replace("，", ",").strip()
if vfilter_txt:
    allowed = []
    for tok in vfilter_txt.split(","):
        try:
            allowed.append(float(tok.strip()))
        except Exception:
            pass
    if allowed:
        valid = valid & np.isin(data, allowed)
valid_vals = data[valid]
n_unique = int(np.unique(valid_vals).size)
if dec < 0 and n_unique > 2000:
    raise ValueError(f"连续栅格唯一值达 {n_unique:,} 个，直接矢量面会生成海量碎斑；请先重分类或设置取整小数位。")

px_area = abs(bounds.transform.determinant)
min_px = float(PARAMS.get("min_area_px") or 0)
simplify_px = float(PARAMS.get("simplify_px") or 0.0)
tf = bounds.transform
minx, miny, maxx, maxy = bounds
mid_lat = (miny + maxy) / 2.0
px_w_m = abs(maxx - minx) / w * 111320.0 * np.cos(np.radians(mid_lat))
px_h_m = abs(maxy - miny) / h * 110540.0

recs = []
for geom_dict, val in rio_shapes(data.astype(np.float64), mask=valid, transform=tf):
    g = shape(geom_dict)
    if g.is_empty:
        continue
    n_px = g.area / max(1e-18, px_area)
    if n_px < min_px:
        continue
    if simplify_px > 0:
        tol_deg = simplify_px * max(abs(tf.a),abs(tf.e))
        g = g.simplify(tol_deg, preserve_topology=True)
        if g.is_empty:
            continue
    fill_holes = bool(PARAMS.get("fill_holes", False))
    if fill_holes:
        if g.geom_type == "Polygon":
            g = Polygon(g.exterior)
        elif g.geom_type == "MultiPolygon":
            g = MultiPolygon([Polygon(p.exterior) for p in g.geoms])
    min_vertices = int(PARAMS.get("min_vertices") or 4)
    if g.geom_type == "Polygon" and len(g.exterior.coords) < min_vertices:
        continue
    prec = int(PARAMS.get("coord_precision") if PARAMS.get("coord_precision") is not None else 6)
    try:
        from shapely import transform as _shp_tf
        g = _shp_tf(g, lambda c: np.round(c, prec))
    except Exception:
        pass
    if g.is_empty:
        continue
    recs.append({"value": float(val), "area_px": float(n_px), "geometry": g})
if not recs:
    raise ValueError("在最小图斑过滤后没有剩下多边形，请降低 min_area_px 或检查栅格值。")

gdf = gpd.GeoDataFrame(recs, crs=bounds.crs)
if bool(PARAMS.get("dissolve", False)):
    gdf["area_px"] = gdf["area_px"].round(2)
    gdf = gdf.dissolve(by="value", as_index=False, aggfunc={"area_px": "sum"})
    gdf = gdf.rename(columns={"value": "gridcode"})
    gdf["gridcode"] = gdf["gridcode"].astype(float)
else:
    gdf = gdf.rename(columns={"value": "gridcode"})
gdf["area_m2"] = (gdf["area_px"] * px_w_m * px_h_m).round(1)
gdf["area_km2"] = (gdf["area_m2"] / 1e6).round(5)
gdf = gdf[["gridcode", "area_px", "area_m2", "area_km2", "geometry"]]

out_name = str(PARAMS.get("output_name") or "Raster_Polygons")
color_by = "gridcode" if gdf["gridcode"].nunique() > 1 else None
studio.add_layer(gdf, name=out_name, color_by=color_by, cmap="Spectral", opacity=0.55)

# 各值统计表（基于源像元）
rows = []
total_valid = int(valid.sum())
for v in np.unique(valid_vals)[:60]:
    cnt = int((data[valid] == v).sum())
    rows.append({
        "栅格值 (gridcode)": float(v),
        "像元数": cnt,
        "像元占比(%)": round(cnt / max(1, total_valid) * 100.0, 2),
        "面积(km²)": round(cnt * px_w_m * px_h_m / 1e6, 5),
    })

studio.emit_analytics({
    "toolId": "rs_raster_to_polygon",
    "toolName": "栅格转面",
    "title": f"栅格转面 · {len(gdf):,} 个面 · {out_name}",
    "metrics": [
        {"label": "生成面要素数", "value": f"{len(gdf):,}", "tone": "accent"},
        {"label": "不重复栅格值数", "value": n_unique, "tone": "info"},
        {"label": "最小保留图斑", "value": f"{min_px:g} px", "tone": "good"},
        {"label": "融合模式", "value": "按值融合" if PARAMS.get("dissolve", False) else "保留独立图斑"},
    ],
    "table": {"columns": ["栅格值 (gridcode)", "像元数", "像元占比(%)", "面积(km²)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Raster to Polygon 完成] 面要素={len(gdf):,} | 唯一值={n_unique} | 输出={out_name}")
''',
    },
]
