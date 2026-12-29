# 原封不动移植自 19_数据分析平台 backend/app/services：
#   算法：analysis_service.py（_finite / _validate_columns / _correlation_matrix / explore_correlation）
#   绘图：notebook_feature_styles.py + notebook_plot_cells.py(source-split-viridis) + chart_typography.py
# 模型：Pearson Correlation（pearson）

from __future__ import annotations

import math
import warnings
from io import BytesIO
from functools import lru_cache
from typing import Any

import ast
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.cm as cm
import matplotlib.colors as mcolors
import matplotlib.patches as mpatches
from matplotlib import gridspec
from matplotlib.colors import LinearSegmentedColormap, Normalize
import numpy as np
import pandas as pd
import seaborn as sns
import statsmodels.api as sm
from scipy import stats
from scipy.stats import pearsonr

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

def _correlation_matrix(frame: pd.DataFrame, method: str) -> tuple[pd.DataFrame, list[list[float | None]], list[dict[str, Any]]]:
    names = list(frame.columns)
    correlation = frame.corr(method=method)
    test = pearsonr if method == "pearson" else spearmanr
    valid = frame.nunique().gt(1)
    p_values: list[list[float | None]] = [[None] * len(names) for _ in names]
    pairs = []
    for i, first in enumerate(names):
        p_values[i][i] = 0.0 if valid[first] else None
        for j in range(i + 1, len(names)):
            second = names[j]
            coefficient = _finite(correlation.loc[first, second])
            if coefficient is not None and valid[first] and valid[second]:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    p_values[i][j] = p_values[j][i] = float(test(frame[first], frame[second]).pvalue)
            pairs.append({"first": first, "second": second, "correlation": coefficient})
    return correlation, p_values, sorted(pairs, key=lambda pair: abs(pair["correlation"] or 0), reverse=True)


def _correlation_sample(frame: pd.DataFrame, limit: int | None) -> list[dict[str, Any]]:
    if limit is not None and len(frame) > limit:
        frame = frame.iloc[np.linspace(0, len(frame) - 1, limit, dtype=int)]
    return [{"row_index": str(index), "values": values}
            for index, values in zip(frame.index, frame.to_dict(orient="records"), strict=True)]


def explore_correlation(frame: pd.DataFrame, payload: CorrelationRequest, *, include_plot_data: bool = False) -> dict[str, Any]:
    names = payload.features
    _validate_columns(frame, [*names, *([payload.target] if payload.target else [])])
    clean = frame[names].replace([np.inf, -np.inf], np.nan).dropna()
    if len(clean) < 3:
        raise ValueError("所选字段至少需要三条完整有效的记录。")
    correlation, p_values, pairs = _correlation_matrix(clean, payload.method)
    if not any(pair["correlation"] is not None for pair in pairs):
        raise ValueError("所选变量没有可计算的相关系数，请选择有变化的数值字段。")
    target_scores = []
    if payload.target:
        target = frame.loc[clean.index, payload.target].replace([np.inf, -np.inf], np.nan).dropna()
        if len(target) >= 3 and target.nunique() > 1:
            target_scores = sorted(
                [{"feature": name, "score": _finite(clean.loc[target.index, name].corr(target, method=payload.method))}
                 for name in names if clean.loc[target.index, name].nunique() > 1],
                key=lambda item: -abs(item["score"] or 0),
            )
    return {
        "scope": "full_dataset", "method": payload.method, "total_rows": len(frame),
        "valid_rows": len(clean), "features": names, "p_values": p_values, "pairs": pairs,
        "matrix": [[_finite(correlation.loc[row, column]) for column in names] for row in names],
        "target_scores": target_scores, "sample": _correlation_sample(clean, None) if include_plot_data else [],
    }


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

