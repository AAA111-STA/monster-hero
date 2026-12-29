"""Class shares over the complete layer. Missing observations never enter the denominator."""
from collections import Counter
from pathlib import Path

import numpy as np


def class_shares(studio, layer_id, field="", band=1):
    name = studio._layer_id_to_name.get(layer_id)
    counts = Counter()
    if name in studio._layer_rasters:
        unit = "像元"
        src = studio._layer_rasters[name]

        def collect(data):
            values = np.ma.asarray(data).compressed()
            mask = np.isfinite(values)
            if src.get("nodata") is not None:
                mask &= values != src["nodata"]
            classes, freq = np.unique(values[mask], return_counts=True)
            if classes.size > 256:
                raise ValueError("连续数据请先重分类，再统计类别占比")
            counts.update({f"{float(k):.15g}": int(n) for k, n in zip(classes, freq)})
            if len(counts) > 256:
                raise ValueError("类别过多，请先重分类")

        if src.get("path") and Path(src["path"]).is_file():
            import rasterio
            with rasterio.open(src["path"]) as dataset:
                if band not in dataset.indexes:
                    raise ValueError("波段不存在")
                for _, window in dataset.block_windows(band):
                    collect(dataset.read(band, window=window, masked=True))
        else:
            data = src.get("array")
            if data is None or band < 1 or band > (data.shape[0] if data.ndim == 3 else 1):
                raise ValueError("未找到完整栅格或指定波段")
            collect(data[band - 1] if data.ndim == 3 else data)
    else:
        unit = "要素" if name in studio._layer_gdfs else "记录"
        df = studio._layer_gdfs.get(name, studio._layer_tables.get(name))
        if df is None or field not in df.columns or field == "geometry":
            raise ValueError("请绑定分类字段")
        series = df[field].dropna().astype(str).str.strip()
        counts.update(series[series != ""])
    total = sum(counts.values())
    if not total:
        raise ValueError("没有有效数据")
    bars = counts.most_common(6)
    if len(counts) > 6:
        bars = bars[:5] + [("其他", total - sum(n for _, n in bars[:5]))]
    return {"unit": unit, "total": total,
            "bars": [{"label": key, "count": n, "value": 100 * n / total} for key, n in bars]}
