# -*- coding: utf-8 -*-
# ============================================================================
# 来源：E:\机器学习\Optuna优化回归全套\Optuna优化回归全套
# 封装基准：gis_studio / 19_数据分析平台 已移植的机器学习建模流程
# 修复 / 补齐：统一流程（先划分训练/测试 -> 训练集内拟合缩放器 -> 嵌套调参）、
#              补齐 fixed/grid/random/bayesian/optuna 五种调参方式、10 折泛化评估、
#              统一图表样式库（重复图只保留一张）。
# ============================================================================
import base64
import json
import math
import warnings
from io import BytesIO

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

from sklearn.model_selection import KFold, GroupKFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler, RobustScaler, MinMaxScaler, MaxAbsScaler
from sklearn.metrics import r2_score, mean_squared_error, mean_absolute_error

from ngboost import NGBRegressor
from sklearn.tree import DecisionTreeRegressor

warnings.filterwarnings("ignore")
MODEL_ID = "ngboost"
MODEL_TITLE = "NGBoost 概率回归"
RESULT_PREFIX = "NGB"
ESTIMATOR_NAME = "NGBRegressor"
DEFAULT_PARAMS = {'n_estimators': 250, 'learning_rate': 0.03, 'base_max_depth': 3, 'min_samples_leaf': 5}
DEFAULT_RANGES = {"n_estimators": {"min": 50, "max": 300, "step": 50}, "learning_rate": {"min": 0.01, "max": 0.2, "step": 0.01}, "base_max_depth": {"min": 2, "max": 6, "step": 1}}
DEFAULT_CHOICES = {}
INT_KEYS = set(["n_estimators", "base_max_depth", "min_samples_leaf"])

