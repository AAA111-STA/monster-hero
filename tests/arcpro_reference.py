"""Build small independent ArcGIS Pro reference datasets in a fresh review directory."""

import json
from pathlib import Path
import sys
import arcpy
import numpy as np


def main():
    root = Path(sys.argv[1]).resolve()
    root.mkdir(parents=True, exist_ok=False)
    arcpy.env.workspace = str(root)
    crs = arcpy.SpatialReference(32648)
    arcpy.env.outputCoordinateSystem = crs
    gdb = arcpy.management.CreateFileGDB(str(root), "ref.gdb").getOutput(0)

    def shape(name, geoms, kind="POLYGON"):
        target = arcpy.management.CreateFeatureclass(gdb, name, kind, spatial_reference=crs).getOutput(0)
        arcpy.management.AddField(target, "zone", "LONG")
        with arcpy.da.InsertCursor(target, ["SHAPE@", "zone"]) as cur:
            for i, item in enumerate(geoms):
                o = (
                    arcpy.PointGeometry(arcpy.Point(*item), crs)
                    if kind == "POINT"
                    else arcpy.Polygon(arcpy.Array([arcpy.Point(x, y) for x, y in item]), crs)
                )
                cur.insertRow([o, i + 1])
        return target

    def box(x, y, u, v):
        return [(x, y), (x, v), (u, v), (u, y), (x, y)]

    def summary(fc):
        areas = [a for (a,) in arcpy.da.SearchCursor(fc, ["SHAPE@AREA"])]
        return dict(count=len(areas), area=sum(areas))

    x, y = 500000, 3300000
    points = shape("samples", [(x + 20, y + 30), (x + 410, y + 180)], "POINT")
    a = shape("basepolys", [box(x, y, x + 100, y + 100), box(x + 100, y, x + 200, y + 100)])
    b = shape("cutpolys", [box(x + 50, y + 10, x + 150, y + 90)])
    out = {"version": arcpy.GetInstallInfo()["Version"]}
    for key, fn, args in [
        ("vec_buffer", arcpy.analysis.Buffer, [points, "100 Meters"]),
        ("vec_clip", arcpy.analysis.Clip, [a, b]),
        ("vec_intersect", arcpy.analysis.Intersect, [[a, b]]),
        ("vec_dissolve", arcpy.management.Dissolve, [a]),
        ("vec_merge", arcpy.management.Merge, [[a, b]]),
        ("vec_union", arcpy.analysis.Union, [[a, b]]),
        ("vec_erase", arcpy.analysis.Erase, [a, b]),
    ]:
        dest = gdb + "/out_" + key
        if key == "vec_buffer":
            fn(args[0], dest, args[1])
        else:
            fn(*args, dest)
        out[key] = summary(dest)
        print(key, out[key], flush=True)
    if arcpy.CheckExtension("Spatial") == "Available":
        arcpy.CheckOutExtension("Spatial")
        from arcpy.sa import Float, ZonalStatisticsAsTable, Slope, IsNull, Con

        base = np.arange(1, 401, dtype="float32").reshape(20, 20)
        base[0, 0] = -9999

        def rast(name, z):
            f = str(root / (name + ".tif"))
            arcpy.NumPyArrayToRaster(z, arcpy.Point(x, y), 10, 10, -9999).save(f)
            arcpy.management.DefineProjection(f, crs)
            return arcpy.Raster(f)

        red = rast("red", base)
        nir = rast("nir", np.where(base < 0, -9999, base * 1.5 + 10).astype("float32"))
        arcpy.env.snapRaster = red
        arcpy.env.cellSize = 10

        def values(r):
            arr = arcpy.RasterToNumPyArray(Float(r), nodata_to_value=-9999)
            return np.where(np.isfinite(arr), arr, -9999).astype(float).tolist()

        out["ndvi"] = values(Float(nir - red) / (nir + red))
        out["slope"] = values(Slope(red, "DEGREE", 1, "PLANAR"))
        out["change"] = values(Con(Con(red > 200, 1, 0) != Con(red > 300, 1, 0), 1, 0))
        from arcpy.sa import ExtractByMask, CellStatistics

        out["mask"] = values(ExtractByMask(red, b))
        out["mean"] = values(CellStatistics([red, nir], "MEAN", "DATA"))
        with arcpy.EnvManager(extent=red.extent, snapRaster=red, cellSize=10):
            arcpy.conversion.PolygonToRaster(a, "zone", str(root / "polygon.tif"), "CELL_CENTER", "", 10)
            out["polygon"] = values(arcpy.Raster(str(root / "polygon.tif")))
            arcpy.conversion.PointToRaster(points, "zone", str(root / "point.tif"), "MEAN", "", 10)
            out["point"] = values(arcpy.Raster(str(root / "point.tif")))
        stats = gdb + "/zones"
        ZonalStatisticsAsTable(a, "zone", red, stats, "DATA", "ALL")
        out["zones"] = sorted(
            list(row) for row in arcpy.da.SearchCursor(stats, ["zone", "COUNT", "MEAN"])
        )
        arcpy.env.cellSize = None
        for mode in ["NEAREST", "BILINEAR"]:
            dst = str(root / (mode + ".tif"))
            arcpy.management.Resample(red, dst, "5 5", mode)
            out[mode.lower()] = values(arcpy.Raster(dst))
            print(mode, flush=True)
        print("Completed grid calculations", flush=True)
    (root / "expected.json").write_text(json.dumps(out, allow_nan=False, default=float), encoding="utf8")
    print("Reference completed", list(out), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback

        print(traceback.format_exc(), flush=True)
        raise
