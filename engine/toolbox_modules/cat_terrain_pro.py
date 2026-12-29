"""Hydrology & Visibility Terrain Analysis Tools (Fill Sinks, D8 Flow Direction,
Flow Accumulation, Stream Network & Strahler Order, Watershed Delineation, Viewshed).

Category: terrain_3d — ArcGIS Pro Spatial Analyst / WhiteboxTools style terrain workflows.
"""

from __future__ import annotations
from typing import Any

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS


HYDRO_HELPER = '''import math
import heapq
import numpy as np

_D8_OFFSETS = {1: (0, 1), 2: (1, 1), 4: (1, 0), 8: (1, -1), 16: (0, -1), 32: (-1, -1), 64: (-1, 0), 128: (-1, 1)}
_D8_ANGLE = {1: 90, 2: 135, 4: 180, 8: 225, 16: 270, 32: 315, 64: 0, 128: 45}
_D8_LABEL = {1: "E 东", 2: "SE 东南", 4: "S 南", 8: "SW 西南", 16: "W 西", 32: "NW 西北", 64: "N 北", 128: "NE 东北"}


def _read_dem(studio, params):
    arr, bounds, _meta = studio.get_raster_array(params["dem_layer"], band=int(params.get("dem_band") or 1))
    h, w = arr.shape
    w_lon, s_lat, e_lon, n_lat = bounds
    mid_lat = (s_lat + n_lat) / 2.0
    dx_m = abs(e_lon - w_lon) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
    dy_m = abs(n_lat - s_lat) / max(1, h) * 110540.0
    return arr.astype(np.float64), bounds, h, w, dx_m, dy_m


def _priority_flood_fill(dem, eps=1e-4):
    """Priority-Flood fill (Barnes et al. 2014) raising interior pits to spill elevation + eps."""
    h, w = dem.shape
    valid = np.isfinite(dem)
    filled = dem.copy()
    visited = np.zeros((h, w), dtype=bool)
    heap = []
    for c in range(w):
        for r in (0, h - 1):
            if valid[r, c] and not visited[r, c]:
                visited[r, c] = True
                heapq.heappush(heap, (float(filled[r, c]), int(r), int(c)))
    for r in range(h):
        for c in (0, w - 1):
            if valid[r, c] and not visited[r, c]:
                visited[r, c] = True
                heapq.heappush(heap, (float(filled[r, c]), int(r), int(c)))
    nbrs = ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1))
    while heap:
        elev, r, c = heapq.heappop(heap)
        for dr, dc in nbrs:
            nr, nc = r + dr, c + dc
            if nr < 0 or nr >= h or nc < 0 or nc >= w or visited[nr, nc] or not valid[nr, nc]:
                continue
            visited[nr, nc] = True
            if filled[nr, nc] <= elev:
                filled[nr, nc] = elev + eps
            heapq.heappush(heap, (float(filled[nr, nc]), nr, nc))
    return np.where(valid, filled, np.nan)


def _d8_direction(dem, dx_m, dy_m):
    """D8 steepest-descent flow direction using ESRI codes (E=1, SE=2, S=4, SW=8, W=16, NW=32, N=64, NE=128)."""
    h, w = dem.shape
    pad = np.pad(dem, 1, mode="constant", constant_values=np.nan)
    best_slope = np.zeros((h, w), dtype=float)
    direction = np.zeros((h, w), dtype=np.uint8)
    for code, (dr, dc) in _D8_OFFSETS.items():
        nb = pad[1 + dr:1 + dr + h, 1 + dc:1 + dc + w]
        dist = math.hypot(dc * dx_m, dr * dy_m)
        with np.errstate(invalid="ignore"):
            slope = (dem - nb) / max(dist, 1e-9)
        better = np.isfinite(slope) & (slope > best_slope) & (slope > 0)
        best_slope = np.where(better, slope, best_slope)
        direction = np.where(better, np.uint8(code), direction)
    return np.where(np.isfinite(dem), direction, 0).astype(np.uint8)


def _flow_accumulation(direction):
    """D8 flow accumulation (upstream cell count, including self) via Kahn topological order."""
    from collections import deque
    h, w = direction.shape
    n = h * w
    dir_flat = direction.ravel().astype(np.int32)
    rows, cols = np.indices((h, w))
    down = np.full(n, -1, dtype=np.int64)
    for code, (dr, dc) in _D8_OFFSETS.items():
        m = dir_flat == code
        if not np.any(m):
            continue
        rr = rows.ravel()[m] + dr
        cc = cols.ravel()[m] + dc
        ok = (rr >= 0) & (rr < h) & (cc >= 0) & (cc < w)
        idx = np.flatnonzero(m)[ok]
        down[idx] = rr[ok] * w + cc[ok]
    acc = np.ones(n, dtype=np.float64)
    indeg = np.zeros(n, dtype=np.int32)
    valid_down = down >= 0
    np.add.at(indeg, down[valid_down], 1)
    q = deque(int(i) for i in np.flatnonzero(indeg == 0))
    while q:
        i = q.popleft()
        d = int(down[i])
        if d >= 0:
            acc[d] += acc[i]
            indeg[d] -= 1
            if indeg[d] == 0:
                q.append(d)
    return acc.reshape(h, w), down
'''


