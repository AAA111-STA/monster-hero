"""Per-workspace GIS snapshots. Never load executable Python objects from disk."""
from __future__ import annotations
import hashlib
import io
import json
import os
import tempfile
import shutil
import gzip
from contextlib import contextmanager
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd


def location(home: Path, workspace: Path) -> Path:
    key = hashlib.sha256(os.path.normcase(str(workspace.resolve())).encode()).hexdigest()
    return home / "data" / "workspaces" / (key + ".gisproj")


def _default(val):
    if isinstance(val, np.generic):
        return val.item()
    return str(val)


def file_revision(path):
    # Replacing a file changes its identity even for equal-sized snapshots.
    try:
        info = path.stat()
    except FileNotFoundError:
        return "missing"
    return f"{info.st_ino:x}-{info.st_mtime_ns:x}-{info.st_size:x}"


def revision(path):
    base = file_revision(path)
    ui = file_revision(path.with_suffix(".session"))
    return base if ui == "missing" else base + "/" + ui


def save_session(target, state, expected):
    # A panel change or a keystroke should not rewrite a large raster archive.
    with writer(target, expected):
        payload = json.dumps({"base":file_revision(target), "ui":state}, ensure_ascii=False,
                             default=_default).encode("utf-8")
        fd, temp = tempfile.mkstemp(dir=target.parent)
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(gzip.compress(payload, compresslevel=1))
                out.flush()
                os.fsync(out.fileno())
            os.replace(temp, target.with_suffix(".session"))
        finally:
            Path(temp).unlink(missing_ok=True)
        return revision(target)


@contextmanager
def writer(target, expected):
    """Serialize compare-and-replace across separate desktop instances."""
    with target.with_suffix(".lock").open("a+b") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if expected is not None and revision(target) != expected:
            raise ValueError("工程已由其他窗口保存。请保留未保存内容并重新打开工程。")
        yield


def preserve(source, target):
    """An independent, atomic copy. Failure leaves the original untouched."""
    fd, temp = tempfile.mkstemp(dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as out, source.open("rb") as old:
            shutil.copyfileobj(old, out, 1024 * 1024)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, target)
    finally:
        Path(temp).unlink(missing_ok=True)


def dump(home, workspace, studio, state, *, expected=None, keep_previous=False, checkpoint=False):
    # Compression releases the GIL. Freeze the registries before writing so an
    # import or completed job cannot invalidate the iterator mid-snapshot.
    version = studio.__dict__.copy()
    layers = version["_layers"].copy()
    vectors = version["_layer_gdfs"].copy()
    tables = version["_layer_tables"].copy()
    rasters = version["_layer_rasters"].copy()
    target = location(home, workspace)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=target.parent)
    os.close(fd)
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=2) as z:
            rows = []
            for i, (name, layer) in enumerate(layers.items()):
                row = {"entry": str(i), "layer": {k: v for k, v in layer.copy().items() if k not in ("geojson","rows")}}
                if name in vectors or name in tables:
                    table = vectors.get(name, tables.get(name))
                    if name in vectors:
                        row["geometry"] = table.geometry.name
                        row["crs"] = table.crs.to_wkt() if table.crs else None
                        table = table.to_wkb(hex=True)
                    z.writestr(str(i)+".json",table.to_json(orient="split", date_format="iso", double_precision=15))
                elif name in rasters:
                    meta = dict(rasters[name])
                    a = meta.pop("array", None)
                    if a is not None:
                        with z.open(str(i)+".npy","w",force_zip64=True) as f:
                            np.save(f, a, allow_pickle=False)
                    row["raster"] = meta
                    row["layer"]["rows"] = layer.get("rows",[])
                elif layer.get("layerType") == "tile":
                    # Never persist signed tile URLs. Recreate EE tile IDs from the analysis graph.
                    row["layer"].pop("tileUrl", None)
                    row["tile"] = True
                    live = version.get("_gee_registry", {}).get(name)
                    if live and hasattr(live.get("object"), "serialize"):
                        row["ee"]={"item":live["object"].serialize(), "vis":live.get("vis", {})}
                    elif name in version.get("_gee_recipes", {}):
                        row["ee"]=version["_gee_recipes"][name]
                else:
                    continue
                rows.append(row)
            z.writestr("project.json",json.dumps({"version":1,"layers":rows,"ui":state},ensure_ascii=False,default=_default))
        with open(temp, "r+b") as f:
            os.fsync(f.fileno())
        with writer(target, expected):
            if checkpoint:
                os.replace(temp, target.with_suffix(".before-reset"))
                return revision(target)
            if target.exists():
                suffix = ".damaged" if keep_previous else ".previous"
                preserve(target, target.with_suffix(suffix))
            os.replace(temp, target)
            return revision(target)
    finally:
        Path(temp).unlink(missing_ok=True)


