"""Shared catalog metadata and execution checks for the geoprocessing pane."""

from __future__ import annotations

import math

INDEX_BANDS = {
    "NDVI": ["red", "nir"],
    "SAVI": ["red", "nir"],
    "EVI": ["blue", "red", "nir"],
    "NDWI": ["green", "nir"],
    "MNDWI": ["green", "swir1"],
    "NDBI": ["swir1", "nir"],
    "NBR": ["nir", "swir2"],
    "BSI": ["blue", "red", "nir", "swir1"],
}
CONDITIONS = {
    "vec_buffer": {
        "distance_value": ("distance_mode", ["fixed"]),
        "distance_field": ("distance_mode", ["field"]),
        "dissolve_field": ("dissolve_mode", ["field"]),
        "mitre_limit": ("join_style", ["mitre"]),
        "target_crs": ("unit", ["meters", "kilometers"]),
    },
    "rs_reclassify": {
        "breaks": ("method", ["manual"]),
        "n_classes": ("method", ["quantile", "equal_interval"]),
        "nodata_class": ("nodata_action", ["assign"]),
    },
    "rs_random_sample": {
        "allocation_mode": ("strategy", ["stratified_value", "stratified_map"]),
        "n_strata": ("strategy", ["stratified_value"]),
        "class_raster": ("strategy", ["stratified_map"]),
        "class_band": ("strategy", ["stratified_map"]),
    },
    "vec_random_sample": {
        "feature_count_field": ("count_mode", ["per_feature_field"]),
        "density_per_km2": ("count_mode", ["density"]),
        "allocation_mode": ("sampling_mode", ["stratified_random"]),
        "variance_field": ("allocation_mode", ["neyman"]),
        "systematic_random_offset": ("sampling_mode", ["systematic_grid"]),
    },
    "da_gwr": {"bandwidth_k": ("bw_search", ["manual"])},
    "rs_cloud_mask": {
        **{
            key: ("shadow_enable", [True])
            for key in [
                "shadow_offset_x",
                "shadow_offset_y",
                "shadow_brightness_thresh",
                "shadow_max_ndvi",
            ]
        },
        "mask_name": ("output_mode", ["mask_only", "both"]),
        "output_name": ("output_mode", ["both", "removed_only"]),
    },
    "rs_atmospheric_correction": {
        **{
            k: ("method", ["empirical_line"])
            for k in [
                "empirical_dark_pct",
                "empirical_bright_pct",
                "empirical_dark_reflectance",
                "empirical_bright_reflectance",
            ]
        },
        **{
            k: ("method", ["idos"])
            for k in ["rayleigh_transmittance", "aerosol_transmittance", "water_transmittance"]
        },
        "path_mode": ("method", ["idos", "dos"]),
        "manual_path_radiance": ("path_mode", ["manual"]),
        "dark_object_percentile": ("path_mode", ["auto_dark"]),
    },
    "rs_topographic_correction": {
        "c_auto": ("method", ["c_correction"]),
        "c_value": ("c_auto", [False]),
        "minnaert_k": ("method", ["minnaert"]),
    },
    "rs_enhance": {
        "p_low": ("method", ["percentile"]),
        "p_high": ("method", ["percentile"]),
        "std_k": ("method", ["std"]),
        "gamma": ("method", ["gamma"]),
        "log_gain": ("method", ["log"]),
        "clahe_clip": ("method", ["clahe"]),
        "clahe_grid": ("method", ["clahe"]),
    },
    "rs_resample": {
        "scale_factor": ("size_mode", ["scale_factor"]),
        "target_pixels": ("size_mode", ["target_pixels"]),
    },
    "rs_spectral_indices": {
        **{
            "b_" + key: ("index_type", [k for k, v in INDEX_BANDS.items() if key in v])
            for key in ("red", "green", "blue", "nir", "swir1", "swir2")
        },
        "savi_L": ("index_type", ["SAVI"]),
        **{key: ("index_type", ["EVI"]) for key in ["evi_c1", "evi_c2", "evi_l", "evi_g"]},
    },
    "cv_lulc_unsupervised": {"pca_components": ("use_pca", [True])},
    "cv_lulc_change": {
        "cva_threshold": ("mode", ["auto", "cva"]),
        "cva_percentile": ("cva_threshold", ["percentile"]),
    },
    "cv_lcz_classify": {"n_estimators": ("classifier", ["rf", "et", "xgboost"])},
    "cv_lulc_supervised": {"n_estimators": ("classifier", ["rf", "xgboost", "lgbm", "lightgbm", "et"])},
}
DISTINCT = {
    "vec_merge": ("layer_a", "layer_b", "layer_c"),
    "cv_lulc_change": ("raster_t1", "raster_t2"),
    "vec_clip": ("layer", "mask_layer"),
    "vec_erase": ("layer", "erase_layer"),
    "vec_intersect": ("layer_a", "layer_b"),
    "vec_union": ("layer_a", "layer_b"),
    "rs_mosaic": ("raster_1", "raster_2", "raster_3"),
}
MANDATORY = {
    "vec_buffer": {"distance_value", "distance_field", "dissolve_field"},
    "cv_lcz_classify": {"class_field"},
    "cv_lulc_supervised": {"class_field"},
}