TERRAIN_PRO_TOOLS: list[dict[str, Any]] = [
    # T1. Fill sinks
    {
        "id": "t3d_fill_sinks",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "填洼 DEM (Fill Sinks — Priority-Flood)",
        "nameEn": "Fill Sinks (Priority-Flood Depression Filling)",
        "desc": "对标 ArcGIS Pro Fill / WhiteboxTools FillDepressions：采用 Priority-Flood 优先队列算法填平 DEM 内部封闭洼地，输出填洼后无洼地 DEM、填洼深度栅格，并统计填洼像元数、最大/平均填洼深度与填洼面积，是流向、流量累积与河网提取的前置步骤。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "fill_epsilon", "label": "填洼高程增量 ε (米，保证微小排水坡度)", "type": "number", "group": "填洼参数", "advanced": True, "default": 0.001, "min": 0.0, "max": 1.0, "step": 0.001},
            {"key": "cmap", "label": "DEM 渲染色带", "type": "select", "group": "输出选项", "advanced": True, "default": "terrain", "options": ["terrain", "gist_earth", "viridis", "RdYlGn", "gray"]},
            {"key": "output_name", "label": "输出填洼 DEM 名称", "type": "text", "default": "DEM_Filled"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": HYDRO_HELPER + "\n" + JOURNAL_FIG_HELPER + '''

# =============================================================================
# 填洼 DEM (Priority-Flood) + 填洼深度分析
# =============================================================================
arr, bounds, h, w, dx_m, dy_m = _read_dem(studio, PARAMS)
if int(np.isfinite(arr).sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
eps = float(PARAMS.get("fill_epsilon") if PARAMS.get("fill_epsilon") is not None else 0.001)
filled = _priority_flood_fill(arr, eps)
depth = np.where(np.isfinite(arr), filled - arr, np.nan)
filled_cells = depth > max(eps * 0.5, 1e-12)
n_filled = int(filled_cells.sum())
cell_area_km2 = dx_m * dy_m / 1e6
filled_area_km2 = n_filled * cell_area_km2
pos_depth = depth[filled_cells]
max_depth = float(pos_depth.max()) if n_filled else 0.0
mean_depth = float(pos_depth.mean()) if n_filled else 0.0
total_volume_km3 = float(pos_depth.sum()) * dx_m * dy_m / 1e9 if n_filled else 0.0

out_name = str(PARAMS.get("output_name") or "DEM_Filled")
studio.add_raster(filled, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "terrain"), opacity=0.86)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.8, 4.0))
im = ax1.imshow(depth, cmap="YlOrRd")
ax1.set_title("Fill Depth" if lang == "en" else "填洼深度栅格", fontsize=10, fontweight="bold")
ax1.axis("off")
fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.03, label="Fill Depth (m)" if lang == "en" else "填洼深度 (m)")
if n_filled:
    ax2.hist(pos_depth, bins=30, color="#F59E0B", edgecolor="#FFF")
else:
    ax2.text(0.5, 0.5, "No sinks (DEM already drained)" if lang == "en" else "DEM 无封闭洼地，无需填洼", ha="center", va="center", transform=ax2.transAxes, color="#475569")
ax2.set_xlabel("Fill Depth (m)" if lang == "en" else "填洼深度 (m)")
ax2.set_ylabel("Cell Count" if lang == "en" else "像元数")
ax2.set_title("Filled Depression Depth" if lang == "en" else "洼地填平深度分布", fontsize=10, fontweight="bold")
ax2.grid(True, linestyle="--", alpha=0.4)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

