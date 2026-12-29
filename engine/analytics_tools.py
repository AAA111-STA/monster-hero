"""One catalogue for the toolbox, workflow builder and legacy model definitions."""

import ast

import analytics_hub as hub

HIDDEN = {"da_ml_shap", "da_mlp_shap"}
GENERAL = {
    "da_descriptive": "描述统计与正态性检验",
    "da_vif": "共线性诊断 · VIF 与条件数",
    "da_correlation": "多变量相关矩阵 · Pearson / Spearman / Kendall",
}
CATEGORY = dict(
    id="data_analysis", name="数据分析", nameEn="Data analysis", color="#8670ee"
)


def group(key):
    if key in {"pearson", "ols"}:
        return "统计推断"
    if key in {"linear_regression", "lasso", "ridge", "elastic_net", "pls"}:
        return "线性与正则化"
    if key in {"ann", "knn", "svr"}:
        return "近邻与非线性"
    if key == "model_comparison":
        return "多模型比较"
    return "树与集成"


def model_tool(model):
    key = model["id"]
    count = model["minFeatures"]
    schema = [
        dict(key="layer", label="图层或数据表", type="layer", required=True),
        dict(
            key="target_field",
            label="因变量 Y",
            type="field",
            sourceParam="layer",
            numericOnly=True,
            required=True,
        ),
        dict(
            key="feature_fields",
            label=f"自变量 X（至少 {count} 项）",
            type="fields_multi",
            sourceParam="layer",
            numericOnly=True,
            required=True,
        ),
    ]
    for field in model["paramsSchema"]:
        p = dict(field)
        if p["key"] == "spatial_cv_enabled":
            p["default"] = False
        if p["key"] == "output_name":
            p.update(label="结果名称", placeholder="留空自动命名，不覆盖已有数据")
        if p["key"] == "cv_folds" and key == "pearson":
            p["label"] = "相关性稳定度分组数"
        if p["key"] in {"spatial_block_size", "spatial_cv_folds"}:
            p["when"] = dict(key="spatial_cv_enabled", values=[True])
        if p["key"] == "scaling_method":
            p["when"] = dict(key="preprocessing_mode", values=["standardize"])
        if p["key"] in {
            "tuning_cv_folds",
            "max_trials",
            "parameter_ranges",
            "parameter_choices",
        }:
            p["when"] = dict(
                key="search_method", values=["random", "bayesian", "grid", "optuna"]
            )
        schema.append(p)
    if key != "pearson":
        for item in [
            dict(
                key="explain_shap",
                label="SHAP 蜂巢图、重要性与依赖图",
                type="boolean",
                default=True,
            ),
            dict(
                key="explain_pdp", label="偏依赖图（PDP）", type="boolean", default=True
            ),
            dict(
                key="explain_interaction",
                label="双变量偏依赖与交互效应",
                type="boolean",
                default=True,
            ),
            dict(
                key="explain_rows",
                label="解释样本上限（测试集）",
                type="number",
                default=64,
                min=2,
                max=512,
                step=1,
                advanced=True,
            ),
            dict(
                key="explain_feature",
                label="解释变量（默认按重要性）",
                type="field",
                numericOnly=True,
                advanced=True,
            ),
            dict(
                key="explain_partner",
                label="交互变量（自动选取其他变量）",
                type="field",
                numericOnly=True,
                advanced=True,
            ),
        ]:
            schema.append(dict(item, group="模型解释"))
    name = {
        "pearson": "Pearson · 目标相关与分组稳定度",
        "linear_regression": "线性预测 · 标准化与交叉验证",
        "ols": "OLS 回归 · 系数与稳健推断",
    }.get(key, model["name"])
    return {
        **model,
        "id": "model_" + key,
        "modelId": key,
        "category": CATEGORY["id"],
        "name": name,
        "subcategory": group(key),
        "isCustom": False,
        "author": "GIS Studio",
        "desc": model["tagline"],
        "paramsSchema": schema,
    }


def check(tool, params, studio):
    if "modelId" not in tool:
        return
    x = params["feature_fields"]
    if (
        params["target_field"] in x
        or len(x) != len(set(x))
        or len(x) < tool["minFeatures"]
    ):
        raise ValueError("请检查自变量数量，去除重复字段及因变量。")
    a, b = params.get("explain_feature"), params.get("explain_partner")
    if (a and a not in x) or (b and b not in x) or (a and a == b):
        raise ValueError("解释变量与交互变量应为两个不同的自变量。")
    if "output_name" in params and not str(params["output_name"] or "").strip():
        base = f"{params['layer']}_{tool['modelId']}"
        name = base
        suffix = 1
        while name in studio._layers:
            suffix += 1
            name = f"{base}_{suffix}"
        params["output_name"] = name
    if params["layer"] in studio._layer_tables and "spatial_cv_enabled" in params:
        params["spatial_cv_enabled"] = False


def read_script(script, studio):
    """Recover edited literal parameters and run the edited model in the GIS worker."""
    header, marker, body = script.replace("\r\n", "\n").partition(
        "# GIS-STUDIO-SOURCE\n"
    )
    if not marker or not body.strip():
        raise ValueError("缺少模型源码分隔行 # GIS-STUDIO-SOURCE 或源码为空。")
    params = None
    imports = []
    for node in ast.parse(header).body:
        if isinstance(node, ast.ImportFrom) and node.module == "__future__":
            imports.append(ast.unparse(node))
        if isinstance(node, ast.Assign) and any(
            isinstance(key, ast.Name) and key.id == "PARAMS" for key in node.targets
        ):
            params = ast.literal_eval(node.value)
    if not isinstance(params, dict):
        raise ValueError("模型脚本的 PARAMS 必须为 Python 字典。")
    base = params.get("output_name")
    if base and base in studio._layers:
        index = 2
        while f"{base}_{index}" in studio._layers:
            index += 1
        params["output_name"] = f"{base}_{index}"
    return params, "\n".join([*imports, body])