def describe(tool_id, specs):
    result = []
    keys = {sp["key"] for sp in specs}
    for raw in specs:
        spec = dict(raw)
        key = spec["key"]
        if key in CONDITIONS.get(tool_id, {}):
            source, values = CONDITIONS[tool_id][key]
            spec["when"] = {"key": source, "values": values}
        if "weights_type" in keys and key in ("distance_m", "k_neighbors", "idw_power"):
            values = {
                "distance_m": ["distance_band", "idw"],
                "k_neighbors": ["knn", "idw"],
                "idw_power": ["idw"],
            }
            spec["when"] = {"key": "weights_type", "values": values[key]}
        if "clip_range" in keys and key in ("clip_min", "clip_max"):
            spec["when"] = {"key": "clip_range", "values": [True]}
        if (
            key
            in (
                "b_blue",
                "b_green",
                "b_nir",
                "b_red",
                "b_swir1",
                "b_swir2",
                "r_band",
                "g_band",
                "b_band",
                "band",
            )
            and spec["type"] == "number"
        ):
            spec.pop("max", None)
        if key in MANDATORY.get(tool_id, ()):
            spec["required"] = True
            spec["advanced"] = False
        if key in DISTINCT.get(tool_id, ()):
            spec["distinct"] = True
        if key == "all_touched" and tool_id == "da_zonal_stats":
            spec.update(default=False, help="关闭时按像元中心统计，开启时纳入所有与分区接触的像元。")
        if tool_id == "rs_spectral_indices" and key.startswith("b_"):
            spec.update(advanced=False, required=True)
        if key == "output_name":
            spec["advanced"] = False
        if tool_id in (
            "vec_idw",
            "vec_kriging",
            "da_global_moran",
            "da_lisa",
            "da_hotspots_gi",
            "da_ols",
            "da_gwr",
            "da_vif",
            "da_correlation",
            "da_descriptive",
            "da_ml_shap",
            "da_mlp_shap",
        ) and spec["type"] in ("field", "fields_multi"):
            spec["numericOnly"] = True
        if key in ("distance_field", "feature_count_field", "variance_field") or (
            key == "value_field" and tool_id in ("rs_polygon_to_raster", "rs_point_to_raster")
        ):
            spec["numericOnly"] = True
        result.append(spec)
    return result