rows = [
    {"指标": "像元总数 (有效)", "值": int(np.isfinite(arr).sum())},
    {"指标": "填洼像元数", "值": n_filled},
    {"指标": "填洼面积 (km²)", "值": round(filled_area_km2, 5)},
    {"指标": "最大填洼深度 (m)", "值": round(max_depth, 4)},
    {"指标": "平均填洼深度 (m)", "值": round(mean_depth, 4)},
    {"指标": "填洼体积 (km³)", "值": round(total_volume_km3, 8)},
    {"指标": "像元分辨率 (m)", "值": f"{dx_m:.2f} × {dy_m:.2f}"},
]
studio.emit_analytics({
    "toolId": "t3d_fill_sinks",
    "toolName": "填洼 DEM",
    "title": f"填洼分析 · 填平 {n_filled:,} 像元",
    "metrics": [
        {"label": "填洼像元数", "value": f"{n_filled:,}", "tone": "accent" if n_filled else "good"},
        {"label": "最大填洼深度", "value": f"{max_depth:.3f} m", "tone": "info"},
        {"label": "填洼面积", "value": f"{filled_area_km2:.4f} km²", "tone": "good"},
        {"label": "算法", "value": "Priority-Flood", "tone": "accent"},
    ],
    "figures": [{"title": "填洼深度与洼地分布", "dataUrl": fig_url}],
    "table": {"columns": ["指标", "值"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Fill Sinks 完成] 填洼像元={n_filled:,} | 最大深度={max_depth:.3f}m | 面积={filled_area_km2:.4f} km² | 输出={out_name}")
''',
    },

    # T2. Flow direction
    {
        "id": "t3d_flow_direction",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "D8 流向分析 (Flow Direction — ESRI 1/2/4/8/16/32/64/128)",
        "nameEn": "D8 Flow Direction",
        "desc": "对标 ArcGIS Pro Flow Direction：以 D8 单流向算法计算每个像元最陡下坡流向，采用 ESRI 编码 (东=1, 东南=2, 南=4, 西南=8, 西=16, 西北=32, 北=64, 东北=128)，可先自动填洼消除平地/洼地，输出流向栅格、八方位频数玫瑰图与流向统计表。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "auto_fill", "label": "计算前自动填洼 (优先推荐)", "type": "boolean", "group": "流向设置", "default": True},
            {"key": "fill_epsilon", "label": "填洼高程增量 ε (米)", "type": "number", "group": "流向设置", "advanced": True, "default": 0.001, "min": 0.0, "max": 1.0, "step": 0.001},
            {"key": "output_name", "label": "输出流向栅格名称", "type": "text", "default": "DEM_FlowDirection"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": HYDRO_HELPER + "\n" + JOURNAL_FIG_HELPER + '''

# =============================================================================
# D8 流向分析 (ESRI 编码) + 八方位玫瑰图
# =============================================================================
arr, bounds, h, w, dx_m, dy_m = _read_dem(studio, PARAMS)
valid = np.isfinite(arr)
if int(valid.sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
dem_used = _priority_flood_fill(arr, float(PARAMS.get("fill_epsilon") if PARAMS.get("fill_epsilon") is not None else 0.001)) if bool(PARAMS.get("auto_fill", True)) else arr
direction = _d8_direction(dem_used, dx_m, dy_m)

out_name = str(PARAMS.get("output_name") or "DEM_FlowDirection")
class_map = {k: v for k, v in _D8_LABEL.items()}
studio.add_raster(np.where(direction > 0, direction.astype(np.float64), np.nan), bounds=bounds, name=out_name, render_mode="categorical", class_names=class_map, cmap="tab10", opacity=0.86)

codes = list(_D8_OFFSETS.keys())
counts = {c: int((direction == c).sum()) for c in codes}
flat_n = int(((direction == 0) & valid).sum())
total_flow = max(1, int((direction > 0).sum()))
rows = []
for c in codes:
    rows.append({"流向编码": c, "方位": _D8_LABEL[c], "像元数": counts[c], "占比(%)": round(counts[c] / total_flow * 100.0, 2)})
rows.append({"流向编码": 0, "方位": "平地/出口/无效", "像元数": flat_n, "占比(%)": round(flat_n / max(1, int(valid.sum())) * 100.0, 2)})
dom_code = max(codes, key=lambda c: counts[c])

dpi, lang = _setup_journal_style(PARAMS)
fig = plt.figure(figsize=(9.8, 4.1))
ax1 = fig.add_subplot(1, 2, 1, projection="polar")
angs = np.radians([_D8_ANGLE[c] for c in codes])
vals = [counts[c] for c in codes]
ax1.bar(angs, vals, width=np.radians(38), color="#0EA5E9", edgecolor="#1E293B", lw=0.5)
ax1.set_theta_zero_location("N")
ax1.set_theta_direction(-1)
ax1.set_xticks(angs)
ax1.set_xticklabels(["E", "SE", "S", "SW", "W", "NW", "N", "NE"], fontsize=8)
ax1.set_title("Flow Direction Rose" if lang == "en" else "D8 流向玫瑰图", fontsize=10, fontweight="bold", pad=14)
ax2 = fig.add_subplot(1, 2, 2)
im = ax2.imshow(direction, cmap="tab10", vmin=0, vmax=128)
ax2.set_title("Flow Direction Raster" if lang == "en" else "D8 流向栅格", fontsize=10, fontweight="bold")
ax2.axis("off")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "t3d_flow_direction",
    "toolName": "D8 流向分析",
    "title": f"D8 流向分析 · 主导方位 {_D8_LABEL[dom_code]}",
    "metrics": [
        {"label": "主导流向", "value": _D8_LABEL[dom_code], "tone": "accent"},
        {"label": "流向像元数", "value": f"{total_flow:,}", "tone": "info"},
        {"label": "平地/出口像元", "value": f"{flat_n:,}", "tone": "good"},
        {"label": "编码体系", "value": "ESRI D8", "tone": "info"},
    ],
    "figures": [{"title": "D8 流向玫瑰图与栅格", "dataUrl": fig_url}],
    "table": {"columns": ["流向编码", "方位", "像元数", "占比(%)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Flow Direction 完成] 主导流向={_D8_LABEL[dom_code]} | 流向像元={total_flow:,} | 平地/出口={flat_n:,} | 输出={out_name}")
''',
    },

    # T3. Flow accumulation
    {
        "id": "t3d_flow_accumulation",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "流量累积分析 (Flow Accumulation)",
        "nameEn": "D8 Flow Accumulation",
        "desc": "对标 ArcGIS Pro Flow Accumulation / WhiteboxTools D8FlowAccumulation：基于 D8 流向与拓扑排序计算每个像元上游汇入像元数或汇水面积 (km²)，可自动填洼，输出流量累积栅格、汇流网络分布图与最大汇流像元明细表，为河网阈值提取提供依据。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "auto_fill", "label": "计算前自动填洼", "type": "boolean", "group": "水文设置", "default": True},
            {"key": "fill_epsilon", "label": "填洼高程增量 ε (米)", "type": "number", "group": "水文设置", "advanced": True, "default": 0.001, "min": 0.0, "max": 1.0, "step": 0.001},
            {"key": "measure", "label": "累积量纲 (Measure)", "type": "select", "group": "水文设置", "default": "cells", "options": [{"value": "cells", "label": "上游像元数 (cell count)"}, {"value": "area_km2", "label": "汇水面积 (km²)"}]},
            {"key": "cmap", "label": "渲染色带", "type": "select", "group": "输出选项", "advanced": True, "default": "Blues", "options": ["Blues", "viridis", "YlGnBu", "terrain", "RdYlBu_r"]},
            {"key": "output_name", "label": "输出流量累积栅格名称", "type": "text", "default": "Flow_Accumulation"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": HYDRO_HELPER + "\n" + JOURNAL_FIG_HELPER + '''

# =============================================================================
# 流量累积分析 (D8 Flow Accumulation)
# =============================================================================
arr, bounds, h, w, dx_m, dy_m = _read_dem(studio, PARAMS)
valid = np.isfinite(arr)
if int(valid.sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
dem_used = _priority_flood_fill(arr, float(PARAMS.get("fill_epsilon") if PARAMS.get("fill_epsilon") is not None else 0.001)) if bool(PARAMS.get("auto_fill", True)) else arr
direction = _d8_direction(dem_used, dx_m, dy_m)
acc_cells, down = _flow_accumulation(direction)
cell_area_km2 = dx_m * dy_m / 1e6
measure = str(PARAMS.get("measure") or "cells").lower()
out_arr = acc_cells * (cell_area_km2 if measure == "area_km2" else 1.0)
out_arr = np.where(valid, out_arr, np.nan)
unit_lbl = "km²" if measure == "area_km2" else "cells"

out_name = str(PARAMS.get("output_name") or "Flow_Accumulation")
studio.add_raster(out_arr, bounds=bounds, name=out_name, cmap=str(PARAMS.get("cmap") or "Blues"), opacity=0.88)

acc_valid = out_arr[valid]
max_acc = float(np.nanmax(acc_valid))
top_idx = np.argsort(np.where(valid, acc_cells, -1).ravel())[::-1][:12]
top_rows = []
for flat_i in top_idx:
    rr, cc = divmod(int(flat_i), w)
    if not valid[rr, cc]:
        continue
    lon = bounds[0] + (cc + 0.5) / w * (bounds[2] - bounds[0])
    lat = bounds[3] - (rr + 0.5) / h * (bounds[3] - bounds[1])
    top_rows.append({
        "排名": len(top_rows) + 1, "行": rr, "列": cc,
        "经度": round(lon, 5), "纬度": round(lat, 5),
        "上游像元数": int(acc_cells[rr, cc]),
        "汇水面积(km²)": round(float(acc_cells[rr, cc] * cell_area_km2), 4),
        "高程(m)": round(float(dem_used[rr, cc]), 2),
    })

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.8, 4.0))
im = ax1.imshow(np.log10(np.maximum(out_arr, 1e-9)) if measure == "cells" else out_arr, cmap=str(PARAMS.get("cmap") or "Blues"))
ax1.set_title("log10(Flow Accumulation)" if (lang == "en" and measure == "cells") else ("Flow Accumulation" if lang == "en" else f"流量累积分布 ({unit_lbl})"), fontsize=10, fontweight="bold")
ax1.axis("off")
fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.03, label=f"Accumulation ({unit_lbl})")
ax2.hist(np.log10(np.maximum(acc_valid, 1.0)), bins=35, color="#2563EB", edgecolor="#FFFFFF", lw=0.3)
ax2.set_xlabel("log10(Upstream Cells)" if lang == "en" else "log10(上游像元数)")
ax2.set_ylabel("Cell Count" if lang == "en" else "像元数")
ax2.set_title("Accumulation Distribution" if lang == "en" else "流量累积分布直方图", fontsize=10, fontweight="bold")
ax2.grid(True, linestyle="--", alpha=0.4)
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "t3d_flow_accumulation",
    "toolName": "流量累积分析",
    "title": f"流量累积 · 最大汇流 {max_acc:.4g} {unit_lbl}",
    "metrics": [
        {"label": "最大汇流量", "value": f"{max_acc:.4g} {unit_lbl}", "tone": "accent"},
        {"label": "平均汇流量", "value": f"{float(np.nanmean(acc_valid)):.2f} {unit_lbl}", "tone": "info"},
        {"label": "有效像元数", "value": f"{int(valid.sum()):,}", "tone": "good"},
        {"label": "量纲", "value": "汇水面积 km²" if measure == "area_km2" else "上游像元数"},
    ],
    "figures": [{"title": "流量累积空间分布与直方图", "dataUrl": fig_url}],
    "table": {"columns": ["排名", "行", "列", "经度", "纬度", "上游像元数", "汇水面积(km²)", "高程(m)"], "rows": top_rows},
    "mapLayer": out_name,
})
print(f"[Flow Accumulation 完成] 最大汇流={max_acc:.1f} {unit_lbl} | 平均={np.nanmean(acc_valid):.2f} | 输出={out_name}")
''',
    },

    # T4. Stream network & Strahler order
    {
        "id": "t3d_stream_network",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "河网提取与 Strahler 分级 (Stream Network)",
        "nameEn": "Stream Network Extraction & Strahler Order",
        "desc": "对标 ArcGIS Pro Stream Order / WhiteboxTools ExtractStreams：基于 D8 流量累积按阈值（像元数或分位数）提取河网，计算 Strahler 河流分级，输出河网栅格与可选线要素网络（河段等级、汇流像元数、长度），并统计各级河流长度、流域面积与河网密度。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "auto_fill", "label": "计算前自动填洼", "type": "boolean", "group": "河网提取设置", "default": True},
            {"key": "fill_epsilon", "label": "填洼高程增量 ε (米)", "type": "number", "group": "河网提取设置", "advanced": True, "default": 0.001, "min": 0.0, "max": 1.0, "step": 0.001},
            {"key": "threshold_mode", "label": "集水阈值模式 (Threshold Mode)", "type": "select", "group": "河网提取设置", "default": "cells", "options": [{"value": "cells", "label": "按上游像元数阈值"}, {"value": "percentile", "label": "按流量累积分位数阈值"}]},
            {"key": "threshold_cells", "label": "河网起始汇流像元数阈值", "type": "number", "group": "河网提取设置", "default": 80, "min": 2, "max": 100000, "step": 10},
            {"key": "threshold_percentile", "label": "河网起始分位数 (%)", "type": "number", "group": "河网提取设置", "advanced": True, "default": 92.0, "min": 50.0, "max": 99.9, "step": 0.5},
            {"key": "vectorize", "label": "同步生成线要素河网图层", "type": "boolean", "group": "输出选项", "default": True},
            {"key": "output_name", "label": "输出河网栅格名称", "type": "text", "default": "Stream_Network"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": HYDRO_HELPER + "\n" + JOURNAL_FIG_HELPER + '''

# =============================================================================
# 河网提取与 Strahler 分级 (Stream Network + Strahler Order)
# =============================================================================
from collections import deque
import geopandas as gpd
from shapely.geometry import LineString

arr, bounds, h, w, dx_m, dy_m = _read_dem(studio, PARAMS)
valid = np.isfinite(arr)
if int(valid.sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
dem_used = _priority_flood_fill(arr, float(PARAMS.get("fill_epsilon") if PARAMS.get("fill_epsilon") is not None else 0.001)) if bool(PARAMS.get("auto_fill", True)) else arr
direction = _d8_direction(dem_used, dx_m, dy_m)
acc, down = _flow_accumulation(direction)

tmode = str(PARAMS.get("threshold_mode") or "cells").lower()
if tmode == "percentile":
    pct = float(PARAMS.get("threshold_percentile") or 92.0)
    thr = float(np.percentile(acc[valid], pct))
    thr_note = f"P{pct:g} 分位阈值 = {thr:g} 像元"
else:
    thr = max(1.0, float(PARAMS.get("threshold_cells") or 80))
    thr_note = f"上游像元阈值 = {thr:g}"
stream_mask = valid & (acc >= thr)
n_stream = int(stream_mask.sum())
if n_stream == 0:
    raise ValueError(f"阈值过高未提取到河网（{thr_note}），请降低阈值。")

# Strahler 分级：拓扑顺序处理 D8 有向无环图
n = h * w
mask_flat = stream_mask.ravel()
dir_flat = direction.ravel()
acc_flat = acc.ravel()
down_flat = down
indeg = np.zeros(n, dtype=np.int32)
np.add.at(indeg, down_flat[down_flat >= 0], 1)
order = np.zeros(n, dtype=np.uint8)
q = deque(int(i) for i in np.flatnonzero(indeg == 0))
# 方向反向查找表：对像元 i，上游邻居 j = i - offset(code) 且 direction[j] == code
while q:
    i = q.popleft()
    if mask_flat[i]:
        r, c = divmod(i, w)
        ups = []
        for code, (dr, dc) in _D8_OFFSETS.items():
            jr, jc = r - dr, c - dc
            if 0 <= jr < h and 0 <= jc < w:
                j = jr * w + jc
                if mask_flat[j] and dir_flat[j] == code and order[j] > 0:
                    ups.append(int(order[j]))
        if not ups:
            order[i] = 1
        else:
            mx = max(ups)
            order[i] = (mx + 1) if ups.count(mx) >= 2 else mx
    d = int(down_flat[i])
    if d >= 0:
        indeg[d] -= 1
        if indeg[d] == 0:
            q.append(d)

order_map = order.reshape(h, w).astype(np.float64)
order_map = np.where(stream_mask, order_map, 0.0)
out_name = str(PARAMS.get("output_name") or "Stream_Network")
studio.add_raster(np.where(stream_mask, order_map, np.nan), bounds=bounds, name=out_name, cmap="Blues", opacity=0.9)

# 河段线要素：每个河网像元连向流向像元
vec_flag = bool(PARAMS.get("vectorize", True))
max_seg = 40000
seg_count = 0
line_records = []
if vec_flag:
    rr, cc = np.nonzero(stream_mask)
    for r0, c0 in zip(rr.tolist(), cc.tolist()):
        i = r0 * w + c0
        d = int(down_flat[i])
        if d < 0:
            continue
        r1, c1 = divmod(d, w)
        if not stream_mask[r1, c1]:
            continue
        lon0 = bounds[0] + (c0 + 0.5) / w * (bounds[2] - bounds[0])
        lat0 = bounds[3] - (r0 + 0.5) / h * (bounds[3] - bounds[1])
        lon1 = bounds[0] + (c1 + 0.5) / w * (bounds[2] - bounds[0])
        lat1 = bounds[3] - (r1 + 0.5) / h * (bounds[3] - bounds[1])
        line_records.append({
            "strahler": int(order[i]),
            "acc_cells": int(acc[r0, c0]),
            "length_m": round(float(np.hypot((c1 - c0) * dx_m, (r1 - r0) * dy_m)), 2),
            "geometry": LineString([(lon0, lat0), (lon1, lat1)]),
        })
        seg_count += 1
        if seg_count >= max_seg:
            break
    if line_records:
        stream_gdf = gpd.GeoDataFrame(line_records, crs="EPSG:4326")
        studio.add_layer(stream_gdf, name=f"{out_name}_Lines", color_by="strahler", cmap="Blues", opacity=0.85, stroke_width=1.6)
    else:
        vec_flag = False

# 统计
cell_area_km2 = dx_m * dy_m / 1e6
basin_area_km2 = float(int(valid.sum()) * cell_area_km2)
order_rows = []
order_2d = order.reshape(h, w)
for o in sorted(set(order_2d[stream_mask].tolist())):
    m = stream_mask & (order_2d == o)
    n_cells = int(m.sum())
    seg_len_km = float(n_cells * math.hypot(dx_m, dy_m) / 1000.0) if n_cells else 0.0
    order_rows.append({"Strahler 等级": int(o), "河网像元数": n_cells, "估算河长(km)": round(seg_len_km, 3), "河网密度(km/km²)": round(seg_len_km / max(1e-9, basin_area_km2), 4)})
max_order = int(order_2d[stream_mask].max()) if n_stream else 0
total_stream_km = float(sum(r["估算河长(km)"] for r in order_rows))
density = total_stream_km / max(1e-9, basin_area_km2)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.8, 4.0))
ax1.imshow(np.where(valid, dem_used, np.nan), cmap="terrain")
ax1.imshow(np.where(stream_mask, order_map, np.nan), cmap="Blues", vmin=0, vmax=max(1, max_order))
ax1.set_title(f"Stream Network (order ≤ {max_order})" if lang == "en" else f"河网与 Strahler 分级 (最高 {max_order} 级)", fontsize=10, fontweight="bold")
ax1.axis("off")
ax2.bar([str(r["Strahler 等级"]) for r in order_rows], [r["估算河长(km)"] for r in order_rows], color="#2563EB", edgecolor="#1E293B", lw=0.5)
ax2.set_xlabel("Strahler Order" if lang == "en" else "Strahler 河流等级")
ax2.set_ylabel("Stream Length (km)" if lang == "en" else "河长 (km)")
ax2.set_title("Stream Length by Order" if lang == "en" else "各级河流长度分布", fontsize=10, fontweight="bold")
ax2.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "t3d_stream_network",
    "toolName": "河网提取与 Strahler 分级",
    "title": f"河网提取 · {n_stream:,} 像元 · 最高 {max_order} 级",
    "metrics": [
        {"label": "河网像元数", "value": f"{n_stream:,}", "tone": "accent"},
        {"label": "最高 Strahler 等级", "value": max_order, "tone": "good"},
        {"label": "估算河网总长", "value": f"{total_stream_km:.2f} km", "tone": "info"},
        {"label": "河网密度", "value": f"{density:.3f} km/km²"},
    ],
    "figures": [{"title": "河网分级与各级河长", "dataUrl": fig_url}],
    "table": {"columns": ["Strahler 等级", "河网像元数", "估算河长(km)", "河网密度(km/km²)"], "rows": order_rows},
    "mapLayer": out_name,
})
print(f"[Stream Network 完成] {thr_note} | 河网像元={n_stream:,} | 最高等级={max_order} | 总长≈{total_stream_km:.2f} km | 密度={density:.3f} | 输出={out_name}")
''',
    },

    # T5. Watershed delineation
    {
        "id": "t3d_watershed",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "流域/集水区划分 (Watershed Delineation)",
        "nameEn": "Watershed Delineation",
        "desc": "对标 ArcGIS Pro Watershed：由 D8 流向逆流追踪划分集水区；可提供倾泻点 (Pour Points) 矢量图层精确划分各点上游流域，未提供时自动识别流量累积超过阈值的出口像元，输出流域编号栅格、可选矢量面与各流域面积/出口位置/平均高程/最大汇流统计。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "auto_fill", "label": "计算前自动填洼", "type": "boolean", "group": "流域设置", "default": True},
            {"key": "fill_epsilon", "label": "填洼高程增量 ε (米)", "type": "number", "group": "流域设置", "advanced": True, "default": 0.001, "min": 0.0, "max": 1.0, "step": 0.001},
            {"key": "pour_layer", "label": "倾泻点/出水口图层 (点，可选；留空=自动识别)", "type": "vector_layer"},
            {"key": "min_outlet_cells", "label": "自动模式最小出口汇流像元数", "type": "number", "group": "流域设置", "default": 10, "min": 1, "max": 10000, "step": 5},
            {"key": "vectorize", "label": "同步矢量化流域面图层", "type": "boolean", "group": "输出选项", "default": False},
            {"key": "output_name", "label": "输出流域栅格名称", "type": "text", "default": "Watershed"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": HYDRO_HELPER + "\n" + JOURNAL_FIG_HELPER + '''

