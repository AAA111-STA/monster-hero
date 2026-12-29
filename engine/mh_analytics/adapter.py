"""
GIS Studio 3.0 <-> Monster Hero GIS Agent Native Analytics Adapter.

Feeds any live loaded Vector (GeoDataFrame) or Raster (GeoTIFF / NumPy) layer
into Monster Hero's exact `analytics_scientific.py` & `gis_analytics.py` engines,
returning the authentic `analyticsSpec` JSON rendered 1:1 by Monster Hero's
native `analytics.html` + `analytics-charts.js` + `analytics-scientific.js` + `analytics-editor.js`.
"""

from __future__ import annotations

import base64
import math
import tempfile
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from . import analytics_export, analytics_scientific, gis_analytics


def _clean_val(v: Any) -> Any:
    if v is None:
        return None
    if isinstance(v, (bool, str, int)):
        return v
    if isinstance(v, (float, np.floating)):
        fv = float(v)
        return None if (math.isnan(fv) or math.isinf(fv)) else fv
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.bool_):
        return bool(v)
    try:
        if pd.isna(v):
            return None
    except Exception:
        pass
    return str(v)


def _records_from_gdf(gdf: Any, where: str = "") -> tuple[list[dict[str, Any]], list[str], list[str], list[str]]:
    df = pd.DataFrame(gdf.drop(columns=[gdf.geometry.name], errors="ignore")).reset_index(drop=True)
    df["_oid"] = np.arange(len(df), dtype=int)
    if where and where.strip():
        try:
            df = df.query(where.strip())
        except Exception as exc:
            raise ValueError(f"属性筛选表达式错误 ({where}): {exc}") from exc

    non_oid = [str(c) for c in df.columns if c != "_oid"]
    numeric_cols: list[str] = []
    cat_cols: list[str] = []
    for c in non_oid:
        if pd.api.types.is_numeric_dtype(df[c]):
            if pd.to_numeric(df[c], errors="coerce").dropna().shape[0] > 0:
                numeric_cols.append(c)
        else:
            cat_cols.append(c)

    records: list[dict[str, Any]] = []
    for _, row in df.iterrows():
        rec = {"_oid": int(row["_oid"])}
        for c in non_oid:
            rec[c] = _clean_val(row[c])
        records.append(rec)
    return records, non_oid, numeric_cols, cat_cols