def validate(tool, params, studio):
    schema = {s["key"]: s for s in tool["paramsSchema"]}
    tid = tool["id"]

    def relevant(s):
        rule = s.get("when")
        return not rule or (relevant(schema[rule["key"]]) and params.get(rule["key"]) in rule["values"])

    tabular = any(s["type"] == "table_path" for s in schema.values())
    if tabular:
        if bool(params.get("layer")) == bool(params.get("table_path")):
            raise ValueError("请只选择一个数据源，使用地图图层或表格文件。")
    picked = set()
    table = None
    for key, s in schema.items():
        if not relevant(s):
            continue
        label = s.get("label") or key
        kind = s["type"]
        v = params.get(key)
        if v is None or v == [] or (isinstance(v, str) and not v.strip()):
            if s.get("required"):
                raise ValueError(f"请填写{label}")
            continue
        if s.get("distinct"):
            if v in picked:
                raise ValueError(f"{label} 与其他输入重复，请选择不同图层。")
            picked.add(v)
        if kind == "number":
            if (
                not math.isfinite(v)
                or (s.get("min") is not None and v < s["min"])
                or (s.get("max") is not None and v > s["max"])
            ):
                raise ValueError(f"{label} 超出允许范围 [{s.get('min', '−∞')}, {s.get('max', '∞')}]")
            if s.get("step") == 1 and not float(v).is_integer():
                raise ValueError(f"{label} 须为整数")
        if kind == "select":
            valid = [o["value"] if isinstance(o, dict) else o for o in s.get("options", [])]
            if valid and v not in valid:
                raise ValueError(f"{label} 无此选项")
        if kind in ("layer", "vector_layer", "raster_layer"):
            name = studio._layer_id_to_name.get(v, v)
            layer = studio._layers.get(name)
            if not layer or (
                kind != "layer"
                and layer["layerType"] != kind.split("_")[0]
                and not (tabular and key == "layer" and name in studio._layer_tables)
            ):
                raise ValueError(f"{label} 图层不存在或类型不匹配，请重新选择。")
        if kind in ("field", "fields_multi"):
            source = params.get(s.get("sourceParam") or "layer")
            if tabular and params.get("table_path"):
                if table is None:
                    table = studio.load_analysis_table("", params["table_path"])
                frame = table
            elif source:
                name = studio._layer_id_to_name.get(source, source)
                frame = studio._layer_gdfs.get(name, studio._layer_tables.get(name))
            else:
                frame = None
            if frame is None:
                raise ValueError(f"{label} 缺少数据源")
            for col in v if isinstance(v, list) else [v]:
                if col not in frame.columns:
                    raise ValueError(f"{label} 中的 {col} 不在当前数据源中")
                if s.get("numericOnly"):
                    from pandas.api.types import is_numeric_dtype

                    if not is_numeric_dtype(frame[col]):
                        raise ValueError(f"{col} 需要数值字段")
    if params.get("target") and params["target"] in (params.get("features") or []):
        raise ValueError("因变量不能同时作为预测变量。")
    for k in ("output_name", "mask_name"):
        if k not in schema or not relevant(schema[k]):
            continue
        name = str(params.get(k) or "").strip()
        if any(c in name for c in '<>:"/\\|?*') or name in (".", ".."):
            raise ValueError("输出名称不能含路径或文件名保留字符。")
        if name in studio._layers:
            raise ValueError("输出图层名称已存在，请更改名称以保留原结果。")
    if tid == "dl_semantic_seg" and params.get("roi_layer") and not params.get("class_field"):
        raise ValueError("请指定训练样本类别字段。")
    if (
        tid == "rs_cloud_mask"
        and params.get("output_mode") == "both"
        and params.get("mask_name") == params.get("output_name")
    ):
        raise ValueError("云掩膜和去云结果需要不同的输出名称。")
    if params.get("raster_layer"):
        ln = studio._layer_id_to_name.get(params["raster_layer"], params["raster_layer"])
        count = studio._layer_rasters.get(ln, {}).get("band_count")
        for k in (
            "b_blue",
            "b_green",
            "b_red",
            "b_nir",
            "b_swir1",
            "b_swir2",
            "r_band",
            "g_band",
            "b_band",
            "band",
        ):
            if (
                k in schema
                and schema[k]["type"] == "number"
                and relevant(schema[k])
                and count
                and (params.get(k) or 0) > count
            ):
                raise ValueError(f"{schema[k]['label']} 超过输入影像的波段数 {count}。")
    if tid in ("cv_lulc_supervised", "cv_lcz_classify", "cv_lulc_unsupervised") and params.get(
        "use_indices"
    ):
        selected = [params[k] for k in ("b_red", "b_nir", "b_green", "b_swir1") if params[k]]
        if len(selected) != len(set(selected)):
            raise ValueError("分类光谱特征需要不同的波段。")
    if tid == "rs_spectral_indices":
        bands = [params["b_" + v] for v in INDEX_BANDS[params["index_type"]]]
        if len(set(bands)) != len(bands):
            raise ValueError("请为不同的光谱通道选择不同波段。")
