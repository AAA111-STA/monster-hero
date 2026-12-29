"""Execute typed GIS graphs with the same implementation used by the toolbox."""
from __future__ import annotations

import json
import time
from pathlib import Path

LAYER_TYPES = {"layer", "vector_layer", "raster_layer"}
SOURCES = {"load_raster": "raster", "load_vector": "vector"}
ALIASES = {"spectral_index": "rs_spectral_indices", "rf_classify": "cv_lulc_supervised",
           "reproject": "rs_reproject", "clip_roi": "rs_extract_mask", "dl_segment": "dl_semantic_seg"}


def _plan(body):
    nodes = body.get("nodes") or []
    if not nodes:
        raise ValueError("请先添加节点")
    by_id = {n["id"]: n for n in nodes}
    if len(by_id) != len(nodes) or any(not isinstance(k, str) or not k for k in by_id):
        raise ValueError("节点 ID 为空或重复")
    incoming = {k: [] for k in by_id}
    outgoing = {k: [] for k in by_id}
    for edge in body.get("edges") or []:
        s, t = edge["source"], edge["target"]
        if s not in by_id or t not in by_id:
            raise ValueError("连线指向不存在的节点")
        if any(e.get("targetKey") == edge.get("targetKey") and (edge.get("targetKey") or s == e["source"])
               for e in incoming[t]):
            raise ValueError("输入端口重复连接")
        incoming[t].append(edge)
        outgoing[s].append(t)
    degree = {k: len(v) for k, v in incoming.items()}
    order = [k for k in degree if not degree[k]]
    for k in order:
        for t in outgoing[k]:
            degree[t] -= 1
            if not degree[t]:
                order.append(t)
    if len(order) != len(nodes):
        raise ValueError("存在循环依赖，请断开回路后再运行")
    return [(by_id[k], incoming[k]) for k in order]


def compile_workflow_python(body):
    plan = _plan(body)
    graph = json.dumps({k: body.get(k) for k in ("title", "nodes", "edges")}, ensure_ascii=False, allow_nan=False)
    # JSON is a literal. User-entered names and formulas never become Python syntax.
    code = f'''# 在 GIS Studio 内置 Python 环境中运行，图层和工具与工作台共用。
import json
from pathlib import Path
from types import SimpleNamespace
from workflow import run_workflow_pipeline

workflow_graph = json.loads({graph!r})
workflow_result = run_workflow_pipeline(
    SimpleNamespace(studio=studio, gee_map=Map, namespace=globals().copy()),
    Path(globals().get("SCRIPTS_DIR", Path.cwd())), workflow_graph)
for step in workflow_result["nodeResults"]:
    print(step["label"], step["status"], step["summary"])
if not workflow_result["ok"]:
    raise RuntimeError(workflow_result["error"])
'''
    return {"ok": True, "order": [n["id"] for n, _ in plan], "code": code}


def _load(studio, root, node):
    kind = SOURCES[node["type"]]
    p = node.get("params") or {}
    name = str(p.get("layer") or "").strip()
    if name:
        name = studio._layer_id_to_name.get(name, name)
        if studio._layers.get(name, {}).get("layerType") != kind:
            raise ValueError("所选图层不存在或类型不符，请重新绑定")
        return name
    path = str(p.get("path") or "").strip()
    if not path:
        raise ValueError("请绑定图层或输入文件路径")
    file = (Path(root) / path).resolve()
    if not file.is_file():
        raise ValueError(f"找不到输入文件 {file.name}")
    name = file.stem
    i = 1
    while name in studio._layers:
        i += 1
        name = f"{file.stem}_{i}"
    if kind == "raster":
        studio.add_raster(str(file), name=name)
    else:
        import geopandas as gpd
        data = gpd.read_file(file)
        if data.empty or not data.crs:
            raise ValueError("矢量图层为空或缺少坐标参考系")
        studio.add_layer(data, name=name)
    return name


def _tool(kernel, root, node, inputs, outputs, training):
    from toolbox_registry import get_tool_by_id, run_toolbox_tool

    kind = node["type"]
    if kind not in ALIASES and not kind.startswith("tool/"):
        raise ValueError("此节点仅用于技术路线展示，请改用已实现的分析工具")
    tid = ALIASES.get(kind, kind.removeprefix("tool/"))
    tool = get_tool_by_id(tid)
    ports = [p for p in tool["paramsSchema"] if p["type"] in LAYER_TYPES]
    params = dict(node.get("params") or {})
    if kind == "spectral_index":
        params["index_type"] = params.pop("index", "NDVI")
    if kind == "rf_classify":
        params["classifier"] = "rf"
    if kind == "reproject" and "crs" in params:
        params["target_crs"] = params.pop("crs")
    used = set()
    for edge in inputs:
        names = outputs[edge["source"]]
        if not names:
            raise ValueError("上游未输出图层，请更换数据源")
        key = edge.get("targetKey")
        matches = [(port["key"], name) for port in ports for name in names
                   if (not key or key == port["key"]) and port["key"] not in used
                   and port["type"] in ("layer", kernel.studio._layers[name]["layerType"] + "_layer")]
        if not matches:
            raise ValueError("上游结果与输入端口类型不符")
        if len(matches) > 1:
            raise ValueError("有多个匹配图层或端口，请明确输入或分步运行")
        key, name = matches[0]
        params[key] = name
        used.add(key)
    if tid == "cv_accuracy":
        train = training.get(params.get("raster_layer"))
        reference = params.get("reference")
        if train and reference:
            train_name = kernel.studio._layer_id_to_name.get(train, train)
            ref_name = kernel.studio._layer_id_to_name.get(reference, reference)
            if train_name == ref_name:
                raise ValueError("独立验证不能使用训练样本图层")
            train_gdf = kernel.studio._layer_gdfs.get(train_name)
            ref_gdf = kernel.studio._layer_gdfs.get(ref_name)
            if train_gdf is not None and ref_gdf is not None:
                if ref_gdf.crs != train_gdf.crs:
                    ref_gdf = ref_gdf.to_crs(train_gdf.crs)
                train_geom = set(train_gdf.geometry.normalize().to_wkb())
                if any(g in train_geom for g in ref_gdf.geometry.normalize().to_wkb()):
                    raise ValueError("验证图层含训练样本的重复几何，请使用独立样本")
    before = set(kernel.studio._layers)
    result = run_toolbox_tool(kernel, root, {"toolId": tid, "params": params})
    if not result.get("ok"):
        raise ValueError((result.get("error") or "计算失败").strip().splitlines()[-1])
    names = [name for name in kernel.studio._layers if name not in before]
    if tid in {"cv_lulc_supervised", "cv_lcz_classify", "dl_semantic_seg"} and params.get("roi_layer"):
        training.update({name: params["roi_layer"] for name in names})
    analytics = result.get("analytics")
    if not names and not analytics and not result.get("outputPath"):
        raise ValueError("未生成可核对的图层、文件或分析结果")
    summary = "、".join(names) or (analytics or {}).get("title") or result["outputPath"]
    return names, summary, analytics