# ----------------------------- unified chart style library -----------------------------
STYLE = {
    "primary": "#365f89",
    "secondary": "#387e78",
    "warn": "#d97706",
    "grid": "#e3e7ee",
    "text": "#1f2937",
    "muted": "#64748b",
    "bg": "#ffffff",
}
_FONT_CANDIDATES = ["Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "PingFang SC", "DejaVu Sans"]
_AVAILABLE_FONTS = {f.name for f in font_manager.fontManager.ttflist}
CHART_FONTS = [f for f in _FONT_CANDIDATES if f in _AVAILABLE_FONTS] or ["DejaVu Sans"]
plt.rcParams["font.sans-serif"] = CHART_FONTS
plt.rcParams["font.family"] = "sans-serif"
plt.rcParams["axes.unicode_minus"] = False


def _style_axes(ax, grid_axis="both"):
    ax.set_facecolor(STYLE["bg"])
    ax.grid(True, axis=grid_axis, color=STYLE["grid"], linewidth=0.9, alpha=0.9)
    ax.set_axisbelow(True)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    for spine in ("left", "bottom"):
        ax.spines[spine].set_color("#cbd5e1")
    ax.tick_params(colors=STYLE["muted"], labelsize=9)
    ax.xaxis.label.set_color(STYLE["text"])
    ax.yaxis.label.set_color(STYLE["text"])
    ax.title.set_color(STYLE["text"])


def _fig_to_data_url(fig):
    buf = BytesIO()
    fig.savefig(buf, format="svg", dpi=150, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _fig_pred_scatter(observed, predicted, title, r2_value, xlabel="实测值", ylabel="预测值"):
    fig, ax = plt.subplots(figsize=(6.6, 5.2))
    _style_axes(ax)
    obs = np.asarray(observed, dtype=float)
    pred = np.asarray(predicted, dtype=float)
    ax.scatter(obs, pred, s=28, alpha=0.72, color=STYLE["primary"], edgecolors="white", linewidths=0.6, label="样本点")
    if len(obs) > 1:
        lo, hi = float(min(obs.min(), pred.min())), float(max(obs.max(), pred.max()))
        pad = (hi - lo) * 0.04 or 1.0
        ax.plot([lo - pad, hi + pad], [lo - pad, hi + pad], "--", color=STYLE["secondary"], linewidth=1.8, label="1:1 理想线")
    ax.set_title(f"{title}（R² = {r2_value:.3f}）" if r2_value is not None else title, fontsize=12, fontweight="bold")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    ax.legend(frameon=False, loc="upper left", fontsize=9)
    fig.tight_layout()
    return _fig_to_data_url(fig)


def _fig_residual(predicted, residuals):
    fig, axes = plt.subplots(1, 2, figsize=(10.8, 4.3))
    ax1, ax2 = axes
    _style_axes(ax1)
    ax1.scatter(np.asarray(predicted, dtype=float), np.asarray(residuals, dtype=float), s=24, alpha=0.7, color=STYLE["primary"], edgecolors="white", linewidths=0.5)
    ax1.axhline(0, color=STYLE["warn"], linestyle="--", linewidth=1.4)
    ax1.set_title("预测值 vs 残差", fontsize=11, fontweight="bold")
    ax1.set_xlabel("预测值")
    ax1.set_ylabel("残差（实测 - 预测）")
    _style_axes(ax2)
    ax2.hist(np.asarray(residuals, dtype=float), bins=22, color=STYLE["secondary"], alpha=0.72, edgecolor="white")
    ax2.axvline(0, color=STYLE["warn"], linestyle="--", linewidth=1.4)
    ax2.set_title("残差分布", fontsize=11, fontweight="bold")
    ax2.set_xlabel("残差")
    ax2.set_ylabel("频数")
    fig.tight_layout()
    return _fig_to_data_url(fig)


def _fig_cv_folds(scores):
    fig, ax = plt.subplots(figsize=(7.0, 4.2))
    _style_axes(ax)
    folds = [int(s["fold"]) for s in scores]
    r2s = [s["validation_r2"] if s.get("validation_r2") is not None else np.nan for s in scores]
    ax.plot(folds, r2s, marker="o", markersize=6, color=STYLE["primary"], linewidth=1.9, label="逐折验证 R²")
    if any(v is not None for v in r2s):
        ax.axhline(np.nanmean(r2s), color=STYLE["secondary"], linestyle="--", linewidth=1.5, label=f"平均 R² = {np.nanmean(r2s):.3f}")
    ax.set_xticks(folds)
    ax.set_xlabel("交叉验证折")
    ax.set_ylabel("R²")
    ax.set_title(f"{len(scores)} 折交叉验证逐折 R²", fontsize=12, fontweight="bold")
    ax.legend(frameon=False, fontsize=9)
    fig.tight_layout()
    return _fig_to_data_url(fig)


def _fig_tuning_history(trials):
    fig, ax = plt.subplots(figsize=(7.2, 4.2))
    _style_axes(ax)
    x = list(range(1, len(trials) + 1))
    y = [float(t["mean_validation_mse"]) for t in trials]
    ax.plot(x, y, color=STYLE["primary"], linewidth=1.4, alpha=0.8)
    ax.scatter(x, y, s=26, color=STYLE["primary"], alpha=0.7, edgecolors="white", linewidths=0.5)
    best = np.minimum.accumulate(y)
    ax.plot(x, best, color=STYLE["warn"], linewidth=2.0, label="当前最优目标值")
    ax.set_xlabel("试验次数")
    ax.set_ylabel("交叉验证 MSE")
    ax.set_title("超参数搜索优化历史", fontsize=12, fontweight="bold")
    ax.legend(frameon=False, fontsize=9)
    fig.tight_layout()
    return _fig_to_data_url(fig)


def _fig_param_importance(trials):
    keys = sorted({k for t in trials for k in t.get("parameters", {})})
    values = []
    for key in keys:
        pairs = [(float(t["parameters"][key]), float(t["mean_validation_mse"])) for t in trials if key in t.get("parameters", {}) and isinstance(t["parameters"][key], (int, float, np.integer, np.floating))]
        if len(pairs) < 3:
            values.append(0.0)
            continue
        xs = np.array([p[0] for p in pairs]); ys = np.array([p[1] for p in pairs])
        if np.std(xs) < 1e-12 or np.std(ys) < 1e-12:
            values.append(0.0)
        else:
            values.append(abs(float(np.corrcoef(xs, ys)[0, 1])))
    order = np.argsort(values)
    fig, ax = plt.subplots(figsize=(7.2, max(2.8, 0.42 * len(keys) + 1.2)))
    _style_axes(ax, grid_axis="x")
    ax.barh([keys[i] for i in order], [values[i] for i in order], color=STYLE["primary"], alpha=0.82)
    ax.set_xlabel("参数与验证 MSE 的 |相关系数|")
    ax.set_title("超参数重要性", fontsize=12, fontweight="bold")
    fig.tight_layout()
    return _fig_to_data_url(fig)


def _fig_feature_importance(names, values, title="特征重要性"):
    order = np.argsort(values)[::-1][:15]
    fig, ax = plt.subplots(figsize=(7.2, max(2.8, 0.42 * len(order) + 1.2)))
    _style_axes(ax, grid_axis="x")
    ax.barh([names[i] for i in order][::-1], [abs(float(values[i])) for i in order][::-1], color=STYLE["secondary"], alpha=0.86)
    ax.set_xlabel("重要性")
    ax.set_title(title, fontsize=12, fontweight="bold")
    fig.tight_layout()
    return _fig_to_data_url(fig)


# ------------------------------- modeling utilities -------------------------------
def _as_bool(value):
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def _parse_json(name, default):
    raw = PARAMS.get(name)
    if raw in (None, ""):
        return dict(default or {})
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(str(raw))
    except Exception as exc:
        raise ValueError(f"{name} 必须是合法 JSON 对象：{exc}") from exc
    if not isinstance(value, dict):
        raise ValueError(f"{name} 必须是 JSON 对象。")
    return value


def _make_estimator(params, seed, n_features):
    p = dict(DEFAULT_PARAMS)
    p.update({k: v for k, v in params.items() if k not in ("parameter_ranges", "parameter_choices")})
    return NGBRegressor(n_estimators=int(p['n_estimators']), learning_rate=float(p['learning_rate']), Base=DecisionTreeRegressor(max_depth=int(p['base_max_depth']), min_samples_leaf=int(p['min_samples_leaf'])), verbose=False, random_state=seed)


def _pipeline(params, seed, preprocessing, n_features):
    scalers = {"zscore": StandardScaler, "robust": RobustScaler, "minmax": MinMaxScaler, "maxabs": MaxAbsScaler}
    steps = []
    if preprocessing != "none":
        steps.append(("scaler", scalers[preprocessing]()))
    steps.append(("model", _make_estimator(params, seed, n_features)))
    return Pipeline(steps)


def _metrics(y_true, y_pred):
    return {
        "r2": round(float(r2_score(y_true, y_pred)), 6) if len(y_true) > 1 else None,
        "rmse": round(float(math.sqrt(mean_squared_error(y_true, y_pred))), 6),
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 6),
    }


def _native(candidate):
    out = {}
    for k, v in candidate.items():
        if k in INT_KEYS:
            out[k] = int(round(float(v)))
        elif isinstance(v, (bool, np.bool_)):
            out[k] = bool(v)
        elif isinstance(v, (int, float, np.integer, np.floating)):
            out[k] = float(v) if k not in INT_KEYS else int(round(float(v)))
        else:
            out[k] = v
    return out


def _build_dimensions(ranges, choices):
    dims = []
    for name, spec in ranges.items():
        if name not in DEFAULT_PARAMS:
            raise ValueError(f"未知调参范围参数：{name}")
        low, high = float(spec.get("min", 0)), float(spec.get("max", 0))
        step = float(spec.get("step", 1) or 1)
        dist = str(spec.get("distribution", "uniform"))
        if not (math.isfinite(low) and math.isfinite(high)) or low >= high or step <= 0:
            raise ValueError(f"参数 {name} 的范围不合法：min={low}, max={high}, step={step}")
        dims.append({"name": name, "kind": "int" if name in INT_KEYS else "real", "low": low, "high": high, "step": step, "log": dist == "log-uniform"})
    for name, values in choices.items():
        if name not in DEFAULT_PARAMS:
            raise ValueError(f"未知类别调参参数：{name}")
        if not isinstance(values, list) or not values:
            raise ValueError(f"参数 {name} 的候选值必须是非空列表")
        dims.append({"name": name, "kind": "cat", "choices": list(values)})
    return dims


def _sample_candidate(dims, base, rng):
    candidate = dict(base)
    for d in dims:
        if d["kind"] == "cat":
            candidate[d["name"]] = d["choices"][int(rng.integers(0, len(d["choices"])))]
        elif d["kind"] == "int":
            lo, hi = math.ceil(d["low"]), math.floor(d["high"])
            steps = max(1, int(round((hi - lo) / d["step"])) + 1) if d["step"] > 0 else 1
            candidate[d["name"]] = lo + int(rng.integers(0, steps)) * int(round(d["step"])) if steps > 1 else lo
            candidate[d["name"]] = min(hi, candidate[d["name"]])
        elif d["log"]:
            candidate[d["name"]] = float(math.exp(rng.uniform(math.log(d["low"]), math.log(d["high"]))))
        else:
            candidate[d["name"]] = float(rng.uniform(d["low"], d["high"]))
    return _native(candidate)


def _tune(X, y, base_params, search_method, dims, inner_folds, max_trials, seed, preprocessing):
    if search_method == "fixed":
        return _native(base_params), [], None
    if not dims:
        raise ValueError("请至少配置一个参数范围（parameter_ranges）或类别候选（parameter_choices）。")
    n_splits = max(2, min(inner_folds, len(y)))
    splitter = KFold(n_splits=n_splits, shuffle=True, random_state=seed)
    splits = list(splitter.split(X))
    trials = []
    best = {"params": _native(base_params), "mse": float("inf")}

    def evaluate(candidate):
        candidate = _native(candidate)
        scores = []
        for tr, va in splits:
            model = _pipeline(candidate, seed, preprocessing, X.shape[1])
            model.fit(X.iloc[tr], y.iloc[tr])
            pred = np.asarray(model.predict(X.iloc[va])).reshape(-1)
            scores.append(float(mean_squared_error(y.iloc[va], pred)))
        mse = float(np.mean(scores))
        trials.append({"parameters": candidate.copy(), "mean_validation_mse": round(mse, 8), "inner_folds": n_splits})
        if mse < best["mse"]:
            best.update({"params": candidate.copy(), "mse": mse})
        return mse

    def candidates_grid():
        axes = []
        count = 1
        for d in dims:
            if d["kind"] == "cat":
                axis = list(d["choices"])
            else:
                values = []
                if d["kind"] == "int":
                    cur = math.ceil(d["low"])
                    while cur <= math.floor(d["high"]) + 1e-9:
                        values.append(int(round(cur)))
                        cur += max(1, int(round(d["step"])))
                    axis = list(dict.fromkeys(values))
                else:
                    axis = []
                    cur = d["low"]
                    while cur <= d["high"] + 1e-9:
                        axis.append(float(cur))
                        cur += d["step"]
                    axis = axis or [float(d["low"]), float(d["high"])]
            count *= len(axis)
            axes.append(axis)
        def rec(i, acc):
            if i == len(axes):
                c = dict(base_params); c.update(acc); return [_native(c)]
            out = []
            for v in axes[i]:
                out.extend(rec(i + 1, {**acc, dims[i]["name"]: v}))
            return out
        return rec(0, {})

    if search_method == "grid":
        grid = candidates_grid()
        if len(grid) > max_trials:
            # 组合数超过最大试验次数时，等间隔抽样覆盖整个网格，避免无效报错
            pick = np.unique(np.linspace(0, len(grid) - 1, max_trials).round().astype(int))
            grid = [grid[int(i)] for i in pick]
        for cand in grid:
            evaluate(cand)
        return best["params"], trials, best["mse"]
    if search_method == "random":
        rng = np.random.default_rng(seed)
        for _ in range(max_trials):
            evaluate(_sample_candidate(dims, base_params, rng))
        return best["params"], trials, best["mse"]
    if search_method == "bayesian":
        from skopt import gp_minimize
        from skopt.space import Integer, Real, Categorical

        space = []
        for d in dims:
            if d["kind"] == "cat":
                space.append(Categorical(d["choices"], name=d["name"]))
            elif d["kind"] == "int":
                space.append(Integer(math.ceil(d["low"]), math.floor(d["high"]), name=d["name"]))
            else:
                space.append(Real(d["low"], d["high"], prior="log-uniform" if d["log"] else "uniform", name=d["name"]))

        def objective(values):
            cand = dict(base_params)
            for d, v in zip(dims, values):
                cand[d["name"]] = v
            return evaluate(cand)

        result = gp_minimize(objective, space, n_calls=max_trials, n_initial_points=min(8, max_trials), random_state=seed)
        return best["params"], trials, best["mse"]
    if search_method == "optuna":
        import optuna
        optuna.logging.set_verbosity(optuna.logging.WARNING)

        def obj(trial):
            cand = dict(base_params)
            for d in dims:
                if d["kind"] == "cat":
                    cand[d["name"]] = trial.suggest_categorical(d["name"], d["choices"])
                elif d["kind"] == "int":
                    lo, hi = math.ceil(d["low"]), math.floor(d["high"])
                    step = max(1, int(round(d["step"])))
                    cand[d["name"]] = trial.suggest_int(d["name"], lo, hi, step=step)
                elif d["log"]:
                    cand[d["name"]] = trial.suggest_float(d["name"], d["low"], d["high"], log=True)
                else:
                    cand[d["name"]] = trial.suggest_float(d["name"], d["low"], d["high"])
            return evaluate(cand)

        study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=seed))
        study.optimize(obj, n_trials=max_trials)
        return best["params"], trials, best["mse"]
    raise ValueError("search_method 仅支持 fixed / grid / random / bayesian / optuna。")


