# 原封不动移植自 19_数据分析平台 backend/app/services：
#   xgboost_experiment.py
#   绘图：notebook_plot_cells.py / notebook_scatter_figures.py / chart_typography.py
# 模型：XGBoost 回归（xgboost）

from __future__ import annotations

"""Notebook-compatible XGBoost regression and nested validation.

The independent holdout is never used for tuning or cross-validation. Every
preprocessor is fitted inside the corresponding training partition.
"""


import math
from dataclasses import dataclass
from itertools import product
from typing import Any, Iterator, Literal, Protocol

import numpy as np
import pandas as pd
from scipy.stats import t as student_t
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold, KFold, TimeSeriesSplit, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, RobustScaler, StandardScaler
from xgboost import XGBRegressor


class AnalysisRequest(Protocol):
    """Minimal request contract, also implemented by the API's Pydantic model."""

    target: str | None
    features: list[str]
    parameters: dict[str, Any]
    test_size: float
    split_method: Literal["random", "sequential"]
    cv_folds: int
    random_seed: int


PARAMETER_DEFAULTS: dict[str, float | int] = {
    "n_estimators": 300, "max_depth": 6, "learning_rate": 0.05,
    "subsample": 0.8, "colsample_bytree": 0.8, "min_child_weight": 1,
    "gamma": 0, "reg_alpha": 0, "reg_lambda": 1, "max_leaves": 0,
}
INTEGER_PARAMETERS = {"n_estimators", "max_depth", "min_child_weight", "max_leaves"}
@dataclass(frozen=True)
class SearchDimension:
    name: str
    low: float
    high: float
    step: float
    distribution: str


@dataclass(frozen=True)
class ExperimentSettings:
    parameters: dict[str, float | int]
    preprocessing: str
    search_method: str
    tuning_folds: int
    max_trials: int
    dimensions: tuple[SearchDimension, ...]
    spatial_folds: int
    spatial_block_size: float

    @classmethod
    def from_request(cls, request: AnalysisRequest) -> ExperimentSettings:
        raw = request.parameters
        parameters: dict[str, float | int] = {}
        for name, default in PARAMETER_DEFAULTS.items():
            value = raw.get(name, default)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{name} must be a finite number.")
            parameters[name] = int(value) if name in INTEGER_PARAMETERS else float(value)
        if parameters["n_estimators"] < 1 or parameters["max_depth"] < 1 or parameters["learning_rate"] <= 0:
            raise ValueError("n_estimators, max_depth and learning_rate must be positive.")
        if not 0 < parameters["subsample"] <= 1 or not 0 < parameters["colsample_bytree"] <= 1:
            raise ValueError("subsample and colsample_bytree must be in (0, 1].")
        if any(parameters[name] < 0 for name in ("min_child_weight", "gamma", "reg_alpha", "reg_lambda", "max_leaves")):
            raise ValueError("Regularization and leaf parameters cannot be negative.")

        mode = str(raw.get("preprocessing_mode", "standardize"))
        method = str(raw.get("scaling_method", "zscore"))
        preprocessing = "none" if mode == "none" else method
        if preprocessing not in {"none", "zscore", "robust", "minmax", "maxabs"}:
            raise ValueError("Unsupported preprocessing method.")
        search_method = str(raw.get("search_method", "bayesian" if raw.get("auto_tune") else "fixed"))
        if search_method not in {"fixed", "grid", "random", "bayesian", "optuna"}:
            raise ValueError("This XGBoost notebook supports fixed, grid, random, Bayesian and Optuna search.")
        tuning_folds = int(raw.get("tuning_cv_folds", 10))
        max_trials = int(raw.get("max_trials", 20))
        if not 2 <= tuning_folds <= 20 or not 1 <= max_trials <= 500:
            raise ValueError("Tuning folds must be 2–20 and search trials must be 1–500.")
        spatial_folds = int(raw.get("spatial_cv_folds", 10))
        spatial_block_size = float(raw.get("spatial_block_size", 5000))
        if not 2 <= spatial_folds <= 20 or not math.isfinite(spatial_block_size) or spatial_block_size <= 0:
            raise ValueError("Spatial folds must be 2–20 and block size must be positive.")

        raw_ranges = raw.get("parameter_ranges", {})
        if not isinstance(raw_ranges, dict):
            raise ValueError("parameter_ranges must be an object.")
        dimensions: list[SearchDimension] = []
        for name, bounds in raw_ranges.items():
            if name not in PARAMETER_DEFAULTS or not isinstance(bounds, dict):
                raise ValueError(f"Invalid search range: {name}.")
            low, high = float(bounds.get("min", 0)), float(bounds.get("max", 0))
            step = float(bounds.get("step", 1))
            distribution = str(bounds.get("distribution", "uniform"))
            if not all(math.isfinite(v) for v in (low, high, step)) or low >= high or step <= 0:
                raise ValueError(f"Invalid bounds for {name}.")
            if name in INTEGER_PARAMETERS and math.ceil(low) > math.floor(high):
                raise ValueError(f"Search range for {name} contains no integer values.")
            if distribution not in {"integer", "uniform", "log-uniform"} or (distribution == "log-uniform" and low <= 0):
                raise ValueError(f"Invalid distribution for {name}.")
            dimensions.append(SearchDimension(name, low, high, step, distribution))
        if search_method != "fixed" and not dimensions:
            raise ValueError("Select at least one parameter search range before tuning.")
        outer_folds = request.cv_folds + (spatial_folds if raw.get("spatial_cv_enabled") else 0)
        if search_method != "fixed" and (1 + outer_folds) * tuning_folds * max_trials > 25000:
            raise ValueError("The requested nested search exceeds 25,000 model fits; reduce folds or trials.")
        return cls(parameters, preprocessing, search_method, tuning_folds, max_trials,
                   tuple(dimensions), spatial_folds, spatial_block_size)


def _pipeline(settings: ExperimentSettings, parameters: dict[str, float | int], seed: int) -> Pipeline:
    scalers = {"zscore": StandardScaler, "robust": RobustScaler,
               "minmax": MinMaxScaler, "maxabs": MaxAbsScaler}
    steps: list[tuple[str, Any]] = []
    if settings.preprocessing != "none":
        steps.append(("scaler", scalers[settings.preprocessing]()))
    steps.append(("model", XGBRegressor(**parameters, objective="reg:squarederror", random_state=seed,
                                         n_jobs=2, importance_type="gain")))
    return Pipeline(steps)


def _metrics(observed: pd.Series, predicted: np.ndarray) -> dict[str, float | None]:
    y = observed.to_numpy(dtype=float)
    return {"r2": round(float(r2_score(y, predicted)), 6) if len(y) > 1 else None,
            "rmse": round(math.sqrt(mean_squared_error(y, predicted)), 6),
            "mae": round(float(mean_absolute_error(y, predicted)), 6)}


def _pairs(observed: pd.Series, predicted: np.ndarray, fold: int | None = None) -> list[dict[str, Any]]:
    return [{"row_index": str(row), "observed": float(value), "predicted": float(predicted[index]),
             "residual": float(value - predicted[index]), **({"fold": fold} if fold is not None else {})}
            for index, (row, value) in enumerate(observed.items())]


def _line(points: list[dict[str, Any]]) -> list[dict[str, float]]:
    """Least-squares trend with the notebook's 95% confidence-band formula."""
    if len(points) < 3:
        return []
    x = np.array([item["observed"] for item in points], dtype=float)
    y = np.array([item["predicted"] for item in points], dtype=float)
    spread = float(np.sum((x - x.mean()) ** 2))
    if spread <= 1e-12:
        return []
    slope, intercept = np.polyfit(x, y, 1)
    xs = np.linspace(x.min(), x.max(), 80)
    ys = slope * xs + intercept
    error = float(np.mean((y - (slope * x + intercept)) ** 2))
    critical = float(student_t.ppf(0.975, len(x) - 1))
    band = critical * math.sqrt(error) * np.sqrt(1 / len(x) + (xs - x.mean()) ** 2 / spread)
    return [{"x": float(a), "y": float(b), "lower": float(b - c), "upper": float(b + c)}
            for a, b, c in zip(xs, ys, band, strict=True)]


def _plot(train: list[dict[str, Any]], validation: list[dict[str, Any]]) -> dict[str, Any]:
    return {"train_line": _line(train), "validation_line": _line(validation), "confidence": 0.95}


def _splitter(folds: int, seed: int, sequential: bool, groups: pd.Series | None = None):
    if groups is not None:
        return GroupKFold(n_splits=folds)
    if sequential:
        return TimeSeriesSplit(n_splits=folds)
    return KFold(n_splits=folds, shuffle=True, random_state=seed)