def run_workflow_pipeline(kernel, scripts_dir, body, progress=None):
    results, outputs, reports, training = [], {}, [], {}
    error = None
    try:
        plan = _plan(body)
    except (KeyError, TypeError, ValueError) as exc:
        return {"ok": False, "error": str(exc), "nodeResults": [], "layers": [], "code": ""}
    studio = kernel.studio
    before = set(getattr(studio, "_layers", {}))
    for i, (node, inputs) in enumerate(plan, 1):
        key, kind = node["id"], node["type"]
        row = {"nodeId": key, "label": node.get("label") or kind, "elapsedMs": 0}
        results.append(row)
        if error:
            row.update(status="skipped", summary="流程已停止")
            continue
        if progress:
            progress(f"{i}/{len(plan)} · {row['label']}")
        start = time.perf_counter()
        try:
            if kind in SOURCES:
                if inputs:
                    raise ValueError("数据源节点不接收上游输入")
                summary = _load(studio, scripts_dir, node)
                names = [summary]
            else:
                names, summary, report = _tool(kernel, scripts_dir, node, inputs, outputs, training)
                if report:
                    reports.append(report)
            outputs[key] = names
            row.update(status="done", summary=summary)
        except Exception as exc:
            error = f"{row['label']} · {exc}"
            row.update(status="error", summary=str(exc))
        row["elapsedMs"] = round((time.perf_counter() - start) * 1000, 2)
    if error:
        for name in set(getattr(studio, "_layers", {})) - before:
            studio.remove_layer(name)
    if error:
        for row in results:
            if row["status"] == "done":
                row["summary"] += "（本次流程未提交）"
    return {"ok": not error, "error": error, "nodeResults": results, "reports": [] if error else reports,
            "code": compile_workflow_python(body)["code"], "layers": studio.all_layers()}


def ai_generate_workflow(body):
    """Keyword-based starting points, with no implicit sample input."""
    prompt = str(body.get("prompt") or "").lower()
    nodes, edges = [], []

    def add(kind, label, category, params=None):
        key = f"n{len(nodes)+1}"
        nodes.append(dict(id=key, type=kind, label=label, category=category,
                          params=params or {}, x=30 + 215 * len(nodes), y=80))
        return key

    def wire(src, dest, port):
        edges.append(dict(id=f"e{len(edges)+1}", source=src, target=dest, targetKey=port))

    a = add("load_raster", "输入影像", "input")
    if any(k in prompt for k in ("热岛", "温度", "lst")):
        title = "地表温度与热岛"
        wire(a, add("tool/rs_lst_uhi", title, "feature"), "raster_layer")
    elif any(k in prompt for k in ("变化", "change", "多期")):
        title = "两期变化检测"
        b = add("load_raster", "第二期影像", "input")
        t = add("tool/cv_lulc_change", title, "feature")
        wire(a, t, "raster_t1")
        wire(b, t, "raster_t2")
    elif any(k in prompt for k in ("分割", "建筑", "unet")):
        title = "语义分割"
        wire(a, add("tool/dl_semantic_seg", title, "ml"), "raster_layer")
    elif any(k in prompt for k in ("指数", "ndvi", "ndwi", "ndbi")):
        index = next((v for v in ("MNDWI", "NDWI", "NDVI", "NDBI") if v.lower() in prompt), "NDVI")
        title = f"{index} 指数"
        wire(a, add("tool/rs_spectral_indices", title, "feature", {"index_type": index}), "raster_layer")
    else:
        title = "土地利用分类与独立验证"
        b = add("load_vector", "训练样本", "input")
        t = add("tool/cv_lulc_supervised", "随机森林分类", "ml", {"classifier": "rf"})
        v = add("load_vector", "独立验证样本", "input")
        r = add("tool/cv_accuracy", "混淆矩阵", "eval")
        wire(a, t, "raster_layer")
        wire(b, t, "roi_layer")
        wire(t, r, "raster_layer")
        wire(v, r, "reference")
    return {"ok": True, "title": title, "nodes": nodes, "edges": edges}