def _spatial_groups(gdf, train_index, block_size):
    geom = gdf.geometry
    if geom.crs is not None and geom.crs.is_geographic:
        centroid = geom.to_crs(geom.estimate_utm_crs()).centroid
    else:
        centroid = geom.centroid
    xs = centroid.x.loc[train_index].astype(float)
    ys = centroid.y.loc[train_index].astype(float)
    bx = np.floor((xs - xs.min()) / block_size).astype(int).astype(str)
    by = np.floor((ys - ys.min()) / block_size).astype(int).astype(str)
    return (bx + "_" + by).rename("spatial_block")


# ----------------------------------- adapter -----------------------------------
layer_name = str(PARAMS.get("layer") or "").strip()
if not layer_name:
    raise ValueError("请先在左侧参数栏选择分析图层。")
gdf = studio.get_layer(layer_name).copy().reset_index(drop=True)
attrs = pd.DataFrame(gdf.drop(columns=gdf.geometry.name).copy())
target = str(PARAMS.get("target_field") or "").strip()
if not target or target not in attrs.columns:
    raise ValueError("请选择目标因变量 Y。")
features = [str(x).strip() for x in (PARAMS.get("feature_fields") or []) if str(x).strip() and str(x).strip() in attrs.columns and str(x).strip() != target]
if len(features) < 1:
    raise ValueError("请至少选择一个有效特征自变量 X。")