# =============================================================================
# 流域/集水区划分 (Watershed Delineation — D8 逆流追踪)
# =============================================================================
import geopandas as gpd
import pandas as pd

arr, bounds, h, w, dx_m, dy_m = _read_dem(studio, PARAMS)
valid = np.isfinite(arr)
if int(valid.sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
dem_used = _priority_flood_fill(arr, float(PARAMS.get("fill_epsilon") if PARAMS.get("fill_epsilon") is not None else 0.001)) if bool(PARAMS.get("auto_fill", True)) else arr
direction = _d8_direction(dem_used, dx_m, dy_m)
acc, down = _flow_accumulation(direction)
cell_area_km2 = dx_m * dy_m / 1e6
minx, miny, maxx, maxy = bounds

# 出口像元列表: (row, col, name)
outlets = []
pour_name = str(PARAMS.get("pour_layer") or "").strip()
if pour_name:
    pg = studio.get_layer(pour_name).to_crs("EPSG:4326")
    pg = pg[pg.geometry.notna() & ~pg.geometry.is_empty]
    for i, row in pg.reset_index(drop=True).iterrows():
        pt = row.geometry if row.geometry.geom_type == "Point" else row.geometry.centroid
        c = int((pt.x - minx) / max(1e-12, maxx - minx) * w)
        r = int((maxy - pt.y) / max(1e-12, maxy - miny) * h)
        if 0 <= r < h and 0 <= c < w:
            nm = ""
            for cand in ("name", "Name", "NAME", "id", "ID", "pour_id"):
                if cand in pg.columns:
                    nm = str(row[cand]); break
            if not nm:
                nm = f"Outlet_{i + 1}"
            outlets.append((r, c, nm))
    if not outlets:
        raise ValueError("倾泻点图层没有落在 DEM 范围内的点。")
    mode_note = f"用户倾泻点 ({len(outlets)} 个)"
else:
    min_acc = float(PARAMS.get("min_outlet_cells") or 10)
    cand = np.argwhere(valid & (direction == 0) & (acc >= min_acc))
    if cand.shape[0] == 0:
        cand = np.argwhere(valid & (direction == 0))
    if cand.shape[0] == 0:
        cand = np.argwhere(valid & (acc == np.nanmax(acc)))
    cand = cand[np.argsort(-acc[cand[:, 0], cand[:, 1]])][:60]
    for k, (r, c) in enumerate(cand.tolist()):
        outlets.append((int(r), int(c), f"Auto_{k + 1}"))
    mode_note = f"自动出口识别 (汇流≥{min_acc:g} 像元，取前 {len(outlets)} 个)"

# 逐出口逆流 BFS 标记流域（已归属像元不重复覆盖）
basin = np.zeros((h, w), dtype=np.int32)
basin_rows = []
for bid, (r0, c0, nm) in enumerate(outlets, start=1):
    if basin[r0, c0] != 0:
        continue
    stack = [(r0, c0)]
    basin[r0, c0] = bid
    visited_cells = []
    while stack:
        r, c = stack.pop()
        visited_cells.append((r, c))
        for code, (dr, dc) in _D8_OFFSETS.items():
            jr, jc = r - dr, c - dc
            if 0 <= jr < h and 0 <= jc < w and basin[jr, jc] == 0 and direction[jr, jc] == code:
                basin[jr, jc] = bid
                stack.append((jr, jc))
    n_cells = len(visited_cells)
    if n_cells == 0:
        basin[r0, c0] = 0
        continue
    vals = dem_used[basin == bid]
    lon0 = minx + (c0 + 0.5) / w * (maxx - minx)
    lat0 = maxy - (r0 + 0.5) / h * (maxy - miny)
    basin_rows.append({
        "流域编号": bid, "流域名称": nm,
        "面积(km²)": round(n_cells * cell_area_km2, 5),
        "像元数": n_cells,
        "出口行": r0, "出口列": c0,
        "出口经度": round(lon0, 5), "出口纬度": round(lat0, 5),
        "出口汇流像元": int(acc[r0, c0]),
        "平均高程(m)": round(float(np.nanmean(vals)), 2),
    })

if not basin_rows:
    raise ValueError("未能划分任何流域，请检查 DEM 与倾泻点位置。")

out_name = str(PARAMS.get("output_name") or "Watershed")
class_map = {int(r["流域编号"]): f"{r['流域名称']} ({r['面积(km²)']:.2f} km²)" for r in basin_rows}
studio.add_raster(np.where(basin > 0, basin.astype(np.float64), np.nan), bounds=bounds, name=out_name, render_mode="categorical", class_names=class_map, cmap="tab20", opacity=0.82)

scene_name = out_name
if bool(PARAMS.get("vectorize", False)):
    from rasterio.features import shapes as rio_shapes
    from rasterio.transform import from_bounds
    from shapely.geometry import shape as shp_shape
    tf = from_bounds(*bounds, w, h)
    recs = []
    for geom_dict, val in rio_shapes(basin.astype(np.float32), mask=(basin > 0), transform=tf):
        g = shp_shape(geom_dict)
        if g.is_empty:
            continue
        recs.append({"basin_id": int(val), "area_km2": round(float(g.area) * 111320.0 * 110540.0 * max(0.001, np.cos(np.radians((miny + maxy) / 2))) / 1.0, 5), "geometry": g})
    if recs:
        pgdf = gpd.GeoDataFrame(recs, crs="EPSG:4326")
        pgdf = pgdf.merge(pd.DataFrame(basin_rows)[["流域编号", "流域名称"]], left_on="basin_id", right_on="流域编号", how="left").drop(columns=["流域编号"])
        studio.add_layer(pgdf, name=f"{out_name}_Polygons", color_by="area_km2", cmap="Blues", opacity=0.30, stroke_width=1.5)

dpi, lang = _setup_journal_style(PARAMS)
top_b = sorted(basin_rows, key=lambda r: -r["面积(km²)"])[:25]
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.0, 4.1))
ax1.imshow(np.where(valid, dem_used, np.nan), cmap="terrain", alpha=0.85)
ax1.imshow(np.where(basin > 0, basin.astype(float), np.nan), cmap="tab20", alpha=0.55)
ax1.set_title(f"Watersheds (n={len(basin_rows)})" if lang == "en" else f"流域划分结果 ({len(basin_rows)} 个流域)", fontsize=10, fontweight="bold")
ax1.axis("off")
ax2.barh([r["流域名称"] for r in top_b][::-1], [r["面积(km²)"] for r in top_b][::-1], color="#0EA5E9", edgecolor="#1E293B", lw=0.5)
ax2.set_xlabel("Basin Area (km²)" if lang == "en" else "流域面积 (km²)")
ax2.set_title("Watershed Area Ranking" if lang == "en" else "流域面积排序", fontsize=10, fontweight="bold")
ax2.grid(True, axis="x", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

total_area = float(sum(r["面积(km²)"] for r in basin_rows))
largest = top_b[0]
studio.emit_analytics({
    "toolId": "t3d_watershed",
    "toolName": "流域/集水区划分",
    "title": f"流域划分 · {len(basin_rows)} 个流域 · 最大 {largest['面积(km²)']:.2f} km²",
    "metrics": [
        {"label": "流域数量", "value": len(basin_rows), "tone": "accent"},
        {"label": "最大流域面积", "value": f"{largest['面积(km²)']:.3f} km²", "tone": "good"},
        {"label": "流域覆盖总面积", "value": f"{total_area:.3f} km²", "tone": "info"},
        {"label": "出口识别方式", "value": mode_note},
    ],
    "figures": [{"title": "流域划分与面积排序", "dataUrl": fig_url}],
    "table": {"columns": list(basin_rows[0].keys()), "rows": basin_rows[:60]},
    "mapLayer": out_name,
})
print(f"[Watershed 完成] {mode_note} | 流域数={len(basin_rows)} | 最大={largest['面积(km²)']:.3f} km² | 总面积={total_area:.3f} km² | 输出={out_name}")
''',
    },

    # T6. Viewshed
    {
        "id": "t3d_viewshed",
        "category": "terrain_3d",
        "subcategory": "水文分析与地形建模",
        "name": "视域分析 (Viewshed — 通视域/可见性)",
        "nameEn": "Viewshed Analysis",
        "desc": "对标 ArcGIS Pro Viewshed / Observer Points：以 DEM 与观察点图层为基础，沿径向射线追踪视线坡度判定每个像元是否可见，支持观察者高度、目标高度、分析半径、地球曲率与大气折光改正 (k=0.13)，多点观察可输出可见次数栅格、可见面积占比与观察点明细表。",
        "paramsSchema": [
            {"key": "dem_layer", "label": "输入 DEM 高程栅格", "type": "raster_layer", "required": True},
            {"key": "dem_band", "label": "高程波段号", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "observer_layer", "label": "观察点图层 (Points)", "type": "vector_layer", "required": True},
            {"key": "observer_height_m", "label": "观察者/视点高度 (米，如 1.7)", "type": "number", "group": "视域参数", "default": 1.7, "min": 0.0, "max": 500.0, "step": 0.1},
            {"key": "target_height_m", "label": "目标高度 (米，如建筑/树高)", "type": "number", "group": "视域参数", "default": 0.0, "min": 0.0, "max": 500.0, "step": 0.5},
            {"key": "radius_m", "label": "分析半径 (米，0=全图范围)", "type": "number", "group": "视域参数", "default": 1500.0, "min": 0.0, "step": 100.0},
            {"key": "curvature_correction", "label": "启用地球曲率与大气折光改正", "type": "boolean", "group": "视域参数", "advanced": True, "default": True},
            {"key": "refraction_k", "label": "大气折光系数 k", "type": "number", "group": "视域参数", "advanced": True, "default": 0.13, "min": 0.0, "max": 0.3, "step": 0.01},
            {"key": "sample_pixel_step", "label": "射线采样步长 (像元)", "type": "number", "group": "视域参数", "advanced": True, "default": 0.5, "min": 0.25, "max": 2.0, "step": 0.25},
            {"key": "output_name", "label": "输出视域栅格名称", "type": "text", "default": "Viewshed"},
            *JOURNAL_PLOT_PARAMS,
        ],
        "defaultCode": JOURNAL_FIG_HELPER + '''

# =============================================================================
# 视域分析 (Viewshed — 径向射线视线坡度追踪 + 曲率/折光改正)
# =============================================================================
import math
import numpy as np
import geopandas as gpd
from scipy.ndimage import map_coordinates

arr, bounds, _meta = studio.get_raster_array(PARAMS["dem_layer"], band=int(PARAMS.get("dem_band") or 1))
dem = arr.astype(np.float64)
h, w = dem.shape
valid = np.isfinite(dem)
if int(valid.sum()) < 9:
    raise ValueError("DEM 有效像元过少。")
minx, miny, maxx, maxy = bounds
mid_lat = (miny + maxy) / 2.0
dx_m = abs(maxx - minx) / max(1, w) * 111320.0 * math.cos(math.radians(mid_lat))
dy_m = abs(maxy - miny) / max(1, h) * 110540.0
dem_fill = np.where(valid, dem, float(np.nanmedian(dem)))

obs = studio.get_layer(PARAMS["observer_layer"]).to_crs("EPSG:4326")
obs = obs[obs.geometry.notna() & ~obs.geometry.is_empty]
if len(obs) == 0:
    raise ValueError("观察点图层没有有效点。")

obs_h = max(0.0, float(PARAMS.get("observer_height_m") or 0.0))
tgt_h = max(0.0, float(PARAMS.get("target_height_m") or 0.0))
radius = float(PARAMS.get("radius_m") or 0.0)
use_curve = bool(PARAMS.get("curvature_correction", True))
k_ref = float(PARAMS.get("refraction_k") or 0.13)
step_px = max(0.25, float(PARAMS.get("sample_pixel_step") or 0.5))
R_EARTH = 6371000.0

visible_count = np.zeros((h, w), dtype=np.int32)
observer_rows = []
total_valid_cells = int(valid.sum())

for oi, geom in enumerate(obs.geometry.tolist()):
    pt = geom if geom.geom_type == "Point" else geom.centroid
    lon_o, lat_o = float(pt.x), float(pt.y)
    u = (lon_o - minx) / max(1e-12, maxx - minx) * w - 0.5   # 像元列坐标 (中心=整数)
    v = (maxy - lat_o) / max(1e-12, maxy - miny) * h - 0.5   # 像元行坐标
    if u < 0 or u > w - 1 or v < 0 or v > h - 1:
        continue
    z0 = float(map_coordinates(dem_fill, [[v], [u]], order=1, mode="nearest")[0]) + obs_h
    max_ray_m = radius if radius > 0 else float(np.hypot(w * dx_m, h * dy_m))
    min_cell_m = max(1e-6, min(dx_m, dy_m))
    n_rays = int(np.clip(round(2.0 * math.pi * max_ray_m / (min_cell_m * 1.2)), 360, 3600))
    step_m = step_px * min_cell_m
    n_steps = max(2, int(math.ceil(max_ray_m / step_m)))
    az = np.linspace(0.0, 2.0 * math.pi, n_rays, endpoint=False)
    dist = (np.arange(1, n_steps + 1, dtype=np.float64) * step_m)[None, :]   # (1, S)
    # 以观察点为原点的东向 dx 与北向 dy 位移 (米)
    dx_m_off = dist * np.sin(az)[:, None]
    dy_m_off = dist * np.cos(az)[:, None]
    col_frac = u + dx_m_off / dx_m
    row_frac = v - dy_m_off / dy_m
    # 只保留落在 DEM 范围内、且距离 ≤ max_ray_m 的样本
    in_grid = (col_frac >= 0) & (col_frac <= w - 1) & (row_frac >= 0) & (row_frac <= h - 1)
    z_s = map_coordinates(dem_fill, [np.clip(row_frac, 0, h - 1).ravel(), np.clip(col_frac, 0, w - 1).ravel()], order=1, mode="nearest").reshape(n_rays, n_steps)
    drop = np.where(use_curve, dist ** 2 * (1.0 - k_ref) / (2.0 * R_EARTH), 0.0)  # 地球曲率+折光等效高程降
    with np.errstate(divide="ignore", invalid="ignore"):
        theta_target = (z_s + tgt_h - z0 - drop) / dist
        theta_ground = (z_s - z0 - drop) / dist
    theta_target = np.where(in_grid, theta_target, -np.inf)
    theta_ground = np.where(in_grid, theta_ground, -np.inf)
    # 沿每条射线累计前方最大遮挡角（使用地面高程，不含目标高度）
    running = np.maximum.accumulate(theta_ground, axis=1)
    running_prev = np.full_like(running, -np.inf)
    running_prev[:, 1:] = running[:, :-1]
    visible = in_grid & (theta_target >= running_prev - 1e-12)
    # 观察者所在像元本身可见
    vis_obs = np.zeros((h, w), dtype=bool)
    r_idx = np.rint(row_frac[visible]).astype(np.int64)
    c_idx = np.rint(col_frac[visible]).astype(np.int64)
    ok = (r_idx >= 0) & (r_idx < h) & (c_idx >= 0) & (c_idx < w)
    vis_obs[r_idx[ok], c_idx[ok]] = True
    vis_obs[int(round(v)), int(round(u))] = True
    vis_obs &= valid
    visible_count += vis_obs.astype(np.int32)
    n_vis = int(vis_obs.sum())
    observer_rows.append({
        "观察点": oi + 1, "经度": round(lon_o, 5), "纬度": round(lat_o, 5),
        "视点高程(m)": round(float(z0), 2),
        "可见像元数": n_vis,
        "可见面积(km²)": round(n_vis * dx_m * dy_m / 1e6, 4),
        "射线数": n_rays, "采样步数": n_steps,
    })

if not observer_rows:
    raise ValueError("所有观察点均落在 DEM 范围之外。")

out_name = str(PARAMS.get("output_name") or "Viewshed")
studio.add_raster(np.where(visible_count > 0, visible_count.astype(np.float64), np.nan), bounds=bounds, name=out_name, cmap="YlGn", opacity=0.82)

vis_any = visible_count > 0
n_vis_total = int(vis_any.sum())
vis_area_km2 = n_vis_total * dx_m * dy_m / 1e6
vis_pct = n_vis_total / max(1, int(valid.sum())) * 100.0

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.8, 4.0))
im = ax1.imshow(np.where(valid, visible_count.astype(float), np.nan), cmap="YlGn", vmin=0, vmax=max(1, int(visible_count.max())))
ax1.set_title(f"Viewshed (visible {vis_area_km2:.2f} km²)" if lang == "en" else f"视域分析结果 (可见 {vis_area_km2:.2f} km²)", fontsize=10, fontweight="bold")
ax1.axis("off")
fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.03, label="Visible Observer Count" if lang == "en" else "可见观察点数")
ax2.bar([f"Obs {r['观察点']}" if lang == "en" else f"观察点 {r['观察点']}" for r in observer_rows], [r["可见面积(km²)"] for r in observer_rows], color="#10B981", edgecolor="#1E293B", lw=0.5)
ax2.set_ylabel("Visible Area (km²)" if lang == "en" else "可见面积 (km²)")
ax2.set_title("Visible Area per Observer" if lang == "en" else "各观察点可见面积", fontsize=10, fontweight="bold")
ax2.grid(True, axis="y", linestyle="--")
fig.tight_layout()
fig_url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "t3d_viewshed",
    "toolName": "视域分析",
    "title": f"视域分析 · {len(observer_rows)} 个观察点 · 可见 {vis_area_km2:.3f} km²",
    "metrics": [
        {"label": "可见面积", "value": f"{vis_area_km2:.4f} km²", "tone": "good"},
        {"label": "可见像元占比", "value": f"{vis_pct:.2f}%", "tone": "accent"},
        {"label": "观察点数量", "value": len(observer_rows), "tone": "info"},
        {"label": "视点/目标高度", "value": f"{obs_h:g} m / {tgt_h:g} m"},
    ],
    "figures": [{"title": "视域分布与各观察点可见面积", "dataUrl": fig_url}],
    "table": {"columns": list(observer_rows[0].keys()), "rows": observer_rows},
    "mapLayer": out_name,
})
print(f"[Viewshed 完成] 观察点={len(observer_rows)} | 可见像元={n_vis_total:,} | 可见面积={vis_area_km2:.4f} km² ({vis_pct:.2f}%) | 输出={out_name}")
''',
    },
]
