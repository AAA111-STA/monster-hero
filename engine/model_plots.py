"""Figures from a single fitted model. Fit, tuning and sampling never see test labels."""

import base64
import io
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


def add_diagnostics(
    params,
    figures,
    metrics,
    predict,
    train,
    test,
    y_train,
    y_test,
    train_pred,
    test_pred,
):
    notes = []
    seed = int(params.get("random_seed", 42))
    columns = list(train.columns)
    limit = min(512, max(2, int(params.get("explain_rows", 64))))
    sample = test.sample(n=min(limit, len(test)), random_state=seed).astype(float)
    background = train.sample(n=min(32, len(train)), random_state=seed).astype(float)

    def evaluate(x):
        frame = pd.DataFrame(x, columns=columns)
        return np.asarray(predict(frame), dtype=float).reshape(-1)

    def save(fig, label, first=False):
        for axis in fig.axes:
            for collection in axis.collections:
                collection.set_rasterized(False)
        stream = io.BytesIO()
        fig.savefig(
            stream, format="svg", bbox_inches="tight", facecolor="white", dpi=200
        )
        plt.close(fig)
        figure = {
            "title": label,
            "dataUrl": "data:image/svg+xml;base64,"
            + base64.b64encode(stream.getvalue()).decode("ascii"),
        }
        if first:
            figures.insert(0, figure)
        else:
            figures.append(figure)

    def scatter():
        fig, axes = plt.subplots(1, 2, figsize=(9, 4.5), layout="constrained")
        ys = [
            np.asarray(v, dtype=float).reshape(-1)
            for v in (y_train, y_test, train_pred, test_pred)
        ]
        low, high = min(map(np.min, ys)), max(map(np.max, ys))
        for ax, group, obs, pred, color in zip(
            axes, ["训练集", "测试集"], ys[:2], ys[2:], ["#245eaa", "#d85a2e"]
        ):
            delta = pred - obs
            tss = np.sum((obs - obs.mean()) ** 2)
            values = {
                "R²": 1 - (delta @ delta) / tss if tss else None,
                "RMSE": np.sqrt(np.mean(delta**2)),
                "MAE": np.mean(np.abs(delta)),
            }
            text = []
            for name, val in values.items():
                label = group + " " + name
                value = f"{val:.4g}" if val is not None else "—"
                if not any(m["label"] == label for m in metrics):
                    metrics.append(dict(label=label, value=value))
                text.append(name + " = " + value)
            ax.scatter(
                obs,
                pred,
                s=22,
                color=color,
                alpha=0.72,
                linewidths=0.35,
                edgecolors="white",
            )
            ax.plot([low, high], [low, high], ls="--", lw=1, color="#222222")
            ax.set_aspect("equal", adjustable="box")
            ax.set(title=f"{group}   n = {len(obs)}", xlabel="实测值", ylabel="预测值")
            ax.text(
                0.045,
                0.955,
                "\n".join(text),
                transform=ax.transAxes,
                ha="left",
                va="top",
                fontsize=10,
            )
        save(fig, "训练集与测试集 · 预测散点及指标", True)

    order = columns[:]

    def explain():
        import shap

        explainer = shap.Explainer(
            evaluate,
            shap.maskers.Independent(background),
            algorithm="permutation",
            seed=seed,
        )
        # Each complete forward and reverse permutation preserves local additivity.
        result = explainer(sample, max_evals=(2 * len(columns) + 1) * 5, silent=True)
        if not np.allclose(
            result.base_values + result.values.sum(axis=1),
            evaluate(sample),
            rtol=1e-5,
            atol=1e-7,
        ):
            raise ValueError("贡献值之和与本次预测不一致")
        means = np.abs(result.values).mean(axis=0)
        order[:] = [columns[i] for i in np.argsort(-means)]
        fig, ax = plt.subplots(figsize=(7, max(3, 0.32 * min(20, len(columns)) + 1.6)))
        idx = np.argsort(means)[-20:]
        ax.barh([columns[i] for i in idx], means[idx], color="#326eac")
        ax.set(xlabel="平均 |SHAP|", title=f"特征重要性 · 测试集 n = {len(sample)}")
        save(fig, "SHAP 特征重要性")
        i, j = pair()
        fig, ax = plt.subplots(figsize=(6.8, 4))
        scatter = ax.scatter(
            sample[i],
            result.values[:, columns.index(i)],
            c=sample[j] if j else "#2263a2",
            s=25,
            alpha=0.82,
            **({"cmap": "coolwarm"} if j else {}),
        )
        if j:
            fig.colorbar(scatter, ax=ax, label=j)
        ax.axhline(0, color="black", lw=0.7, linestyle="--")
        ax.set(xlabel=i, ylabel="SHAP (" + i + ")")
        save(fig, "SHAP 依赖 · " + i + ("（按 " + j + " 着色）" if j else ""))
        fig, ax = plt.subplots(
            figsize=(7.4, max(3.3, 0.4 * min(len(columns), 15) + 1.7))
        )
        shap.plots.beeswarm(
            result,
            ax=ax,
            max_display=15,
            plot_size=None,
            show=False,
            color_bar_label="特征值",
        )
        ax.set_xlabel("SHAP 值（对预测的贡献）")
        save(fig, "SHAP 蜂巢图")

    def pair():
        second = params.get("explain_partner")
        first = params.get("explain_feature") or next(
            (c for c in order if c != second), order[0]
        )
        return first, next((c for c in ([second] + order) if c and c != first), None)

    def grid(name, count):
        v = sample[name].to_numpy()
        if len(np.unique(v)) <= count:
            return np.unique(v)
        return np.unique(np.quantile(v, np.linspace(0.05, 0.95, count)))

    def effect(changes):
        # Batch interventions so expensive estimators need only a handful of predict calls.
        result = []
        for offset in range(0, len(changes), 32):
            batch = pd.concat(
                [sample.assign(**v) for v in changes[offset : offset + 32]],
                ignore_index=True,
            )
            result.extend(evaluate(batch).reshape(-1, len(sample)).mean(axis=1))
        return np.asarray(result)

    def dependence():
        i, j = pair()
        fig, ax = plt.subplots(figsize=(6.5, 4))
        x = grid(i, 28)
        ax.plot(
            x, effect([{i: v} for v in x]), color="#2270ac", lw=1.8, marker="o", ms=4
        )
        ax.plot(
            sample[i],
            np.zeros(len(sample)),
            "|",
            transform=ax.get_xaxis_transform(),
            color="#191919",
            ms=9,
        )
        ax.set(
            xlabel=i, ylabel="平均预测值", title=f"偏依赖 · 测试集 n = {len(sample)}"
        )
        save(fig, "偏依赖图 · " + i)

    def interaction():
        i, j = pair()
        if not j:
            notes.append("双变量交互图至少需要两个自变量。")
            return
        x, y = grid(i, 14), grid(j, 14)
        if min(len(x), len(y)) < 2:
            notes.append("测试样本中所选变量为常数，无法计算双变量交互。")
            return
        joint = effect([{i: a, j: b} for b in y for a in x]).reshape(len(y), len(x))
        main_i = effect([{i: a} for a in x])
        main_j = effect([{j: b} for b in y])
        difference = joint - main_i[None, :] - main_j[:, None] + evaluate(sample).mean()
        for name, z, kwargs in [
            ("双变量偏依赖", joint, dict(cmap="viridis")),
            (
                "交互效应",
                difference,
                dict(
                    cmap="RdBu_r",
                    vmin=-np.abs(difference).max(),
                    vmax=np.abs(difference).max(),
                ),
            ),
        ]:
            fig, ax = plt.subplots(figsize=(6.5, 4.3))
            mesh = ax.pcolormesh(x, y, z, shading="nearest", **kwargs)
            fig.colorbar(
                mesh,
                ax=ax,
                label="平均预测值"
                if z is joint
                else "PD(i,j) − PD(i) − PD(j) + E[f(X)]",
            )
            ax.set(xlabel=i, ylabel=j, title=name)
            save(fig, name + " · " + i + " × " + j)

    with (
        plt.rc_context(
            {
                "svg.fonttype": "none",
                "font.family": ["Microsoft YaHei", "DejaVu Sans"],
                "axes.unicode_minus": False,
                "font.size": 10,
                "axes.linewidth": 0.8,
            }
        ),
        warnings.catch_warnings(),
    ):
        for key, title, draw in [
            (None, "预测散点", scatter),
            ("explain_shap", "SHAP", explain),
            ("explain_pdp", "偏依赖", dependence),
            ("explain_interaction", "交互效应", interaction),
        ]:
            if key and not params.get(key, True):
                continue
            before = set(plt.get_fignums())
            try:
                draw()
            except Exception as exc:
                notes.append(f"{title} 未完整生成 · {exc}")
            finally:
                for num in set(plt.get_fignums()) - before:
                    plt.close(num)
    if params.get("explain_shap", True):
        notes.append(
            f"SHAP 使用置换估计，训练背景 {len(background)} 行，测试样本 {len(sample)} 行。"
        )
    if params.get("explain_interaction", True) and len(columns) > 1:
        notes.append("交互效应按双变量偏依赖扣除两个主效应计算。")
    return notes
