"""
GIS Studio 3.0 — Shared Native-GIS Parameter Schemas & Publication-Grade Python Helpers.

Provides:
  - Reusable ArcGIS Pro / QGIS / ENVI parameter definitions (grouped into Core & Advanced/Environment)
  - Bilingual Academic Journal Matplotlib font & figure styling helper
    (English: Times New Roman / Arial; Chinese: 宋体 SimSun / 黑体 SimHei / 仿宋 FangSong / 楷体 KaiTi / 微软雅黑)
  - Official PySAL (`libpysal.weights`) Spatial Weights Matrix builder snippet
"""

from __future__ import annotations
from typing import Any

TOOLBOX_CATEGORIES: list[dict[str, str]] = [
    {"id": "geoai_cv", "name": "遥感解译与 OpenCV 视觉提取", "nameEn": "LCZ / LULC / Segmentation & OpenCV", "color": "#A78BFA"},
    {"id": "vector", "name": "矢量与空间分析", "nameEn": "Vector & Spatial Analysis", "color": "#38BDF8"},
    {"id": "rs", "name": "遥感图像处理与光谱", "nameEn": "Remote Sensing & Spectral", "color": "#10B981"},
    {"id": "terrain_3d", "name": "三维地形与城市场景", "nameEn": "3D Terrain & Urban Scenes", "color": "#F59E0B"},
    {"id": "analytics", "name": "空间统计与空间计量", "nameEn": "Spatial Statistics & Econometrics", "color": "#F472B6"},
]

# Reusable Bilingual Journal Typography & DPI Parameters (Advanced Group)
JOURNAL_PLOT_PARAMS: list[dict[str, Any]] = [
    {
        "key": "font_preset",
        "label": "期刊中英字体预设 (Font Preset)",
        "type": "select",
        "group": "科研出图与字体",
        "advanced": True,
        "default": "tnr_simsun",
        "options": [
            {"value": "tnr_simsun", "label": "Times New Roman + 宋体 (经典衬线期刊)"},
            {"value": "arial_simhei", "label": "Arial + 黑体 (Nature/SCI 无衬线)"},
            {"value": "arial_yahei", "label": "Arial + 微软雅黑 (高清晰无衬线)"},
            {"value": "tnr_fangsong", "label": "Times New Roman + 仿宋 (中文核心)"},
            {"value": "tnr_kaiti", "label": "Times New Roman + 楷体"},
            {"value": "tnr_only", "label": "Times New Roman (纯英文)"},
            {"value": "arial_only", "label": "Arial (纯英文)"},
        ],
    },
    {
        "key": "chart_lang",
        "label": "图表标注语言 (Figure Language)",
        "type": "select",
        "group": "科研出图与字体",
        "advanced": True,
        "default": "zh",
        "options": [
            {"value": "zh", "label": "中文标注 (中英双语期刊)"},
            {"value": "en", "label": "English Labels (SCI/SSCI)"},
        ],
    },
    {
        "key": "dpi",
        "label": "导出分辨率 (DPI)",
        "type": "select",
        "group": "科研出图与字体",
        "advanced": True,
        "default": "300",
        "options": [
            {"value": "220", "label": "220 DPI (快速预览)"},
            {"value": "300", "label": "300 DPI (期刊标准)"},
            {"value": "600", "label": "600 DPI (高精印刷)"},
        ],
    },
]

# Reusable Official PySAL Spatial Weights Matrix Parameters
SPATIAL_WEIGHTS_PARAMS: list[dict[str, Any]] = [
    {
        "key": "weights_type",
        "label": "空间权重矩阵 (Spatial Weights)",
        "type": "select",
        "group": "空间权重与检验",
        "default": "queen",
        "options": [
            {"value": "queen", "label": "Queen 邻接 (共享边或顶点，面图层首选)"},
            {"value": "rook", "label": "Rook 邻接 (仅共享边)"},
            {"value": "knn", "label": "K 最近邻 (K-Nearest Neighbors)"},
            {"value": "distance_band", "label": "固定距离阈值带 (Distance Band)"},
            {"value": "idw", "label": "反距离权重核 (Inverse Distance Kernel)"},
        ],
    },
    {
        "key": "k_neighbors",
        "label": "K 近邻数 (KNN/IDW 时生效)",
        "type": "number",
        "group": "空间权重与检验",
        "default": 6,
        "min": 2,
        "max": 50,
        "step": 1,
    },
    {
        "key": "distance_m",
        "label": "距离带宽阈值 (米，0=自动最小连通)",
        "type": "number",
        "group": "空间权重与检验",
        "advanced": True,
        "default": 0,
        "min": 0,
        "step": 100,
    },
    {
        "key": "idw_power",
        "label": "反距离衰减幂次 (IDW Power)",
        "type": "number",
        "group": "空间权重与检验",
        "advanced": True,
        "default": 1.0,
        "min": 0.5,
        "max": 4.0,
        "step": 0.5,
    },
    {
        "key": "row_standardize",
        "label": "行标准化 (Row-Standardized W)",
        "type": "boolean",
        "group": "空间权重与检验",
        "advanced": True,
        "default": True,
    },
    {
        "key": "permutations",
        "label": "蒙特卡洛置换次数 (Permutations)",
        "type": "select",
        "group": "空间权重与检验",
        "advanced": True,
        "default": "499",
        "options": [
            {"value": "99", "label": "99 次 (快速检验)"},
            {"value": "499", "label": "499 次 (标准科研)"},
            {"value": "999", "label": "999 次 (高精度论文)"},
        ],
    },
    {
        "key": "random_seed",
        "label": "随机种子 (Reproducibility Seed)",
        "type": "number",
        "group": "空间权重与检验",
        "advanced": True,
        "default": 42,
        "min": 0,
        "step": 1,
    },
]