def _splits(features: pd.DataFrame, target: pd.Series, folds: int, seed: int,
            sequential: bool, groups: pd.Series | None = None) -> Iterator[tuple[np.ndarray, np.ndarray]]:
    splitter = _splitter(folds, seed, sequential, groups)
    yield from splitter.split(features, target, groups)


def _candidates(settings: ExperimentSettings, seed: int) -> list[dict[str, float | int]]:
    dimensions = settings.dimensions
    if settings.search_method == "fixed" or not dimensions:
        return [settings.parameters.copy()]
    if settings.search_method == "grid":
        axes: list[list[float | int]] = []
        count = 1
        for dimension in dimensions:
            if (dimension.high - dimension.low) / dimension.step + 1 > settings.max_trials + 1:
                raise ValueError(f"Grid search exceeds the configured {settings.max_trials} trial limit.")
            values = np.arange(dimension.low, dimension.high + dimension.step * 0.5, dimension.step)
            if dimension.name in INTEGER_PARAMETERS:
                axis = list(dict.fromkeys(int(round(float(value))) for value in values))
            else:
                axis = [float(value) for value in values]
            count *= len(axis)
            if count > settings.max_trials:
                raise ValueError(f"Grid search has more than {settings.max_trials} combinations; reduce ranges or increase the trial limit.")
            axes.append(axis)
        return [{**settings.parameters, **dict(zip((d.name for d in dimensions), values, strict=True))}
                for values in product(*axes)]
    rng = np.random.default_rng(seed)
    candidates = []
    for _ in range(settings.max_trials):
        candidate = settings.parameters.copy()
        for dimension in dimensions:
            if dimension.name in INTEGER_PARAMETERS:
                candidate[dimension.name] = int(rng.integers(math.ceil(dimension.low), math.floor(dimension.high) + 1))
            elif dimension.distribution == "log-uniform":
                candidate[dimension.name] = float(np.exp(rng.uniform(np.log(dimension.low), np.log(dimension.high))))
            else:
                candidate[dimension.name] = float(rng.uniform(dimension.low, dimension.high))
        candidates.append(candidate)
    return candidates


def _tune(features: pd.DataFrame, target: pd.Series, settings: ExperimentSettings, seed: int,
          sequential: bool = False, groups: pd.Series | None = None) -> tuple[dict[str, float | int], list[dict[str, Any]]]:
    if settings.search_method == "fixed":
        return settings.parameters.copy(), []
    n_groups = groups.nunique() if groups is not None else len(target)
    inner_folds = min(settings.tuning_folds, int(n_groups))
    if inner_folds < 2 or len(target) <= inner_folds:
        raise ValueError("Not enough training samples or spatial blocks for inner tuning folds.")
    split_indices = list(_splits(features, target, inner_folds, seed, sequential, groups))
    trials: list[dict[str, Any]] = []

    def native(candidate: dict[str, float | int]) -> dict[str, float | int]:
        return {name: int(value) if name in INTEGER_PARAMETERS else float(value)
                for name, value in candidate.items()}

    def evaluate(candidate: dict[str, float | int]) -> float:
        candidate = native(candidate)
        scores = []
        for train_idx, valid_idx in split_indices:
            model = _pipeline(settings, candidate, seed)
            model.fit(features.iloc[train_idx], target.iloc[train_idx])
            predicted = model.predict(features.iloc[valid_idx])
            scores.append(float(mean_squared_error(target.iloc[valid_idx], predicted)))
        score = float(np.mean(scores))
        trials.append({"parameters": candidate.copy(), "mean_validation_mse": round(score, 8),
                       "inner_folds": inner_folds})
        return score

    if settings.search_method == "bayesian":
        from skopt import gp_minimize
        from skopt.space import Integer, Real

        search_space = [Integer(math.ceil(d.low), math.floor(d.high), name=d.name)
                        if d.name in INTEGER_PARAMETERS else Real(d.low, d.high,
                        prior="log-uniform" if d.distribution == "log-uniform" else "uniform", name=d.name)
                        for d in settings.dimensions]

        def objective(values: list[float | int]) -> float:
            return evaluate({**settings.parameters, **dict(zip((d.name for d in settings.dimensions), values, strict=True))})

        result = gp_minimize(objective, search_space, n_calls=settings.max_trials,
                             n_initial_points=min(10, settings.max_trials), random_state=seed)
        best = native({**settings.parameters, **dict(zip((d.name for d in settings.dimensions), result.x, strict=True))})
        return best, trials
    if settings.search_method == "optuna":
        import optuna
        optuna.logging.set_verbosity(optuna.logging.WARNING)

        def _optuna_objective(trial):
            candidate = settings.parameters.copy()
            for d in settings.dimensions:
                if d.name in INTEGER_PARAMETERS:
                    candidate[d.name] = trial.suggest_int(d.name, math.ceil(d.low), math.floor(d.high))
                elif d.distribution == "log-uniform":
                    candidate[d.name] = trial.suggest_float(d.name, d.low, d.high, log=True)
                else:
                    candidate[d.name] = trial.suggest_float(d.name, d.low, d.high)
            return evaluate(candidate)

        study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=seed))
        study.optimize(_optuna_objective, n_trials=settings.max_trials)
        best = native({**settings.parameters, **study.best_params})
        return best, trials
    candidates = _candidates(settings, seed)
    scores = [evaluate(candidate) for candidate in candidates]
    return candidates[int(np.argmin(scores))], trials