seed = int(PARAMS.get("random_seed", 42))
test_size = float(PARAMS.get("test_size", 0.2))
cv_folds = max(2, min(int(PARAMS.get("cv_folds", 10)), 20))
tuning_folds = max(2, min(int(PARAMS.get("tuning_cv_folds", 10)), 20))
max_trials = max(1, min(int(PARAMS.get("max_trials", 20)), 500))
search_method = str(PARAMS.get("search_method", "fixed")).strip().lower()
if search_method not in {"fixed", "grid", "random", "bayesian", "optuna"}:
    raise ValueError("search_method 仅支持 fixed / grid / random / bayesian / optuna。")
prep_mode = str(PARAMS.get("preprocessing_mode", "standardize"))
preprocessing = "none" if prep_mode == "none" else str(PARAMS.get("scaling_method", "zscore"))
if preprocessing not in {"none", "zscore", "robust", "minmax", "maxabs"}:
    raise ValueError("不支持的预处理 / 缩放方法。")

base_params = dict(DEFAULT_PARAMS)
for key in DEFAULT_PARAMS:
    if key in PARAMS and PARAMS[key] not in (None, ""):
        base_params[key] = PARAMS[key]
if "fit_intercept" in base_params:
    base_params["fit_intercept"] = _as_bool(base_params["fit_intercept"])

names = [target, *features]
clean = attrs[names].replace([np.inf, -np.inf], np.nan).dropna()
if len(clean) < max(12, len(features) + 3):
    raise ValueError("有效完整样本不足，至少需要 12 条完整记录。")
for name in names:
    if not pd.api.types.is_numeric_dtype(clean[name]):
        raise ValueError(f"字段 {name} 不是数值字段，无法用于回归建模。")

X_all = clean[features].astype(float)
y_all = clean[target].astype(float)
indices = clean.index.to_numpy()
X_train, X_test, y_train, y_test, idx_train, idx_test = train_test_split(
    X_all, y_all, indices, test_size=test_size, random_state=seed
)

ranges = _parse_json("parameter_ranges", DEFAULT_RANGES)
choices = _parse_json("parameter_choices", DEFAULT_CHOICES)
dims = _build_dimensions(ranges, choices) if search_method != "fixed" else []

best_params, trials, best_mse = _tune(X_train, y_train, base_params, search_method, dims, tuning_folds, max_trials, seed, preprocessing)

final_model = _pipeline(best_params, seed, preprocessing, X_train.shape[1]).fit(X_train, y_train)
train_pred = np.asarray(final_model.predict(X_train)).reshape(-1)
test_pred = np.asarray(final_model.predict(X_test)).reshape(-1)
train_metrics, test_metrics = _metrics(y_train, train_pred), _metrics(y_test, test_pred)

# 外层 K 折交叉验证（默认 10 折）评估泛化能力，独立测试集全程隔离
def _outer_model(tr, fold_no):
    # 每个外折仅在该折的训练部分寻优，验证样本不参与参数选择。
    fold_params, _, _ = _tune(X_train.iloc[tr], y_train.iloc[tr], base_params, search_method, dims, tuning_folds, max_trials, seed + fold_no, preprocessing)
    return _pipeline(fold_params, seed, preprocessing, X_train.shape[1]).fit(X_train.iloc[tr], y_train.iloc[tr])


outer_splits = list(KFold(n_splits=max(2, min(cv_folds, len(y_train))), shuffle=True, random_state=seed).split(X_train))
cv_scores = []
cv_obs, cv_pred, cv_indices = [], [], []
for fold_no, (tr, va) in enumerate(outer_splits, 1):
    model = _outer_model(tr, fold_no)
    p_tr = np.asarray(model.predict(X_train.iloc[tr])).reshape(-1)
    p_va = np.asarray(model.predict(X_train.iloc[va])).reshape(-1)
    mt, mv = _metrics(y_train.iloc[tr], p_tr), _metrics(y_train.iloc[va], p_va)
    y_va = y_train.iloc[va].to_numpy(dtype=float)
    cv_scores.append({"fold": fold_no, "validation_r2": mv["r2"], "validation_rmse": mv["rmse"], "validation_mae": mv["mae"], "train_r2": mt["r2"]})
    cv_obs.extend(y_va.tolist()); cv_pred.extend(p_va.tolist()); cv_indices.extend(idx_train[va].tolist())
cv_obs = np.asarray(cv_obs); cv_pred = np.asarray(cv_pred)
cv_mean_r2 = round(float(np.mean([s["validation_r2"] for s in cv_scores if s["validation_r2"] is not None])), 6) if any(s["validation_r2"] is not None for s in cv_scores) else None
cv_mean_rmse = round(float(np.mean([s["validation_rmse"] for s in cv_scores])), 6)
cv_mean_mae = round(float(np.mean([s["validation_mae"] for s in cv_scores])), 6)

# 空间分块交叉验证（可选）
spatial_scores = None
if bool(PARAMS.get("spatial_cv_enabled", False)) and not bool(getattr(gdf, "attrs", {}).get("table_only", False)):
    spatial_folds = max(2, min(int(PARAMS.get("spatial_cv_folds", 10)), 20))
    block_size = float(PARAMS.get("spatial_block_size", 5000))
    if block_size <= 0:
        raise ValueError("空间分块大小必须大于 0。")
    groups_all = _spatial_groups(gdf, idx_train, block_size)
    n_blocks = groups_all.nunique()
    if n_blocks < 2:
        raise ValueError("空间分块数量不足 2 个，请减小 spatial_block_size。")
    gkf = GroupKFold(n_splits=min(spatial_folds, n_blocks))
    spatial_scores = []
    for fold_no, (tr, va) in enumerate(gkf.split(X_train, y_train, groups_all), 1):
        model = _outer_model(tr, fold_no)
        p_va = np.asarray(model.predict(X_train.iloc[va])).reshape(-1)
        mv = _metrics(y_train.iloc[va], p_va)
        spatial_scores.append({"fold": fold_no, "validation_r2": mv["r2"], "validation_rmse": mv["rmse"], "validation_mae": mv["mae"]})

# ----------------------------- unified figures -----------------------------
figures = []
figures.append({"title": "训练集预测散点", "dataUrl": _fig_pred_scatter(y_train.to_numpy(dtype=float), train_pred, "训练集预测 vs 实测", train_metrics["r2"])})
figures.append({"title": "测试集预测散点", "dataUrl": _fig_pred_scatter(y_test.to_numpy(dtype=float), test_pred, "测试集预测 vs 实测", test_metrics["r2"])})
figures.append({"title": f"{len(cv_scores)} 折交叉验证预测散点", "dataUrl": _fig_pred_scatter(cv_obs, cv_pred, f"{len(cv_scores)} 折交叉验证预测 vs 实测", cv_mean_r2)})
figures.append({"title": "残差诊断（预测值 vs 残差 / 残差分布）", "dataUrl": _fig_residual(test_pred, y_test.to_numpy(dtype=float) - test_pred)})
figures.append({"title": f"{len(cv_scores)} 折交叉验证逐折 R²", "dataUrl": _fig_cv_folds(cv_scores)})
if trials:
    figures.append({"title": "超参数搜索优化历史", "dataUrl": _fig_tuning_history(trials)})
    if len(trials) >= 3 and len(dims) >= 1:
        figures.append({"title": "超参数重要性", "dataUrl": _fig_param_importance(trials)})
try:
    est = final_model.named_steps["model"]
    if hasattr(est, "feature_importances_"):
        for index, row in enumerate(np.atleast_2d(est.feature_importances_)):
            label = ["位置参数特征重要性", "尺度参数特征重要性"][index] if index<2 else f"参数 {index+1} 特征重要性"
            figures.append({"title":label,"dataUrl": _fig_feature_importance(features,row,title=label)})
    elif hasattr(est, "coef_"):
        coef = np.asarray(est.coef_).reshape(len(features), -1)
        figures.append({"title": "特征系数（标准化重要性）", "dataUrl": _fig_feature_importance(features, coef[:, 0], title="特征系数绝对值")})
except Exception:
    pass

# ----------------------------- metrics / map / table -----------------------------
def _metric(label, value, tone="info"):
    if isinstance(value, (int, float, np.integer, np.floating)) and not isinstance(value, bool):
        shown = round(float(value), 4)
    else:
        shown = value if value is not None else "—"
    return {"label": label, "value": shown, "tone": tone}

score_metrics = [
    _metric("测试集 R²", test_metrics["r2"], "good" if (test_metrics["r2"] or 0) >= 0.6 else "warn"),
    _metric("训练集 R²", train_metrics["r2"], "accent"),
    _metric(f"{len(cv_scores)} 折交叉验证 R²", cv_mean_r2, "good" if (cv_mean_r2 or 0) >= 0.6 else "warn"),
    _metric("测试集 RMSE", test_metrics["rmse"]),
    _metric(f"{len(cv_scores)} 折交叉验证 RMSE", cv_mean_rmse),
    _metric("测试集 MAE", test_metrics["mae"]),
    _metric("训练 / 测试样本", f"{len(y_train)} / {len(y_test)}"),
]
if spatial_scores:
    sr2 = round(float(np.mean([s["validation_r2"] for s in spatial_scores if s["validation_r2"] is not None])), 6) if any(s["validation_r2"] is not None for s in spatial_scores) else None
    score_metrics.append(_metric(f"空间分块 CV R² ({len(spatial_scores)} 折)", sr2, "accent"))
if trials:
    score_metrics.append(_metric(f"最佳调参目标 MSE（{search_method}）", round(float(best_mse), 6) if best_mse is not None else None, "info"))

pred_col = f"{RESULT_PREFIX}_Pred"
res_col = f"{RESULT_PREFIX}_Resid"
cv_col = f"{RESULT_PREFIX}_CV_Pred"
train_pred_map = dict(zip(idx_train.tolist(), train_pred.tolist()))
test_pred_map = dict(zip(idx_test.tolist(), test_pred.tolist()))
cv_pred_map = dict(zip([int(i) for i in cv_indices], cv_pred.tolist()))
out_gdf = gdf.copy()
pred_values, resid_values, cv_values = [], [], []
for idx in out_gdf.index:
    observed = float(attrs.loc[idx, target]) if idx in attrs.index and pd.notna(attrs.loc[idx, target]) else np.nan
    if idx in test_pred_map:
        p = float(test_pred_map[idx]); pred_values.append(round(p, 4)); resid_values.append(round(observed - p, 4) if np.isfinite(observed) else np.nan)
    elif idx in cv_pred_map:
        p = float(cv_pred_map[idx]); pred_values.append(round(p, 4)); resid_values.append(round(observed - p, 4) if np.isfinite(observed) else np.nan)
    else:
        pred_values.append(np.nan); resid_values.append(np.nan)
    cv_values.append(round(float(cv_pred_map[idx]), 4) if idx in cv_pred_map else np.nan)
out_gdf[pred_col] = pred_values
out_gdf[res_col] = resid_values
out_gdf[cv_col] = cv_values
out_layer = str(PARAMS.get("output_name") or f"{layer_name}_{RESULT_PREFIX}")
table_only = bool(gdf.attrs.get("table_only"))
if table_only:
    studio.add_table_layer(pd.DataFrame(out_gdf.drop(columns=out_gdf.geometry.name)), name=out_layer)
else:
    studio.add_layer(out_gdf, name=out_layer, color_by=pred_col, cmap="Viridis", opacity=0.78)

table_rows = [{
    "行号": str(int(idx)),
    "实测值": round(float(obs), 4),
    "预测值": round(float(pred), 4),
    "残差": round(float(obs - pred), 4),
} for idx, obs, pred in zip(idx_test, y_test.to_numpy(dtype=float), test_pred)]

subtitle = (
    f"{ESTIMATOR_NAME} | 样本 n={len(clean)} | "
    f"{len(cv_scores)} 折交叉验证 | 调参={search_method} | 特征 p={len(features)}"
)
if trials and best_mse is not None:
    subtitle += f" | 最佳验证 MSE={best_mse:.4f}"

from model_plots import add_diagnostics
plot_notes = add_diagnostics(PARAMS, figures, score_metrics, final_model.predict, X_train, X_test, y_train, y_test, train_pred, test_pred)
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
print(f"[{MODEL_TITLE}] 测试集 R²={test_metrics['r2']} | {len(cv_scores)}折CV R²={cv_mean_r2} | RMSE={test_metrics['rmse']} | 图 {len(figures)} 张 | 输出图层={out_layer}")