# Reusable Vector Environment Parameters (ArcGIS Pro / QGIS Environment Settings)
VECTOR_ENV_PARAMS: list[dict[str, Any]] = [
    {
        "key": "make_valid",
        "label": "拓扑有效性自动修复 (Make Valid)",
        "type": "boolean",
        "group": "空间环境与拓扑",
        "advanced": True,
        "default": True,
    },
    {
        "key": "target_crs",
        "label": "分析/输出坐标系 (CRS)",
        "type": "crs",
        "group": "空间环境与拓扑",
        "advanced": True,
        "default": "auto_utm",
        "specialOptions": [
            {"value": "auto_utm", "label": "自动本地 UTM 米制投影 (Auto UTM)"},
        ],
        "help": "ArcGIS Pro 原生空间参考库：点击「浏览」搜索坐标系名称或 WKID，也可直接输入 EPSG:xxxx / WKT。",
    },
]

# Shared Publication-Grade Bilingual Matplotlib Figure Helper (injected into scientific tool code)
JOURNAL_FIG_HELPER = '''import io, base64
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

def _setup_journal_style(params):
    """Configure publication-grade bilingual (EN + ZH) academic journal typography & crisp white axes."""
    preset = str(params.get("font_preset") or "tnr_simsun")
    font_map = {
        "tnr_simsun": (["Times New Roman", "SimSun", "STSong", "Microsoft YaHei", "DejaVu Serif"], "stix"),
        "arial_simhei": (["Arial", "SimHei", "Microsoft YaHei", "DejaVu Sans"], "dejavusans"),
        "arial_yahei": (["Arial", "Microsoft YaHei", "SimHei", "DejaVu Sans"], "dejavusans"),
        "tnr_fangsong": (["Times New Roman", "FangSong", "SimSun", "Microsoft YaHei", "DejaVu Serif"], "stix"),
        "tnr_kaiti": (["Times New Roman", "KaiTi", "SimSun", "Microsoft YaHei", "DejaVu Serif"], "stix"),
        "tnr_only": (["Times New Roman", "SimSun", "DejaVu Serif"], "stix"),
        "arial_only": (["Arial", "Microsoft YaHei", "DejaVu Sans"], "dejavusans"),
    }
    chain, mathset = font_map.get(preset, font_map["tnr_simsun"])
    plt.rcParams.update({
        "font.family": chain,
        "font.serif": chain,
        "font.sans-serif": chain,
        "mathtext.fontset": mathset,
        "axes.unicode_minus": False,
        "figure.facecolor": "#FFFFFF",
        "axes.facecolor": "#FFFFFF",
        "axes.edgecolor": "#1E293B",
        "axes.linewidth": 0.85,
        "xtick.direction": "in",
        "ytick.direction": "in",
        "xtick.color": "#1E293B",
        "ytick.color": "#1E293B",
        "text.color": "#0F172A",
        "axes.labelcolor": "#0F172A",
        "grid.color": "#CBD5E1",
        "grid.linewidth": 0.5,
        "grid.alpha": 0.55,
    })
    return int(params.get("dpi") or 300), str(params.get("chart_lang") or "zh")

def _fig_to_data_url(fig, dpi=300):
    buf = io.BytesIO()
    with plt.rc_context({"svg.fonttype":"none"}):
        fig.savefig(buf, format="svg", dpi=dpi, bbox_inches="tight", facecolor="#FFFFFF")
    plt.close(fig)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
'''.strip()

# Shared Official PySAL Spatial Weights Matrix Builder Snippet
PYSAL_WEIGHTS_HELPER = '''def _build_spatial_weights(gdf_utm, params):
    """Build official PySAL (libpysal.weights) spatial weights matrix with island protection."""
    from libpysal import weights as lpw
    w_type = str(params.get("weights_type") or "queen").lower()
    k = max(2, min(int(params.get("k_neighbors") or 6), max(2, len(gdf_utm) - 1)))
    dist_m = float(params.get("distance_m") or 0)
    power = float(params.get("idw_power") or 1.0)
    is_poly = all(gt in ("Polygon", "MultiPolygon") for gt in gdf_utm.geometry.geom_type)

    if w_type == "queen" and is_poly:
        w = lpw.Queen.from_dataframe(gdf_utm, use_index=False, silence_warnings=True)
    elif w_type == "rook" and is_poly:
        w = lpw.Rook.from_dataframe(gdf_utm, use_index=False, silence_warnings=True)
    elif w_type == "distance_band":
        coords = np.column_stack([gdf_utm.geometry.centroid.x, gdf_utm.geometry.centroid.y])
        thresh = dist_m if dist_m > 0 else float(lpw.min_threshold_distance(coords)) * 1.01
        w = lpw.DistanceBand.from_array(coords, threshold=thresh, binary=True, silence_warnings=True)
    elif w_type == "idw":
        coords = np.column_stack([gdf_utm.geometry.centroid.x, gdf_utm.geometry.centroid.y])
        thresh = dist_m if dist_m > 0 else float(lpw.min_threshold_distance(coords)) * 1.5
        w = lpw.DistanceBand.from_array(coords, threshold=thresh, binary=False, alpha=-power, silence_warnings=True)
    else:
        w = lpw.KNN.from_dataframe(gdf_utm, k=k, use_index=False, silence_warnings=True)
        w_type = "knn"

    # Fallback to KNN if contiguity/band produced disconnected islands
    if getattr(w, "islands", None) and len(w.islands) > 0:
        w = lpw.KNN.from_dataframe(gdf_utm, k=k, use_index=False, silence_warnings=True)
        w_type = f"{w_type}->knn({k})"
    if params.get("row_standardize", True):
        w.transform = "R"
    return w, w_type
'''.strip()
