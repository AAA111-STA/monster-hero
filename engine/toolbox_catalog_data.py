"""
GIS Studio 3.0 — Modular Upgradable Toolbox Catalog (Spatial Production + GeoAI/OpenCV + RS Preprocessing + Hydrology).

Categories:
  1. geoai_cv   — 遥感解译与 OpenCV 视觉提取 (10 tools: LCZ / LULC / Change Detection / Building Extraction / DL Seg / OpenCV)
  2. vector     — 矢量与空间分析 (29 tools: core + projection/sampling/repair + Kriging / Geometry Attributes / Field Calc /
                  Group Stats / Multi-ring Buffer / Split / Network Analysis / Format Convert / Points Along Lines / Hull / Hydrology)
  3. rs         — 遥感图像处理与光谱 (26 tools: preprocessing / atmospheric correction / cloud mask / histogram match / enhance /
                  topographic correction / mosaic / resample / reclassify / spectral indices / pansharpen / GLCM / sampling /
                  radiometric calibration + raster<->vector conversion; duplicate LCZ/LULC/change tools merged into geoai_cv)
  4. terrain_3d — 三维地形与城市场景 (13 tools: slope/aspect/hillshade/TRI/contours/extrude/blender + Fill Sinks / D8 Flow /
                  Flow Accumulation / Stream Network / Watershed / Viewshed)
  5. analytics — spatial statistics and residual diagnostics.
  6. data_analysis — registered in toolbox_registry from analytics_tools and analytics_hub.

Plus persisted user/AI-agent custom tools stored in `data/custom_tools/custom_tools.json`.
"""

from __future__ import annotations

from toolbox_modules import TOOLBOX_CATEGORIES
from toolbox_modules.cat_analytics import ANALYTICS_TOOLS
from toolbox_modules.cat_geoai_cv import GEOAI_CV_TOOLS
from toolbox_modules.cat_accuracy import ACCURACY
from toolbox_modules.cat_rs import RS_TOOLS
from toolbox_modules.cat_rs_extra import RS_EXTRA_TOOLS
from toolbox_modules.cat_rs_convert import RS_CONVERT_TOOLS
from toolbox_modules.cat_rs_preprocess import RS_PREPROCESS_TOOLS
from toolbox_modules.cat_terrain_native import TERRAIN_3D_TOOLS
from toolbox_modules.cat_terrain_pro import TERRAIN_PRO_TOOLS
from toolbox_modules.cat_vector import VECTOR_TOOLS
from toolbox_modules.cat_vector_extra import VECTOR_EXTRA_TOOLS
from toolbox_modules.cat_vector_pro import VECTOR_PRO_TOOLS

# Duplicate tools that overlap with geoai_cv counterparts are hidden from the catalog:
#   rs_lcz / rs_lulc_supervised / rs_unsupervised -> cv_lcz_classify / cv_lulc_supervised / cv_lulc_unsupervised
#   rs_change_detection -> cv_lulc_change (covers post-classification matrix & continuous CVA)
_DEDUP_EXCLUDED_IDS = {"rs_lcz", "rs_lulc_supervised", "rs_unsupervised", "rs_change_detection"}

BUILTIN_TOOLS = [
    t for t in [
        *GEOAI_CV_TOOLS[:3], ACCURACY, *GEOAI_CV_TOOLS[3:],
        *VECTOR_TOOLS,
        *VECTOR_EXTRA_TOOLS,
        *VECTOR_PRO_TOOLS,
        *RS_TOOLS,
        *RS_EXTRA_TOOLS,
        *RS_PREPROCESS_TOOLS,
        *RS_CONVERT_TOOLS,
        *TERRAIN_3D_TOOLS,
        *TERRAIN_PRO_TOOLS,
        *ANALYTICS_TOOLS,
    ] if t.get("id") not in _DEDUP_EXCLUDED_IDS
]
