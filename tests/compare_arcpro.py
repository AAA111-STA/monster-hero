"""Compare native measurements on synthetic EPSG:32648 data. Pass the directory made by arcpro_reference.py."""

import os, sys, tempfile, json
from pathlib import Path
import numpy as np
import geopandas as gpd
from shapely.geometry import Point, box
from rasterio.transform import from_origin

tmp = tempfile.TemporaryDirectory()
home = Path(tmp.name)
os.environ.update(GIS_STUDIO_HOME=str(home), MPLCONFIGDIR=str(home), MPLBACKEND="Agg")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
import gis_engine as g
from toolbox_registry import run_toolbox_tool

root = Path(sys.argv[1]).resolve()
ref = json.loads((root / "expected.json").read_text())
s = g.kernel.studio
x, y = 500000, 3300000
for n, shapes in [
    ("points", [Point(x + 20, y + 30), Point(x + 410, y + 180)]),
    ("a", [box(x, y, x + 100, y + 100), box(x + 100, y, x + 200, y + 100)]),
    ("b", [box(x + 50, y + 10, x + 150, y + 90)]),
]:
    s.add_layer(gpd.GeoDataFrame({"zone": range(1, len(shapes) + 1)}, geometry=shapes, crs=32648), n)
for n in ("red", "nir"):
    s.add_raster(str(root / (n + ".tif")), n)
a, grid, meta = s.get_raster_array("red")
b = s.get_raster_array("nir")[0]
s.add_raster(np.stack([a, b, a, b]), "multispectral", bounds=grid)
s.add_raster(
    np.where(np.isfinite(a), (a > 200) if "mask" in ref else 1.0, np.nan), "labels", bounds=grid
)
s.add_raster(np.where(np.isfinite(a), (a > 300) if "mask" in ref else 2.0, np.nan), "later", bounds=grid)
report = {}


def check(name, tid, params):
    r = run_toolbox_tool(g.kernel, home, dict(toolId=tid, params={**params, "output_name": name}))
    if not r["ok"]:
        print(name, r["error"][-400:])
        report[name] = {"ok": False}
        return
    expected = ref[name]
    if name.startswith("vec_"):
        frame = s.get_layer(name)
        assert frame.crs.to_epsg() == 32648, (name, frame.crs)
        area = float(frame.area.sum())
        diff = abs(area - expected["area"]) / expected["area"]
        report[name] = dict(
            ok=bool(len(frame) == expected["count"] and diff < 0.00003),
            count=len(frame),
            area=area,
            relative_error=diff,
        )
    elif name == "zones":
        frame = s.get_layer(name)
        data = frame[["zone", "zonal_count", "zonal_mean"]].values
        report[name] = dict(ok=bool(np.allclose(data, expected, rtol=0, atol=1e-6)), zones=data.tolist())
    else:
        arr, _, gridinfo = s.get_raster_array(name)
        assert gridinfo["crs"] == "EPSG:32648"
        size = 5 if name in ("nearest","bilinear") else 10
        origin = (x+50,y+90) if name=="mask" else (x,y+200)
        matches = gridinfo["transform"].almost_equals(from_origin(*origin,size,size),precision=1e-8)
        exp = np.asarray(expected, float)
        if exp.shape != arr.shape:
            print(name, arr.shape, exp.shape, flush=True)
            report[name] = dict(ok=False, shape=list(arr.shape))
            return
        mask = exp != -9999
        bad = np.sum(mask != np.isfinite(arr))
        overlap = mask & np.isfinite(arr)
        diff = float(np.max(np.abs(arr[overlap] - exp[overlap]))) if overlap.any() else None
        report[name] = dict(
            ok=bool(matches and bad == 0 and diff is not None and diff < 0.0001),
            transform_matches=bool(matches),
            mask_mismatches=int(bad),
            max_error=diff,
            pixels=int(mask.sum()),
        )
    print(name, report[name], flush=True)


for tid, params in [
    ("vec_buffer", dict(layer="points", distance_value=100)),
    ("vec_clip", dict(layer="a", mask_layer="b")),
    ("vec_intersect", dict(layer_a="a", layer_b="b")),
    ("vec_dissolve", dict(layer="a")),
    ("vec_merge", dict(layer_a="a", layer_b="b")),
    ("vec_union", dict(layer_a="a", layer_b="b")),
    ("vec_erase", dict(layer="a", erase_layer="b")),
]:
    check(tid, tid, params)
check(
    "zones", "da_zonal_stats", dict(zone_layer="a", zone_id_field="zone", raster_layer="red", dpi="300")
)
check("ndvi", "rs_spectral_indices", dict(raster_layer="multispectral"))
check("slope", "t3d_slope", dict(dem_layer="red"))
for method in ("nearest", "bilinear"):
    check(method, "rs_resample", dict(raster_layer="red", method=method, scale_factor=2))
check(
    "change",
    "cv_lulc_change",
    dict(raster_t1="labels", raster_t2="later", mode="categorical", dpi="300"),
)
if "mask" in ref:
    check("mask", "rs_extract_mask", dict(raster_layer="red", mask_layer="b"))
    check("mean", "rs_mosaic", dict(raster_1="red", raster_2="nir", method="mean"))
    check(
        "polygon",
        "rs_polygon_to_raster",
        dict(polygon_layer="a", value_field="zone", template_raster="red"),
    )
    check(
        "point",
        "rs_point_to_raster",
        dict(point_layer="points", value_field="zone", template_raster="red"),
    )
(root / "comparison.json").write_text(json.dumps(report, indent=2))
assert all(r["ok"] for r in report.values()), [k for k,v in report.items() if not v["ok"]]