SOURCE_STYLES = {
    "source-heatmap-square", "source-heatmap-wide", "source-split-viridis",
    "source-split-custom", "source-significance-redblue", "source-significance-bordered",
    "source-significance-purple", "source-pair-grid", "source-bubble-rdbu",
    "source-target-bars", "source-mi-bars", "source-three-methods",
    "source-three-methods-muted", "source-pair-scatter",
}
_FORMATS = {"pdf": "pdf", "svg": "svg", "png": "png", "jpg": "jpeg", "eps": "eps", "tif": "tiff"}
_CUSTOM = ["#515a85", "#69a1a7", "#e4c696", "#c0627a"]
_RED_BLUE = ["#00008B", "white", "#CD0000"]
_PURPLE = ["#FEEAFA", "#E0BBE4", "#C38BD6", "#8860B8", "#60008F"]
_JOURNAL = ["#1f4261", "#eef1f5", "#e67f42"]


class _SourceFrame(pd.DataFrame):
    """Provide full-training correlation while keeping the notebook's data API."""

    _metadata = ["_source_correlation"]

    @property
    def _constructor(self):
        return _SourceFrame

    def corr(self, *args: Any, **kwargs: Any) -> pd.DataFrame:
        return self._source_correlation.copy()

class _FeatureCellAdapter(ast.NodeTransformer):
    """Keep original plotting statements; redirect I/O and training statistics."""

    def __init__(self, labels: dict[str, str] | None = None) -> None:
        self.labels = labels or {}

    def visit_Constant(self, node: ast.Constant) -> ast.Constant:
        if isinstance(node.value, str) and self.labels:
            return ast.copy_location(ast.Constant(value=self._replace_labels(node.value)), node)
        return node

    def _replace_labels(self, value: str) -> str:
        for original, replacement in self.labels.items():
            value = value.replace(original, replacement)
        return value

    def visit_Expr(self, node: ast.Expr) -> ast.stmt | None:
        if isinstance(node.value, ast.Call):
            func = node.value.func
            if ((isinstance(func, ast.Attribute) and func.attr in {"savefig", "show"})
                    or isinstance(func, ast.Name) and func.id == "plot_correlation_matrix"):
                return None
        return self.generic_visit(node)

    def visit_Assign(self, node: ast.Assign) -> ast.stmt | None:
        if any(isinstance(target, ast.Name) and target.id == "p_values" for target in node.targets):
            node.value = ast.Call(func=ast.Attribute(value=ast.Name(id="platform_p_values", ctx=ast.Load()),
                                                     attr="copy", ctx=ast.Load()), args=[], keywords=[])
            return node
        return self.generic_visit(node)

    def visit_For(self, node: ast.For) -> ast.stmt | None:
        if any(isinstance(item, ast.Call) and
               ((isinstance(item.func, ast.Name) and item.func.id == "pearsonr") or
                (isinstance(item.func, ast.Attribute) and item.func.attr == "spearmanr"))
               for item in ast.walk(node)):
            return None
        return self.generic_visit(node)

    def visit_If(self, node: ast.If) -> ast.stmt | None:
        node = self.generic_visit(node)
        if not node.body:
            node.body = [ast.Pass()]
        return node


@lru_cache(maxsize=32)
def _compiled_feature_cell(style: str, pair_x: str = "", pair_y: str = "") -> Any:
    labels = {"G_PLAND": pair_x, "G_PD": pair_y} if style == "source-pair-scatter" else None
    tree = _FeatureCellAdapter(labels).visit(ast.parse(FEATURE_NOTEBOOK_CELLS[style], style))
    ast.fix_missing_locations(tree)
    return compile(tree, style, "exec")


def _source_defaults(spec: Any) -> bool:
    return (spec.palette == "source" and not spec.reverse and spec.heat_triangle == "lower"
            and spec.show_numbers and spec.show_significance and spec.show_grid
            and spec.bubble_shape == "circle" and spec.opacity == 90
            and spec.border_width == 1 and spec.point_size == 4 and spec.font_size == 13)