def restore(home, workspace, kernel, *, source=None):
    target = source or location(home, workspace)
    if not target.exists():
        return {}, []
    warnings = []
    studio = kernel.studio
    with zipfile.ZipFile(target) as z:
        doc = json.loads(z.read("project.json"))
        if doc.get("version") != 1:
            raise ValueError("未知工程版本")
        for row in doc["layers"]:
            saved = row["layer"]
            name = saved["name"]
            try:
                i = row["entry"]
                if row.get("tile"):
                    saved["rows"] = []
                    saved["pendingTile"] = True
                    if row.get("ee"):
                        studio._gee_recipes[name] = row["ee"]
                    studio._layers[name] = saved
                    studio._layer_id_to_name[saved["id"]] = name
                    continue
                if "raster" in row:
                    meta = row["raster"]
                    if i+".npy" in z.namelist():
                        meta["array"] = np.load(io.BytesIO(z.read(i+".npy")),allow_pickle=False)
                    elif not Path(meta["path"]).is_file():
                        raise FileNotFoundError(meta["path"])
                    from spatial_reference import crs_info,preview_mercator
                    if meta.get("path") and Path(meta["path"]).is_file():
                        import rasterio
                        from spatial_reference import spatial_crs
                        with rasterio.open(meta["path"]) as ds:
                            if not spatial_crs(ds.crs).equals(spatial_crs(meta["crs"]),ignore_axis_order=True) or (meta.get("transform") is not None and list(ds.transform)[:6]!=list(meta["transform"])[:6]):
                                raise ValueError("源栅格的坐标系或网格已发生变化，请重新导入。")
                            if meta.get("shape") and list(meta["shape"])[-2:] != [ds.height, ds.width]:
                                raise ValueError("源栅格的行列数已发生变化，请重新导入。")
                            meta.update(transform=list(ds.transform)[:6],shape=[ds.height,ds.width])
                    if "spatialReference" not in saved:
                        from raster_grid import grid
                        shape=meta.get("shape") or meta["array"].shape[-2:]
                        grid_ref=grid(meta["bounds_4326"], meta,shape)
                        saved["spatialReference"]=crs_info(meta["crs"],"grid",meta["bounds_4326"])
                        saved["raster"]["imageUrl"]=preview_mercator(saved["raster"]["imageUrl"],grid_ref.transform,meta["crs"],shape,meta["bounds_4326"])
                    saved["crs"]=meta["crs"]
                    studio._layer_rasters[name] = meta
                    studio._layers[name] = saved
                    value = meta.get("path") or meta.get("array")
                else:
                    raw = json.loads(z.read(i+".json"))
                    value = pd.DataFrame(raw["data"],columns=raw["columns"],index=raw["index"])
                    if "geometry" in row:
                        col = row["geometry"]
                        value[col] = gpd.GeoSeries.from_wkb(value[col],index=value.index,crs=row["crs"])
                        value = gpd.GeoDataFrame(value,geometry=col,crs=row["crs"])
                        payload = studio.add_layer(value,name)
                        native=payload["spatialReference"]
                        native["origin"]=saved.get("spatialReference",{}).get("origin","dataset")
                        saved.update(crs=payload["crs"],bounds=payload["bounds"],spatialReference=native)
                    else:
                        payload = studio.add_table_layer(value,name)
                    studio._layer_id_to_name.pop(payload["id"],None)
                    payload.update(saved)
                studio._layer_id_to_name[saved["id"]] = name
                var = "".join(c if c.isalnum() or c=="_" else "_" for c in name)
                if var and var[0].isdigit():
                    var="lyr_"+var
                if var and var not in kernel.namespace:
                    kernel.namespace[var] = value
            except Exception as exc:
                warnings.append(f"{name} 无法恢复。{exc}")
    studio.drain_events()
    ui = doc.get("ui", {})
    session = target.with_suffix(".session")
    if not source and session.is_file():
        try:
            with gzip.open(session, "rt", encoding="utf-8") as f:
                data = json.load(f)
            if data["base"] == file_revision(target):
                ui = data["ui"]
        except Exception:
            warnings.append("最近的界面草稿损坏，已保留文件并恢复完整工程快照。")
    return ui, warnings
