"""Deterministic integration fixtures. No real project, classifier weights or imagery required."""

import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

import geopandas as gp
import numpy as np
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))


class Toolbox(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        os.environ.update(
            GIS_STUDIO_HOME=str(cls.root), MPLCONFIGDIR=str(cls.root), MPLBACKEND="Agg"
        )
        import gis_engine as g

        cls.g = g
        g.set_workspace_dir(str(cls.root))
        s = cls.s = g.kernel.studio
        x, y = 500000, 3300000
        cls.tf = from_origin(x, y + 240, 10, 10)
        cls.labels = np.where(np.indices((24, 24))[1] < 12, 0.0, 7.0)
        cls.labels[0, :] = np.nan
        data = np.stack(
            [cls.labels + 2, cls.labels + 3, 10 - cls.labels, cls.labels + 4]
        )
        f = cls.root / "scene.tif"
        with rasterio.open(
            f,
            "w",
            driver="GTiff",
            height=24,
            width=24,
            count=4,
            dtype="float32",
            crs=32648,
            transform=cls.tf,
            nodata=-9999,
        ) as dst:
            dst.write(np.nan_to_num(data, nan=-9999))
        s.add_raster(str(f), "scene")
        _, grid, _ = s.get_raster_array("scene")
        s.add_raster(cls.labels, "truth", bounds=grid)
        shapes = [
            box(x + i, y + j, x + i + 100, y + j + 90)
            for i in (10, 130)
            for j in (10, 130)
        ]
        cls.samples = gp.GeoDataFrame(
            dict(code=[0, 0, 7, 7], label=["A", "A", "B", "B"]),
            geometry=shapes,
            crs=32648,
        )
        s.add_layer(cls.samples, "samples")
        s.add_layer(cls.samples.iloc[[0, 2]].copy(), "few")
        s.add_layer(cls.samples.iloc[[0, 0, 2, 3]].reset_index(drop=True), "duplicate")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_workflow_and_layout(self):
        from workflow import run_workflow_pipeline, compile_workflow_python
        from carto_stats import class_shares

        def shares(name, field=""):
            return class_shares(self.s, self.s._layers[name]["id"], field)

        self.assertEqual(shares("samples", "label")["total"], 4)
        self.assertEqual([b["value"] for b in shares("scene")["bars"]], [50, 50])
        self.assertEqual(shares("scene")["total"], 23 * 24)
        nodes = [
            dict(id="a", type="load_raster", params={"path": "missing.tif"}),
            dict(
                id="b",
                type="tool/rs_spectral_indices",
                params={"index_type": "NDWI", "output_name": "workflow_ndwi"},
            ),
        ]
        graph = dict(
            nodes=nodes, edges=[dict(source="a", target="b", targetKey="raster_layer")]
        )

        def run():
            return run_workflow_pipeline(self.g.kernel, self.root, graph)

        result = run()
        self.assertFalse(result["ok"])
        self.assertEqual(
            [r["status"] for r in result["nodeResults"]], ["error", "skipped"]
        )
        graph["edges"].append(dict(source="b", target="a"))
        self.assertIn("循环", run()["error"])
        graph["edges"].pop()
        nodes[0]["params"] = {"layer": "scene"}
        result = run()
        self.assertTrue(result["ok"], result["error"])
        expected = -1 / (7 + 2 * self.labels)

        def check(name):
            grid, _, _ = self.s.get_raster_array(name)
            np.testing.assert_allclose(
                np.squeeze(grid), expected, atol=1e-6, equal_nan=True
            )

        check("workflow_ndwi")
        nodes[1]["params"]["output_name"] = "script_ndwi"
        env = self.g.kernel.namespace.copy()
        exec(compile_workflow_python(graph)["code"], env)
        check("script_ndwi")
        nodes[1]["params"]["output_name"] = "bad_run"
        nodes.append(dict(id="c", type="accuracy_eval"))
        graph["edges"].append(dict(source="b", target="c"))
        self.assertFalse(run()["ok"])
        self.assertNotIn("bad_run", self.s._layers)

    def test_graph_classification(self):
        from workflow import ai_generate_workflow, run_workflow_pipeline
        from shapely.geometry import Point

        graph = ai_generate_workflow({"prompt": "监督分类与验证"})
        inputs = [
            dict(layer="scene"),
            dict(layer="samples"),
            dict(
                classifier="rf",
                class_field="code",
                output_name="graph_rf",
                smooth_kernel="0",
                use_texture=False,
                n_estimators=60,
            ),
            dict(layer="samples"),
            dict(class_field="code"),
        ]
        for n, p in zip(graph["nodes"], inputs):
            n["params"].update(p)
        invalid = run_workflow_pipeline(self.g.kernel, self.root, graph)
        self.assertFalse(invalid["ok"])
        self.assertIn("训练样本", invalid["error"])
        self.assertNotIn("graph_rf", self.s._layers)
        self.s.add_layer(
            gp.GeoDataFrame(
                {"code": [0, 7]},
                geometry=[Point(500005, 3300005), Point(500235, 3300005)],
                crs=32648,
            ),
            "independent",
        )
        graph["nodes"][3]["params"] = {"layer": "independent"}
        result = run_workflow_pipeline(self.g.kernel, self.root, graph)
        self.assertTrue(result["ok"], result["error"])
        pred, _, _ = self.s.get_raster_array("graph_rf")
        np.testing.assert_equal(pred, self.labels)
        self.assertEqual(result["reports"][-1]["toolId"], "cv_accuracy")

    def tool(self, tid, *, fail=None, export=False, **params):
        from toolbox_registry import run_toolbox_tool

        r = run_toolbox_tool(
            self.g.kernel,
            self.root,
            dict(
                toolId=tid, params=params, environment=dict(export=export, prefix="QA")
            ),
        )
        if fail:
            self.assertFalse(r["ok"], tid)
            self.assertIn(fail, r["error"])
            self.assertIsNone(r["layers"])
            self.assertIsNone(r["analytics"])
        else:
            self.assertTrue(r["ok"], r["error"])
        return r

    def test_crs_operations(self):
        from projected_map import projected_scene
        from spatial_reference import spatial_crs, table_crs
        from rs_engine import inspect_raster_pixel_spectrum
        from pyproj import Transformer

        with self.assertRaisesRegex(ValueError, "缺少源坐标系"):
            table_crs(self.samples, None, "code", "code")
        self.assertEqual(spatial_crs("ARCGIS:4490").to_epsg(), 4490)
        self.assertEqual(spatial_crs("ARCGIS:4547").to_epsg(), 4547)
        self.tool("spatial_reference", layer="samples")
        self.tool("vec_erase", layer="samples", erase_layer="few", output_name="erased")
        self.assertEqual(len(self.s.get_layer("erased")), 2)
        self.tool(
            "define_projection",
            layer="scene",
            target_crs="EPSG:32649",
            output_name="defined_r",
        )
        _, defined_grid, _ = self.s.get_raster_array("defined_r")
        self.assertTrue(defined_grid.transform.almost_equals(self.tf))
        self.assertEqual(spatial_crs(defined_grid.crs).to_epsg(), 32649)
        self.tool(
            "define_projection",
            layer="samples",
            target_crs="EPSG:32649",
            output_name="defined",
        )
        self.assertEqual(self.s.get_layer("samples").crs.to_epsg(), 32648)
        np.testing.assert_equal(
            self.s.get_layer("defined").total_bounds, self.samples.total_bounds
        )
        self.tool(
            "vec_reproject",
            layer="samples",
            target_crs="ARCGIS:4326",
            output_name="points_ll",
        )
        np.testing.assert_allclose(
            self.s.get_layer("points_ll").to_crs(32648).total_bounds,
            self.samples.total_bounds,
            atol=1e-6,
            rtol=0,
        )
        self.tool(
            "rs_reproject",
            raster_layer="truth",
            target_crs="EPSG:32648",
            output_name="native_test",
        )
        values, grid, _ = self.s.get_raster_array("native_test")
        self.assertTrue(grid.transform.almost_equals(self.tf))
        np.testing.assert_equal(values, self.labels)
        self.tool(
            "rs_reproject",
            raster_layer="scene",
            target_crs="EPSG:4326",
            output_name="r_ll",
        )
        self.assertEqual(self.s.get_raster_array("r_ll")[2]["stack"].shape[0], 4)
        lon, lat = Transformer.from_crs(32648, 4326, always_xy=True).transform(
            500055, 3300155
        )
        probe = inspect_raster_pixel_spectrum(
            self.s, dict(layerName="scene", lon=lon, lat=lat)
        )
        self.assertEqual((probe["row"], probe["col"]), (8, 5))
        self.assertFalse(probe["indices"])
        scene = projected_scene(
            self.s, dict(crs="EPSG:32648", ids=["samples", "scene"])
        )
        self.assertFalse(scene["warnings"], scene["warnings"])
        np.testing.assert_allclose(
            scene["items"]["samples"]["bounds"], self.samples.total_bounds
        )
        self.assertTrue(scene["items"]["scene"]["image"].startswith("data:image/png"))

    def test_map_lab(self):
        import rs_research_lab as lab
        from pyproj import Transformer

        ref = self.s._layers["scene"]["id"]
        tr = Transformer.from_crs(32648, 4326, always_xy=True)
        pts = [tr.transform(500055, 3300155), tr.transform(500165, 3300155)]
        entries = [
            dict(
                type="Feature",
                geometry=dict(type="Point", coordinates=p),
                properties=dict(classId=i + 1, className=str(i)),
            )
            for i, p in enumerate(pts)
        ]
        params = dict(
            samples=entries,
            classes=[dict(id=i + 1, name=str(i)) for i in range(2)],
            rasterLayerId=ref,
        )
        stats = lab.compute_sample_separability(self.s, params)
        self.assertTrue(stats["hasRaster"])
        self.assertIsNone(stats["minJm"])
        self.assertEqual([r["pixelCount"] for r in stats["classStats"]], [1, 1])
        result = lab.export_training_samples(
            self.s,
            self.root,
            None,
            dict(**params, format="geotiff_mask", loadToMap=False),
        )
        with rasterio.open(result["path"]) as ds:
            self.assertEqual(ds.crs.to_epsg(), 32648)
            self.assertEqual(ds.transform, self.tf)
            self.assertEqual(np.count_nonzero(ds.read(1)), 2)
        val = lab.compute_confusion_accuracy(
            self.s, dict(layerId="samples", trueField="code", rasterPredLayerId="truth")
        )
        self.assertEqual(val["oa"], 100)
        self.assertEqual(val["totalSamples"], 4)
        with self.assertRaises(ValueError):
            lab.compute_confusion_accuracy(
                self.s, dict(layerId="samples", trueField="code", predField="code")
            )
        with self.assertRaises(ValueError):
            lab.compute_confusion_accuracy(self.s, {})
        with self.assertRaises(ValueError):
            lab.compute_spatial_cv_diagnostics(self.s, {})
        self.assertGreater(
            lab.compute_confusion_accuracy(self.s, {"yTrue": [1, 2], "yPred": [1, 2]})["totalSamples"], 0
        )

    def test_catalog(self):
        from toolbox_registry import list_toolbox_catalog, render_tool_code

        for t in list_toolbox_catalog()["tools"]:
            with self.subTest(tool=t["id"]):
                keys = [p["key"] for p in t["paramsSchema"]]
                self.assertEqual(len(set(keys)), len(keys))
                for p in t["paramsSchema"]:
                    if "when" in p:
                        self.assertIn(p["when"]["key"], keys)
                compile(render_tool_code(t["id"], {})["code"], t["id"], "exec")

    def test_validation(self):
        self.tool("vec_buffer", layer="few", distance_value=0, fail="范围")
        self.tool(
            "vec_buffer",
            layer="few",
            distance_mode="field",
            distance_field="label",
            fail="数值",
        )
        self.tool("vec_merge", layer_a="few", layer_b="few", fail="重复")
        self.tool("vec_idw", layer="samples", field="missing", fail="不在")
        self.tool(
            "da_correlation", layer="samples", table_path="wrong.csv", fail="数据源"
        )
        self.tool("rs_spectral_indices", raster_layer="scene", b_nir=3, fail="不同")
        self.tool("rs_spectral_indices", raster_layer="scene", b_nir=5, fail="波段")
        self.tool("vec_buffer", layer="few", output_name="samples", fail="已存在")

    def test_classification(self):
        common = dict(
            raster_layer="scene",
            class_field="code",
            classifier="rf",
            n_estimators=60,
            use_texture=False,
        )
        for tid, smooth in [
            ("cv_lulc_supervised", "smooth_kernel"),
            ("cv_lcz_classify", "majority_kernel"),
        ]:
            with self.subTest(tool=tid):
                self.tool(tid, roi_layer="few", fail="至少两个", **common)
                self.tool(tid, roi_layer="duplicate", fail="重叠", **common)
                r = self.tool(
                    tid,
                    roi_layer="samples",
                    output_name=tid,
                    export=True,
                    **{smooth: "0"},
                    **common,
                )
                pred, _, m = self.s.get_raster_array(tid)
                self.assertEqual(m["transform"], self.tf)
                np.testing.assert_equal(pred, self.labels)
                folder = Path(r["outputPath"])
                self.assertTrue(
                    json.loads((folder / "run.json").read_text(encoding="utf-8"))[
                        "layers"
                    ]
                )
                with rasterio.open(next(folder.glob("*.tif"))) as f:
                    self.assertEqual(f.crs.to_epsg(), 32648)
                    self.assertEqual(f.transform, self.tf)
                    np.testing.assert_equal(f.read(1), self.labels)

    def test_classifier_options(self):
        common = dict(
            raster_layer="scene",
            roi_layer="samples",
            class_field="code",
            use_texture=False,
            use_indices=True,
            n_estimators=60,
        )
        for tid, alg in [
            ("cv_lulc_supervised", "xgboost"),
            ("cv_lulc_supervised", "lightgbm"),
            ("cv_lulc_supervised", "mlc"),
            ("cv_lulc_supervised", "svm"),
            ("cv_lcz_classify", "et"),
            ("cv_lcz_classify", "mlp"),
        ]:
            with self.subTest(classifier=alg):
                self.tool(tid, **common, classifier=alg, output_name=alg)
                pred = self.s.get_raster_array(alg)[0]
                np.testing.assert_equal(pred, self.labels)

    def test_segmentation(self):
        import torch

        torch.set_num_threads(2)
        self.tool(
            "dl_semantic_seg",
            raster_layer="scene",
            roi_layer="few",
            class_field="code",
            fail="至少需要两个有效独立样本",
        )
        self.tool(
            "dl_semantic_seg",
            raster_layer="scene",
            roi_layer="samples",
            class_field="code",
            epochs=8,
            base_channels=12,
            output_name="seg",
            vectorize_mask=True,
        )
        pred = self.s.get_raster_array("seg")[0]
        np.testing.assert_equal(np.isnan(pred), np.isnan(self.labels))
        self.assertTrue(set(np.unique(pred[np.isfinite(pred)])) <= {0.0, 7.0})
        polygons = self.s.get_layer("seg_Polygons")
        self.assertAlmostEqual(polygons.area.sum(), 100 * 23 * 24, places=3)

    def test_clusters(self):
        for mode in ["kmeans", "gmm"]:
            with self.subTest(method=mode):
                self.tool(
                    "cv_lulc_unsupervised",
                    raster_layer="scene",
                    method=mode,
                    output_name=mode,
                    n_classes=2,
                    smooth_kernel="0",
                )
                a = self.s.get_raster_array(mode)[0]
                np.testing.assert_equal(np.isnan(a), np.isnan(self.labels))
                np.testing.assert_equal(a[1:] == a[1, 0], self.labels[1:] == 0)

    def test_change(self):
        from raster_grid import GridBounds

        _, grid, _ = self.s.get_raster_array("truth")
        for step in (4, 100):
            tf = self.tf * self.tf.translation(step, 0)
            self.s.add_raster(
                self.labels,
                "shift" + str(step),
                bounds=GridBounds(grid, tf, grid.crs, grid.shape),
            )
        kw = dict(raster_t1="truth", mode="categorical")
        self.tool("cv_lulc_change", raster_t2="shift100", fail="无重叠", **kw)
        self.tool("cv_lulc_change", raster_t2="shift4", output_name="changed", **kw)
        data = self.s.get_raster_array("changed")[0]
        self.assertTrue(np.isnan(data[:, :4]).all())
        self.assertEqual(np.nansum(data), 4 * 23)
        self.assertEqual(np.isfinite(data).sum(), 20 * 23)

    def test_mosaic(self):
        _, grid, _ = self.s.get_raster_array("truth")
        x = np.where(self.labels == 0, 0.0, 5.0)
        x[0, :] = np.nan
        self.s.add_raster(x, "other", bounds=grid)
        self.tool(
            "rs_mosaic",
            raster_1="truth",
            raster_2="other",
            method="mean",
            output_name="mixed",
        )
        result = self.s.get_raster_array("mixed")[0]
        np.testing.assert_equal(result, (x + self.labels) / 2)

    def test_verify(self):
        r = self.tool(
            "cv_accuracy",
            raster_layer="truth",
            reference="samples",
            class_field="code",
            export=True,
        )
        rows = r["analytics"]["table"]["rows"]
        self.assertEqual([row["样本"] for row in rows], [180, 180])
        self.assertEqual([row["PA (%)"] for row in rows], [100, 100])
        self.assertEqual(r["analytics"]["metrics"][1]["value"], 1)
        self.assertTrue((Path(r["outputPath"]) / "report.csv").is_file())
        # One deliberately wrong plot. Confusion rows are true classes.
        wrong = self.samples.copy()
        wrong["code"] = [7, 0, 7, 7]
        self.s.add_layer(wrong, "wrong")
        r = self.tool(
            "cv_accuracy", raster_layer="truth", reference="wrong", class_field="code"
        )
        self.assertEqual(r["analytics"]["metrics"][0]["value"], "75.00%")
        self.assertEqual(r["analytics"]["metrics"][1]["value"], 0.5)
        rows = r["analytics"]["table"]["rows"]
        self.assertEqual(rows[1]["预测 0"], 90)
        self.assertEqual(rows[0]["UA (%)"], 50)
        self.assertEqual(rows[1]["PA (%)"], 66.6667)

    def test_multiband(self):
        _, grid, m = self.s.get_raster_array("scene")
        multi = m["stack"].copy()
        multi[1] += 3
        multi[2] -= 4
        self.s.add_raster(multi, "second", bounds=grid)
        self.tool(
            "cv_lulc_change",
            raster_t1="scene",
            raster_t2="second",
            mode="auto",
            output_name="cva",
        )
        diff = self.s.get_raster_array("cva")[0]
        np.testing.assert_equal(diff[1:], 5.0)
        self.assertTrue(np.isnan(diff[0]).all())
        self.tool("rs_band_composite", raster_layer="scene", r_band=6, fail="波段")
        self.tool(
            "rs_extract_mask",
            raster_layer="scene",
            mask_layer="samples",
            band=0,
            output_name="cut",
        )
        _, _, m = self.s.get_raster_array("cut")
        self.assertEqual(m["bandCount"], 4)
        self.assertEqual(np.isfinite(m["stack"]).sum(), 4 * 360)
        self.assertEqual(m["crs"], "EPSG:32648")
        self.assertEqual(m["transform"].a, 10)

    def test_index(self):
        _, grid, _ = self.s.get_raster_array("scene")
        stack = np.full((2, 24, 24), 3.0)
        stack[:, 0, 0] = 0
        stack[1, 1, 1] = 9
        self.s.add_raster(stack, "two", bounds=grid)
        self.tool(
            "rs_spectral_indices",
            raster_layer="two",
            b_red=1,
            b_nir=2,
            output_name="idx",
        )
        data = self.s.get_raster_array("idx")[0]
        self.assertTrue(np.isnan(data[0, 0]))
        self.assertAlmostEqual(data[1, 1], 0.5)
        self.assertEqual(np.nanmax(data), 0.5)


if __name__ == "__main__":
    unittest.main()