def _direct_source_figure(result: dict[str, Any], spec: Any) -> bytes:
    names = result["features"]
    pair_x, pair_y = _pair_names(result, spec) if spec.style == "source-pair-scatter" else ("", "")
    matrix = _matrix(result)
    frame = _SourceFrame([item["values"] for item in result["sample"]], columns=names)
    frame._source_correlation = matrix
    p_values = pd.DataFrame(result["p_values"], index=names, columns=names, dtype=float) if result["p_values"] else pd.DataFrame()
    scores = result["target_scores"]
    comparison = result.get("comparison", {})
    pearson = comparison.get("pearson", result)
    spearman = comparison.get("spearman", result)
    mi = comparison.get("mutual_info", result)
    namespace: dict[str, Any] = {
        "df": frame, "platform_p_values": p_values, "np": np, "pd": pd,
        "plt": plt, "sns": sns, "sm": sm, "mpl": matplotlib,
        "cm": cm, "mcolors": mcolors, "mpatches": mpatches,
        "gridspec": gridspec, "LinearSegmentedColormap": LinearSegmentedColormap,
        "stats": stats, "pearsonr": pearsonr,
        "corr_df": _matrix(pearson),
        "spearman_corr_df": pd.DataFrame({"Spearman_r": [item["score"] or 0 for item in spearman["target_scores"]]},
                                          index=[item["feature"] for item in spearman["target_scores"]]),
        "mi_scores_df": pd.DataFrame({"MI_score": [item["score"] or 0 for item in mi["target_scores"]]},
                                     index=[item["feature"] for item in mi["target_scores"]]),
    }
    before = set(plt.get_fignums())
    pair_dpi = min(300, max(20, int(9000 / (2.5 * len(names))))) if spec.style == "source-pair-grid" else 300
    try:
        with plt.rc_context():
            exec(_compiled_feature_cell(spec.style, pair_x, pair_y), namespace)
            if spec.style == "source-pair-grid":
                namespace["plot_correlation_matrix"](df=frame, save_path=None, dpi=pair_dpi)
            figure = namespace.get("fig") or plt.gcf()
            if result["method"] == "spearman":
                for axis in figure.axes:
                    if axis.get_ylabel() == "Pearson Correlation":
                        axis.set_ylabel("Spearman Correlation")
            apply_figure_fonts(figure)
            output = BytesIO()
            figure.savefig(output, format=_FORMATS[spec.file_format], bbox_inches="tight", dpi=pair_dpi,
                           facecolor="white")
            return output.getvalue()
    finally:
        for number in set(plt.get_fignums()) - before:
            plt.close(number)

def _matrix(result: dict[str, Any]) -> pd.DataFrame:
    return pd.DataFrame(result["matrix"], index=result["features"], columns=result["features"], dtype=float)


def _pair_names(result: dict[str, Any], spec: Any) -> tuple[str, str]:
    names = result["features"]
    if len(names) < 2:
        raise ValueError("A feature-pair scatter plot requires at least two features.")
    first = spec.pair_x or names[0]
    second = spec.pair_y or names[1]
    if first not in names or second not in names or first == second:
        raise ValueError("Scatter pair must contain two different selected features.")
    return first, second

def render_source_figure(result: dict[str, Any], spec: Any) -> bytes:
    style=spec.style
    if style not in SOURCE_STYLES:
        raise ValueError("Unknown notebook figure style.")
    if result["method"] == "mutual_info" and style not in {"source-mi-bars","source-three-methods","source-three-methods-muted"}:
        raise ValueError("Mutual information does not have a signed correlation matrix.")
    if style == "source-mi-bars" and result["method"] != "mutual_info":
        raise ValueError("The mutual-information bar style requires mutual information.")
    if result["method"] == "vif":
        raise ValueError("VIF is not a source notebook correlation style.")
    if style == "source-pair-grid" and len(result["features"]) ** 2 > 100:
        return _large_pair_grid(result, spec)
    if _source_defaults(spec):
        return _direct_source_figure(result, spec)
    with plt.rc_context({"font.family":FIGURE_FONTS,"font.weight":"bold","font.size":spec.font_size,
                         "axes.unicode_minus":False,"figure.facecolor":"white",
                         "axes.facecolor":"white","pdf.fonttype":42}):
        if style == "source-heatmap-square": fig=_heatmap(result,spec,wide=False)
        elif style == "source-heatmap-wide": fig=_heatmap(result,spec,wide=True)
        elif style == "source-split-viridis": fig=_split_bubble(result,spec,custom=False)
        elif style == "source-split-custom": fig=_split_bubble(result,spec,custom=True)
        elif style == "source-significance-redblue": fig=_split_bubble(result,spec,custom=False,significance=True)
        elif style == "source-significance-bordered": fig=_split_bubble(result,spec,custom=False,significance=True,bordered=True)
        elif style == "source-significance-purple": fig=_split_bubble(result,spec,custom=False,significance=True,bordered=True,purple=True)
        elif style == "source-pair-grid": fig=_pair_grid(result,spec)
        elif style == "source-bubble-rdbu": fig=_bubble_all(result,spec)
        elif style == "source-target-bars": fig=_target_bar(result,spec,mi=False)
        elif style == "source-mi-bars": fig=_target_bar(result,spec,mi=True)
        elif style == "source-pair-scatter": fig=_pair_scatter(result,spec)
        else: fig=_three_methods(result,spec,muted=style=="source-three-methods-muted")
        output=BytesIO()
        try:
            output_dpi = min(300,max(20,int(9000/(2.5*len(result["features"]))))) if style == "source-pair-grid" else 300
            apply_figure_fonts(fig)
            fig.savefig(output,format=_FORMATS[spec.file_format],bbox_inches="tight",dpi=output_dpi,facecolor="white")
        finally:
            plt.close(fig)
        return output.getvalue()

FEATURE_NOTEBOOK_CELLS = {'source-split-viridis': '# 创建斯皮尔曼相关系数矩阵\n'
                         'corr = df.corr()\n'
                         '\n'
                         '# 创建图形\n'
                         'fig, ax = plt.subplots(figsize=(10, 8), dpi=1200)\n'
                         'cmap = plt.cm.viridis\n'
                         'norm = plt.Normalize(vmin=-1, vmax=1)\n'
                         'scatter_handles = []\n'
                         '\n'
                         '# 循环绘制气泡图和数值\n'
                         'for i in range(len(corr.columns)):\n'
                         '    for j in range(len(corr.columns)):\n'
                         '        if i > j:  # 下三角部分，绘制气泡图\n'
                         '            color = cmap(norm(corr.iloc[i, j]))  # 根据相关系数获取颜色\n'
                         '            scatter = ax.scatter(i, j, s=np.abs(corr.iloc[i, j]) * 1000, color=color, '
                         'alpha=0.75)\n'
                         '            scatter_handles.append(scatter)  # 保存 scatter 对象用于颜色条\n'
                         '        elif i < j:  # 上三角部分，显示数值\n'
                         '            color = cmap(norm(corr.iloc[i, j]))  # 数值的颜色同样基于相关系数\n'
                         "            ax.text(i, j, f'{corr.iloc[i, j]:.3f}', ha='center', va='center', color=color, "
                         'fontsize=10)\n'
                         '        else:  # 对角线部分，显示空白\n'
                         "            ax.scatter(i, j, s=1, color='white')\n"
                         '\n'
                         '# 设置坐标轴标签\n'
                         'ax.set_xticks(range(len(corr.columns)))\n'
                         "ax.set_xticklabels(corr.columns, rotation=45, ha='right', fontsize=10)\n"
                         'ax.set_yticks(range(len(corr.columns)))\n'
                         'ax.set_yticklabels(corr.columns, fontsize=10)\n'
                         '\n'
                         '# 添加颜色条\n'
                         'sm = plt.cm.ScalarMappable(cmap=cmap, norm=norm)\n'
                         'sm.set_array([])  # 仅用于显示颜色条\n'
                         "fig.colorbar(sm, ax=ax, label='Correlation Coefficient')\n"
                         '\n'
                         '# 添加标题和布局调整\n'
                         'plt.tight_layout()\n'
                         'plt.savefig("1.png", format=\'png\', bbox_inches=\'tight\')\n'
                         'plt.show()'}



# ============================================================================
# GIS Studio adapter: 原平台相关分析与原始相关性绘图单元格原样调用，仅负责图层输入与结果封装
# ============================================================================
import base64
from types import SimpleNamespace

import numpy as np
import pandas as pd


def _finite_float(value):
    try:
        number = float(value)
        return number if np.isfinite(number) else None
    except Exception:
        return None


def _data_url(image_bytes):
    return "data:image/svg+xml;base64," + base64.b64encode(image_bytes).decode("ascii")


layer_name = str(PARAMS.get("layer") or "").strip()
if not layer_name:
    raise ValueError("请先在左侧参数栏选择分析图层。")
gdf = studio.get_layer(layer_name).copy().reset_index(drop=True)
attrs = pd.DataFrame(gdf.drop(columns=gdf.geometry.name).copy())
target = str(PARAMS.get("target_field") or "").strip() or None
if target and target not in attrs.columns:
    target = None
features = [str(x).strip() for x in (PARAMS.get("feature_fields") or []) if str(x).strip() and str(x).strip() in attrs.columns]
features = [c for c in features if c != target]
if len(features) < 2:
    raise ValueError("Pearson 相关分析至少需要选择两个数值变量。")
for name in [*features, *([target] if target else [])]:
    if not pd.api.types.is_numeric_dtype(attrs[name]):
        raise ValueError(f"字段 {name} 不是数值字段，无法计算 Pearson 相关系数。")
payload = SimpleNamespace(features=features, target=target, method="pearson")
result = explore_correlation(attrs, payload, include_plot_data=True)

spec = SimpleNamespace(
    style="source-split-viridis", palette="source", reverse=False, heat_triangle="lower",
    show_numbers=True, show_significance=True, show_grid=True, bubble_shape="circle",
    opacity=90, border_width=1, point_size=4, font_size=13,
    pair_x=None, pair_y=None, file_format="svg",
)
image = render_source_figure(result, spec)
figures = [{
    "title": "Pearson 相关系数矩阵",
    "dataUrl": _data_url(image),
}]

pairs = [p for p in result["pairs"] if p.get("correlation") is not None]
pairs.sort(key=lambda p: abs(p["correlation"] or 0), reverse=True)
index_of = {name: i for i, name in enumerate(features)}
table_rows = []
for pair in pairs:
    i, j = index_of[pair["first"]], index_of[pair["second"]]
    p_value = result["p_values"][i][j] if result.get("p_values") else None
    table_rows.append({
        "变量 A": pair["first"],
        "变量 B": pair["second"],
        "Pearson r": round(float(pair["correlation"]), 4),
        "p 值": round(float(p_value), 4) if p_value is not None else "—",
    })

def extra_figure(fig, title):
    output = BytesIO()
    with plt.rc_context({"svg.fonttype": "none"}):
        fig.savefig(output, format="svg", bbox_inches="tight", facecolor="white")
    plt.close(fig)
    figures.append({"title": title, "dataUrl": _data_url(output.getvalue())})


valid = attrs[features].replace([np.inf,-np.inf],np.nan).dropna()
scores = [v for v in result["target_scores"] if v["score"] is not None]
notes = []
if scores:
    with plt.rc_context({"font.family":["Microsoft YaHei","DejaVu Sans"],"axes.unicode_minus":False}):
        ranked = scores[:30][::-1]
        fig,ax = plt.subplots(figsize=(7,max(3,len(ranked)*.36+1.2)))
        ax.barh([v["feature"] for v in ranked],[v["score"] for v in ranked],color=["#246ab1" if v["score"]>=0 else "#cf563b" for v in ranked])
        ax.axvline(0,c="black",lw=.7)
        ax.set(xlim=(-1,1),xlabel=f"与 {target} 的 Pearson r")
        extra_figure(fig,"目标变量相关性 · 按 |r| 排序")
        x=scores[0]["feature"]
        pair=attrs.loc[valid.index,[x,target]].replace([np.inf,-np.inf],np.nan).dropna()
        fig,ax = plt.subplots(figsize=(6.2,4))
        ax.scatter(pair[x],pair[target],s=19,alpha=.65,color="#2865ab")
        fit=stats.linregress(pair[x],pair[target])
        edge=np.array([pair[x].min(),pair[x].max()])
        ax.plot(edge,fit.intercept+fit.slope*edge,c="#ce5435")
        ax.set(xlabel=x,ylabel=target,title=f"r = {fit.rvalue:.3f}   p = {fit.pvalue:.3g}   n = {len(pair)}")
        extra_figure(fig,f"目标变量散点 · {x} × {target}")
elif target:
    notes.append("目标字段缺少足够的有效值或为常数，仅显示自变量间的结果。")

# 随机分组与全样本矩阵比较，只度量相关性稳定度，不估计模型预测精度。
cv_folds = min(int(PARAMS.get("cv_folds") or 10), len(valid)//3)
upper = np.triu_indices(len(features), 1)
reference=valid.corr().to_numpy()[upper]
stabilities, mean_abs = [], []
if cv_folds>=2:
    groups = np.array_split(np.random.default_rng(42).permutation(len(valid)),cv_folds)
    for idx in groups:
        corr=valid.iloc[idx].corr().to_numpy()[upper]
        mask=np.isfinite(reference)&np.isfinite(corr)
        if not mask.any(): continue
        stabilities.append(max(0.,1.-float(np.mean(np.abs(corr[mask]-reference[mask])))))
        mean_abs.append(float(np.abs(corr[mask]).mean()))
if stabilities:
    notes.append("稳定度按各组与全样本的相关系数平均绝对差计算，最低为 0。每组至少三行，仅比较有效变量对。")
else:
    notes.append("数据不足以分组估计相关性稳定度。")

strongest = pairs[0] if pairs else None
strongest_text = f"{strongest['first']} ↔ {strongest['second']} (r={strongest['correlation']:.3f})" if strongest else "—"
score_metrics = [
    {"label": "有效样本量", "value": int(result["valid_rows"]), "tone": "info"},
    {"label": "参与相关变量", "value": len(features), "tone": "accent"},
    {"label": "显著变量对 (p<0.05)", "value": sum(1 for i, j in zip(*upper) if result["p_values"][i][j] is not None and result["p_values"][i][j] < 0.05), "tone": "good"},
    {"label": "最强相关对", "value": strongest_text, "tone": "accent"},
]
if result.get("target_scores"):
    top_target = result["target_scores"][0]
    score_metrics.append({
        "label": f"与目标参照 {target} 最强相关",
        "value": f"{top_target['feature']} ({top_target['score']:.3f})" if top_target.get("score") is not None else top_target["feature"],
        "tone": "info",
    })

if stabilities:
    score_metrics.extend([
        {"label": f"{len(stabilities)} 组相关性稳定度", "value": round(float(np.mean(stabilities)), 4), "tone": "good"},
        {"label": "分组平均 |r|", "value": round(float(np.mean(mean_abs)), 4), "tone": "info"},
        {"label": "稳定度标准差", "value": round(float(np.std(stabilities)), 4), "tone": "info"},
    ])
subtitle = f"Pearson 相关矩阵 | 有效行 {result['valid_rows']} / {result['total_rows']} | 目标参照 · {target or '未设置'}"
studio.emit_analytics({
    "toolId": "pearson",
    "toolName": "Pearson 皮尔逊相关分析",
    "title": f"Pearson 相关分析 · {len(features)} 个变量",
    "subtitle": subtitle,
    "warnings": notes,
    "metrics": score_metrics,
    "figures": figures,
    "table": {"columns": ["变量 A", "变量 B", "Pearson r", "p 值"], "rows": table_rows},
})
print(f"[Pearson] 变量 {len(features)} | 有效样本 {result['valid_rows']} | 显著对 {score_metrics[2]['value']}")