def build_layer_mh_spec(
    studio: Any,
    layer_id_or_name: str,
    *,
    mode: str = "auto",
    field: str | None = None,
    y_field: str | None = None,
    group_field: str | None = None,
    fields: list[str] | None = None,
    band: int = 1,
    bins: int = 24,
    data_kind: str = "auto",
    where: str = "",
) -> dict[str, Any]:
    """Compute an authentic Monster Hero `analyticsSpec` for any loaded Vector or Raster layer."""
    name = studio._layer_id_to_name.get(layer_id_or_name) or (
        layer_id_or_name if layer_id_or_name in studio._layers else None
    )
    if not name or name not in studio._layers:
        raise KeyError(f"未找到图层：{layer_id_or_name}")

    layer_meta = studio._layers[name]
    layer_type = layer_meta.get("layerType", "vector")
    analysis_id = f"mh_{layer_meta['id']}_{uuid.uuid4().hex[:6]}"

    # ------------------------- VECTOR LAYER -------------------------
    if layer_type == "vector" and name in studio._layer_gdfs:
        gdf = studio._layer_gdfs[name]
        records, all_fields, numeric_fields, cat_fields = _records_from_gdf(gdf, where=where)
        if not all_fields:
            raise ValueError(f"矢量图层「{name}」不包含可统计属性字段。")

        active_field = field if (field and field in all_fields) else (
            numeric_fields[0] if numeric_fields else all_fields[0]
        )
        eff_mode = mode
        if eff_mode == "auto":
            if active_field in numeric_fields:
                eff_mode = "distribution"
            else:
                eff_mode = "category"

        # Mode 1: Multi-variable Correlation Matrix + 3D Matrix + Scatter + 95% CI + 2D Density
        if eff_mode == "correlation" and len(numeric_fields) >= 2:
            chosen = [f for f in (fields or []) if f in numeric_fields]
            if len(chosen) < 2:
                if active_field in numeric_fields and y_field and y_field in numeric_fields and y_field != active_field:
                    chosen = [active_field, y_field]
                else:
                    chosen = numeric_fields[: min(10, len(numeric_fields))]
            req = {
                "analysisType": "correlation_matrix" if len(chosen) > 2 else "spatial_regression",
                "title": f"{name} · 多变量相关性分析" if len(chosen) > 2 else f"{name} · {chosen[0]} 与 {chosen[1]} 回归散点",
                "layerName": name,
                "records": records,
                "fields": chosen,
                "xField": chosen[0],
                "yField": chosen[1],
            }
            out = analytics_scientific.analyze_correlation(req)
            sp = out["analyticsSpec"]
            sp["analysisId"] = analysis_id
            sp["availableFields"] = numeric_fields
            sp["filterSupported"] = True
            sp["where"] = where
            return {
                "ok": True,
                "layerId": layer_meta["id"],
                "layerName": name,
                "layerType": "vector",
                "mode": "correlation",
                "allFields": all_fields,
                "numericFields": numeric_fields,
                "categoricalFields": cat_fields,
                "activeField": chosen[0],
                "yField": chosen[1],
                "analyticsSpec": sp,
            }

        # Mode 2: Categorical Breakdown (Ranked Bar, Donut, Treemap, Stacked Bar)
        if eff_mode == "category" or active_field in cat_fields:
            val_field = y_field if (y_field and y_field in numeric_fields) else None
            req = {
                "title": f"{name} · {active_field} 分类汇总统计",
                "layerName": name,
                "records": records,
                "categoryField": active_field,
                "valueField": val_field,
                "agg": "sum" if val_field else "count",
                "unit": val_field or "要素数",
            }
            out = gis_analytics.analyze_category_breakdown(req)
            sp = out["analyticsSpec"]
            sp["analysisId"] = analysis_id
            sp["availableFields"] = all_fields
            sp["filterSupported"] = True
            sp["where"] = where
            return {
                "ok": True,
                "layerId": layer_meta["id"],
                "layerName": name,
                "layerType": "vector",
                "mode": "category",
                "allFields": all_fields,
                "numericFields": numeric_fields,
                "categoricalFields": cat_fields,
                "activeField": active_field,
                "analyticsSpec": sp,
            }

        # Mode 3: Numeric Distribution (Histogram+CDF + Violin+Box + Publication Boxplot + KDE + Optional Grouped Compare)
        vals = pd.to_numeric(pd.Series([r.get(active_field) for r in records]), errors="coerce").dropna().to_numpy(dtype=np.float64)
        vals = vals[np.isfinite(vals)]
        if vals.size == 0:
            raise ValueError(f"字段「{active_field}」无有效数值。")

        valid_group = group_field if (group_field and group_field in cat_fields) else None
        if valid_group:
            req = {
                "title": f"{name} · {active_field} 按 {valid_group} 分组分布比较",
                "layerName": name,
                "records": records,
                "valueField": active_field,
                "groupField": valid_group,
                "seriesField": valid_group,
                "unit": active_field,
            }
            out = analytics_scientific.analyze_distribution_compare(req)
            sp = out["analyticsSpec"]
            # Prepend overall Histogram + CDF chart as well
            counts, edges = np.histogram(vals, bins=max(5, min(60, int(bins or 20))))
            hist_chart = {
                "id": "histogram_cdf",
                "type": "scientific_histogram",
                "tabLabel": "直方图与CDF",
                "title": f"{name} · {active_field} 频数直方图与累积分布",
                "xLabel": active_field,
                "yLabel": "要素数",
                "edges": edges.tolist(),
                "counts": counts.astype(int).tolist(),
                "cdf": (np.cumsum(counts) / max(1, len(vals)) * 100.0).tolist(),
            }
            sp["charts"] = [hist_chart] + list(sp.get("charts") or [])
        else:
            oids = [r["_oid"] for r in records if isinstance(r.get(active_field), (int, float)) and math.isfinite(float(r[active_field]))]
            item = analytics_scientific.distribution_item(vals, active_field, group="", series=active_field, oids=oids)
            counts, edges = np.histogram(vals, bins=max(5, min(60, int(bins or 20))))
            hist_rows = [
                {
                    "binRange": f"{edges[i]:.4g}–{edges[i + 1]:.4g}",
                    "count": int(c),
                    "pct": round(float(c / max(1, len(vals)) * 100.0), 2),
                    "cumPct": round(float(np.sum(counts[: i + 1]) / max(1, len(vals)) * 100.0), 2),
                    "_oids": [
                        r["_oid"]
                        for r in records
                        if isinstance(r.get(active_field), (int, float))
                        and (edges[i] <= float(r[active_field]) <= edges[i + 1] if i == len(counts) - 1 else edges[i] <= float(r[active_field]) < edges[i + 1])
                    ][:200],
                }
                for i, c in enumerate(counts)
            ]
            charts: list[dict[str, Any]] = [
                {
                    "id": "histogram_cdf",
                    "type": "scientific_histogram",
                    "tabLabel": "直方图与CDF",
                    "title": f"{name} · {active_field} 数值分布直方图与 CDF",
                    "xLabel": active_field,
                    "yLabel": "要素数",
                    "edges": edges.tolist(),
                    "counts": counts.astype(int).tolist(),
                    "cdf": (np.cumsum(counts) / max(1, len(vals)) * 100.0).tolist(),
                },
                {
                    "id": "violin_box",
                    "type": "violin_box",
                    "tabLabel": "小提琴＋箱线图",
                    "title": f"{name} · {active_field} 小提琴与箱线分布",
                    "yLabel": active_field,
                    "items": [item],
                },
                {
                    "id": "scientific_box",
                    "type": "scientific_box",
                    "tabLabel": "箱线图",
                    "title": f"{name} · {active_field} 统计箱线图",
                    "yLabel": active_field,
                    "items": [item],
                },
                {
                    "id": "density",
                    "type": "density",
                    "tabLabel": "核密度曲线",
                    "title": f"{name} · {active_field} 高斯核密度估计 (KDE)",
                    "xLabel": active_field,
                    "yLabel": "概率密度",
                    "items": [item],
                },
            ]
            # If >= 2 numeric fields exist, also attach interactive Scatter + 95% CI and Correlation Matrix directly as extra tabs!
            if len(numeric_fields) >= 2:
                pair_y = y_field if (y_field and y_field in numeric_fields and y_field != active_field) else next(
                    (c for c in numeric_fields if c != active_field), None
                )
                if pair_y:
                    try:
                        corr_res = analytics_scientific.analyze_correlation({
                            "analysisType": "correlation_matrix",
                            "title": f"{name} · 多变量相关性矩阵",
                            "layerName": name,
                            "records": records,
                            "fields": [active_field, pair_y] + [c for c in numeric_fields if c not in {active_field, pair_y}][:6],
                        })
                        corr_spec = corr_res["analyticsSpec"]
                        if corr_spec.get("pairCharts"):
                            sc_chart = corr_spec["pairCharts"][0]
                            sc_chart["tabLabel"] = f"散点拟合 ({active_field}×{pair_y})"
                            charts.append(sc_chart)
                        for cc in corr_spec.get("charts") or []:
                            if cc.get("type") in {"correlation_heatmap", "correlation3d"}:
                                charts.append(cc)
                    except Exception:
                        pass

            kpis = [
                {"label": "有效要素 / 缺失", "value": f"{item['n']:,} / {len(records) - item['n']:,}"},
                {"label": "均值 ± 标准差", "value": f"{item['mean']:.4g} ± {item['std']:.4g}"},
                {"label": "中位数 (Q1–Q3)", "value": f"{item['median']:.4g} ({item['q1']:.4g}–{item['q3']:.4g})"},
                {"label": "最小值 / 最大值", "value": f"{item['min']:.4g} / {item['max']:.4g}"},
            ]
            cols = analytics_scientific.rows_columns(
                hist_rows,
                [("binRange", "数值区间", False), ("count", "要素数", True), ("pct", "比例 (%)", True), ("cumPct", "累积 (%)", True)],
            )
            sp = analytics_scientific.spec(
                {"title": f"{name} · {active_field} 空间属性统计", "layerName": name},
                "vector_distribution",
                charts,
                kpis,
                hist_rows,
                cols,
                f"矢量图层 ({layer_meta.get('geomType', 'mixed')} · {layer_meta.get('crs', 'EPSG:4326')}) · 共 {len(records):,} 个要素 · 支持中英期刊字体、图表设置编辑与点击定位主地图要素。",
            )

        sp["analysisId"] = analysis_id
        sp["availableFields"] = numeric_fields
        sp["filterSupported"] = True
        sp["where"] = where
        return {
            "ok": True,
            "layerId": layer_meta["id"],
            "layerName": name,
            "layerType": "vector",
            "mode": "distribution",
            "allFields": all_fields,
            "numericFields": numeric_fields,
            "categoricalFields": cat_fields,
            "activeField": active_field,
            "groupField": valid_group or "",
            "analyticsSpec": sp,
        }

    # ------------------------- RASTER LAYER -------------------------
    if layer_type == "raster" and name in studio._layer_rasters:
        rmeta = studio._layer_rasters[name]
        band_count = int(rmeta.get("band_count") or 1)
        band_names = list(rmeta.get("band_names") or [f"Band_{i + 1}" for i in range(band_count)])
        active_band = max(1, min(band_count, int(band or 1)))
        src_path = rmeta.get("path")
        rstats_meta = (layer_meta.get("raster") or {}).get("stats") or {}
        legend_names: dict[str, str] = {}
        if rstats_meta.get("renderMode") == "categorical":
            for l_item in rstats_meta.get("legend") or []:
                if l_item.get("label"):
                    legend_names[str(l_item.get("value"))] = str(l_item["label"])

        if src_path and Path(src_path).exists():
            req = {
                "source": str(src_path),
                "band": active_band,
                "bins": max(5, min(60, int(bins or 24))),
                "dataKind": data_kind or "auto",
                "title": f"{name} · {band_names[active_band - 1]} 栅格统计分布",
                "layerName": name,
                "valueLabel": band_names[active_band - 1],
                "classNames": legend_names or None,
            }
            out = analytics_scientific.analyze_raster_distribution(req)
            sp = out["analyticsSpec"]
        else:
            # In-memory NumPy raster fallback
            arr2d, _bounds, info = studio.get_raster_array(name, band=active_band)
            vals = analytics_scientific.finite(arr2d)
            if vals.size == 0:
                raise ValueError("栅格波段不含有效像元。")
            item = analytics_scientific.distribution_item(vals, band_names[active_band - 1])
            counts, edges = np.histogram(vals, bins=max(5, min(60, int(bins or 24))))
            rows = [
                {
                    "binRange": f"{edges[i]:.4g}–{edges[i + 1]:.4g}",
                    "count": int(c),
                    "pct": round(float(c / len(vals) * 100.0), 2),
                    "cumPct": round(float(np.sum(counts[: i + 1]) / len(vals) * 100.0), 2),
                }
                for i, c in enumerate(counts)
            ]
            charts = [
                {"id": "histogram_cdf", "type": "scientific_histogram", "tabLabel": "直方图与CDF", "title": f"{name} · {band_names[active_band - 1]}", "xLabel": band_names[active_band - 1], "yLabel": "像元数", "edges": edges.tolist(), "counts": counts.astype(int).tolist(), "cdf": (np.cumsum(counts) / len(vals) * 100.0).tolist()},
                {"id": "density", "type": "density", "tabLabel": "核密度曲线", "title": f"{name} · 概率密度", "xLabel": band_names[active_band - 1], "yLabel": "密度", "items": [item]},
                {"id": "violin_box", "type": "violin_box", "tabLabel": "小提琴＋箱线图", "title": f"{name} · 小提琴与箱线分布", "yLabel": band_names[active_band - 1], "items": [item]},
                {"id": "quantile_box", "type": "scientific_box", "tabLabel": "箱线图", "title": f"{name} · 统计箱线图", "yLabel": band_names[active_band - 1], "items": [item]},
            ]
            sp = analytics_scientific.spec(
                {"title": f"{name} · {band_names[active_band - 1]} 栅格统计分布", "layerName": name},
                "raster_distribution",
                charts,
                [
                    {"label": "最小值 / 最大值", "value": f"{item['min']:.4g} / {item['max']:.4g}"},
                    {"label": "均值 ± 标准差", "value": f"{item['mean']:.4g} ± {item['std']:.4g}"},
                    {"label": "中位数", "value": round(item["median"], 4)},
                    {"label": "有效像元", "value": int(len(vals))},
                ],
                rows,
                analytics_scientific.rows_columns(rows, [("binRange", "区间", False), ("count", "像元数", True), ("pct", "比例 (%)", True), ("cumPct", "累积 (%)", True)]),
                f"{arr2d.shape[1]} × {arr2d.shape[0]} · 有效像元 {len(vals):,} · CRS: {info.get('crs', 'EPSG:4326')}",
            )
            sp["dataKind"] = "continuous"

        sp["analysisId"] = analysis_id
        return {
            "ok": True,
            "layerId": layer_meta["id"],
            "layerName": name,
            "layerType": "raster",
            "bandCount": band_count,
            "bandNames": band_names,
            "activeBand": active_band,
            "dataKind": sp.get("dataKind", "continuous"),
            "analyticsSpec": sp,
        }

    raise ValueError("在线瓦片图层 (XYZ/GEE) 暂不支持像元统计；请先导出 GeoTIFF 后进行统计。")


