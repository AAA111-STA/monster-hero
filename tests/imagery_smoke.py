"""Integration checks for six-band imagery. Run from the project root."""

import sys, os, json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolbox import Toolbox as T
import numpy as np
import rasterio

Path("build/qa/toolbox-review").mkdir(parents=True, exist_ok=True)
T.setUpClass()
try:
    from toolbox_registry import run_toolbox_tool

    s = T.s
    rng = np.random.default_rng(42)
    st = rng.uniform(0.01, 0.85, (6, 64, 64)).astype("float32")
    st[:, 0, :] = -9999
    src = T.root / "six.tif"
    with rasterio.open(
        src,
        "w",
        driver="GTiff",
        height=64,
        width=64,
        count=6,
        dtype="float32",
        crs=32648,
        transform=T.tf,
        nodata=-9999,
    ) as dst:
        dst.write(st)
    s.add_raster(str(src), "six")
    res = {}
    for key in [
        "rs_band_composite",
        "rs_calculator",
        "rs_lst_uhi",
        "rs_pca",
        "rs_semantic_seg",
        "rs_reproject",
        "rs_reclassify",
        "rs_glcm_texture",
        "rs_random_sample",
        "rs_radiometric_calibration",
        "rs_clip_bbox",
        "rs_atmospheric_correction",
        "rs_cloud_mask",
        "rs_subset_bands",
        "rs_histogram_match",
        "rs_enhance",
        "rs_topographic_correction",
        "rs_raster_to_point",
        "rs_raster_to_polygon",
        "rs_pansharpen",
        "cv_morphology_clahe",
        "cv_watershed_obia",
        "cv_connected_objects",
    ]:
        params = {"raster_layer": "six", "output_name": "test_" + key}
        params.update(
            {
                "rs_clip_bbox": dict(extent_layer="scene"),
                "rs_histogram_match": dict(source_layer="scene", reference_layer="six"),
                "rs_topographic_correction": dict(dem_layer="six"),
                "rs_pansharpen": dict(ms_layer="scene", pan_layer="truth"),
                "rs_raster_to_polygon": dict(raster_layer="truth"),
            }.get(key, {})
        )
        r = run_toolbox_tool(T.g.kernel, T.root, dict(toolId=key, params=params))
        v = dict(ok=r["ok"], error=(r.get("error") or "").splitlines()[-3:])
        if params["output_name"] in s._layer_rasters:
            arr, grid, meta = s.get_raster_array(params["output_name"])
            v.update(shape=list(arr.shape), crs=grid.crs, topRow=int(np.isfinite(arr[0]).sum()))
        if key == "rs_pca":
            v["components"] = sum("test_rs_pca_PC" + str(i) in s._layer_rasters for i in (1, 2, 3))
            v["ok"] &= v["components"] == 3
        if key == "rs_clip_bbox":
            v["ok"] &= v.get("shape") == [24, 24]
        if "topRow" in v:
            v["ok"] &= v["topRow"] == 0
        print(key, v, flush=True)
        res[key] = v
    Path("build/qa/toolbox-review/imagery.json").write_text(
        json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    assert all(r["ok"] for r in res.values()), [k for k, v in res.items() if not v["ok"]]
finally:
    T.tearDownClass()
