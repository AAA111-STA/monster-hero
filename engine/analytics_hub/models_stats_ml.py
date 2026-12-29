"""统计分析与回归模型的默认参数、可复现源码和图件。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

_SOURCE_DIR = Path(__file__).resolve().parent / "model_sources"


def _source(name: str) -> str:
    source = (_SOURCE_DIR / f"{name}.py").read_text(encoding="utf-8")
    marker = "from model_plots import add_diagnostics"
    if marker in source:
        helper = (_SOURCE_DIR.parents[1] / "model_plots.py").read_text(encoding="utf-8")
        source = source.replace(marker, helper)
    return source


_CV_AND_OUTPUT_PARAMS: list[dict[str, Any]] = [
    {
        "key": "test_size",
        "label": "独立测试集比例",
        "type": "number",
        "group": "数据划分与验证",
        "default": 0.2,
        "min": 0.1,
        "max": 0.4,
        "step": 0.05,
    },
    {
        "key": "cv_folds",
        "label": "外层交叉验证折数",
        "type": "number",
        "group": "数据划分与验证",
        "default": 10,
        "min": 2,
        "max": 20,
        "step": 1,
    },
    {
        "key": "random_seed",
        "label": "随机种子",
        "type": "number",
        "group": "数据划分与验证",
        "advanced": True,
        "default": 42,
        "min": 0,
        "max": 2147483647,
        "step": 1,
    },
    {
        "key": "preprocessing_mode",
        "label": "特征预处理模式",
        "type": "select",
        "group": "数据划分与验证",
        "advanced": True,
        "default": "standardize",
        "options": [
            {"value": "standardize", "label": "标准化处理"},
            {"value": "none", "label": "保持原始尺度"},
        ],
    },
    {
        "key": "scaling_method",
        "label": "缩放方法 (preprocessing)",
        "type": "select",
        "group": "数据划分与验证",
        "advanced": True,
        "default": "zscore",
        "options": [
            {"value": "zscore", "label": "Z-score 标准化"},
            {"value": "robust", "label": "RobustScaler"},
            {"value": "minmax", "label": "MinMax [0,1]"},
            {"value": "maxabs", "label": "MaxAbs"},
        ],
    },
    {
        "key": "search_method",
        "label": "超参数搜索方式",
        "type": "select",
        "group": "嵌套调参",
        "advanced": True,
        "default": "fixed",
        "options": [
            {"value": "fixed", "label": "固定参数 (fixed)"},
            {"value": "grid", "label": "网格搜索 (grid)"},
            {"value": "random", "label": "随机搜索 (random)"},
            {"value": "bayesian", "label": "贝叶斯搜索 (bayesian)"},
            {"value": "optuna", "label": "Optuna TPE (optuna)"},
        ],
    },
    {
        "key": "tuning_cv_folds",
        "label": "内层调参交叉验证折数",
        "type": "number",
        "group": "嵌套调参",
        "advanced": True,
        "default": 10,
        "min": 2,
        "max": 20,
        "step": 1,
    },
    {
        "key": "max_trials",
        "label": "最大搜索试验次数",
        "type": "number",
        "group": "嵌套调参",
        "advanced": True,
        "default": 20,
        "min": 1,
        "max": 500,
        "step": 1,
    },
    {
        "key": "parameter_ranges",
        "label": "调参范围 JSON（如 {\"n_estimators\":{\"min\":100,\"max\":300,\"step\":50}}）",
        "type": "text",
        "group": "嵌套调参",
        "advanced": True,
        "default": "",
    },
    {
        "key": "parameter_choices",
        "label": "类别调参候选 JSON（如 {\"loss\":[\"linear\",\"square\"]}）",
        "type": "text",
        "group": "嵌套调参",
        "advanced": True,
        "default": "",
    },
    {
        "key": "spatial_cv_enabled",
        "label": "启用空间分块交叉验证 (Spatial Block CV)",
        "type": "boolean",
        "group": "空间交叉验证",
        "advanced": True,
        "default": True,
    },
    {
        "key": "spatial_cv_folds",
        "label": "空间分块 CV 折数",
        "type": "number",
        "group": "空间交叉验证",
        "advanced": True,
        "default": 10,
        "min": 2,
        "max": 20,
        "step": 1,
    },
    {
        "key": "spatial_block_size",
        "label": "空间分块大小（米，按质心分区）",
        "type": "number",
        "group": "空间交叉验证",
        "advanced": True,
        "default": 5000,
        "min": 0.001,
        "max": 1000000000,
        "step": 100,
    },
    {
        "key": "output_name",
        "label": "输出预测图层名",
        "type": "text",
        "group": "输出设置",
        "default": "",
    },
]


def _num(key: str, label: str, default: int | float, mn: float, mx: float, step: float, group: str, advanced: bool = False) -> dict[str, Any]:
    item: dict[str, Any] = {
        "key": key, "label": label, "type": "number", "group": group,
        "default": default, "min": mn, "max": mx, "step": step,
    }
    if advanced:
        item["advanced"] = True
    return item


def _select(key: str, label: str, default: str, options: list[dict[str, str]], group: str, advanced: bool = False) -> dict[str, Any]:
    item: dict[str, Any] = {
        "key": key, "label": label, "type": "select", "group": group,
        "default": default, "options": options,
    }
    if advanced:
        item["advanced"] = True
    return item


_XGB_PARAMS = [
    _num("n_estimators", "迭代轮数 (n_estimators)", 300, 20, 2000, 50, "XGBoost 超参数"),
    _num("max_depth", "最大树深 (max_depth)", 6, 1, 20, 1, "XGBoost 超参数"),
    _num("learning_rate", "学习率 (learning_rate)", 0.05, 0.001, 1.0, 0.01, "XGBoost 超参数"),
    _num("subsample", "行采样比例 (subsample)", 0.8, 0.1, 1.0, 0.05, "正则与采样", True),
    _num("colsample_bytree", "列采样比例 (colsample_bytree)", 0.8, 0.1, 1.0, 0.05, "正则与采样", True),
    _num("min_child_weight", "叶节点最小权重 (min_child_weight)", 1, 0, 100, 1, "正则与采样", True),
    _num("gamma", "分裂最小损失下降 (gamma)", 0, 0, 100, 0.1, "正则与采样", True),
    _num("reg_alpha", "L1 正则 (reg_alpha)", 0, 0, 100, 0.1, "正则与采样", True),
    _num("reg_lambda", "L2 正则 (reg_lambda)", 1, 0, 100, 0.1, "正则与采样", True),
    _num("max_leaves", "最大叶子数 (max_leaves, 0=不启用)", 0, 0, 1000, 1, "正则与采样", True),
]

_RF_PARAMS = [
    _num("n_estimators", "决策树数量 (n_estimators)", 200, 10, 1000, 10, "随机森林超参数"),
    _num("max_depth", "最大树深 (max_depth)", 6, 1, 50, 1, "随机森林超参数"),
    _num("min_samples_split", "节点分裂最小样本数 (min_samples_split)", 4, 2, 50, 1, "随机森林超参数", True),
    _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 3, 1, 50, 1, "随机森林超参数", True),
    _num("max_features", "节点分裂特征比例 (max_features)", 0.5, 0.05, 1.0, 0.05, "随机森林超参数", True),
]

_KNN_PARAMS = [
    _num("n_neighbors", "邻居数 (n_neighbors)", 5, 1, 100, 1, "KNN 超参数"),
    _select(
        "weights", "距离权重 (weights)", "distance",
        [
            {"value": "distance", "label": "distance（距离倒数加权）"},
            {"value": "uniform", "label": "uniform（等权重）"},
        ],
        "KNN 超参数",
    ),
    _num("p", "闵可夫斯基距离阶数 (p)", 2, 1, 10, 1, "KNN 超参数", True),
]

_LGBM_PARAMS = [
    _num("n_estimators", "树数量 (n_estimators)", 200, 10, 2000, 10, "LightGBM 超参数"),
    _num("num_leaves", "最大叶子数 (num_leaves)", 50, 2, 512, 2, "LightGBM 超参数"),
    _num("max_depth", "最大树深 (max_depth)", 6, 1, 50, 1, "LightGBM 超参数"),
    _num("learning_rate", "学习率 (learning_rate)", 0.05, 0.001, 1.0, 0.01, "LightGBM 超参数"),
    _num("reg_lambda", "L2 正则 (reg_lambda)", 0.7, 0, 100, 0.1, "正则与采样", True),
    _num("feature_fraction", "特征采样比例 (feature_fraction)", 0.8, 0.1, 1.0, 0.05, "正则与采样", True),
    _num("subsample", "样本采样比例 (subsample)", 0.7, 0.1, 1.0, 0.05, "正则与采样", True),
    _num("colsample_bytree", "树列采样比例 (colsample_bytree)", 0.8, 0.1, 1.0, 0.05, "正则与采样", True),
]

_CATBOOST_PARAMS = [
    _num("iterations", "迭代轮数 (iterations)", 100, 10, 3000, 10, "CatBoost 超参数"),
    _num("depth", "对称树深度 (depth)", 6, 1, 12, 1, "CatBoost 超参数"),
    _num("learning_rate", "学习率 (learning_rate)", 0.05, 0.001, 1.0, 0.01, "CatBoost 超参数"),
    _num("l2_leaf_reg", "L2 叶节点正则 (l2_leaf_reg)", 0.5, 0, 100, 0.1, "正则与采样", True),
    _num("min_data_in_leaf", "叶节点最小样本数 (min_data_in_leaf)", 5, 1, 100, 1, "正则与采样", True),
    _num("subsample", "样本采样比例 (subsample)", 0.6, 0.1, 1.0, 0.05, "正则与采样", True),
]

_ADABOOST_PARAMS = [
    _num("n_estimators", "基学习器数量 (n_estimators)", 200, 10, 2000, 10, "AdaBoost 超参数"),
    _num("learning_rate", "学习率 (learning_rate)", 0.05, 0.001, 1.0, 0.01, "AdaBoost 超参数"),
    _select(
        "loss", "损失函数 (loss)", "linear",
        [
            {"value": "linear", "label": "linear"},
            {"value": "square", "label": "square"},
            {"value": "exponential", "label": "exponential"},
        ],
        "AdaBoost 超参数",
    ),
    _num("max_depth", "基决策树深度 (max_depth)", 3, 1, 20, 1, "基学习器", True),
    _num("min_samples_split", "节点分裂最小样本数 (min_samples_split)", 4, 2, 50, 1, "基学习器", True),
    _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 3, 1, 50, 1, "基学习器", True),
]


_DEFAULT_TUNE_RANGES: dict[str, dict[str, Any]] = {
    "xgboost": {"n_estimators": {"min": 100, "max": 500, "step": 50}, "max_depth": {"min": 3, "max": 10, "step": 1}, "learning_rate": {"min": 0.01, "max": 0.2, "step": 0.01}, "subsample": {"min": 0.6, "max": 1.0, "step": 0.05}, "colsample_bytree": {"min": 0.6, "max": 1.0, "step": 0.05}},
    "random_forest": {"n_estimators": {"min": 100, "max": 400, "step": 50}, "max_depth": {"min": 3, "max": 20, "step": 1}, "min_samples_split": {"min": 2, "max": 10, "step": 1}, "min_samples_leaf": {"min": 1, "max": 10, "step": 1}, "max_features": {"min": 0.2, "max": 1.0, "step": 0.1}},
    "knn": {"n_neighbors": {"min": 1, "max": 15, "step": 1}, "p": {"min": 1, "max": 3, "step": 1}},
    "lightgbm": {"n_estimators": {"min": 100, "max": 400, "step": 50}, "num_leaves": {"min": 15, "max": 100, "step": 5}, "max_depth": {"min": 3, "max": 12, "step": 1}, "learning_rate": {"min": 0.01, "max": 0.2, "step": 0.01}, "reg_lambda": {"min": 0, "max": 5, "step": 0.5}, "feature_fraction": {"min": 0.5, "max": 1.0, "step": 0.05}, "subsample": {"min": 0.5, "max": 1.0, "step": 0.05}},
    "catboost": {"iterations": {"min": 100, "max": 500, "step": 50}, "depth": {"min": 3, "max": 10, "step": 1}, "learning_rate": {"min": 0.01, "max": 0.2, "step": 0.01}, "l2_leaf_reg": {"min": 0, "max": 10, "step": 0.5}},
    "adaboost": {"n_estimators": {"min": 50, "max": 400, "step": 50}, "learning_rate": {"min": 0.01, "max": 0.3, "step": 0.01}, "max_depth": {"min": 1, "max": 8, "step": 1}},
}
_DEFAULT_TUNE_CHOICES: dict[str, dict[str, Any]] = {
    "knn": {"weights": ["distance", "uniform"]},
    "adaboost": {"loss": ["linear", "square", "exponential"]},
}


def _ml_model(
    model_id: str,
    badge: str,
    name: str,
    name_en: str,
    tagline: str,
    tags: list[str],
    accent: str,
    icon_key: str,
    core_params: list[dict[str, Any]],
) -> dict[str, Any]:
    extra_params = [dict(item) for item in _CV_AND_OUTPUT_PARAMS]
    if model_id in _DEFAULT_TUNE_RANGES:
        import json as _json
        for item in extra_params:
            if item.get("key") == "parameter_ranges" and not item.get("default"):
                item["default"] = _json.dumps(_DEFAULT_TUNE_RANGES[model_id], ensure_ascii=False)
            elif item.get("key") == "parameter_choices" and not item.get("default") and model_id in _DEFAULT_TUNE_CHOICES:
                item["default"] = _json.dumps(_DEFAULT_TUNE_CHOICES[model_id], ensure_ascii=False)
    return {
        "id": model_id,
        "category": "ml",
        "badge": badge,
        "name": name,
        "nameEn": name_en,
        "tagline": tagline,
        "tags": tags,
        "accent": accent,
        "iconKey": icon_key,
        "supportsTarget": True,
        "minFeatures": 1,
        "paramsSchema": [*core_params, *extra_params],
        "defaultCode": _source(model_id),
    }


STATS_AND_ML_MODELS: list[dict[str, Any]] = [
    {
        "id": "pearson",
        "category": "stats",
        "badge": "统计 · 相关分析",
        "name": "Pearson 皮尔逊相关分析",
        "nameEn": "Pearson Correlation (Original Platform Port)",
        "tagline": "原平台 1:1 移植：直接执行原平台 explore_correlation 与 source-split-viridis 原始 Notebook 相关性绘图单元格，输出相关矩阵、p 值、显著变量对；目标变量仅作相关排序参照，不进入相关矩阵。",
        "tags": ["原平台代码原样移植", "原始 Notebook 出图", "相关矩阵 + p 值"],
        "accent": "#38BDF8",
        "iconKey": "network",
        "supportsTarget": True,
        "minFeatures": 2,
        "paramsSchema": [
            {
                "key": "cv_folds",
                "label": "10 折交叉验证折数（相关性稳定度评估）",
                "type": "number",
                "group": "数据划分与验证",
                "default": 10,
                "min": 2,
                "max": 20,
                "step": 1,
            },
        ],
        "defaultCode": _source("pearson"),
    },
    {
        "id": "ols",
        "category": "stats",
        "badge": "统计 · OLS 回归",
        "name": "OLS 普通最小二乘回归",
        "nameEn": "OLS Regression (Original Platform Port)",
        "tagline": "原平台 1:1 移植：直接执行原平台 run_ols（statsmodels OLS + HC3 稳健标准误、VIF、Jarque-Bera 正态性、Breusch-Pagan 异方差与 KFold 交叉验证），图表按原平台 OLS 结果页视觉样式复刻。",
        "tags": ["原平台代码原样移植", "HC3 稳健标准误", "VIF / 残差诊断"],
        "accent": "#0EA5E9",
        "iconKey": "trending",
        "supportsTarget": True,
        "minFeatures": 1,
        "paramsSchema": [
            {
                "key": "test_size", "label": "独立测试集比例", "type": "number", "group": "数据划分与验证",
                "default": 0.2, "min": 0.1, "max": 0.4, "step": 0.05,
            },
            {
                "key": "cv_folds", "label": "外层交叉验证折数", "type": "number", "group": "数据划分与验证",
                "default": 10, "min": 2, "max": 20, "step": 1,
            },
            {
                "key": "random_seed", "label": "随机种子", "type": "number", "group": "数据划分与验证",
                "advanced": True, "default": 42, "min": 0, "max": 2147483647, "step": 1,
            },
            {
                "key": "output_name", "label": "输出预测图层名", "type": "text", "group": "输出设置",
                "default": "",
            },
        ],
        "defaultCode": _source("ols"),
    },
    _ml_model(
        "xgboost",
        "ML · 梯度提升",
        "XGBoost 回归",
        "XGBoost (Original Notebook Port)",
        "原平台 1:1 移植：直接执行原平台 XGBRegressor 实现，含独立测试集、10 折嵌套交叉验证、网格/随机/贝叶斯调参与空间分块 CV，原始 Notebook 散点图样式原样复制。",
        ["原平台代码原样移植", "嵌套 CV + 空间 CV", "原始 Notebook 出图"],
        "#10B981",
        "zap",
        _XGB_PARAMS,
    ),
    _ml_model(
        "random_forest",
        "ML · 集成树",
        "Random Forest 回归",
        "Random Forest (RF.ipynb Port)",
        "原平台 1:1 移植 RF.ipynb：随机森林回归、嵌套验证、独立测试集与空间分块 CV，原始 Notebook 散点图样式原样复制。",
        ["RF.ipynb 原实现", "嵌套 CV + 空间 CV", "原始 Notebook 出图"],
        "#34D399",
        "trees",
        _RF_PARAMS,
    ),
    _ml_model(
        "knn",
        "ML · 近邻回归",
        "KNN 回归",
        "K-Nearest Neighbors (KNN.ipynb Port)",
        "原平台 1:1 移植 KNN.ipynb：K 近邻回归、距离权重与 p 参数、嵌套验证、独立测试集与原始 Notebook 出图。",
        ["KNN.ipynb 原实现", "距离加权回归", "原始 Notebook 出图"],
        "#22D3EE",
        "network",
        _KNN_PARAMS,
    ),
    _ml_model(
        "lightgbm",
        "ML · 轻量提升",
        "LightGBM 回归",
        "LightGBM (lightgbm.ipynb Port)",
        "原平台 1:1 移植 lightgbm.ipynb：叶优先梯度提升树、嵌套验证、独立测试集与空间分块 CV，原始 Notebook 散点图样式原样复制。",
        ["lightgbm.ipynb 原实现", "嵌套 CV + 空间 CV", "原始 Notebook 出图"],
        "#22C55E",
        "flame",
        _LGBM_PARAMS,
    ),
    _ml_model(
        "catboost",
        "ML · 提升树",
        "CatBoost 回归",
        "CatBoost (catboost.ipynb Port)",
        "原平台 1:1 移植 catboost.ipynb：CatBoostRegressor 回归、嵌套验证、独立测试集与原始 Notebook 出图。",
        ["catboost.ipynb 原实现", "嵌套验证", "原始 Notebook 出图"],
        "#A78BFA",
        "layers",
        _CATBOOST_PARAMS,
    ),
    _ml_model(
        "adaboost",
        "ML · 自适应提升",
        "AdaBoost 回归",
        "AdaBoost (adaboost.ipynb Port)",
        "原平台 1:1 移植 adaboost.ipynb：决策树基学习器 AdaBoost 回归、嵌套验证、独立测试集与原始 Notebook 出图。",
        ["adaboost.ipynb 原实现", "集成学习", "原始 Notebook 出图"],
        "#F59E0B",
        "sparkles",
        _ADABOOST_PARAMS,
    ),
]


# ===================== Optuna 回归全套：补齐的 11 个模型 =====================

def _optuna_cv_params(default_ranges: dict[str, Any], default_choices: dict[str, Any]) -> list[dict[str, Any]]:
    import json as _json
    out: list[dict[str, Any]] = []
    for item in _CV_AND_OUTPUT_PARAMS:
        copied = dict(item)
        if item['key'] == 'parameter_ranges':
            copied['default'] = _json.dumps(default_ranges, ensure_ascii=False) if default_ranges else ''
        elif item['key'] == 'parameter_choices':
            copied['default'] = _json.dumps(default_choices, ensure_ascii=False) if default_choices else ''
        out.append(copied)
    return out

OPTUNA_REGRESSION_MODELS = [
    _ml_model(
        "decision_tree",
        "ML · 决策树",
        "决策树回归",
        "Decision Tree (Optuna Suite Port)",
        "Optuna 回归全套封装：决策树回归，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#34D399",
        "network",
        [*[
        _num("max_depth", "最大树深 (max_depth)", 6, 1, 50, 1, "决策树超参数"),
        _num("min_samples_split", "节点分裂最小样本数 (min_samples_split)", 4, 2, 50, 1, "决策树超参数", True),
        _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 3, 1, 50, 1, "决策树超参数", True),
    ]],
    ),
    _ml_model(
        "linear_regression",
        "ML · 线性模型",
        "线性回归",
        "Linear Regression (Optuna Suite Port)",
        "Optuna 回归全套封装：线性回归，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#60A5FA",
        "trending",
        [*[
        {"key": "fit_intercept", "label": "拟合截距 (fit_intercept)", "type": "boolean", "group": "线性回归参数", "default": True},
    ]],
    ),
    _ml_model(
        "ridge",
        "ML · 正则线性",
        "岭回归 (Ridge)",
        "Ridge Regression (Optuna Suite Port)",
        "Optuna 回归全套封装：岭回归 (Ridge)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#22D3EE",
        "trending",
        [*[
        _num("alpha", "L2 正则强度 (alpha)", 1.0, 0.0001, 1000.0, 0.01, "正则化参数"),
        _num("max_iter", "最大迭代次数 (max_iter)", 5000, 100, 50000, 100, "正则化参数", True),
    ]],
    ),
    _ml_model(
        "lasso",
        "ML · 稀疏线性",
        "Lasso 回归",
        "Lasso Regression (Optuna Suite Port)",
        "Optuna 回归全套封装：Lasso 回归，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#F472B6",
        "trending",
        [*[
        _num("alpha", "L1 正则强度 (alpha)", 0.01, 0.0001, 100.0, 0.001, "稀疏正则参数"),
        _num("max_iter", "最大迭代次数 (max_iter)", 5000, 100, 50000, 100, "稀疏正则参数", True),
    ]],
    ),
    _ml_model(
        "elastic_net",
        "ML · 弹性网络",
        "ElasticNet 回归",
        "ElasticNet (Optuna Suite Port)",
        "Optuna 回归全套封装：ElasticNet 回归，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#FB7185",
        "trending",
        [*[
        _num("alpha", "正则强度 (alpha)", 0.01, 0.0001, 100.0, 0.001, "弹性网络参数"),
        _num("l1_ratio", "L1 比例 (l1_ratio)", 0.5, 0.0, 1.0, 0.05, "弹性网络参数"),
        _num("max_iter", "最大迭代次数 (max_iter)", 5000, 100, 50000, 100, "弹性网络参数", True),
    ]],
    ),
    _ml_model(
        "pls",
        "ML · 降维回归",
        "偏最小二乘回归 (PLS)",
        "PLS Regression (Optuna Suite Port)",
        "Optuna 回归全套封装：偏最小二乘回归 (PLS)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#A3E635",
        "grid",
        [*[
        _num("n_components", "主成分数 (n_components)", 2, 1, 50, 1, "PLS 超参数"),
    ]],
    ),
    _ml_model(
        "svr",
        "ML · 核方法",
        "支持向量回归 (SVR)",
        "Support Vector Regression (Optuna Suite Port)",
        "Optuna 回归全套封装：支持向量回归 (SVR)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#FBBF24",
        "radar",
        [*[
        _num("C", "惩罚系数 (C)", 1.0, 0.001, 1000.0, 0.1, "SVR 超参数"),
        _num("epsilon", "不敏感损失带宽 (epsilon)", 0.1, 0.001, 10.0, 0.01, "SVR 超参数"),
        _select("kernel", "核函数 (kernel)", "rbf", [
            {"value": "rbf", "label": "rbf（径向基核）"},
            {"value": "linear", "label": "linear（线性核）"},
            {"value": "poly", "label": "poly（多项式核）"},
        ], "SVR 超参数"),
    ]],
    ),
    _ml_model(
        "ann",
        "ML · 神经网络",
        "神经网络回归 (ANN / MLP)",
        "MLP Regressor (Optuna Suite Port)",
        "Optuna 回归全套封装：神经网络回归 (ANN / MLP)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#C084FC",
        "brain",
        [*[
        _num("hidden1", "第一隐藏层神经元数 (hidden1)", 64, 4, 256, 8, "神经网络超参数"),
        _num("hidden2", "第二隐藏层神经元数 (hidden2, 0=单层)", 32, 0, 128, 8, "神经网络超参数"),
        _num("alpha", "L2 正则 (alpha)", 0.0001, 0.000001, 0.1, 0.0001, "神经网络超参数", True),
        _num("learning_rate_init", "初始学习率 (learning_rate_init)", 0.001, 0.00001, 0.1, 0.0001, "神经网络超参数", True),
    ]],
    ),
    _ml_model(
        "gbdt",
        "ML · 提升树",
        "梯度提升树 (GBDT)",
        "Gradient Boosting (Optuna Suite Port)",
        "Optuna 回归全套封装：梯度提升树 (GBDT)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#2DD4BF",
        "layers",
        [*[
        _num("n_estimators", "树数量 (n_estimators)", 200, 10, 1000, 10, "GBDT 超参数"),
        _num("learning_rate", "学习率 (learning_rate)", 0.05, 0.001, 1.0, 0.01, "GBDT 超参数"),
        _num("max_depth", "最大树深 (max_depth)", 3, 1, 20, 1, "GBDT 超参数"),
        _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 3, 1, 50, 1, "GBDT 超参数", True),
        _num("subsample", "样本采样比例 (subsample)", 0.8, 0.1, 1.0, 0.05, "GBDT 超参数", True),
    ]],
    ),
    _ml_model(
        "extra_trees",
        "ML · 极端随机树",
        "极端随机树 (ExtraTrees)",
        "ExtraTrees Regressor (Optuna Suite Port)",
        "Optuna 回归全套封装：极端随机树 (ExtraTrees)，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#4ADE80",
        "trees",
        [*[
        _num("n_estimators", "树数量 (n_estimators)", 300, 10, 1000, 10, "ExtraTrees 超参数"),
        _num("max_depth", "最大树深 (max_depth)", 10, 1, 50, 1, "ExtraTrees 超参数"),
        _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 2, 1, 50, 1, "ExtraTrees 超参数", True),
        _num("max_features", "节点分裂特征比例 (max_features)", 0.8, 0.05, 1.0, 0.05, "ExtraTrees 超参数", True),
    ]],
    ),
    _ml_model(
        "ngboost",
        "ML · 概率回归",
        "NGBoost 概率回归",
        "NGBoost Regressor (Optuna Suite Port)",
        "Optuna 回归全套封装：NGBoost 概率回归，以 gis_studio 已移植建模流程为基准重写，修正原 Notebook 的先缩放后划分/缺少泛化评估等问题；支持固定参数、网格搜索、随机搜索、贝叶斯搜索与 Optuna TPE，并在训练集上做 10 折交叉验证评估泛化能力，图表统一使用样式库。",
        ["Optuna 回归全套封装", "五种调参方式", "10 折交叉验证", "统一图表样式库"],
        "#818CF8",
        "sparkles",
        [*[
        _num("n_estimators", "基学习器数量 (n_estimators)", 250, 10, 1000, 10, "NGBoost 超参数"),
        _num("learning_rate", "学习率 (learning_rate)", 0.03, 0.001, 1.0, 0.01, "NGBoost 超参数"),
        _num("base_max_depth", "基学习器最大树深 (base_max_depth)", 3, 1, 10, 1, "NGBoost 超参数"),
        _num("min_samples_leaf", "叶节点最小样本数 (min_samples_leaf)", 5, 1, 50, 1, "NGBoost 超参数", True),
    ]],
    ),
]

STATS_AND_ML_MODELS.extend(OPTUNA_REGRESSION_MODELS)

# ===================== Optuna 回归全套：多模型对比 =====================
_COMPARISON_KEYS = {"test_size", "cv_folds", "random_seed", "preprocessing_mode", "scaling_method", "spatial_cv_enabled", "spatial_cv_folds", "spatial_block_size", "output_name"}
STATS_AND_ML_MODELS.append({
    "id": "model_comparison",
    "category": "ml",
    "badge": "ML · 多模型对比",
    "name": "多模型对比（9 模型）",
    "nameEn": "Multi-Model Comparison (Optuna Suite Port)",
    "tagline": "Optuna 回归全套「多模型对比1.ipynb」封装：统一流程比较 9 个回归模型（LR、CatBoost、Lasso、决策树、随机森林、SVR、KNN、XGBoost、LightGBM），先划分训练/测试集再在训练集内拟合缩放器，10 折交叉验证评估泛化能力，3×3 散点矩阵 / 指标对比 / CV 稳定性 / 残差图统一使用样式库。",
    "tags": ["Optuna 回归全套封装", "9 模型同时对比", "10 折交叉验证", "统一图表样式库"],
    "accent": "#38BDF8",
    "iconKey": "share2",
    "supportsTarget": True,
    "minFeatures": 1,
    "paramsSchema": [dict(item) for item in _CV_AND_OUTPUT_PARAMS if item["key"] in _COMPARISON_KEYS],
    "defaultCode": _source("model_comparison"),
})