def _summary(scores: list[dict[str, Any]], train: list[dict[str, Any]],
             validation: list[dict[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {"folds": len(scores), "scores": scores,
                              "train_predictions": train, "validation_predictions": validation,
                              "plot": _plot(train, validation), "scope": "training_only"}
    for split in ("train", "validation"):
        for metric in ("r2", "rmse", "mae"):
            values = [score[f"{split}_{metric}"] for score in scores if score[f"{split}_{metric}"] is not None]
            result[f"mean_{split}_{metric}"] = round(float(np.mean(values)), 6) if values else None
            result[f"std_{split}_{metric}"] = round(float(np.std(values, ddof=1)), 6) if len(values) > 1 else None
    return result


def _nested_cv(features: pd.DataFrame, target: pd.Series, request: AnalysisRequest,
               settings: ExperimentSettings, groups: pd.Series | None = None) -> dict[str, Any]:
    fold_count = settings.spatial_folds if groups is not None else request.cv_folds
    if groups is not None and groups.nunique() < fold_count:
        raise ValueError(f"Block size {settings.spatial_block_size:g} creates {groups.nunique()} spatial blocks, fewer than {fold_count} folds. Reduce the block size.")
    if len(target) < fold_count * 2:
        raise ValueError("Each outer validation fold requires at least two training-pool samples.")
    train_pairs: list[dict[str, Any]] = []
    validation_pairs: list[dict[str, Any]] = []
    scores: list[dict[str, Any]] = []
    for index, (train_idx, valid_idx) in enumerate(_splits(features, target, fold_count, request.random_seed,
                                                             request.split_method == "sequential", groups), start=1):
        x_train, x_valid = features.iloc[train_idx], features.iloc[valid_idx]
        y_train, y_valid = target.iloc[train_idx], target.iloc[valid_idx]
        inner_groups = groups.iloc[train_idx] if groups is not None else None
        best, trials = _tune(x_train, y_train, settings, request.random_seed,
                             request.split_method == "sequential" and groups is None, inner_groups)
        fitted = _pipeline(settings, best, request.random_seed).fit(x_train, y_train)
        train_pred, valid_pred = fitted.predict(x_train), fitted.predict(x_valid)
        train_pairs.extend(_pairs(y_train, train_pred, index))
        validation_pairs.extend(_pairs(y_valid, valid_pred, index))
        metrics_train, metrics_valid = _metrics(y_train, train_pred), _metrics(y_valid, valid_pred)
        scores.append({"fold": index, "train_rows": len(train_idx), "validation_rows": len(valid_idx),
                       "best_parameters": best, "tuning_trials": len(trials),
                       **({"held_out_block": ", ".join(sorted(groups.iloc[valid_idx].unique())),
                           "held_out_blocks": sorted(groups.iloc[valid_idx].unique())} if groups is not None else {}),
                       **{f"train_{key}": value for key, value in metrics_train.items()},
                       **{f"validation_{key}": value for key, value in metrics_valid.items()}})
    result = _summary(scores, train_pairs, validation_pairs)
    result["method"] = "nested_spatial_block_group_kfold" if groups is not None else "nested_kfold"
    result["note"] = "每个外层训练折独立调参；独立测试集从未参与。" if settings.search_method != "fixed" else "固定参数逐折训练；独立测试集从未参与。"
    return result


def run_xgboost_experiment(frame: pd.DataFrame, request: AnalysisRequest) -> tuple[dict[str, Any], dict[str, Any]]:
    if not request.target:
        raise ValueError("XGBoost requires a target column.")
    names = [request.target, *request.features]
    missing = [name for name in names if name not in frame.columns]
    if missing:
        raise ValueError(f"Columns not found: {', '.join(missing)}")
    if any(not pd.api.types.is_numeric_dtype(frame[name]) for name in names):
        raise ValueError("XGBoost requires numeric target and feature columns.")
    clean = frame[names].replace([np.inf, -np.inf], np.nan).dropna()
    if len(clean) < max(12, len(request.features) + 3):
        raise ValueError("At least 12 complete rows are required for regression.")
    settings = ExperimentSettings.from_request(request)
    features, target = clean[request.features], clean[request.target]
    if request.split_method == "sequential":
        cutoff = max(1, min(len(clean) - 1, int(len(clean) * (1 - request.test_size))))
        x_train, x_test = features.iloc[:cutoff], features.iloc[cutoff:]
        y_train, y_test = target.iloc[:cutoff], target.iloc[cutoff:]
    else:
        x_train, x_test, y_train, y_test = train_test_split(features, target, test_size=request.test_size,
                                                             random_state=request.random_seed)
    best, trials = _tune(x_train, y_train, settings, request.random_seed,
                         request.split_method == "sequential")
    model = _pipeline(settings, best, request.random_seed).fit(x_train, y_train)
    train_pred, test_pred = model.predict(x_train), model.predict(x_test)
    train_metrics, test_metrics = _metrics(y_train, train_pred), _metrics(y_test, test_pred)
    ordinary = _nested_cv(x_train, y_train, request, settings)
    spatial = None
    if request.parameters.get("spatial_cv_enabled"):
        x_name = str(request.parameters.get("spatial_x_coordinate", ""))
        y_name = str(request.parameters.get("spatial_y_coordinate", ""))
        if not x_name or not y_name or x_name == y_name or x_name not in frame or y_name not in frame:
            raise ValueError("Spatial CV requires two different existing coordinate columns.")
        coordinates = frame.loc[x_train.index, [x_name, y_name]].apply(pd.to_numeric, errors="coerce")
        if not np.isfinite(coordinates.to_numpy(dtype=float)).all():
            raise ValueError("Spatial CV coordinates must be finite for every training row.")
        block_x = np.floor((coordinates[x_name] - coordinates[x_name].min()) / settings.spatial_block_size).astype(int)
        block_y = np.floor((coordinates[y_name] - coordinates[y_name].min()) / settings.spatial_block_size).astype(int)
        groups = (block_x.astype(str) + "_" + block_y.astype(str)).rename("spatial_block")
        spatial = _nested_cv(x_train, y_train, request, settings, groups)
        held_out = {str(block): score["fold"] for score in spatial["scores"] for block in score["held_out_blocks"]}
        spatial.update({"block_size": settings.spatial_block_size, "block_count": int(groups.nunique()),
                        "x_coordinate": x_name, "y_coordinate": y_name,
                        "assignments": [{"row_index": str(row), "x": float(coordinates.loc[row, x_name]),
                                         "y": float(coordinates.loc[row, y_name]), "block": str(block),
                                         "fold": held_out[str(block)]} for row, block in groups.items()]})
    train_pairs, test_pairs = _pairs(y_train, train_pred), _pairs(y_test, test_pred)
    nonzero = np.abs(y_test.to_numpy(dtype=float)) > 1e-12
    mape = (float(np.mean(np.abs((y_test.to_numpy(dtype=float)[nonzero] - test_pred[nonzero]) /
                                  y_test.to_numpy(dtype=float)[nonzero])) * 100) if nonzero.any() else None)
    metrics = {"r2": test_metrics["r2"], "rmse": test_metrics["rmse"], "mae": test_metrics["mae"],
               "mape": round(mape, 6) if mape is not None else None,
               "train_rows": len(y_train), "test_rows": len(y_test), "cv_folds": request.cv_folds,
               "cv_r2": ordinary["mean_validation_r2"],
               **{f"train_{key}": value for key, value in train_metrics.items()},
               **{f"test_{key}": value for key, value in test_metrics.items()}}
    importance = sorted(({"feature": name, "importance": round(float(value), 6)}
                         for name, value in zip(request.features, model.named_steps["model"].feature_importances_, strict=True)),
                        key=lambda item: item["importance"], reverse=True)
    effective_parameters = {**best, "test_size": request.test_size, "split_method": request.split_method,
                            "random_seed": request.random_seed, "preprocessing": settings.preprocessing}
    artifacts = {"predictions": test_pairs, "feature_importance": importance, "parameters": best,
                 "evaluation": {"best_parameters": effective_parameters, "train_predictions": train_pairs,
                                "test_predictions": test_pairs, "prediction_plot": _plot(train_pairs, test_pairs),
                                "cross_validation": ordinary, "spatial_cross_validation": spatial,
                                "parameter_source": "cross_validated_search" if trials else "user_configuration",
                                "tuning_trials": trials}}
    artifacts["_fit"] = (model.predict, x_train, x_test, y_train, y_test, train_pred, test_pred)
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

MODEL_NOTEBOOK_CELLS = {'xgboost': {'cv': '# 10-fold CV 散点图：左上角训练折指标，右下角验证折指标；图例单独保存为 SVG\n'
                   'import os\n'
                   'import numpy as np\n'
                   'import matplotlib.pyplot as plt\n'
                   'import scipy.stats as stats\n'
                   'from matplotlib.lines import Line2D\n'
                   'from matplotlib.patches import Patch\n'
                   '\n'
                   'train_obs = np.asarray(cv_train_obs_all, dtype=float)\n'
                   'train_pred = np.asarray(cv_train_pred_all, dtype=float)\n'
                   'val_obs = np.asarray(cv_val_obs_all, dtype=float)\n'
                   'val_pred = np.asarray(cv_val_pred_all, dtype=float)\n'
                   '\n'
                   'train_mask = np.isfinite(train_obs) & np.isfinite(train_pred)\n'
                   'train_obs, train_pred = train_obs[train_mask], train_pred[train_mask]\n'
                   'val_mask = np.isfinite(val_obs) & np.isfinite(val_pred)\n'
                   'val_obs, val_pred = val_obs[val_mask], val_pred[val_mask]\n'
                   '\n'
                   '# 每折指标 -> 10 折平均\n'
                   'train_r2_mean = np.mean(cv_train_r2_scores)\n'
                   'train_rmse_mean = np.mean(cv_train_rmse_scores)\n'
                   'train_mae_mean = np.mean(cv_train_mae_scores)\n'
                   'val_r2_mean = np.mean(r2_scores)\n'
                   'val_rmse_mean = np.mean(rmse_scores)\n'
                   'val_mae_mean = np.mean(mae_scores)\n'
                   '\n'
                   'confidence = 0.95\n'
                   'scale_factor = 1\n'
                   '\n'
                   '# 训练折拟合线与 95% CI\n'
                   'z_train = np.polyfit(train_obs, train_pred, 1)\n'
                   'p_train = np.poly1d(z_train)\n'
                   'residuals_train = train_pred - p_train(train_obs)\n'
                   'mean_error_train = np.mean(residuals_train ** 2)\n'
                   't_value_train = stats.t.ppf((1 + confidence) / 2., len(train_obs) - 1)\n'
                   'x_extended_train = np.linspace(train_obs.min(), train_obs.max(), 100)\n'
                   'predicted_extended_train = p_train(x_extended_train)\n'
                   'ci_train = t_value_train * scale_factor * np.sqrt(mean_error_train) * np.sqrt(1 / len(train_obs) + '
                   '(x_extended_train - np.mean(train_obs)) ** 2 / np.sum((train_obs - np.mean(train_obs)) ** 2))\n'
                   '\n'
                   '# 验证折拟合线与 95% CI\n'
                   'z_val = np.polyfit(val_obs, val_pred, 1)\n'
                   'p_val = np.poly1d(z_val)\n'
                   'residuals_val = val_pred - p_val(val_obs)\n'
                   'mean_error_val = np.mean(residuals_val ** 2)\n'
                   't_value_val = stats.t.ppf((1 + confidence) / 2., len(val_obs) - 1)\n'
                   'x_extended_val = np.linspace(val_obs.min(), val_obs.max(), 100)\n'
                   'predicted_extended_val = p_val(x_extended_val)\n'
                   'ci_val = t_value_val * scale_factor * np.sqrt(mean_error_val) * np.sqrt(1 / len(val_obs) + '
                   '(x_extended_val - np.mean(val_obs)) ** 2 / np.sum((val_obs - np.mean(val_obs)) ** 2))\n'
                   '\n'
                   "figure_dir = os.path.join('xgboost_results', 'figures')\n"
                   'os.makedirs(figure_dir, exist_ok=True)\n'
                   '\n'
                   "plt.rcParams['font.family'] = 'Times New Roman'\n"
                   "plt.rcParams['axes.unicode_minus'] = False\n"
                   'fig, ax = plt.subplots(figsize=(5, 5), dpi=300)\n'
                   'for spine in ax.spines.values():\n'
                   '    spine.set_linewidth(1)\n'
                   '\n'
                   '# 训练折\n'
                   "ax.scatter(train_obs, train_pred, s=35, edgecolors='white', facecolors='#5A86E5', linewidths=0.3, "
                   'alpha=0.5, zorder=3)\n'
                   "ax.plot(x_extended_train, predicted_extended_train, color='#5A86E5', linewidth=1.2, zorder=5)\n"
                   'ax.fill_between(x_extended_train, predicted_extended_train - ci_train, predicted_extended_train + '
                   "ci_train, color='#5A86E5', alpha=0.25, zorder=1)\n"
                   '\n'
                   '# 验证折\n'
                   "ax.scatter(val_obs, val_pred, s=35, edgecolors='white', facecolors='#F39AA6', linewidths=0.3, "
                   'alpha=0.5, zorder=4)\n'
                   "ax.plot(x_extended_val, predicted_extended_val, color='#F39AA6', linewidth=1.2, zorder=6)\n"
                   'ax.fill_between(x_extended_val, predicted_extended_val - ci_val, predicted_extended_val + ci_val, '
                   "color='#F39AA6', alpha=0.25, zorder=1)\n"
                   '\n'
                   '# 1:1 理想线 + 5% 留白\n'
                   'data_min = min(train_obs.min(), train_pred.min(), val_obs.min(), val_pred.min())\n'
                   'data_max = max(train_obs.max(), train_pred.max(), val_obs.max(), val_pred.max())\n'
                   'data_range = data_max - data_min\n'
                   'margin = data_range * 0.05\n'
                   'axis_min = data_min - margin\n'
                   'axis_max = data_max + margin\n'
                   "ax.plot([data_min, data_max], [data_min, data_max], color='grey', linestyle='--', linewidth=1.0, "
                   'alpha=0.6, zorder=0)\n'
                   'ax.set_xlim(axis_min, axis_max)\n'
                   'ax.set_ylim(axis_min, axis_max)\n'
                   '\n'
                   "ax.set_xlabel('True LST (℃)', fontsize=14)\n"
                   "ax.set_ylabel('Predicted LST (℃)', fontsize=14)\n"
                   '\n'
                   '# 只保留 R²、MAE、RMSE；删除模型名称\n'
                   "train_metrics = f'Training folds\\nR²: {train_r2_mean:.4f}\\nMAE: {train_mae_mean:.4f}\\nRMSE: "
                   "{train_rmse_mean:.4f}'\n"
                   "val_metrics = f'Validation folds\\nR²: {val_r2_mean:.4f}\\nMAE: {val_mae_mean:.4f}\\nRMSE: "
                   "{val_rmse_mean:.4f}'\n"
                   "ax.text(0.03, 0.97, train_metrics, transform=ax.transAxes, fontsize=14, va='top', ha='left', "
                   "color='#5A86E5', bbox=dict(boxstyle='round', facecolor='#5A86E5', edgecolor='white', alpha=0.2))\n"
                   "ax.text(0.97, 0.03, val_metrics, transform=ax.transAxes, fontsize=14, va='bottom', ha='right', "
                   "color='#F39AA6', bbox=dict(boxstyle='round', facecolor='#F39AA6', edgecolor='white', alpha=0.2))\n"
                   '\n'
                   '# 单独图例 SVG：全部使用代理图元，不复用主图 Artist\n'
                   'legend_handles = [\n'
                   "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='white', "
                   "markeredgecolor='#5A86E5', markeredgewidth=0.8),\n"
                   "    Line2D([], [], color='#5A86E5', linewidth=1.2),\n"
                   "    Patch(facecolor='#5A86E5', edgecolor='white', linewidth=0.5, alpha=0.25),\n"
                   "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='white', "
                   "markeredgecolor='#F39AA6', markeredgewidth=0.8),\n"
                   "    Line2D([], [], color='#F39AA6', linewidth=1.2),\n"
                   "    Patch(facecolor='#F39AA6', edgecolor='white', linewidth=0.5, alpha=0.25),\n"
                   "    Line2D([], [], color='grey', linestyle='--', linewidth=1.2, alpha=0.6)\n"
                   ']\n'
                   'legend_labels = [\n'
                   "    'Training-fold Predicted Values', 'Training-fold Line of Best Fit', 'Training-fold 95% "
                   "Confidence Interval',\n"
                   "    'Validation-fold Predicted Values', 'Validation-fold Line of Best Fit', 'Validation-fold 95% "
                   "Confidence Interval', '1:1 Line'\n"
                   ']\n'
                   'legend_fig, legend_ax = plt.subplots(figsize=(5.2, 1.8), dpi=300)\n'
                   "legend_ax.axis('off')\n"
                   "legend = legend_ax.legend(legend_handles, legend_labels, loc='center', frameon=False, fontsize=7)\n"
                   'for text in legend.get_texts():\n'
                   "    if text.get_text().startswith('Training-fold'):\n"
                   "        text.set_color('#5A86E5')\n"
                   "    elif text.get_text().startswith('Validation-fold'):\n"
                   "        text.set_color('#F39AA6')\n"
                   '    else:\n'
                   "        text.set_color('black')\n"
                   "legend_fig.savefig(os.path.join(figure_dir, 'xgboost_10foldCV_legend.svg'), format='svg', "
                   "bbox_inches='tight', dpi=300)\n"
                   'plt.close(legend_fig)\n'
                   '\n'
                   'fig.tight_layout()\n'
                   "fig.savefig(os.path.join(figure_dir, 'xgboost_10foldCV.svg'), format='svg', bbox_inches='tight', "
                   'dpi=300)\n'
                   'plt.show()\n'
                   '\n',
             'spatial_cv': '# Spatial CV 散点图：左上角训练区域指标，右下角验证区域指标；图例单独保存为 SVG\n'
                           'import os\n'
                           'import numpy as np\n'
                           'import matplotlib.pyplot as plt\n'
                           'import scipy.stats as stats\n'
                           'from matplotlib.lines import Line2D\n'
                           'from matplotlib.patches import Patch\n'
                           '\n'
                           'train_obs = np.asarray(spatial_train_obs_all, dtype=float)\n'
                           'train_pred = np.asarray(spatial_train_pred_all, dtype=float)\n'
                           'val_obs = np.asarray(spatial_val_obs_all, dtype=float)\n'
                           'val_pred = np.asarray(spatial_val_pred_all, dtype=float)\n'
                           '\n'
                           'train_mask = np.isfinite(train_obs) & np.isfinite(train_pred)\n'
                           'train_obs, train_pred = train_obs[train_mask], train_pred[train_mask]\n'
                           'val_mask = np.isfinite(val_obs) & np.isfinite(val_pred)\n'
                           'val_obs, val_pred = val_obs[val_mask], val_pred[val_mask]\n'
                           '\n'
                           '# 每个空间折指标 -> 10 折平均\n'
                           'train_r2_mean = np.mean(spatial_train_r2_scores)\n'
                           'train_rmse_mean = np.mean(spatial_train_rmse_scores)\n'
                           'train_mae_mean = np.mean(spatial_train_mae_scores)\n'
                           'val_r2_mean = np.mean(spatial_r2_scores)\n'
                           'val_rmse_mean = np.mean(spatial_rmse_scores)\n'
                           'val_mae_mean = np.mean(spatial_mae_scores)\n'
                           '\n'
                           'confidence = 0.95\n'
                           'scale_factor = 1\n'
                           '\n'
                           '# 训练折拟合线与 95% CI\n'
                           'z_train = np.polyfit(train_obs, train_pred, 1)\n'
                           'p_train = np.poly1d(z_train)\n'
                           'residuals_train = train_pred - p_train(train_obs)\n'
                           'mean_error_train = np.mean(residuals_train ** 2)\n'
                           't_value_train = stats.t.ppf((1 + confidence) / 2., len(train_obs) - 1)\n'
                           'x_extended_train = np.linspace(train_obs.min(), train_obs.max(), 100)\n'
                           'predicted_extended_train = p_train(x_extended_train)\n'
                           'ci_train = t_value_train * scale_factor * np.sqrt(mean_error_train) * np.sqrt(1 / '
                           'len(train_obs) + (x_extended_train - np.mean(train_obs)) ** 2 / np.sum((train_obs - '
                           'np.mean(train_obs)) ** 2))\n'
                           '\n'
                           '# 验证折拟合线与 95% CI\n'
                           'z_val = np.polyfit(val_obs, val_pred, 1)\n'
                           'p_val = np.poly1d(z_val)\n'
                           'residuals_val = val_pred - p_val(val_obs)\n'
                           'mean_error_val = np.mean(residuals_val ** 2)\n'
                           't_value_val = stats.t.ppf((1 + confidence) / 2., len(val_obs) - 1)\n'
                           'x_extended_val = np.linspace(val_obs.min(), val_obs.max(), 100)\n'
                           'predicted_extended_val = p_val(x_extended_val)\n'
                           'ci_val = t_value_val * scale_factor * np.sqrt(mean_error_val) * np.sqrt(1 / len(val_obs) + '
                           '(x_extended_val - np.mean(val_obs)) ** 2 / np.sum((val_obs - np.mean(val_obs)) ** 2))\n'
                           '\n'
                           "figure_dir = os.path.join('xgboost_results', 'figures')\n"
                           'os.makedirs(figure_dir, exist_ok=True)\n'
                           '\n'
                           "plt.rcParams['font.family'] = 'Times New Roman'\n"
                           "plt.rcParams['axes.unicode_minus'] = False\n"
                           'fig, ax = plt.subplots(figsize=(5, 5), dpi=300)\n'
                           'for spine in ax.spines.values():\n'
                           '    spine.set_linewidth(1)\n'
                           '\n'
                           '# Spatial training folds\n'
                           "ax.scatter(train_obs, train_pred, s=35, edgecolors='white', facecolors='#5A86E5', "
                           'linewidths=0.3, alpha=0.5, zorder=3)\n'
                           "ax.plot(x_extended_train, predicted_extended_train, color='#5A86E5', linewidth=1.2, "
                           'zorder=5)\n'
                           'ax.fill_between(x_extended_train, predicted_extended_train - ci_train, '
                           "predicted_extended_train + ci_train, color='#5A86E5', alpha=0.25, zorder=1)\n"
                           '\n'
                           '# Spatial validation folds\n'
                           "ax.scatter(val_obs, val_pred, s=35, edgecolors='white', facecolors='#F39AA6', "
                           'linewidths=0.3, alpha=0.5, zorder=4)\n'
                           "ax.plot(x_extended_val, predicted_extended_val, color='#F39AA6', linewidth=1.2, zorder=6)\n"
                           'ax.fill_between(x_extended_val, predicted_extended_val - ci_val, predicted_extended_val + '
                           "ci_val, color='#F39AA6', alpha=0.25, zorder=1)\n"
                           '\n'
                           '# 1:1 理想线 + 5% 留白\n'
                           'data_min = min(train_obs.min(), train_pred.min(), val_obs.min(), val_pred.min())\n'
                           'data_max = max(train_obs.max(), train_pred.max(), val_obs.max(), val_pred.max())\n'
                           'data_range = data_max - data_min\n'
                           'margin = data_range * 0.05\n'
                           'axis_min = data_min - margin\n'
                           'axis_max = data_max + margin\n'
                           "ax.plot([data_min, data_max], [data_min, data_max], color='grey', linestyle='--', "
                           'linewidth=1.0, alpha=0.6, zorder=0)\n'
                           'ax.set_xlim(axis_min, axis_max)\n'
                           'ax.set_ylim(axis_min, axis_max)\n'
                           '\n'
                           "ax.set_xlabel('True LST (℃)', fontsize=14)\n"
                           "ax.set_ylabel('Predicted LST (℃)', fontsize=14)\n"
                           '\n'
                           '# 只保留 R²、MAE、RMSE；删除模型名称\n'
                           "train_metrics = f'Training folds\\nR²: {train_r2_mean:.4f}\\nMAE: "
                           "{train_mae_mean:.4f}\\nRMSE: {train_rmse_mean:.4f}'\n"
                           "val_metrics = f'Validation folds\\nR²: {val_r2_mean:.4f}\\nMAE: {val_mae_mean:.4f}\\nRMSE: "
                           "{val_rmse_mean:.4f}'\n"
                           "ax.text(0.03, 0.97, train_metrics, transform=ax.transAxes, fontsize=14, va='top', "
                           "ha='left', color='#5A86E5', bbox=dict(boxstyle='round', facecolor='#5A86E5', "
                           "edgecolor='none', alpha=0.2))\n"
                           "ax.text(0.97, 0.03, val_metrics, transform=ax.transAxes, fontsize=14, va='bottom', "
                           "ha='right', color='#F39AA6', bbox=dict(boxstyle='round', facecolor='#F39AA6', "
                           "edgecolor='none', alpha=0.2))\n"
                           '\n'
                           '# 单独图例 SVG：全部使用代理图元，不复用主图 Artist\n'
                           'legend_handles = [\n'
                           "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='#5A86E5', "
                           "markeredgecolor='white', markeredgewidth=0.3),\n"
                           "    Line2D([], [], color='#5A86E5', linewidth=1.2),\n"
                           "    Patch(facecolor='#5A86E5', edgecolor='none', alpha=0.5),\n"
                           "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='#F39AA6', "
                           "markeredgecolor='white', markeredgewidth=0.3),\n"
                           "    Line2D([], [], color='#F39AA6', linewidth=1.2),\n"
                           "    Patch(facecolor='#F39AA6', edgecolor='none', alpha=0.5),\n"
                           "    Line2D([], [], color='grey', linestyle='--', linewidth=1.2, alpha=0.6)\n"
                           ']\n'
                           'legend_labels = [\n'
                           "    'Spatial training-fold Predicted Values', 'Spatial training-fold Line of Best Fit', "
                           "'Spatial training-fold 95% Confidence Interval',\n"
                           "    'Spatial validation-fold Predicted Values', 'Spatial validation-fold Line of Best "
                           "Fit', 'Spatial validation-fold 95% Confidence Interval', '1:1 Line'\n"
                           ']\n'
                           'legend_fig, legend_ax = plt.subplots(figsize=(5.7, 1.8), dpi=300)\n'
                           "legend_ax.axis('off')\n"
                           "legend = legend_ax.legend(legend_handles, legend_labels, loc='center', frameon=False, "
                           'fontsize=7)\n'
                           'for text in legend.get_texts():\n'
                           "    if text.get_text().startswith('Spatial training-fold'):\n"
                           "        text.set_color('#5A86E5')\n"
                           "    elif text.get_text().startswith('Spatial validation-fold'):\n"
                           "        text.set_color('#F39AA6')\n"
                           '    else:\n'
                           "        text.set_color('black')\n"
                           "legend_fig.savefig(os.path.join(figure_dir, 'xgboost_spatialCV_legend.svg'), format='svg', "
                           "bbox_inches='tight', dpi=300)\n"
                           'plt.close(legend_fig)\n'
                           '\n'
                           'fig.tight_layout()\n'
                           "fig.savefig(os.path.join(figure_dir, 'xgboost_SpatialCV.svg'), format='svg', "
                           "bbox_inches='tight', dpi=300)\n"
                           'plt.show()\n'
                           '\n',
             'train_test': '# Train/Test 散点图：左上角训练指标，右下角测试指标；图例单独保存为 SVG\n'
                           'import os\n'
                           'import numpy as np\n'
                           'import matplotlib.pyplot as plt\n'
                           'import scipy.stats as stats\n'
                           'from matplotlib.lines import Line2D\n'
                           'from matplotlib.patches import Patch\n'
                           '\n'
                           '# 获取预测值\n'
                           'y_pred_train = final_model.predict(X_train_z)\n'
                           'y_pred_test = final_model.predict(X_test_z)\n'
                           '\n'
                           'scale_factor = 1\n'
                           'confidence = 0.95\n'
                           '\n'
                           '# 拟合训练集线\n'
                           'z_train = np.polyfit(y_train, y_pred_train, 1)\n'
                           'p_train = np.poly1d(z_train)\n'
                           'residuals_train = y_pred_train - p_train(y_train)\n'
                           'mean_error_train = np.mean(residuals_train ** 2)\n'
                           't_value_train = stats.t.ppf((1 + confidence) / 2., len(y_train) - 1)\n'
                           'x_extended_train = np.linspace(np.min(y_train), np.max(y_train), 100)\n'
                           'predicted_extended_train = p_train(x_extended_train)\n'
                           'ci_extended_train = t_value_train * scale_factor * np.sqrt(mean_error_train) * np.sqrt(1 / '
                           'len(y_train) + (x_extended_train - np.mean(y_train)) ** 2 / np.sum((y_train - '
                           'np.mean(y_train)) ** 2))\n'
                           '\n'
                           '# 拟合测试集线\n'
                           'z_test = np.polyfit(y_test, y_pred_test, 1)\n'
                           'p_test = np.poly1d(z_test)\n'
                           'residuals_test = y_pred_test - p_test(y_test)\n'
                           'mean_error_test = np.mean(residuals_test ** 2)\n'
                           't_value_test = stats.t.ppf((1 + confidence) / 2., len(y_test) - 1)\n'
                           'x_extended_test = np.linspace(np.min(y_test), np.max(y_test), 100)\n'
                           'predicted_extended_test = p_test(x_extended_test)\n'
                           'ci_extended_test = t_value_test * scale_factor * np.sqrt(mean_error_test) * np.sqrt(1 / '
                           'len(y_test) + (x_extended_test - np.mean(y_test)) ** 2 / np.sum((y_test - np.mean(y_test)) '
                           '** 2))\n'
                           '\n'
                           '# 统一输出路径\n'
                           "figure_dir = os.path.join('xgboost_results', 'figures')\n"
                           'os.makedirs(figure_dir, exist_ok=True)\n'
                           '\n'
                           "plt.rcParams['font.family'] = 'Times New Roman'\n"
                           "plt.rcParams['axes.unicode_minus'] = False\n"
                           'fig, ax = plt.subplots(figsize=(5, 5), dpi=300)\n'
                           'for spine in ax.spines.values():\n'
                           '    spine.set_linewidth(1)\n'
                           '\n'
                           '# 训练集\n'
                           "ax.scatter(y_train, y_pred_train, s=35, color='#5A86E5', edgecolors='white', "
                           'linewidth=0.3, alpha=0.5, zorder=3)\n'
                           "ax.plot(x_extended_train, predicted_extended_train, color='#5A86E5', linewidth=1.2, "
                           'zorder=5)\n'
                           'ax.fill_between(x_extended_train, predicted_extended_train - ci_extended_train, '
                           "predicted_extended_train + ci_extended_train, color='#5A86E5', alpha=0.25, zorder=1)\n"
                           '\n'
                           '# 测试集\n'
                           "ax.scatter(y_test, y_pred_test, s=35, color='#F39AA6', edgecolors='white', linewidth=0.3, "
                           'alpha=0.5, zorder=4)\n'
                           "ax.plot(x_extended_test, predicted_extended_test, color='#F39AA6', linewidth=1.2, "
                           'zorder=6)\n'
                           'ax.fill_between(x_extended_test, predicted_extended_test - ci_extended_test, '
                           "predicted_extended_test + ci_extended_test, color='#F39AA6', alpha=0.25, zorder=1)\n"
                           '\n'
                           '# 1:1 理想线 + 5% 留白\n'
                           'data_min = min(np.min(y_train), np.min(y_pred_train), np.min(y_test), '
                           'np.min(y_pred_test))\n'
                           'data_max = max(np.max(y_train), np.max(y_pred_train), np.max(y_test), '
                           'np.max(y_pred_test))\n'
                           'data_range = data_max - data_min\n'
                           'margin = data_range * 0.05\n'
                           'axis_min = data_min - margin\n'
                           'axis_max = data_max + margin\n'
                           "ax.plot([data_min, data_max], [data_min, data_max], color='grey', linestyle='--', "
                           'linewidth=1.0, alpha=0.6, zorder=0)\n'
                           'ax.set_xlim(axis_min, axis_max)\n'
                           'ax.set_ylim(axis_min, axis_max)\n'
                           '    \n'
                           "ax.set_xlabel('True LST (℃)', fontsize=14)\n"
                           "ax.set_ylabel('Predicted LST (℃)', fontsize=14)\n"
                           '\n'
                           '# 只保留 R²、MAE、RMSE；删除模型名称\n'
                           "train_metrics = f'Training Data\\nR²: {train_r2:.4f}\\nMAE: {train_mae:.4f}\\nRMSE: "
                           "{train_rmse:.4f}'\n"
                           "test_metrics = f'Testing Data\\nR²: {test_r2:.4f}\\nMAE: {test_mae:.4f}\\nRMSE: "
                           "{test_rmse:.4f}'\n"
                           "ax.text(0.03, 0.97, train_metrics, transform=ax.transAxes, fontsize=14, va='top', "
                           "ha='left', color='#5A86E5', bbox=dict(boxstyle='round', facecolor='#5A86E5', "
                           "edgecolor='white', alpha=0.2))\n"
                           "ax.text(0.97, 0.03, test_metrics, transform=ax.transAxes, fontsize=14, va='bottom', "
                           "ha='right', color='#F39AA6', bbox=dict(boxstyle='round', facecolor='#F39AA6', "
                           "edgecolor='white', alpha=0.2))\n"
                           '\n'
                           '# 用“代理图元”单独制作图例，避免把原图 Artist 放入第二个 Figure 导致 RuntimeError\n'
                           'legend_handles = [\n'
                           "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='#5A86E5', "
                           "markeredgecolor='white', markeredgewidth=0.3, alpha=0.5),\n"
                           "    Line2D([], [], color='#5A86E5', linewidth=1.2),\n"
                           "    Patch(facecolor='#5A86E5', edgecolor='none', alpha=0.25),\n"
                           "    Line2D([], [], marker='o', linestyle='None', markersize=5, markerfacecolor='#F39AA6', "
                           "markeredgecolor='white', markeredgewidth=0.3, alpha=0.5),\n"
                           "    Line2D([], [], color='#F39AA6', linewidth=1.2),\n"
                           "    Patch(facecolor='#F39AA6', edgecolor='none', alpha=0.25),\n"
                           "    Line2D([], [], color='grey', linestyle='--', linewidth=1.2, alpha=0.5)\n"
                           ']\n'
                           'legend_labels = [\n'
                           "    'Training Predicted Values', 'Training Line of Best Fit', 'Training 95% Confidence "
                           "Interval',\n"
                           "    'Testing Predicted Values', 'Testing Line of Best Fit', 'Testing 95% Confidence "
                           "Interval', '1:1 Line'\n"
                           ']\n'
                           'legend_fig, legend_ax = plt.subplots(figsize=(4.8, 1.8), dpi=300)\n'
                           "legend_ax.axis('off')\n"
                           "legend = legend_ax.legend(legend_handles, legend_labels, loc='center', frameon=False, "
                           'fontsize=14)\n'
                           'for text in legend.get_texts():\n'
                           "    if text.get_text().startswith('Training'):\n"
                           "        text.set_color('#5A86E5')\n"
                           "    elif text.get_text().startswith('Testing'):\n"
                           "        text.set_color('#F39AA6')\n"
                           '    else:\n'
                           "        text.set_color('black')\n"
                           "legend_fig.savefig(os.path.join(figure_dir, 'xgboost_train_test_legend.svg'), "
                           "format='svg', bbox_inches='tight', dpi=300)\n"
                           'plt.close(legend_fig)\n'
                           '\n'
                           'fig.tight_layout()\n'
                           "fig.savefig(os.path.join(figure_dir, 'xgboost_train_test.svg'), format='svg', "
                           "bbox_inches='tight', dpi=300)\n"
                           'plt.show()\n'
                           '\n'}}

"""Execute the six supplied notebooks' plotting cells against saved predictions.

The drawing statements live verbatim in ``notebook_plot_cells.py``. This module
provides data variables, sets platform typography, and redirects figure output
from notebook-specific filesystem paths to an in-memory response.
"""


import ast
import os
from functools import lru_cache
from io import BytesIO
from typing import Any, Literal

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Patch
import numpy as np
from scipy import stats

try:  # The exported standalone scripts embed the bundled cells above this file.
    MODEL_NOTEBOOK_CELLS
except NameError:
    from app.services.chart_typography import apply_figure_fonts
    from app.services.notebook_plot_cells import MODEL_NOTEBOOK_CELLS


ScatterStage = Literal["train_test", "cv", "spatial_cv"]
_FORMATS = {"svg": "svg", "png": "png", "pdf": "pdf", "jpg": "jpeg", "tif": "tiff", "eps": "eps"}


class _NotebookOutputAdapter(ast.NodeTransformer):
    """Remove only notebook I/O and model-predict calls, not drawing logic."""

    def visit_Expr(self, node: ast.Expr) -> ast.stmt | None:
        if isinstance(node.value, ast.Call):
            call = node.value.func
            if isinstance(call, ast.Attribute) and call.attr in {"savefig", "show", "close", "makedirs"}:
                return None
        return self.generic_visit(node)

    def visit_Assign(self, node: ast.Assign) -> ast.stmt | None:
        if (isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Attribute)
                and node.value.func.attr == "predict"
                and any(isinstance(target, ast.Name) and target.id in {"y_pred_train", "y_pred_test"}
                        for target in node.targets)):
            return None
        return self.generic_visit(node)


@lru_cache(maxsize=18)
def _compiled_notebook_cell(model: str, stage: ScatterStage) -> Any:
    source = MODEL_NOTEBOOK_CELLS[model][stage]
    tree = _NotebookOutputAdapter().visit(ast.parse(source, f"{model}:{stage}"))
    ast.fix_missing_locations(tree)
    return compile(tree, f"{model}:{stage}", "exec")


def _values(points: list[dict[str, Any]]) -> tuple[np.ndarray, np.ndarray]:
    observed = np.asarray([point["observed"] for point in points], dtype=float)
    predicted = np.asarray([point["predicted"] for point in points], dtype=float)
    valid = np.isfinite(observed) & np.isfinite(predicted)
    return observed[valid], predicted[valid]


def _fold_scores(result: dict[str, Any], metric: str, *, train: bool) -> list[float]:
    prefix = "train_" if train else "validation_"
    if result.get("scores"):
        return [float(score[prefix + metric]) for score in result["scores"]]
    return [float(result["mean_" + prefix + metric])]


def _namespace(metrics: dict[str, Any], evaluation: dict[str, Any], stage: ScatterStage) -> dict[str, Any]:
    if stage == "train_test":
        first = evaluation["train_predictions"]
        second = evaluation["test_predictions"]
    else:
        result = evaluation["cross_validation" if stage == "cv" else "spatial_cross_validation"]
        first = result["train_predictions"]
        second = result["validation_predictions"]
    train_obs, train_pred = _values(first)
    val_obs, val_pred = _values(second)
    if min(len(train_obs), len(val_obs)) < 3 or np.ptp(train_obs) <= 1e-12 or np.ptp(val_obs) <= 1e-12:
        raise ValueError("The notebook plot needs at least three distinct observations in each group.")
    values: dict[str, Any] = {"np": np, "plt": plt, "stats": stats, "os": os,
                              "y_train": train_obs, "y_pred_train": train_pred,
                              "y_test": val_obs, "y_pred_test": val_pred,
                              "train_r2": metrics.get("train_r2"), "train_mae": metrics.get("train_mae"),
                              "train_rmse": metrics.get("train_rmse"), "test_r2": metrics.get("test_r2"),
                              "test_mae": metrics.get("test_mae"), "test_rmse": metrics.get("test_rmse")}
    if stage != "train_test":
        prefix = "cv" if stage == "cv" else "spatial"
        values.update({
            f"{prefix}_train_obs_all": train_obs,
            f"{prefix}_train_pred_all": train_pred,
            f"{prefix}_val_obs_all": val_obs,
            f"{prefix}_val_pred_all": val_pred,
            f"{prefix}_train_r2_scores": _fold_scores(result, "r2", train=True),
            f"{prefix}_train_rmse_scores": _fold_scores(result, "rmse", train=True),
            f"{prefix}_train_mae_scores": _fold_scores(result, "mae", train=True),
            "r2_scores" if stage == "cv" else "spatial_r2_scores": _fold_scores(result, "r2", train=False),
            "rmse_scores" if stage == "cv" else "spatial_rmse_scores": _fold_scores(result, "rmse", train=False),
            "mae_scores" if stage == "cv" else "spatial_mae_scores": _fold_scores(result, "mae", train=False),
        })
    return values


def _supplemental_legend(stage: ScatterStage) -> Any:
    """The five non-XGBoost notebooks contain no separate legend cell."""
    first, second = ("Training Data", "Testing Data") if stage == "train_test" else ("Training folds", "Validation folds")
    handles = []
    labels = []
    for title, color in ((first, "#5A86E5"), (second, "#F39AA6")):
        handles.extend((Line2D([], [], marker="o", linestyle="None", markersize=5, color=color),
                        Line2D([], [], color=color, linewidth=1.2),
                        Patch(facecolor=color, edgecolor="none", alpha=.25)))
        labels.extend((f"{title} Predicted Values", f"{title} Line of Best Fit",
                       f"{title} 95% Confidence Interval"))
    handles.append(Line2D([], [], color="grey", linestyle="--", linewidth=1.2))
    labels.append("1:1 Line")
    figure, axis = plt.subplots(figsize=(5.2, 1.8), dpi=300)
    axis.axis("off")
    axis.legend(handles, labels, loc="center", frameon=False, fontsize=7)
    return figure


def render_notebook_scatter(metrics: dict[str, Any], evaluation: dict[str, Any], *,
                            stage: ScatterStage, model: str, target: str,
                            file_format: str = "svg", legend: bool = False) -> bytes:
    """Render the original code cell with saved data and workbench typography."""
    if model not in MODEL_NOTEBOOK_CELLS or stage not in MODEL_NOTEBOOK_CELLS[model]:
        raise ValueError("No supplied notebook plotting cell for this model and stage.")
    if file_format not in _FORMATS:
        raise ValueError("Unsupported figure format.")
    namespace = _namespace(metrics, evaluation, stage)
    before = set(plt.get_fignums())
    try:
        with plt.rc_context():
            exec(_compiled_notebook_cell(model, stage), namespace)
            figure = namespace.get("legend_fig" if legend else "fig")
            if legend and figure is None:
                figure = _supplemental_legend(stage)
            if figure is None:
                raise ValueError("The notebook cell did not create the expected figure.")
            if target.upper() != "LST" and not legend:
                figure.axes[0].set_xlabel(f"True {target}")
                figure.axes[0].set_ylabel(f"Predicted {target}")
            apply_figure_fonts(figure)
            output = BytesIO()
            figure.savefig(output, format=_FORMATS[file_format], bbox_inches="tight", dpi=300)
            return output.getvalue()
    finally:
        for number in set(plt.get_fignums()) - before:
            plt.close(number)


MODEL_ID = 'xgboost'
MODEL_KEY = 'xgboost'
RESULT_PREFIX = 'XGB'
MODEL_TITLE = 'XGBoost 回归'


# ============================================================================
# GIS Studio adapter: 原平台算法与绘图代码原样调用；这里只负责图层输入、结果封装与地图联动
# ============================================================================
import json
import base64
import warnings
from types import SimpleNamespace

import numpy as np
import pandas as pd


def _finite_float(value):
    try:
        number = float(value)
        return number if np.isfinite(number) else None
    except Exception:
        return None


def _parse_json_object(name, default=None):
    raw = PARAMS.get(name)
    if raw in (None, ""):
        return {} if default is None else default
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(str(raw))
    except Exception as exc:
        raise ValueError(f"{name} 必须是合法 JSON 对象：{exc}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"{name} 必须是 JSON 对象。")
    return value


def _data_url(image_bytes):
    return "data:image/svg+xml;base64," + base64.b64encode(image_bytes).decode("ascii")


def _spatial_coordinate_columns(gdf):
    work = gdf
    if work.crs is None:
        work = work.set_crs("EPSG:4326")
    wgs = work.to_crs("EPSG:4326") if work.crs is not None else work
    try:
        utm = wgs.estimate_utm_crs()
    except Exception:
        utm = "EPSG:3857"
    projected = wgs.to_crs(utm)
    centroids = projected.geometry.centroid
    return centroids.x.to_numpy(dtype=float), centroids.y.to_numpy(dtype=float)


def _metric_item(label, value, tone="info", digits=4):
    if isinstance(value, str):
        return {"label": label, "value": value, "tone": tone}
    number = _finite_float(value)
    if number is None:
        return {"label": label, "value": "—", "tone": tone}
    return {"label": label, "value": round(number, digits), "tone": tone}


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
spatial_enabled = bool(PARAMS.get("spatial_cv_enabled", False)) and not bool(getattr(gdf, "attrs", {}).get("table_only", False))
parameters = {}
for key in ['n_estimators', 'max_depth', 'learning_rate', 'subsample', 'colsample_bytree', 'min_child_weight', 'gamma', 'reg_alpha', 'reg_lambda', 'max_leaves']:
    if key in PARAMS and PARAMS[key] not in (None, ""):
        parameters[key] = PARAMS[key]
parameter_ranges = _parse_json_object("parameter_ranges", {})
parameter_choices = _parse_json_object("parameter_choices", {})
if parameter_ranges:
    parameters["parameter_ranges"] = parameter_ranges
if parameter_choices:
    parameters["parameter_choices"] = parameter_choices
parameters.update({
    "preprocessing_mode": PARAMS.get("preprocessing_mode", "standardize"),
    "scaling_method": PARAMS.get("scaling_method", "zscore"),
    "search_method": PARAMS.get("search_method", "fixed"),
    "tuning_cv_folds": int(PARAMS.get("tuning_cv_folds", 10)),
    "max_trials": int(PARAMS.get("max_trials", 20)),
    "spatial_cv_enabled": spatial_enabled,
    "spatial_cv_folds": int(PARAMS.get("spatial_cv_folds", 10)),
    "spatial_block_size": float(PARAMS.get("spatial_block_size", 5000)),
})
if spatial_enabled:
    coord_x, coord_y = _spatial_coordinate_columns(gdf)
    spatial_block_effective = float(PARAMS.get("spatial_block_size", 5000))
    parameters["spatial_block_size"] = spatial_block_effective
    attrs["__mh_spatial_x"] = coord_x
    attrs["__mh_spatial_y"] = coord_y
    parameters["spatial_x_coordinate"] = "__mh_spatial_x"
    parameters["spatial_y_coordinate"] = "__mh_spatial_y"

request = SimpleNamespace(
    model=MODEL_KEY,
    target=target,
    features=features,
    parameters=parameters,
    test_size=float(PARAMS.get("test_size", 0.2)),
    split_method="random",
    cv_folds=int(PARAMS.get("cv_folds", 10)),
    random_seed=int(PARAMS.get("random_seed", 42)),
)

if MODEL_KEY == "xgboost":
    metrics, artifacts = run_xgboost_experiment(attrs, request)
else:
    metrics, artifacts = run_notebook_model(attrs, request)

evaluation = artifacts["evaluation"]
cross_validation = evaluation["cross_validation"]
spatial_cross_validation = evaluation.get("spatial_cross_validation")

figures = []
figure_notes = []
stages = [
    ("train_test", "训练集 / 测试集预测散点"),
    ("cv", f"{cross_validation['folds']} 折交叉验证散点"),
]
if spatial_cross_validation:
    stages.append(("spatial_cv", f"{spatial_cross_validation['folds']} 折空间分块交叉验证"))
for stage, title in stages:
    try:
        image = render_notebook_scatter(
            metrics, evaluation, stage=stage, model=MODEL_KEY, target=target, file_format="svg"
        )
        figures.append({"title": title, "dataUrl": _data_url(image)})
    except Exception as exc:
        figure_notes.append(f"{title} 未生成：{exc}")

test_r2 = metrics.get("test_r2", metrics.get("r2"))
train_r2 = metrics.get("train_r2")
test_rmse = metrics.get("test_rmse", metrics.get("rmse"))
test_mae = metrics.get("test_mae", metrics.get("mae"))
cv_r2 = cross_validation.get("mean_validation_r2", metrics.get("cv_r2"))
cv_rmse = cross_validation.get("mean_validation_rmse")
cv_mae = cross_validation.get("mean_validation_mae")
score_metrics = [
    _metric_item("测试集 R²", test_r2, "good" if (test_r2 or 0) >= 0.6 else "warn"),
    _metric_item("训练集 R²", train_r2, "accent"),
    _metric_item("交叉验证 R²", cv_r2, "good" if (cv_r2 or 0) >= 0.6 else "warn"),
    _metric_item("测试集 RMSE", test_rmse, "info"),
    _metric_item("交叉验证 RMSE", cv_rmse, "info"),
    _metric_item("测试集 MAE", test_mae, "info"),
    _metric_item("训练 / 测试样本", f"{metrics.get('train_rows', '—')} / {metrics.get('test_rows', '—')}", "info"),
]
if spatial_cross_validation:
    score_metrics.append(
        _metric_item(
            f"空间 CV R² ({spatial_cross_validation.get('folds')} 折)",
            spatial_cross_validation.get("mean_validation_r2"),
            "accent",
        )
    )
if artifacts.get("feature_importance"):
    score_metrics.append({"label": "重要特征数", "value": str(len(artifacts["feature_importance"])), "tone": "info"})

# Map sync: original test predictions + outer-CV validation predictions (training rows).
pred_by_row = {}
cv_by_row = {}
for item in evaluation["test_predictions"]:
    pred_by_row[str(item["row_index"])] = item
for item in cross_validation.get("validation_predictions", []):
    cv_by_row[str(item["row_index"])] = item
out_gdf = gdf.copy()
pred_col = f"{RESULT_PREFIX}_Pred"
res_col = f"{RESULT_PREFIX}_Resid"
cv_col = f"{RESULT_PREFIX}_CV_Pred"
pred_values, resid_values, cv_values = [], [], []
for idx in out_gdf.index:
    key = str(idx)
    chosen = pred_by_row.get(key) or cv_by_row.get(key)
    if chosen:
        observed = float(chosen["observed"])
        predicted = float(chosen["predicted"])
        pred_values.append(round(predicted, 4))
        resid_values.append(round(observed - predicted, 4))
    else:
        pred_values.append(np.nan)
        resid_values.append(np.nan)
    cv_item = cv_by_row.get(key)
    cv_values.append(round(float(cv_item["predicted"]), 4) if cv_item else np.nan)
out_gdf[pred_col] = pred_values
out_gdf[res_col] = resid_values
out_gdf[cv_col] = cv_values
out_layer = str(PARAMS.get("output_name") or f"{layer_name}_{RESULT_PREFIX}")
table_only = bool(gdf.attrs.get("table_only"))
if table_only:
    studio.add_table_layer(pd.DataFrame(out_gdf.drop(columns=out_gdf.geometry.name)), name=out_layer)
else:
    studio.add_layer(out_gdf, name=out_layer, color_by=pred_col, cmap="Viridis", opacity=0.78)

# Result table mirrors the source platform's test-set prediction rows.
table_rows = []
for item in evaluation["test_predictions"]:
    table_rows.append({
        "行号": str(item["row_index"]),
        "实测值": round(float(item["observed"]), 4),
        "预测值": round(float(item["predicted"]), 4),
        "残差": round(float(item["residual"]), 4),
    })

subtitle = (
    f"样本 n={metrics.get('train_rows', 0) + metrics.get('test_rows', 0)}"
    f" | {cross_validation.get('folds')} 折嵌套交叉验证 | 特征 p={len(features)}"
)
if figure_notes:
    subtitle += " | " + "；".join(figure_notes)

from model_plots import add_diagnostics
plot_notes = add_diagnostics(PARAMS, figures, score_metrics, *artifacts.pop("_fit"))
studio.emit_analytics({
    "warnings": plot_notes,
    "toolId": MODEL_ID,
    "toolName": MODEL_TITLE,
    "title": f"{MODEL_TITLE} · {target}",
    "subtitle": subtitle,
    "metrics": score_metrics,
    "figures": figures,
    "table": {"columns": ["行号", "实测值", "预测值", "残差"], "rows": table_rows},
    "mapLayer": None if table_only else out_layer,
    "mapFields": [] if table_only else [
        {"field": pred_col, "label": "模型预测值（测试集 + 训练集CV）", "ramp": "Viridis", "mode": "2d"},
        {"field": res_col, "label": "残差（实测 - 预测）", "ramp": "RdYlGn", "mode": "2d"},
        {"field": cv_col, "label": "训练集交叉验证预测", "ramp": "Plasma", "mode": "3d"},
    ],
})
print(
    f"[{MODEL_TITLE}] 测试集 R²={test_r2} | 交叉验证 R²={cv_r2} | RMSE={test_rmse} | "
    f"图 {len(figures)} 张 | 输出图层={out_layer}"
)
