"""Pixel-weighted verification against an independent reference vector layer."""

from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

ACCURACY = {
    "id": "cv_accuracy",
    "category": "geoai_cv",
    "subcategory": "分类精度评价",
    "name": "分类精度评价与混淆矩阵",
    "nameEn": "Classification accuracy and confusion matrix",
    "desc": "使用独立验证点或面，按有效像元计数。行是真值，列是预测。报告总体精度、Kappa、生产者精度、用户精度和 F1。请勿使用训练图斑。",
    "paramsSchema": [
        {"key": "raster_layer", "label": "单波段分类结果", "type": "raster_layer", "required": True},
        {"key": "reference", "label": "独立验证点或面", "type": "vector_layer", "required": True},
        {
            "key": "class_field",
            "label": "真实类别编码字段",
            "type": "field",
            "sourceParam": "reference",
            "numericOnly": True,
            "required": True,
            "help": "使用与预测图相同的整数编码。每个有效像元只计一次，面按像元中心取样。",
        },
        *JOURNAL_PLOT_PARAMS,
    ],
    "defaultCode": JOURNAL_FIG_HELPER
    + """
import numpy as np
from rasterio.features import rasterize
from sklearn.metrics import confusion_matrix
pred,grid,meta = studio.get_raster_array(PARAMS["raster_layer"])
if len(meta["stack"])!=1:
    raise ValueError("请选择单波段分类结果。")
ref = studio.get_layer(PARAMS["reference"]).to_crs(grid.crs)
geoms = ref.geometry
if ref.empty or not geoms.geom_type.isin(["Point","MultiPoint","Polygon","MultiPolygon"]).all():
    raise ValueError("需要验证点或面。")
if geoms.is_empty.any() or not geoms.is_valid.all():
    raise ValueError("请先修复空几何或无效几何。")
codes = ref[PARAMS["class_field"]].to_numpy(dtype=float,na_value=np.nan)
if not np.all(np.isfinite(codes)) or np.any(codes%1):
    raise ValueError("验证样本需使用非空的整数编码。")
shapes = list(zip(geoms,codes))
kwargs = dict(out_shape=pred.shape, transform=grid.transform, fill=np.nan, dtype="float64")
truth = rasterize(shapes,**kwargs)
# A min/max draw order detects conflicting labels while collapsing duplicate points.
if len(np.unique(codes))>1:
    ordered = sorted(shapes,key=lambda pair:pair[1])
    high = rasterize(ordered,**kwargs)
    low = rasterize(ordered[::-1],**kwargs)
    if np.any((high!=low)&np.isfinite(truth)):
        raise ValueError("同一像元上有冲突的真实类别，请先核实验证样本。")
valid = np.isfinite(pred)&np.isfinite(truth)
if not valid.any():
    raise ValueError("验证样本未覆盖有效分类像元。")
if np.any(pred[valid]%1):
    raise ValueError("预测类别需要整数编码。")
y = truth[valid].astype(np.int64)
p = pred[valid].astype(np.int64)
labels = np.union1d(y,p)
if len(labels)>128:
    raise ValueError("类别数超过 128，请确认影像是分类结果。")
cm = confusion_matrix(y,p,labels=labels)
total = len(y)
oa = np.trace(cm)/total
expected = np.dot(cm.sum(axis=0)/total, cm.sum(axis=1)/total)
kappa = round(float((oa-expected)/(1-expected)),6) if expected<1 else "未定义"
def pct(a,b):
    return round(100*int(a)/int(b),4) if b else None
rows = []
for i,code in enumerate(labels):
    n, m, hit = cm[i].sum(),cm[:,i].sum(),cm[i,i]
    row = {"真值":int(code),"样本":int(n),"PA (%)":pct(hit,n),"UA (%)":pct(hit,m),"F1 (%)":pct(2*hit,n+m)}
    row.update({f"预测 {int(k)}":int(v) for k,v in zip(labels,cm[i])})
    rows.append(row)
dpi,lang = _setup_journal_style(PARAMS)
fig,ax = plt.subplots(figsize=(6,5))
ax.imshow(cm,cmap="Blues")
ax.set_xticks(np.arange(len(labels)),labels,rotation=45)
ax.set_yticks(np.arange(len(labels)),labels)
ax.set_xlabel("预测类别" if lang=="zh" else "Predicted")
ax.set_ylabel("真实类别" if lang=="zh" else "Reference")
ax.grid(False)
if len(labels)<=16:
    for (i,j),v in np.ndenumerate(cm):
        ax.text(j,i,str(v),ha="center",va="center",color="white" if v>cm.max()/2 else "black")
fig.tight_layout()
studio.emit_analytics({"title":"分类精度评价 · 独立样本",
    "metrics":[{"label":"OA","value":f"{oa:.2%}"},{"label":"Kappa","value":kappa},
               {"label":"有效像元","value":total},{"label":"掩膜排除","value":int(np.isfinite(truth).sum()-total)}],
    "figures":[{"title":"混淆矩阵","dataUrl":_fig_to_data_url(fig,dpi=dpi)}],
    "table":{"columns":list(rows[0]),"rows":rows},"mapLayer":PARAMS["raster_layer"]})
print(f"有效验证像元 {total}，总体精度 {oa:.4%}，Kappa {kappa}")
""",
}
