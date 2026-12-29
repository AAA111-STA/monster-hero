# 原封不动移植自 19_数据分析平台 backend/app/services/analysis_service.py：
#   _finite / _validate_columns / _prediction_pairs / _regression_metrics / _summarize_folds
#   _ols_cross_validation / _xgboost_split / _regression_data / run_ols
# 图表：按原平台 StatisticsWorkspace / XgboostCrossValidationPanel 的 OLS 结果页视觉样式复刻
# 模型：OLS Regression（ols）

from __future__ import annotations

import math
import warnings

import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy.stats import pearsonr, spearmanr
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import KFold, train_test_split
from statsmodels.stats.diagnostic import het_breuschpagan
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.stats.stattools import jarque_bera

def _finite(value: Any, digits: int = 6) -> float | int | str | None:
    if isinstance(value, (np.integer, int)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        number = float(value)
        return round(number, digits) if math.isfinite(number) else None
    return value


def _validate_columns(frame: pd.DataFrame, names: list[str]) -> None:
    missing = [name for name in names if name not in frame.columns]
    if missing:
        raise ValueError(f"Columns not found: {', '.join(missing)}")
    non_numeric = [name for name in names if not pd.api.types.is_numeric_dtype(frame[name])]
    if non_numeric:
        raise ValueError(f"Numeric columns required: {', '.join(non_numeric)}")

def _prediction_pairs(observed: pd.Series, predicted: np.ndarray) -> list[dict[str, float | str]]:
    return [
        {
            "row_index": str(observed.index[index]),
            "observed": float(observed.iloc[index]),
            "predicted": float(predicted[index]),
            "residual": float(observed.iloc[index] - predicted[index]),
        }
        for index in range(len(observed))
    ]


def _regression_metrics(observed: pd.Series | np.ndarray, predicted: np.ndarray) -> dict[str, float | None]:
    values = np.asarray(observed)
    return {
        "r2": _finite(r2_score(values, predicted)),
        "rmse": _finite(math.sqrt(mean_squared_error(values, predicted))),
        "mae": _finite(mean_absolute_error(values, predicted)),
    }


def _summarize_folds(folds: list[dict[str, Any]], count: int) -> dict[str, Any]:
    summary: dict[str, Any] = {"folds": count, "scores": folds}
    for split in ("train", "validation"):
        for metric in ("r2", "rmse", "mae"):
            values = [float(value) for fold in folds if (value := fold[f"{split}_{metric}"]) is not None]
            summary[f"mean_{split}_{metric}"] = _finite(np.mean(values)) if values else None
            summary[f"std_{split}_{metric}"] = _finite(np.std(values)) if values else None
    return summary


def _ols_cross_validation(features: pd.DataFrame, target: pd.Series, request: AnalysisRequest) -> dict[str, Any]:
    fold_count = max(2, min(request.cv_folds, len(target) // 2))
    splitter = KFold(n_splits=fold_count, shuffle=True, random_state=request.random_seed)
    folds: list[dict[str, Any]] = []
    for index, (train_index, validation_index) in enumerate(splitter.split(features), start=1):
        x_train, x_validation = features.iloc[train_index], features.iloc[validation_index]
        y_train, y_validation = target.iloc[train_index], target.iloc[validation_index]
        fitted = sm.OLS(y_train, sm.add_constant(x_train, has_constant="add")).fit()
        train_prediction = np.asarray(fitted.predict(sm.add_constant(x_train, has_constant="add")))
        validation_prediction = np.asarray(fitted.predict(sm.add_constant(x_validation, has_constant="add")))
        train_metrics = _regression_metrics(y_train, train_prediction)
        validation_metrics = _regression_metrics(y_validation, validation_prediction)
        folds.append({"fold": index, **{f"train_{key}": value for key, value in train_metrics.items()}, **{f"validation_{key}": value for key, value in validation_metrics.items()}})
    return _summarize_folds(folds, fold_count)


def _xgboost_split(features: pd.DataFrame, target: pd.Series, request: AnalysisRequest) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series, pd.Series]:
    if request.split_method == "sequential":
        split_index = max(1, min(len(target) - 1, int(len(target) * (1 - request.test_size))))
        return features.iloc[:split_index], features.iloc[split_index:], target.iloc[:split_index], target.iloc[split_index:]
    return train_test_split(features, target, test_size=request.test_size, random_state=request.random_seed)

def _regression_data(frame: pd.DataFrame, request: AnalysisRequest) -> tuple[pd.DataFrame, pd.Series]:
    assert request.target is not None
    names = [request.target, *request.features]
    _validate_columns(frame, names)
    clean = frame[names].replace([np.inf, -np.inf], np.nan).dropna()
    if len(clean) < max(12, len(request.features) + 3):
        raise ValueError("At least 12 complete rows are required for regression.")
    return clean[request.features], clean[request.target]


def run_ols(frame: pd.DataFrame, request: AnalysisRequest) -> tuple[dict[str, Any], dict[str, Any]]:
    features, target = _regression_data(frame, request)
    x_train, x_test, y_train, y_test = _xgboost_split(features, target, request)
    fitted = sm.OLS(y_train, sm.add_constant(x_train, has_constant="add")).fit(cov_type="HC3")
    train_predictions = np.asarray(fitted.predict(sm.add_constant(x_train, has_constant="add")))
    predictions = np.asarray(fitted.predict(sm.add_constant(x_test, has_constant="add")))
    train_metrics = _regression_metrics(y_train, train_predictions)
    test_metrics = _regression_metrics(y_test, predictions)
    metrics = {
        "r2": test_metrics["r2"], "rmse": test_metrics["rmse"], "mae": test_metrics["mae"],
        "train_r2": train_metrics["r2"], "train_rmse": train_metrics["rmse"], "train_mae": train_metrics["mae"],
        "test_r2": test_metrics["r2"], "test_rmse": test_metrics["rmse"], "test_mae": test_metrics["mae"],
        "adjusted_r2": _finite(fitted.rsquared_adj), "aic": _finite(fitted.aic, 3), "bic": _finite(fitted.bic, 3),
        "train_rows": len(y_train), "test_rows": len(y_test), "cv_folds": request.cv_folds,
    }
    coefficient_names = ["Intercept", *request.features]
    vif_values = [None]
    if len(request.features) > 1:
        vif_values.extend(_finite(variance_inflation_factor(features.to_numpy(), index)) for index in range(len(request.features)))
    else:
        vif_values.append(1.0)
    coefficients = [
        {"variable": coefficient_names[index], "estimate": _finite(fitted.params.iloc[index]), "std_error": _finite(fitted.bse.iloc[index]), "t": _finite(fitted.tvalues.iloc[index]), "p": _finite(fitted.pvalues.iloc[index]), "vif": vif_values[index]}
        for index in range(len(coefficient_names))
    ]
    residuals = np.asarray(fitted.resid)
    jb_stat, jb_p, _, _ = jarque_bera(residuals)
    bp_stat, bp_p, _, _ = het_breuschpagan(residuals, fitted.model.exog)
    artifacts = {
        "coefficients": coefficients,
        "predictions": _prediction_pairs(y_test, predictions),
        "evaluation": {
            "best_parameters": {"fit_intercept": True, "covariance": "HC3", "test_size": request.test_size, "random_seed": request.random_seed},
            "train_predictions": _prediction_pairs(y_train, train_predictions),
            "test_predictions": _prediction_pairs(y_test, predictions),
            "cross_validation": _ols_cross_validation(features, target, request),
        },
        "diagnostics": {"jarque_bera": _finite(jb_stat), "normality_p": _finite(jb_p), "breusch_pagan": _finite(bp_stat), "heteroscedasticity_p": _finite(bp_p)},
    }
    artifacts["_fit"] = (lambda frame: fitted.predict(sm.add_constant(frame, has_constant='add')), x_train, x_test, y_train, y_test, train_predictions, predictions)
    return metrics, artifacts


"""Typography shared by the platform's Matplotlib figure exports."""

import re

from matplotlib import font_manager
from matplotlib.colors import to_rgb
from matplotlib.figure import Figure
from matplotlib.text import Text


_PREFERRED_FONTS = ("Times New Roman", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "DejaVu Serif", "DejaVu Sans")
_INSTALLED_FONTS = {font.name for font in font_manager.fontManager.ttflist}
FIGURE_FONTS = [name for name in _PREFERRED_FONTS if name in _INSTALLED_FONTS]
_CHINESE_TEXT = re.compile(r"[\u3400-\u9fff\U00020000-\U000323af]")


def apply_figure_fonts(figure: Figure) -> None:
    for text in figure.findobj(Text):
        text.set_fontfamily(FIGURE_FONTS)
        if _CHINESE_TEXT.search(text.get_text()) and to_rgb(text.get_color()) != (1, 1, 1):
            text.set_color("black")



# ============================================================================
# GIS Studio adapter: 原平台 OLS 算法原样调用；图表按原平台 OLS 结果页 SVG 视觉样式复刻
# ============================================================================
import base64
from types import SimpleNamespace

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt


def _finite_float(value):
    try:
        number = float(value)
        return number if np.isfinite(number) else None
    except Exception:
        return None


def _data_url(figure, dpi=220):
    from io import BytesIO
    apply_figure_fonts(figure)
    buffer = BytesIO()
    figure.savefig(buffer, format="svg", dpi=dpi, bbox_inches="tight", facecolor="white")
    plt.close(figure)
    return "data:image/svg+xml;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def _apply_ols_chart_theme(axis):
    axis.set_facecolor("white")
    axis.grid(True, axis="y", color="#e3e7ee", linewidth=1, linestyle=(0, (4, 5)), zorder=0)
    for side in ("top", "right"):
        axis.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        axis.spines[side].set_color("#cbd5e1")
    axis.tick_params(colors="#5b6b82", labelsize=8.5)


def _ols_prediction_figure(artifacts, diagnostics, target):
    points = artifacts["evaluation"]["test_predictions"]
    observed = np.asarray([item["observed"] for item in points], dtype=float)
    predicted = np.asarray([item["predicted"] for item in points], dtype=float)
    lo = float(min(observed.min(), predicted.min()))
    hi = float(max(observed.max(), predicted.max()))
    pad = (hi - lo) * 0.08 or 1.0
    figure, axis = plt.subplots(figsize=(7.4, 4.15))
    _apply_ols_chart_theme(axis)
    for fraction in (0.0, 0.5, 1.0):
        level = lo - pad + (hi - lo + 2 * pad) * fraction
        axis.axhline(level, color="#e3e7ee", linewidth=1, linestyle=(0, (4, 5)), zorder=0)
    axis.plot([lo - pad, hi + pad], [lo - pad, hi + pad], color="#387e78", linewidth=2,
              linestyle=(0, (5, 4)), label="1:1 参考线", zorder=1)
    axis.scatter(observed, predicted, s=34, color="#365f89", alpha=0.65, edgecolors="none", zorder=3)
    axis.set_xlim(lo - pad, hi + pad)
    axis.set_ylim(lo - pad, hi + pad)
    axis.set_xlabel(f"观测值 ({target})")
    axis.set_ylabel(f"预测值 ({target})")
    axis.set_title(f"OLS 预测与误差 · 测试集 n={len(points)}", fontsize=10, loc="left")
    normality_p = diagnostics.get("normality_p")
    hetero_p = diagnostics.get("heteroscedasticity_p")
    note = (
        f"Jarque-Bera 正态性 p={normality_p if normality_p is not None else '—'}    "
        f"Breusch-Pagan 异方差 p={hetero_p if hetero_p is not None else '—'}"
    )
    axis.text(0.0, -0.20, note, transform=axis.transAxes, fontsize=8, color="#5b6b82")
    apply_figure_fonts(figure)
    figure.tight_layout()
    return figure


def _ols_cv_figure(evaluation):
    cv = evaluation["cross_validation"]
    scores = cv["scores"]
    folds = [int(item["fold"]) for item in scores]
    train = [item.get("train_r2") for item in scores]
    valid = [item.get("validation_r2") for item in scores]
    values = [float(v) for v in [*train, *valid] if v is not None]
    lower = min(0.0, *values) if values else 0.0
    upper = max(1.0, *values) if values else 1.0
    lower = np.floor(lower * 10) / 10
    upper = np.ceil(upper * 10) / 10
    figure, axis = plt.subplots(figsize=(7.6, 3.2))
    _apply_ols_chart_theme(axis)
    axis.grid(True, axis="y", color="#e3e7ee", linewidth=1, linestyle="-", zorder=0)
    axis.plot(folds, train, "-o", color="#416eaa", linewidth=2.5, markersize=5, label="训练折")
    axis.plot(folds, valid, "-o", color="#2c9b83", linewidth=2.5, markersize=5, label="验证折")
    axis.set_xticks(folds)
    axis.set_ylim(lower, upper)
    axis.set_xlabel("折次")
    axis.set_ylabel("R²")
    axis.set_title(f"{cv['folds']} 折交叉验证 · 逐折 R²", fontsize=10, loc="left")
    axis.legend(frameon=False, loc="lower right", bbox_to_anchor=(1.0, 1.02), ncol=2)
    apply_figure_fonts(figure)
    figure.tight_layout()
    return figure


layer_name = str(PARAMS.get("layer") or "").strip()
if not layer_name:
    raise ValueError("请先在左侧参数栏选择分析图层。")
gdf = studio.get_layer(layer_name).copy().reset_index(drop=True)
target = str(PARAMS.get("target_field") or "").strip()
features = [str(x).strip() for x in (PARAMS.get("feature_fields") or []) if str(x).strip()]
if not target or target not in gdf.columns:
    raise ValueError("请选择有效的目标因变量 Y。")
features = [c for c in features if c in gdf.columns and c != target]
if not features:
    raise ValueError("请至少选择一个有效特征自变量 X。")
attrs = pd.DataFrame(gdf.drop(columns=gdf.geometry.name).copy())
request = SimpleNamespace(
    model="ols",
    target=target,
    features=features,
    parameters={},
    test_size=float(PARAMS.get("test_size", 0.2)),
    split_method="random",
    cv_folds=int(PARAMS.get("cv_folds", 10)),
    random_seed=int(PARAMS.get("random_seed", 42)),
)
metrics, artifacts = run_ols(attrs, request)
evaluation = artifacts["evaluation"]
diagnostics = artifacts["diagnostics"]
cv = evaluation["cross_validation"]

fig1 = _ols_prediction_figure(artifacts, diagnostics, target)
fig2 = _ols_cv_figure(evaluation)
figures = [
    {"title": "预测与误差（原平台 OLS 结果页样式）", "dataUrl": _data_url(fig1)},
    {"title": f"{cv['folds']} 折交叉验证 R²（原平台样式）", "dataUrl": _data_url(fig2)},
]

out_gdf = gdf.copy()
pred_col, res_col = "OLS_Pred", "OLS_Resid"
pred_by_row = {str(item["row_index"]): item for item in evaluation["test_predictions"]}
pred_values, resid_values = [], []
for idx in out_gdf.index:
    item = pred_by_row.get(str(idx))
    if item:
        pred_values.append(round(float(item["predicted"]), 4))
        resid_values.append(round(float(item["residual"]), 4))
    else:
        pred_values.append(np.nan)
        resid_values.append(np.nan)
out_gdf[pred_col] = pred_values
out_gdf[res_col] = resid_values
out_layer = str(PARAMS.get("output_name") or f"{layer_name}_OLS")
table_only = bool(gdf.attrs.get("table_only"))
if table_only:
    studio.add_table_layer(pd.DataFrame(out_gdf.drop(columns=out_gdf.geometry.name)), name=out_layer)
else:
    studio.add_layer(out_gdf, name=out_layer, color_by=pred_col, cmap="Viridis", opacity=0.78)

table_rows = []
for row in artifacts["coefficients"]:
    table_rows.append({
        "变量": row["variable"],
        "估计值": row["estimate"],
        "标准误 (HC3)": row["std_error"],
        "t 值": row["t"],
        "p 值": row["p"],
        "VIF": row["vif"] if row["vif"] is not None else "—",
    })

test_r2 = metrics.get("test_r2", metrics.get("r2"))
cv_r2 = cv.get("mean_validation_r2")
score_metrics = [
    {"label": "测试集 R²", "value": round(test_r2, 4) if test_r2 is not None else "—", "tone": "good" if (test_r2 or 0) >= 0.6 else "warn"},
    {"label": "训练集 R²", "value": round(metrics["train_r2"], 4) if metrics.get("train_r2") is not None else "—", "tone": "accent"},
    {"label": "调整 R²", "value": round(metrics["adjusted_r2"], 4) if metrics.get("adjusted_r2") is not None else "—", "tone": "info"},
    {"label": "交叉验证 R²", "value": round(cv_r2, 4) if cv_r2 is not None else "—", "tone": "good" if (cv_r2 or 0) >= 0.6 else "warn"},
    {"label": "测试集 RMSE", "value": round(metrics["rmse"], 4) if metrics.get("rmse") is not None else "—", "tone": "info"},
    {"label": "正态性 p", "value": diagnostics.get("normality_p") if diagnostics.get("normality_p") is not None else "—", "tone": "good" if (diagnostics.get("normality_p") or 0) > 0.05 else "warn"},
    {"label": "异方差 p", "value": diagnostics.get("heteroscedasticity_p") if diagnostics.get("heteroscedasticity_p") is not None else "—", "tone": "good" if (diagnostics.get("heteroscedasticity_p") or 0) > 0.05 else "warn"},
    {"label": "训练 / 测试样本", "value": f"{metrics.get('train_rows', '—')} / {metrics.get('test_rows', '—')}", "tone": "info"},
]

from model_plots import add_diagnostics
plot_notes = add_diagnostics(PARAMS, figures, score_metrics, *artifacts.pop("_fit"))
studio.emit_analytics({
    "warnings": plot_notes,
    "toolId": "ols",
    "toolName": "OLS 普通最小二乘回归",
    "title": f"OLS 普通最小二乘回归 · {target}",
    "subtitle": f"HC3 稳健标准误 | 测试集不参与系数估计 | {cv['folds']} 折交叉验证",
    "metrics": score_metrics,
    "figures": figures,
    "table": {"columns": ["变量", "估计值", "标准误 (HC3)", "t 值", "p 值", "VIF"], "rows": table_rows},
    "mapLayer": None if table_only else out_layer,
    "mapFields": [] if table_only else [
        {"field": pred_col, "label": "OLS 测试集预测值", "ramp": "Viridis", "mode": "2d"},
        {"field": res_col, "label": "OLS 测试集残差", "ramp": "RdYlGn", "mode": "2d"},
    ],
})
print(f"[OLS] 测试集 R²={test_r2} | 交叉验证 R²={cv_r2} | 图 {len(figures)} 张 | 输出图层={out_layer}")