def export_mh_figure_b64(payload: dict[str, Any]) -> dict[str, Any]:
    """Export an edited Monster Hero SVG scene to true 300–1200 DPI PDF, PNG, or TIFF via Matplotlib SVG-scene."""
    if "editedSvg" in payload:
        from plot_export import export_edited
        return export_edited(payload)
    fmt = str(payload.get("format") or "png").lower()
    default_name = str(payload.get("defaultName") or f"gis_figure.{fmt}")
    if not default_name.lower().endswith(f".{fmt}"):
        default_name = f"{Path(default_name).stem}.{fmt}"
    mime_map = {
        "pdf": "application/pdf",
        "png": "image/png",
        "tiff": "image/tiff",
    }
    with tempfile.TemporaryDirectory(prefix="mh_fig_exp_") as td:
        out_path = Path(td) / default_name
        res = analytics_export.export_figure({
            "svg": payload.get("svg") or "",
            "output": str(out_path),
            "format": fmt,
            "widthMm": float(payload.get("widthMm") or 170),
            "heightMm": float(payload.get("heightMm") or 110),
            "dpi": int(payload.get("dpi") or 600),
        })
        raw = out_path.read_bytes()
    return {
        "ok": True,
        "filename": default_name,
        "mime": mime_map.get(fmt, "application/octet-stream"),
        "contentBase64": base64.b64encode(raw).decode("ascii"),
        **res,
    }
