"""Export fresh outputs in the job staging directory, before the job is committed."""

import json
import os
import re
import shutil
import uuid
from pathlib import Path


def export_run(root, studio, before, tool_id, params, analytics, prefix):
    prefix = str(prefix or tool_id).strip()
    if not re.fullmatch(r"[\w-]{1,48}", prefix):
        raise ValueError("结果目录前缀限 1 至 48 个汉字、字母、数字、下划线或短横线。")
    folder = (
        Path(os.environ.get("GIS_STUDIO_JOB_STAGE") or root)
        / "outputs"
        / f"{prefix}_{uuid.uuid4().hex[:10]}"
    )
    folder.mkdir(parents=True, exist_ok=False)
    try:
        files = {}
        for name in studio._layers:
            if name in before:
                continue
            stem = f"{len(files) + 1:02}_" + re.sub(r"[^\w-]", "_", name)[:60]
            if name in studio._layer_gdfs:
                path = folder / (stem + ".gpkg")
                studio._layer_gdfs[name].to_file(path, layer="result", driver="GPKG", index=False)
            elif name in studio._layer_rasters:
                import numpy as np
                import rasterio

                _, grid, meta = studio.get_raster_array(name)
                data = meta["stack"]
                path = folder / (stem + ".tif")
                with rasterio.open(
                    path,
                    "w",
                    driver="GTiff",
                    count=len(data),
                    width=data.shape[2],
                    height=data.shape[1],
                    dtype=data.dtype,
                    transform=grid.transform,
                    crs=grid.crs,
                    nodata=np.nan,
                    compress="deflate",
                ) as dst:
                    dst.write(data)
            elif name in studio._layer_tables:
                path = folder / (stem + ".csv")
                studio._layer_tables[name].to_csv(path, index=False, encoding="utf-8-sig")
            else:
                continue
            files[name] = path.name
        report = dict(toolId=tool_id, params=params, layers=files)
        if analytics:
            report.update({k: analytics[k] for k in ("title", "metrics", "table") if k in analytics})
            if (analytics.get("table") or {}).get("rows"):
                import pandas as pd

                pd.DataFrame(analytics["table"]["rows"]).to_csv(
                    folder / "report.csv", index=False, encoding="utf-8-sig"
                )
        (folder / "run.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8"
        )
        return str(folder)
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise
