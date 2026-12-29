# -*- coding: utf-8 -*-
# ============================================================================
# 来源：E:\机器学习\Optuna优化回归全套\Optuna优化回归全套\多模型对比1.ipynb
# 封装基准：gis_studio 已移植建模流程 + 统一图表样式库
# 修复：先划分训练/测试集，再在训练集内拟合缩放器（原 Notebook 先缩放后划分存在泄漏）；
#       补齐 10 折交叉验证评估；补齐 R² 指标；9 个对比模型结果与图表统一风格。
# ============================================================================
import base64
import math
import warnings
from io import BytesIO

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

from sklearn.model_selection import GroupKFold, KFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler, RobustScaler, MinMaxScaler, MaxAbsScaler
from sklearn.metrics import r2_score, mean_squared_error, mean_absolute_error

from sklearn.linear_model import LinearRegression, Lasso
from sklearn.tree import DecisionTreeRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.svm import SVR
from sklearn.neighbors import KNeighborsRegressor
from xgboost import XGBRegressor
from lightgbm import LGBMRegressor
from catboost import CatBoostRegressor

warnings.filterwarnings("ignore")
MODEL_ID = "model_comparison"
MODEL_TITLE = "多模型对比（Optuna 回归全套）"
RESULT_PREFIX = "CMP"

STYLE = {"primary": "#365f89", "secondary": "#387e78", "warn": "#d97706", "grid": "#e3e7ee", "text": "#1f2937", "muted": "#64748b", "bg": "#ffffff"}
_FONT_CANDIDATES = ["Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "PingFang SC", "DejaVu Sans"]
_AVAILABLE_FONTS = {f.name for f in font_manager.fontManager.ttflist}
plt.rcParams["font.sans-serif"] = [f for f in _FONT_CANDIDATES if f in _AVAILABLE_FONTS] or ["DejaVu Sans"]
plt.rcParams["font.family"] = "sans-serif"
plt.rcParams["axes.unicode_minus"] = False


def _style_axes(ax, grid_axis="both"):
    ax.set_facecolor(STYLE["bg"])
    ax.grid(True, axis=grid_axis, color=STYLE["grid"], linewidth=0.85, alpha=0.9)
    ax.set_axisbelow(True)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    for spine in ("left", "bottom"):
        ax.spines[spine].set_color("#cbd5e1")
    ax.tick_params(colors=STYLE["muted"], labelsize=8.5)
    ax.xaxis.label.set_color(STYLE["text"])
    ax.yaxis.label.set_color(STYLE["text"])
    ax.title.set_color(STYLE["text"])


def _fig_to_data_url(fig):
    buf = BytesIO()
    fig.savefig(buf, format="svg", dpi=150, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _metrics(y_true, y_pred):
    return {
        "r2": round(float(r2_score(y_true, y_pred)), 6) if len(y_true) > 1 else None,
        "rmse": round(float(math.sqrt(mean_squared_error(y_true, y_pred))), 6),
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 6),
    }


def _make_models(seed):
    return {
        "线性回归 LR": lambda: LinearRegression(fit_intercept=True),
        "CatBoost": lambda: CatBoostRegressor(iterations=170, learning_rate=0.26138073282563523, depth=3, l2_leaf_reg=6.005023409891552, random_strength=0.14722127070271807, verbose=False, random_seed=seed, thread_count=1, allow_writing_files=False),
        "Lasso": lambda: Lasso(alpha=0.5351, max_iter=5000),
        "决策树 DT": lambda: DecisionTreeRegressor(max_depth=40, min_samples_split=8, min_samples_leaf=4, random_state=seed),
        "随机森林 RF": lambda: RandomForestRegressor(n_estimators=113, max_depth=39, min_samples_split=3, random_state=seed, n_jobs=1),
        "SVR": lambda: SVR(C=99.70428282254032, gamma=97.84305644684977, kernel="linear"),
        "KNN": lambda: KNeighborsRegressor(n_neighbors=1, weights="distance", p=1),
        "XGBoost": lambda: XGBRegressor(n_estimators=180, max_depth=15, learning_rate=0.24942642463998121, min_child_weight=10, gamma=0.13135584020974034, random_state=seed, n_jobs=2, verbosity=0),
        "LightGBM": lambda: LGBMRegressor(n_estimators=151, learning_rate=0.223179805468922, max_depth=18, num_leaves=62, min_child_samples=6, subsample=0.6502361242414927, colsample_bytree=0.8849146837619245, reg_alpha=0.5586137363493351, reg_lambda=5.409252862133682, random_state=seed, verbose=-1, n_jobs=2),
    }


def _pipeline(make_estimator, scaling):
    scalers = {"zscore": StandardScaler, "robust": RobustScaler, "minmax": MinMaxScaler, "maxabs": MaxAbsScaler}
    steps = []
    if scaling != "none":
        steps.append(("scaler", scalers[scaling]()))
    steps.append(("model", make_estimator()))
    return Pipeline(steps)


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
prep_mode = str(PARAMS.get("preprocessing_mode", "standardize"))
scaling = "none" if prep_mode == "none" else str(PARAMS.get("scaling_method", "zscore"))
if scaling not in {"none", "zscore", "robust", "minmax", "maxabs"}:
    raise ValueError("不支持的预处理 / 缩放方法。")

clean = attrs[[target, *features]].replace([np.inf, -np.inf], np.nan).dropna()
if len(clean) < max(12, len(features) + 3):
    raise ValueError("有效完整样本不足，至少需要 12 条完整记录。")
for name in [target, *features]:
    if not pd.api.types.is_numeric_dtype(clean[name]):
        raise ValueError(f"字段 {name} 不是数值字段，无法用于回归建模。")

X_all = clean[features].astype(float)
y_all = clean[target].astype(float)
indices = clean.index.to_numpy()
X_train, X_test, y_train, y_test, idx_train, idx_test = train_test_split(X_all, y_all, indices, test_size=test_size, random_state=seed)

n_splits = min(cv_folds, len(y_train))
outer_splits = list(KFold(n_splits=n_splits, shuffle=True, random_state=seed).split(X_train))

# 空间分块交叉验证（保留指定分块大小）
spatial_enabled = bool(PARAMS.get("spatial_cv_enabled", True)) and not bool(getattr(gdf, "attrs", {}).get("table_only", False))
spatial_folds = max(2, min(int(PARAMS.get("spatial_cv_folds", 10)), 20))
spatial_block_size = float(PARAMS.get("spatial_block_size", 5000))
if spatial_block_size <= 0:
    raise ValueError("空间分块大小必须大于 0。")
spatial_splits = []
n_spatial_blocks = 0
if spatial_enabled:
    effective_block = spatial_block_size
    groups_all = _spatial_groups(gdf, idx_train, effective_block)
    n_spatial_blocks = int(groups_all.nunique())
    if n_spatial_blocks < 2:
        raise ValueError("空间分块数量不足 2 个，请减小 spatial_block_size。")
    gkf = GroupKFold(n_splits=min(spatial_folds, n_spatial_blocks))
    spatial_splits = list(gkf.split(X_train, y_train, groups_all))

rows = []
fit_models = {}
for name in _make_models(seed):
    factory = _make_models(seed)[name]
    model = _pipeline(factory, scaling).fit(X_train, y_train)
    train_pred = np.asarray(model.predict(X_train)).reshape(-1)
    test_pred = np.asarray(model.predict(X_test)).reshape(-1)
    tr_m, te_m = _metrics(y_train, train_pred), _metrics(y_test, test_pred)
    out_of_fold = np.empty(len(y_train), dtype=float)
    fold_r2, fold_rmse = [], []
    for tr, va in outer_splits:
        fold_model = _pipeline(_make_models(seed)[name], scaling).fit(X_train.iloc[tr], y_train.iloc[tr])
        p_va = np.asarray(fold_model.predict(X_train.iloc[va])).reshape(-1)
        out_of_fold[va] = p_va
        fm = _metrics(y_train.iloc[va], p_va)
        if fm["r2"] is not None:
            fold_r2.append(fm["r2"])
        fold_rmse.append(fm["rmse"])
    cv_r2 = round(float(np.mean(fold_r2)), 6) if fold_r2 else None
    cv_rmse = round(float(np.mean(fold_rmse)), 6)
    sp_r2, sp_rmse = [], []
    for tr, va in spatial_splits:
        sp_model = _pipeline(_make_models(seed)[name], scaling).fit(X_train.iloc[tr], y_train.iloc[tr])
        p_va = np.asarray(sp_model.predict(X_train.iloc[va])).reshape(-1)
        out_of_fold[va] = p_va
        sm = _metrics(y_train.iloc[va], p_va)
        if sm["r2"] is not None:
            sp_r2.append(sm["r2"])
        sp_rmse.append(sm["rmse"])
    spatial_r2 = round(float(np.mean(sp_r2)), 6) if sp_r2 else None
    spatial_rmse = round(float(np.mean(sp_rmse)), 6) if sp_rmse else None
    rows.append({"model": name, "train_r2": tr_m["r2"], "train_rmse": tr_m["rmse"], "test_r2": te_m["r2"], "test_rmse": te_m["rmse"], "test_mae": te_m["mae"], "cv_r2": cv_r2, "cv_rmse": cv_rmse, "spatial_r2": spatial_r2, "spatial_rmse": spatial_rmse, "test_pred": test_pred, "train_pred": train_pred, "fold_r2": fold_r2})
    fit_models[name] = (model, out_of_fold)

# Only training-fold validation scores are eligible for model selection.
selection_key = "spatial_rmse" if spatial_splits else "cv_rmse"
selection_name = "空间 CV RMSE" if spatial_splits else "随机 CV RMSE"
rows_sorted = sorted(rows, key=lambda r: r[selection_key] if r[selection_key] is not None else float("inf"))
best = rows_sorted[0]

# 1) 3x3 预测散点矩阵（与 Notebook 相同 9 模型布局，统一样式）
fig, axes = plt.subplots(3, 3, figsize=(13.2, 12.4))
fig.subplots_adjust(hspace=0.42, wspace=0.3)
y_test_arr = y_test.to_numpy(dtype=float)
lo = float(min(y_test_arr.min(), min(r["test_pred"].min() for r in rows)))
hi = float(max(y_test_arr.max(), max(r["test_pred"].max() for r in rows)))
pad = (hi - lo) * 0.05 or 1.0
for ax, r in zip(axes.ravel(), rows):
    _style_axes(ax)
    ax.scatter(y_test_arr, r["test_pred"], s=18, alpha=0.75, color=STYLE["primary"], edgecolors="white", linewidths=0.4)
    ax.plot([lo - pad, hi + pad], [lo - pad, hi + pad], "--", color=STYLE["secondary"], linewidth=1.4)
    ax.set_xlim(lo - pad, hi + pad)
    ax.set_ylim(lo - pad, hi + pad)
    ax.set_title(f"{r['model']}  R²={r['test_r2']:.3f}" if r["test_r2"] is not None else r["model"], fontsize=10.5, fontweight="bold")
    ax.set_xlabel("实测值", fontsize=9)
    ax.set_ylabel("预测值", fontsize=9)
fig.suptitle("9 个回归模型测试集预测 vs 实测（统一集合，含 R²）", fontsize=14, fontweight="bold", y=0.995)
figures = [{"title": "9 模型测试集预测散点矩阵", "dataUrl": _fig_to_data_url(fig)}]

# 2) 测试集指标对比（R² / RMSE），按测试集 R² 降序
ordered = list(reversed(rows_sorted))
names = [r["model"] for r in ordered]
test_r2_vals = [r["test_r2"] if r["test_r2"] is not None else 0.0 for r in ordered]
cv_r2_vals = [r["cv_r2"] if r["cv_r2"] is not None else 0.0 for r in ordered]
spatial_r2_vals = [r["spatial_r2"] if r["spatial_r2"] is not None else 0.0 for r in ordered]
test_rmse_vals = [r["test_rmse"] for r in ordered]
fig, axes = plt.subplots(1, 2, figsize=(13.6, 5.6))
ax = axes[0]
_style_axes(ax, grid_axis="x")
ypos = np.arange(len(names))
bar_h = 0.26
ax.barh(ypos - bar_h, test_r2_vals, height=bar_h, color=STYLE["primary"], label="测试集 R²")
ax.barh(ypos, cv_r2_vals, height=bar_h, color=STYLE["secondary"], alpha=0.9, label=f"{n_splits} 折随机交叉验证 R²")
if spatial_splits:
    ax.barh(ypos + bar_h, spatial_r2_vals, height=bar_h, color=STYLE["warn"], alpha=0.9, label=f"{len(spatial_splits)} 折空间分块交叉验证 R²")
ax.set_yticks(ypos)
ax.set_yticklabels(names)
ax.set_xlabel("R²")
ax.set_title("模型泛化能力对比：测试集 / 随机 CV / 空间 CV", fontsize=11.5, fontweight="bold")
ax.legend(frameon=False, fontsize=8.5, loc="lower right")
ax = axes[1]
_style_axes(ax, grid_axis="x")
ax.barh(ypos, test_rmse_vals, height=0.52, color=STYLE["warn"], alpha=0.86)
ax.set_yticks(ypos)
ax.set_yticklabels(names)
ax.set_xlabel("RMSE（越低越好）")
ax.set_title("测试集 RMSE 对比", fontsize=11.5, fontweight="bold")
fig.tight_layout()
figures.append({"title": "多模型指标对比条形图", "dataUrl": _fig_to_data_url(fig)})

# 3) 10 折 CV 逐折 R² 稳定性
fig, ax = plt.subplots(figsize=(10.6, 5.2))
_style_axes(ax)
for i, r in enumerate(ordered):
    if not r["fold_r2"]:
        continue
    xs = list(range(1, len(r["fold_r2"]) + 1))
    ax.plot(xs, r["fold_r2"], marker="o", markersize=3.2, linewidth=1.2, alpha=0.85, label=r["model"])
ax.axhline(0, color="#94a3b8", linewidth=1, linestyle=":")
ax.set_xticks(list(range(1, n_splits + 1)))
ax.set_xlabel("交叉验证折")
ax.set_ylabel("验证集 R²")
ax.set_title(f"9 模型 {n_splits} 折交叉验证逐折 R² 稳定性", fontsize=12, fontweight="bold")
ax.legend(frameon=False, fontsize=8.2, ncol=2, loc="lower left")
fig.tight_layout()
figures.append({"title": f"{n_splits} 折交叉验证稳定性", "dataUrl": _fig_to_data_url(fig)})

# 4) 最佳模型残差诊断
fig, axes = plt.subplots(1, 2, figsize=(10.8, 4.3))
best_resid = y_test_arr - best["test_pred"]
_style_axes(axes[0])
axes[0].scatter(best["test_pred"], best_resid, s=24, alpha=0.72, color=STYLE["primary"], edgecolors="white", linewidths=0.5)
axes[0].axhline(0, color=STYLE["warn"], linestyle="--", linewidth=1.4)
axes[0].set_title(f"最佳模型 {best['model']}：预测值 vs 残差", fontsize=11, fontweight="bold")
axes[0].set_xlabel("预测值"); axes[0].set_ylabel("残差")
_style_axes(axes[1])
axes[1].hist(best_resid, bins=22, color=STYLE["secondary"], alpha=0.75, edgecolor="white")
axes[1].axvline(0, color=STYLE["warn"], linestyle="--", linewidth=1.4)
axes[1].set_title(f"最佳模型 {best['model']}：残差分布", fontsize=11, fontweight="bold")
axes[1].set_xlabel("残差"); axes[1].set_ylabel("频数")
fig.tight_layout()
figures.append({"title": "最佳模型残差诊断", "dataUrl": _fig_to_data_url(fig)})

# 输出图层：最佳模型测试集预测 / 残差 + 交叉验证预测（基于重训模型）
best_model, best_oof = fit_models[best["model"]]
pred_map = dict(zip(idx_test.tolist(), best["test_pred"].tolist()))
train_map = dict(zip(idx_train.tolist(), best_oof.tolist()))
out_gdf = gdf.copy()
pred_col, res_col, cv_col = f"{RESULT_PREFIX}_Best_Pred", f"{RESULT_PREFIX}_Best_Resid", f"{RESULT_PREFIX}_CV_Pred"
preds, resids, cvs = [], [], []
for idx in out_gdf.index:
    observed = float(attrs.loc[idx, target]) if idx in attrs.index and pd.notna(attrs.loc[idx, target]) else np.nan
    if idx in pred_map:
        p = float(pred_map[idx]); preds.append(round(p, 4)); resids.append(round(observed - p, 4) if np.isfinite(observed) else np.nan)
    else:
        p = float(train_map[idx]) if idx in train_map else np.nan
        preds.append(round(p, 4) if np.isfinite(p) else np.nan)
        resids.append(round(observed - p, 4) if np.isfinite(p) and np.isfinite(observed) else np.nan)
    cvs.append(round(float(train_map[idx]), 4) if idx in train_map else np.nan)
out_gdf[pred_col], out_gdf[res_col], out_gdf[cv_col] = preds, resids, cvs
out_layer = str(PARAMS.get("output_name") or f"{layer_name}_{RESULT_PREFIX}")
table_only = bool(gdf.attrs.get("table_only"))
if table_only:
    studio.add_table_layer(pd.DataFrame(out_gdf.drop(columns=out_gdf.geometry.name)), name=out_layer)
else:
    studio.add_layer(out_gdf, name=out_layer, color_by=pred_col, cmap="Viridis", opacity=0.78)

spatial_cols = [f"{len(spatial_splits)}折空间CV R²", f"{len(spatial_splits)}折空间CV RMSE"] if spatial_splits else []
table_rows = [{
    "模型": r["model"],
    "训练集 R²": r["train_r2"], "测试集 R²": r["test_r2"], f"{n_splits}折CV R²": r["cv_r2"],
    "测试集 RMSE": r["test_rmse"], "测试集 MAE": r["test_mae"], "CV RMSE": r["cv_rmse"],
    **({spatial_cols[0]: r["spatial_r2"], spatial_cols[1]: r["spatial_rmse"]} if spatial_splits else {}),
} for r in rows_sorted]

metrics = [
    {"label": "参评模型数", "value": len(rows), "tone": "info"},
    {"label": f"入选模型（最低{selection_name}）", "value": best["model"], "tone": "good"},
    {"label": "入选模型测试集 R²", "value": best["test_r2"], "tone": "good"},
    {"label": "入选模型测试集 RMSE", "value": best["test_rmse"], "tone": "info"},
    {"label": f"入选模型 {n_splits} 折随机 CV R²", "value": best["cv_r2"], "tone": "accent"},
    *([{"label": f"入选模型 {len(spatial_splits)} 折空间 CV R²（{n_spatial_blocks} 个空间块）", "value": best["spatial_r2"], "tone": "warn"}] if spatial_splits else []),
    {"label": "训练 / 测试样本", "value": f"{len(y_train)} / {len(y_test)}", "tone": "info"},
]
from model_plots import add_diagnostics
plot_notes = add_diagnostics(PARAMS, figures, metrics, best_model.predict, X_train, X_test, y_train, y_test, best["train_pred"], best["test_pred"])
plot_notes.insert(0, f"按训练集{selection_name}选择 {best['model']}，模型解释针对该模型。地图使用独立测试及训练折外预测。")
studio.emit_analytics({
    "warnings": plot_notes,
    "toolId": MODEL_ID,
    "toolName": MODEL_TITLE,
    "title": f"多模型对比 · {target}",
    "subtitle": f"9 个模型 · {selection_name} 最低 · {best['model']} · {n_splits} 折随机交叉验证 · 特征 p={len(features)}",
    "metrics": metrics,
    "figures": figures,
    "table": {"columns": ["模型", "训练集 R²", "测试集 R²", f"{n_splits}折CV R²", "测试集 RMSE", "测试集 MAE", "CV RMSE", *spatial_cols], "rows": table_rows},
    "mapLayer": None if table_only else out_layer,
    "mapFields": [] if table_only else [
        {"field": pred_col, "label": f"最佳模型（{best['model']}）预测值", "ramp": "Viridis", "mode": "2d"},
        {"field": res_col, "label": "最佳模型残差（实测 - 预测）", "ramp": "RdYlGn", "mode": "2d"},
        {"field": cv_col, "label": "训练集折外预测", "ramp": "Plasma", "mode": "3d"},
    ],
})
print(f"[{MODEL_TITLE}] 最佳 {best['model']} | 测试集 R²={best['test_r2']} | CV R²={best['cv_r2']} | 图 {len(figures)} 张 | 输出图层={out_layer}")