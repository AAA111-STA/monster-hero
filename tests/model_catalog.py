"""End-to-end catalogue smoke test on a reproducible, isolated tabular fixture."""

import os
from pathlib import Path
import sys
import tempfile
import base64
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
os.environ["MPLBACKEND"] = "Agg"
os.environ["GIS_STUDIO_HOME"] = str(Path("build/qa/model-fixture").resolve())
os.environ["OMP_NUM_THREADS"] = "2"
import numpy as np
import pandas as pd
import gis_engine
import toolbox_registry as registry

catalog = registry.list_toolbox_catalog()
assert len({t["id"] for t in catalog["tools"]}) == len(catalog["tools"])
assert not {"da_ml_shap", "da_mlp_shap"}.intersection(t["id"] for t in catalog["tools"])
assert registry.get_tool_by_id("da_mlp_shap")
models = [t for t in catalog["tools"] if t.get("modelId")]
assert len(models) == 20
bad = []
for tool in models:
    key = tool["modelId"]
    if sys.argv[1:] and key not in sys.argv[1:]:
        continue
    with tempfile.TemporaryDirectory() as d:
        try:
            k = gis_engine.KernelState()
            rng = np.random.default_rng(223)
            x, z, w = rng.normal(size=(3, 84))
            k.studio.add_table_layer(
                pd.DataFrame(dict(x=x, z=z, w=w, y=3 * x - 2 * z + x * z + w / 8)),
                "Demo",
            )
            opts = dict(
                layer="Demo",
                target_field="y",
                feature_fields=["x", "z", "w"],
                cv_folds=3,
                explain_rows=10,
            )
            for p in tool["paramsSchema"]:
                if p["key"] in {"n_estimators", "iterations", "max_iter"}:
                    opts[p["key"]] = max(p.get("min") or 1, 30)
            r = registry.run_toolbox_tool(
                k, Path(d), dict(toolId=tool["id"], params=opts)
            )
            assert r["ok"], r["error"]
            compile(r["sourceCode"], "result.py", "exec")
            report = r["analytics"]
            titles = [f["title"] for f in report["figures"]]
            print(
                key,
                len(titles),
                str(report.get("warnings"))[:450],
                str(report.get("subtitle"))[-150:],
                flush=True,
            )
            assert not report.get("mapLayer")
            assert titles
            for figure in report["figures"]:
                src = figure["dataUrl"]
                assert src.startswith("data:image/svg+xml;base64,")
                root = ET.fromstring(base64.b64decode(src.split(",")[1]))
                assert root.find(".//{*}text") is not None, figure["title"]
            if key == "pearson":
                assert any("目标变量散点" in title for title in titles)
                assert any("按 |r|" in title for title in titles)
            if key == "model_comparison":
                rows = report["table"]["rows"]
                assert rows[0]["CV RMSE"] == min(row["CV RMSE"] for row in rows)
                assert any(
                    "def add_diagnostics(" in line
                    for line in r["sourceCode"].splitlines()
                )
            if key != "pearson":
                for name in [
                    "SHAP 蜂巢图",
                    "偏依赖图",
                    "交互效应",
                    "训练集与测试集",
                    "SHAP 依赖",
                ]:
                    assert any(name in title for title in titles), titles
                for group in ["训练集", "测试集"]:
                    for metric in ["R²", "RMSE", "MAE"]:
                        assert any(
                            m["label"] == group + " " + metric
                            for m in report["metrics"]
                        )
            if key in ("ridge", "random_forest"):
                import geopandas as gpd

                frame = k.studio._layer_tables["Demo"]
                geom = gpd.points_from_xy(
                    500000 + np.arange(len(frame)) % 12 * 600,
                    3300000 + np.arange(len(frame)) // 12 * 600,
                )
                k.studio.add_layer(
                    gpd.GeoDataFrame(frame, geometry=geom, crs=32648), "Grid"
                )
                settings = dict(
                    opts,
                    layer="Grid",
                    spatial_cv_enabled=True,
                    spatial_cv_folds=3,
                    spatial_block_size=1200,
                    explain_shap=False,
                    explain_interaction=False,
                    explain_pdp=False,
                )
                if key == "ridge":
                    settings.update(
                        search_method="random", max_trials=4, tuning_cv_folds=3
                    )
                spatial = registry.run_toolbox_tool(
                    k, Path(d), dict(toolId=tool["id"], params=settings)
                )
                assert spatial["ok"], spatial["error"]
                assert any(
                    "空间" in m["label"] for m in spatial["analytics"]["metrics"]
                )
                output = spatial["analytics"]["mapLayer"]
                pred = spatial["analytics"]["mapFields"][0]["field"]
                assert k.studio._layer_gdfs[output][pred].notna().all()
                print("spatial validation", key, output, pred)
            if key == "random_forest":
                second = registry.run_toolbox_tool(
                    k, Path(d), dict(toolId=tool["id"], params=opts)
                )
                assert (
                    second["ok"]
                    and second["params"]["output_name"] != r["params"]["output_name"]
                )
                edited = r["sourceCode"].replace(
                    "'explain_rows': 10", "'explain_rows': 7"
                )
                result = registry.run_toolbox_tool(
                    k, Path(d), dict(toolId=tool["id"], code=edited, replay=True)
                )
                assert result["ok"], result.get("error")
                assert result["params"]["explain_rows"] == 7
                assert result["analytics"]["metrics"] == report["metrics"]
                assert len(k.studio._layer_tables) == 4
                replay = gis_engine.KernelState()
                replay.studio.add_table_layer(
                    k.studio._layer_tables["Demo"].copy(), "Demo"
                )
                exec(compile(r["sourceCode"], "replay.py", "exec"), replay.namespace)
                reproduced = replay.studio.pop_analytics()
                assert reproduced["metrics"] == report["metrics"]
                assert reproduced["table"] == report["table"]
        except Exception as exc:
            print("FAILED", key, str(exc)[-900:], flush=True)
            bad.append(key)
assert not bad, bad
