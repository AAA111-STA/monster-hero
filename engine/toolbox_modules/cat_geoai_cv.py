"""
Category 1: 遥感解译与 OpenCV 视觉提取 (10 Research-Grade Production Tools):
  - LCZ 局地气候区分类 (WUDAPT 17 类)
  - LULC 土地利用监督 / 非监督分类 & 变化检测
  - 建筑矢量提取与直角化规则化 (OpenCV + Shapely)
  - 遥感深度语义分割 (PyTorch U-Net / DeepLabV3+ / SegFormer / ResUNet)
  - OpenCV 计算机视觉套件 (Canny/Hough 道路线提取、CLAHE+形态学、分水岭 OBIA、连通域目标检测)
"""

from __future__ import annotations
from typing import Any
from . import JOURNAL_FIG_HELPER, JOURNAL_PLOT_PARAMS

_RASTER_CV_HELPER = '''import cv2
import numpy as np
import pandas as pd
import geopandas as gpd
from shapely.geometry import Polygon, LineString, Point, box
from rasterio.transform import from_bounds
from rasterio.features import geometry_mask

def _to_uint8_band(arr):
    m = np.isfinite(arr)
    if not np.any(m):
        return np.zeros(arr.shape, dtype=np.uint8)
    lo, hi = np.nanpercentile(arr[m], [1, 99])
    norm = np.clip((np.where(m, arr, lo) - lo) / max(1e-9, hi - lo), 0.0, 1.0)
    return (norm * 255.0).astype(np.uint8)

def _pixel_to_geo(px, py, bounds, w, h):
    """Map OpenCV pixel index (i, j) to the geographic coordinate of the pixel centre."""
    from raster_grid import pixel_lonlat
    lon,lat = pixel_lonlat(bounds,px+0.5,py+0.5)
    return float(lon), float(lat)

def _extract_spectral_texture_features(stack, use_texture=True):
    """Build multi-band spectral + NDVI/NDWI/NDBI + OpenCV local texture features.
    Returns (cube[H, W, F] with NaN at NoData pixels, valid_mask[H, W])."""
    nb, h, w = stack.shape
    raw = [stack[b].astype(np.float32) for b in range(nb)]
    valid = np.all([np.isfinite(x) for x in raw], axis=0)
    feats = [np.where(valid, x, np.nan) for x in raw]
    if PARAMS.get("use_indices", False):
        keys = ["green","red","nir"] + (["swir1"] if PARAMS.get("b_swir1",0) else [])
        indexes = [int(PARAMS["b_"+k]) for k in keys]
        if len(set(indexes))!=len(keys) or min(indexes)<1 or max(indexes)>nb:
            raise ValueError(f"请为每个通道选择不同且有效的波段，当前共 {nb} 个波段。")
        green,red,nir = [raw[i-1] for i in indexes[:3]]
        def nd(a,b):
            den = a+b
            valid[:] &= (den!=0)
            return np.divide(a-b,den,out=np.full_like(den,np.nan),where=valid)
        feats.extend([nd(nir,red),nd(green,nir)])
        if len(indexes)==4:
            feats.append(nd(raw[indexes[3]-1],nir))
    if use_texture:
        base = nir if PARAMS.get("use_indices") else raw[min(3, nb - 1)]
        v = base[valid]
        if v.size:
            lo, hi = float(np.percentile(v, 1)), float(np.percentile(v, 99))
        else:
            lo, hi = 0.0, 1.0
        gray = (np.clip((np.where(valid, base, lo) - lo) / max(1e-9, hi - lo), 0.0, 1.0) * 255.0).astype(np.float32)
        mean_k = cv2.blur(gray, (5, 5))
        sq_k = cv2.blur(gray * gray, (5, 5))
        local_std = np.sqrt(np.maximum(0.0, sq_k - mean_k * mean_k))
        gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
        grad_mag = np.sqrt(gx * gx + gy * gy)
        feats.extend([np.where(valid, local_std, np.nan), np.where(valid, grad_mag, np.nan)])
    return np.stack(feats, axis=-1), valid

def _majority_filter_classes(pred_map, valid_mask, size=3):
    """Mode (majority) filter for categorical class maps; keeps NoData (0 / invalid) untouched."""
    from scipy.ndimage import generic_filter
    if size not in (3, 5):
        return pred_map
    from scipy.ndimage import convolve
    # Count only real neighbours. Keep the original class on a tie.
    out = pred_map.copy()
    best = np.zeros(pred_map.shape, dtype=np.uint8)
    kernel = np.ones((size,size),dtype=np.uint8)
    for code in np.unique(pred_map[valid_mask]):
        count = convolve(((pred_map==code)&valid_mask).astype(np.uint8),kernel,mode="constant",cval=0)
        better = (count>best)|((count==best)&(pred_map==code))
        out[better]=code
        best[better]=count[better]
    out[~valid_mask] = 0
    return out
'''.strip()


_INDEX_OPTIONS = [
    {"key":"use_indices","label":"加入 NDVI、NDWI 等光谱特征","type":"boolean","default":False},
    *[{"key":"b_"+key, "type":"number","label":title, "min":0 if key=="swir1" else 1, "step":1,
       "default":value,"when":{"key":"use_indices","values":[True]}, "required":True}
      for key,title,value in [("green","绿光波段",2),("red","红光波段",3),("nir","近红外波段",4),
                              ("swir1","短波红外波段（0 跳过 NDBI）",0)]],
]

GEOAI_CV_TOOLS: list[dict[str, Any]] = [
    # 1. LCZ Local Climate Zone Classification (WUDAPT Standard)
    {
        "id": "cv_lcz_classify",
        "category": "geoai_cv",
        "subcategory": "LCZ 与土地利用分类",
        "name": "LCZ 局地气候区分类",
        "nameEn": "LCZ Local Climate Zone Classification",
        "desc": "采用 LCZ 分类体系，融合多光谱、NDVI/NDBI/NDWI 指数与 OpenCV 局部纹理特征，支持 RF/XGBoost/SVM/MLP 监督分类、Majority 多数滤波后处理及混淆矩阵精度评估。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "多波段遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "roi_layer", "label": "LCZ 训练样本矢量图层 (ROI)", "type": "vector_layer", "required": True},
            {"key": "class_field", "label": "LCZ 类别编码字段", "type": "field", "sourceParam": "roi_layer"},
            {"key": "label_field", "label": "可选：LCZ 名称字段", "type": "field", "sourceParam": "roi_layer", "advanced": True},
            {
                "key": "classifier",
                "label": "分类器算法 (Classifier)",
                "type": "select",
                "default": "rf",
                "options": [
                    {"value": "rf", "label": "Random Forest 随机森林"},
                    {"value": "et", "label": "Extra Trees 极端随机树"},
                    {"value": "xgboost", "label": "XGBoost 梯度提升树"},
                    {"value": "svm", "label": "RBF 支持向量机 (SVM)"},
                    {"value": "mlp", "label": "多层感知机神经网络 (MLP)"},
                ],
            },
            *_INDEX_OPTIONS,
            {"key": "use_texture", "label": "融合 OpenCV 局部纹理与梯度特征", "type": "boolean", "group": "特征与后处理", "default": True},
            {"key": "majority_kernel", "label": "多数滤波去椒盐窗口 (0=关闭, 3/5)", "type": "select", "group": "特征与后处理", "default": "3", "options": [{"value": "0", "label": "关闭后处理"}, {"value": "3", "label": "3×3 Majority 滤波"}, {"value": "5", "label": "5×5 Majority 滤波"}]},
            {"key": "validation", "label":"验证集划分", "type":"select","default":"groups","options":[{"value":"groups","label":"按类别留出完整图斑"},{"value":"pixels","label":"随机像元（精度可能偏高）"}]},
            {"key": "test_ratio", "label": "验证集划分比例 (Test Split)", "type": "number", "group": "验证参数", "advanced": True, "default": 0.3, "min": 0.1, "max": 0.5, "step": 0.05},
            {"key": "n_estimators", "label": "树数量 (RF/ET/XGB)", "type": "number", "group": "验证参数", "advanced": True, "default": 200, "min": 50, "max": 800, "step": 50},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "验证参数", "advanced": True, "default": 42, "min": 0, "step": 1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出 LCZ 分类栅格名", "type": "text", "default": "LCZ_Classification_Map"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
from scipy.ndimage import generic_filter
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score, cohen_kappa_score, f1_score, confusion_matrix
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3:
    raise ValueError("请输入多波段遥感影像图层用于 LCZ 分类。")
nb, h, w = stack.shape
cube, valid_mask = _extract_spectral_texture_features(stack, use_texture=bool(PARAMS.get("use_texture", True)))
tf = meta["transform"]

rois = studio.get_layer(PARAMS["roi_layer"]).to_crs(meta["crs"]).copy()
cfield = str(PARAMS.get("class_field") or "").strip()
if not cfield or cfield not in rois.columns:
    cands = [c for c in rois.columns if c != "geometry" and any(k in c.lower() for k in ("lcz", "class", "code", "label", "type"))]
    cfield = cands[0] if cands else [c for c in rois.columns if c != "geometry"][0]
label_field = str(PARAMS.get("label_field") or "").strip()
if not label_field or label_field not in rois.columns or label_field == cfield:
    name_cands = [c for c in rois.columns if c != "geometry" and "name" in c.lower()]
    label_field = name_cands[0] if name_cands else ""

raw_labels = rois[cfield]
num_col = pd.to_numeric(raw_labels, errors="coerce")
is_numeric = bool(num_col.notna().any()) and num_col.notna().sum() == rois[cfield].notna().sum() and bool((num_col.dropna() % 1 == 0).all())
if is_numeric:
    cid_all = num_col.fillna(0).astype(int)
    if (cid_all<0).any() or (cid_all>16777215).any():
        raise ValueError("请使用 0 到 16777215 之间的整数类别编码。")
    keep = num_col.notna() & rois.geometry.notna() & ~rois.geometry.is_empty
    rois = rois[keep].reset_index(drop=True)
    row_cid = cid_all[keep].to_numpy(dtype=int)
    class_ids = sorted(int(v) for v in np.unique(row_cid).tolist())
    id_to_name = {}
    for cid in class_ids:
        nm = ""
        if label_field:
            vals_nm = rois.loc[row_cid == cid, label_field].dropna().astype(str)
            nm = vals_nm.iloc[0].strip() if len(vals_nm) else ""
        id_to_name[cid] = nm or f"LCZ {cid}"
else:
    txt = raw_labels.fillna("").astype(str).str.strip()
    uniq_names = sorted(v for v in txt.dropna().unique().tolist() if v and v.lower() != "nan")
    if len(uniq_names) < 2:
        raise ValueError("ROI 类别字段可用的类别不足 2 类。")
    n2i = {nm: i + 1 for i, nm in enumerate(uniq_names)}
    keep = txt.isin(uniq_names) & rois.geometry.notna() & ~rois.geometry.is_empty
    rois = rois[keep].reset_index(drop=True)
    row_cid = txt[keep].map(n2i).astype(int).to_numpy(dtype=int)
    class_ids = list(range(1, len(uniq_names) + 1))
    id_to_name = {i + 1: nm for i, nm in enumerate(uniq_names)}
if len(class_ids) < 2:
    raise ValueError("LCZ 分类至少需要 2 个不同类别。")
n_cls = len(class_ids)
cid_to_idx = {cid: i for i, cid in enumerate(class_ids)}
class_ids_arr = np.array(class_ids, dtype=np.int32)

X_list, y_list, g_list = [], [], []
used_pixels = np.zeros((h,w),dtype=bool)
for idx, row in rois.iterrows():
    geom = row.geometry
    if geom is None or geom.is_empty:
        continue
    mask = geometry_mask([geom], out_shape=(h, w), transform=tf, all_touched=False, invert=True) & valid_mask
    if np.any(used_pixels & mask):
        raise ValueError(f"第 {idx+1} 个训练样本与其他样本重叠，请移除重复像元后再分类。")
    used_pixels |= mask
    pts = cube[mask]
    if len(pts) > 0:
        X_list.append(pts)
        y_list.append(np.full(len(pts), cid_to_idx[int(row_cid[idx])], dtype=np.int32))
        # 记录样本所属 ROI 多边形，用于按图斑留出验证集，避免像元级随机划分的空间泄漏
        g_list.append(np.full(len(pts), idx, dtype=np.int64))
if not X_list:
    raise ValueError("训练 ROI 与影像范围无空间重叠（或影像全为 NoData），请检查坐标系或选择匹配的影像与样本。")

X_all = np.vstack(X_list).astype(np.float64)
y_all = np.concatenate(y_list)
groups_all = np.concatenate(g_list)
test_ratio = max(0.1, min(0.5, float(PARAMS.get("test_ratio") or 0.3)))
seed = int(PARAMS.get("random_seed", 42))
all_classes = np.unique(y_all)
if len(all_classes)!=n_cls:
    raise ValueError("有类别未覆盖有效像元，请检查样本、影像范围和掩膜。")
if PARAMS.get("validation") == "pixels":
    X_tr,X_te,y_tr,y_te = train_test_split(X_all,y_all,stratify=y_all,test_size=test_ratio,random_state=seed)
    split_note="随机像元留出，存在空间相关性，精度可能偏高"
else:
    rng=np.random.default_rng(seed)
    hold=[]
    for cls in all_classes:
        groups=np.unique(groups_all[y_all==cls])
        if len(groups)<2:
            raise ValueError(f"类别 {class_ids[cls]} 需要至少两个覆盖有效像元的独立样本。请补充样本，或明确选择随机像元验证。")
        n_test=max(1,min(len(groups)-1,round(test_ratio*len(groups))))
        hold.extend(rng.choice(groups,n_test,replace=False))
    testing=np.isin(groups_all,hold)
    X_tr,X_te,y_tr,y_te=X_all[~testing],X_all[testing],y_all[~testing],y_all[testing]
    split_note=f"分层按图斑留出 {len(hold)}/{len(np.unique(groups_all))} 个样本"
split_note+=f" · 训练 {len(y_tr)} / 验证 {len(y_te)} 像元 · 滤波前"
if len(np.unique(y_tr)) != n_cls or len(np.unique(y_te)) != n_cls:
    raise ValueError("训练集或验证集未覆盖全部类别，需增加样本或调整验证比例。")

clf_kind = str(PARAMS.get("classifier") or "rf").lower()
n_est = int(PARAMS.get("n_estimators") or 200)
if clf_kind == "xgboost" or clf_kind == "xgb":
    clf_kind = "xgboost"
    import xgboost as xgb
    clf = xgb.XGBClassifier(n_estimators=n_est, max_depth=6, learning_rate=0.08, subsample=0.85, colsample_bytree=0.85, random_state=seed, n_jobs=1, eval_metric="mlogloss")
elif clf_kind == "svm":
    from sklearn.svm import SVC
    clf = make_pipeline(StandardScaler(), SVC(kernel="rbf", C=10.0, gamma="scale", random_state=seed))
elif clf_kind == "mlp":
    from sklearn.neural_network import MLPClassifier
    clf = make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=350, random_state=seed))
elif clf_kind == "et":
    from sklearn.ensemble import ExtraTreesClassifier
    clf = ExtraTreesClassifier(n_estimators=n_est, max_depth=16, random_state=seed, n_jobs=-1)
else:
    from sklearn.ensemble import RandomForestClassifier
    clf = RandomForestClassifier(n_estimators=n_est, max_depth=16, random_state=seed, n_jobs=-1)

clf.fit(X_tr, y_tr)
y_pred_te = np.asarray(clf.predict(X_te), dtype=np.int32)

# 仅在有效像元上预测（NoData 保持 0，不参与分类也不被后处理填补）
flat = cube.reshape(-1, cube.shape[-1])
flat_valid = valid_mask.ravel()
pred_idx = np.zeros(h * w, dtype=np.int32)
if flat_valid.any():
    positions=np.flatnonzero(flat_valid)
    for start in range(0,len(positions),65536):
        part=positions[start:start+65536]
        pred_idx[part]=np.asarray(clf.predict(flat[part]),dtype=np.int32)
pred_idx_2d = np.where(valid_mask, np.clip(pred_idx.reshape(h, w), 0, n_cls - 1), 0)
full_pred = np.where(valid_mask, class_ids_arr[pred_idx_2d], 0).astype(np.int32)

mk = int(PARAMS.get("majority_kernel") or 3)
if mk in (3, 5):
    # 类别编码必须用众数(majority)滤波；中值滤波对类别标签没有统计意义，且需保留 NoData
    full_pred = _majority_filter_classes(full_pred, valid_mask, size=mk)

oa = float(accuracy_score(y_te, y_pred_te))
kappa = float(cohen_kappa_score(y_te, y_pred_te))
f1 = float(f1_score(y_te, y_pred_te, average="macro", zero_division=0))
cm = confusion_matrix(y_te, y_pred_te, labels=list(range(n_cls)))

out_name = str(PARAMS.get("output_name") or "LCZ_Classification_Map")
studio.add_raster(
    np.where(valid_mask, full_pred.astype(np.float32), np.nan), bounds=bounds, name=out_name,
    cmap="tab20", render_mode="categorical", class_names=id_to_name, opacity=0.86,
)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 4.1))
im = ax1.imshow(cm, cmap="Blues")
lbs = [id_to_name.get(cid, str(cid)) for cid in class_ids]
ax1.set_xticks(range(len(lbs)))
ax1.set_yticks(range(len(lbs)))
ax1.set_xticklabels(lbs, rotation=30, ha="right", fontsize=8)
ax1.set_yticklabels(lbs, fontsize=8)
for i in range(len(lbs)):
    for j in range(len(lbs)):
        ax1.text(j, i, str(cm[i, j]), ha="center", va="center", fontsize=8, color="#FFF" if cm[i, j] > cm.max() * 0.55 else "#0F172A")
ax1.set_xlabel("Predicted LCZ" if lang == "en" else "预测 LCZ 类别")
ax1.set_ylabel("Reference ROI" if lang == "en" else "参考样本类别")
ax1.set_title(f"LCZ Confusion Matrix (OA={oa*100:.1f}%, κ={kappa:.3f})", fontsize=9.6, fontweight="bold")

valid_pred = full_pred[valid_mask]
valid_total = max(1, int(valid_pred.size))
vals, cnts = np.unique(valid_pred, return_counts=True)
pcts = cnts / float(valid_total) * 100.0
names_plot = [id_to_name.get(int(v), f"Class {v}") for v in vals]
ax2.barh(names_plot[::-1], pcts[::-1], color="#8B5CF6", alpha=0.86, edgecolor="#1E293B", lw=0.45)
for i, p in enumerate(pcts[::-1]):
    ax2.text(p + 0.5, i, f"{p:.1f}%", va="center", fontsize=8.5)
ax2.set_xlim(0, (max(pcts) if pcts.size else 1.0) * 1.24 + 2)
ax2.set_xlabel("Area Proportion (%)" if lang == "en" else "像元面积占比 (%)")
ax2.set_title("LCZ Area Composition" if lang == "en" else "LCZ 局地气候区面积构成", fontsize=9.6, fontweight="bold")
ax2.grid(True, axis="x", linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

rows = [{"LCZ 类别": id_to_name.get(int(v), str(v)), "像元数": int(c), "占比(%)": round(float(c / valid_total * 100), 2)} for v, c in zip(vals, cnts)]
studio.emit_analytics({
    "toolId": "cv_lcz_classify",
    "toolName": "LCZ 局地气候区分类",
    "title": f"LCZ 分类与精度评估 · {clf_kind.upper()}",
    "metrics": [
        {"label": "总体精度 (OA)", "value": f"{oa*100:.2f}%", "tone": "good"},
        {"label": "Kappa 系数", "value": round(kappa, 4), "tone": "accent"},
        {"label": "Macro-F1", "value": round(f1, 4), "tone": "info"},
        {"label": "有效特征波段数", "value": int(cube.shape[-1]), "tone": "info"},
        {"label": "验证方式", "value": split_note, "tone": "info"},
    ],
    "figures": [{"title": "LCZ 混淆矩阵与面积构成", "dataUrl": url}],
    "table": {"columns": ["LCZ 类别", "像元数", "占比(%)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[LCZ] OA={oa*100:.2f}% | Kappa={kappa:.4f} | Macro-F1={f1:.4f} | 验证方式={split_note} | 输出图层={out_name}")
''',
    },

    # 2. LULC Supervised Land Use / Land Cover Classification
    {
        "id": "cv_lulc_supervised",
        "category": "geoai_cv",
        "subcategory": "LCZ 与土地利用分类",
        "name": "土地利用监督分类 (LULC Supervised)",
        "nameEn": "LULC Supervised Land Cover Classification",
        "desc": "对标 ENVI / eCognition 土地利用监督分类：支持随机森林、XGBoost、LightGBM、SVM 与高斯最大似然/朴素贝叶斯 (MLC)，按 ROI 图斑分组留出空间独立验证集，输出专题分类栅格、混淆矩阵、生产者/用户精度与分类面积汇总表。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "roi_layer", "label": "地类训练样本矢量 (ROI)", "type": "vector_layer", "required": True},
            {"key": "class_field", "label": "土地利用类型字段", "type": "field", "sourceParam": "roi_layer"},
            {"key": "label_field", "label": "可选：地类名称字段 (显示用)", "type": "field", "sourceParam": "roi_layer", "advanced": True},
            {
                "key": "classifier",
                "label": "监督分类器 (Algorithm)",
                "type": "select",
                "default": "xgboost",
                "options": [
                    {"value": "xgboost", "label": "XGBoost 梯度提升"},
                    {"value": "rf", "label": "Random Forest 随机森林"},
                    {"value": "lightgbm", "label": "LightGBM"},
                    {"value": "mlc", "label": "高斯朴素贝叶斯 (Gaussian NB)"},
                    {"value": "svm", "label": "支持向量机 (RBF SVM)"},
                ],
            },
            *_INDEX_OPTIONS,
            {"key": "use_texture", "label": "加入 OpenCV 纹理与梯度特征", "type": "boolean", "group": "分类参数", "default": True},
            {"key": "smooth_kernel", "label": "后处理平滑窗口 (0/3/5)", "type": "select", "group": "分类参数", "default": "3", "options": [{"value": "0", "label": "无"}, {"value": "3", "label": "3×3 多数滤波"}, {"value": "5", "label": "5×5 多数滤波"}]},
            {"key": "validation", "label":"验证集划分", "type":"select","default":"groups","options":[{"value":"groups","label":"按类别留出完整图斑"},{"value":"pixels","label":"随机像元（精度可能偏高）"}]},
            {"key": "test_ratio", "label": "独立验证集比例 (Test Split)", "type": "number", "group": "分类参数", "advanced": True, "default": 0.3, "min": 0.1, "max": 0.5, "step": 0.05},
            {"key": "n_estimators", "label": "树数量 (XGBoost / RF / LightGBM)", "type": "number", "group": "分类参数", "advanced": True, "default": 180, "min": 20, "max": 800, "step": 20},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "分类参数", "advanced": True, "default": 42, "min": 0, "step": 1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出土地利用图层名", "type": "text", "default": "LULC_Supervised_Map"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score, cohen_kappa_score, classification_report
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim != 3:
    raise ValueError("请输入多波段遥感影像。")
nb, h, w = stack.shape
cube, valid_mask = _extract_spectral_texture_features(stack, use_texture=bool(PARAMS.get("use_texture", True)))
tf = meta["transform"]

rois = studio.get_layer(PARAMS["roi_layer"]).to_crs(meta["crs"]).copy()
cfield = str(PARAMS.get("class_field") or "").strip()
if not cfield or cfield not in rois.columns:
    cands = [c for c in rois.columns if c != "geometry" and any(k in c.lower() for k in ("lulc", "class", "land", "label", "type", "code"))]
    cfield = cands[0] if cands else [c for c in rois.columns if c != "geometry"][0]
label_field = str(PARAMS.get("label_field") or "").strip()
if not label_field or label_field not in rois.columns or label_field == cfield:
    ncs = [c for c in rois.columns if c != "geometry" and "name" in c.lower()]
    label_field = ncs[0] if ncs else ""

raw_cls = rois[cfield]
num_col = pd.to_numeric(raw_cls, errors="coerce")
is_numeric = bool(num_col.notna().any()) and num_col.notna().sum() == rois[cfield].notna().sum() and bool((num_col.dropna() % 1 == 0).all())
if is_numeric:
    cid_series = num_col.fillna(0).astype(int)
    if (cid_series<0).any() or (cid_series>16777215).any():
        raise ValueError("请使用 0 到 16777215 之间的整数类别编码。")
    keep = num_col.notna() & rois.geometry.notna() & ~rois.geometry.is_empty
    rois = rois[keep].reset_index(drop=True)
    row_cid = cid_series[keep].to_numpy(dtype=int)
    class_ids = sorted(int(v) for v in np.unique(row_cid).tolist())
    id_to_name = {}
    for cid in class_ids:
        nm = ""
        if label_field:
            vs_nm = rois.loc[row_cid == cid, label_field].dropna().astype(str)
            nm = vs_nm.iloc[0].strip() if len(vs_nm) else ""
        id_to_name[cid] = nm or f"Class {cid}"
else:
    txt = raw_cls.fillna("").astype(str).str.strip()
    uniq_names = sorted(v for v in txt.dropna().unique().tolist() if v and v.lower() != "nan")
    n2i = {nm: i + 1 for i, nm in enumerate(uniq_names)}
    keep = txt.isin(uniq_names) & rois.geometry.notna() & ~rois.geometry.is_empty
    rois = rois[keep].reset_index(drop=True)
    row_cid = txt[keep].map(n2i).astype(int).to_numpy(dtype=int)
    class_ids = list(range(1, len(uniq_names) + 1))
    id_to_name = {i + 1: nm for i, nm in enumerate(uniq_names)}
if len(class_ids) < 2:
    raise ValueError("监督分类至少需要 2 个不同类别。")
n_cls = len(class_ids)
c2i = {cid: i for i, cid in enumerate(class_ids)}
class_ids_arr = np.array(class_ids, dtype=np.int32)

X_list, y_list, g_list = [], [], []
used_pixels = np.zeros((h,w),dtype=bool)
for idx, row in rois.iterrows():
    geom = row.geometry
    if geom is None or geom.is_empty:
        continue
    mask = geometry_mask([geom], out_shape=(h, w), transform=tf, all_touched=False, invert=True) & valid_mask
    if np.any(used_pixels & mask):
        raise ValueError(f"第 {idx+1} 个训练样本与其他样本重叠，请移除重复像元后再分类。")
    used_pixels |= mask
    pts = cube[mask]
    if len(pts) > 0:
        X_list.append(pts)
        y_list.append(np.full(len(pts), c2i[int(row_cid[idx])], dtype=np.int32))
        g_list.append(np.full(len(pts), idx, dtype=np.int64))
if not X_list:
    raise ValueError("样本 ROI 与遥感影像范围无重叠（或影像全为 NoData）。")

X_all = np.vstack(X_list).astype(np.float64)
y_all = np.concatenate(y_list)
groups_all = np.concatenate(g_list)
test_ratio = max(0.1, min(0.5, float(PARAMS.get("test_ratio") or 0.3)))
seed = int(PARAMS.get("random_seed", 42))
all_classes = np.unique(y_all)
if len(all_classes)!=n_cls:
    raise ValueError("有类别未覆盖有效像元，请检查样本、影像范围和掩膜。")
if PARAMS.get("validation") == "pixels":
    X_tr,X_te,y_tr,y_te = train_test_split(X_all,y_all,stratify=y_all,test_size=test_ratio,random_state=seed)
    split_note="随机像元留出，存在空间相关性，精度可能偏高"
else:
    rng=np.random.default_rng(seed)
    hold=[]
    for cls in all_classes:
        groups=np.unique(groups_all[y_all==cls])
        if len(groups)<2:
            raise ValueError(f"类别 {class_ids[cls]} 需要至少两个覆盖有效像元的独立样本。请补充样本，或明确选择随机像元验证。")
        n_test=max(1,min(len(groups)-1,round(test_ratio*len(groups))))
        hold.extend(rng.choice(groups,n_test,replace=False))
    testing=np.isin(groups_all,hold)
    X_tr,X_te,y_tr,y_te=X_all[~testing],X_all[testing],y_all[~testing],y_all[testing]
    split_note=f"分层按图斑留出 {len(hold)}/{len(np.unique(groups_all))} 个样本"
split_note+=f" · 训练 {len(y_tr)} / 验证 {len(y_te)} 像元 · 滤波前"
if len(np.unique(y_tr)) != n_cls or len(np.unique(y_te)) != n_cls:
    raise ValueError("训练集或验证集未覆盖全部类别，需增加样本或调整验证比例。")

alg = str(PARAMS.get("classifier") or "xgboost").lower()
if alg == "xgb":
    alg = "xgboost"
n_est = int(PARAMS.get("n_estimators") or 180)
if alg == "xgboost":
    import xgboost as xgb
    clf = xgb.XGBClassifier(n_estimators=n_est, max_depth=6, learning_rate=0.08, subsample=0.85,
                            colsample_bytree=0.85, random_state=seed, n_jobs=1, eval_metric="mlogloss")
elif alg == "lightgbm":
    import lightgbm as lgb
    clf = lgb.LGBMClassifier(n_estimators=n_est, num_leaves=24, learning_rate=0.08, random_state=seed, verbosity=-1, n_jobs=1)
elif alg == "mlc":
    from sklearn.naive_bayes import GaussianNB
    clf = GaussianNB()
elif alg == "svm":
    from sklearn.svm import SVC
    clf = make_pipeline(StandardScaler(), SVC(kernel="rbf", C=10.0, gamma="scale", random_state=seed))
else:
    from sklearn.ensemble import RandomForestClassifier
    clf = RandomForestClassifier(n_estimators=n_est, max_depth=16, random_state=seed, n_jobs=-1)
clf.fit(X_tr, y_tr)
y_pred = np.asarray(clf.predict(X_te), dtype=np.int32)

flat = cube.reshape(-1, cube.shape[-1])
flat_valid = valid_mask.ravel()
pred_idx = np.zeros(h * w, dtype=np.int32)
if flat_valid.any():
    positions=np.flatnonzero(flat_valid)
    for start in range(0,len(positions),65536):
        part=positions[start:start+65536]
        pred_idx[part]=np.asarray(clf.predict(flat[part]),dtype=np.int32)
pred_idx_2d = np.where(valid_mask, np.clip(pred_idx.reshape(h, w), 0, n_cls - 1), 0)
pred_map = np.where(valid_mask, class_ids_arr[pred_idx_2d], 0).astype(np.int32)

sk = int(PARAMS.get("smooth_kernel") or 3)
if sk in (3, 5):
    # 类别标签必须用多数滤波，且保留 NoData 区域
    pred_map = _majority_filter_classes(pred_map, valid_mask, size=sk)

oa = float(accuracy_score(y_te, y_pred))
kappa = float(cohen_kappa_score(y_te, y_pred))
rep_idx = classification_report(y_te, y_pred, labels=list(range(n_cls)), output_dict=True, zero_division=0)
rep = {str(class_ids[i]): rep_idx.get(str(i), {}) for i in range(n_cls)}

out_name = str(PARAMS.get("output_name") or "LULC_Supervised_Map")
studio.add_raster(np.where(valid_mask, pred_map.astype(np.float32), np.nan), bounds=bounds, name=out_name, cmap="Set2", render_mode="categorical", class_names=id_to_name, opacity=0.86)

valid_pred = pred_map[valid_mask]
valid_total = max(1, int(valid_pred.size))
vals, cnts = np.unique(valid_pred, return_counts=True)
rows = []
for v, c in zip(vals, cnts):
    info = rep.get(str(int(v)), {})
    rows.append({
        "地类名称": id_to_name.get(int(v), str(v)),
        "像元数": int(c),
        "面积占比(%)": round(float(c / valid_total * 100), 2),
        "用户精度(Precision)": round(float(info.get("precision", 0.0)), 3),
        "制图精度(Recall)": round(float(info.get("recall", 0.0)), 3),
        "F1": round(float(info.get("f1-score", 0.0)), 3),
    })

dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(7.2, 4.0))
ax.barh([r["地类名称"] for r in rows][::-1], [r["面积占比(%)"] for r in rows][::-1], color="#10B981", alpha=0.86, edgecolor="#1E293B", lw=0.45)
ax.set_xlabel("LULC Area Share (%)" if lang == "en" else "土地利用面积占比 (%)")
ax.set_title(f"LULC Classification ({alg.upper()} · OA={oa*100:.1f}%, κ={kappa:.3f})", fontsize=9.8, fontweight="bold")
ax.grid(True, axis="x", linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_lulc_supervised",
    "toolName": f"LULC 土地利用监督分类 ({alg.upper()})",
    "title": f"LULC 土地利用分类 · {alg.upper()}",
    "metrics": [
        {"label": "总体精度 (OA)", "value": f"{oa*100:.2f}%", "tone": "good"},
        {"label": "Kappa 系数", "value": round(kappa, 4), "tone": "accent"},
        {"label": "地类总数", "value": int(len(vals)), "tone": "info"},
        {"label": "样本像元数", "value": int(len(y_all)), "tone": "info"},
        {"label": "验证方式", "value": split_note, "tone": "info"},
    ],
    "figures": [{"title": "土地利用面积占比柱状图", "dataUrl": url}],
    "table": {"columns": ["地类名称", "像元数", "面积占比(%)", "用户精度(Precision)", "制图精度(Recall)", "F1"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[LULC-{alg.upper()}] 验证方式={split_note} | OA={oa*100:.2f}% | Kappa={kappa:.4f} | 输出={out_name}")
''',
    },

    # 3. LULC Unsupervised Clustering (K-Means / GMM)
    {
        "id": "cv_lulc_unsupervised",
        "category": "geoai_cv",
        "subcategory": "LCZ 与土地利用分类",
        "name": "土地利用非监督分类 (K-Means / GMM)",
        "nameEn": "Unsupervised Land Cover Clustering",
        "desc": "无需训练样本即可对多光谱遥感影像执行 K-Means / 高斯混合模型 (GMM) 自动光谱聚类，支持 PCA 降维与多数滤波去噪。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "method", "label": "聚类算法", "type": "select", "default": "kmeans", "options": [{"value": "kmeans", "label": "K-Means / ISODATA 迭代聚类"}, {"value": "gmm", "label": "Gaussian Mixture 高斯混合模型 (GMM)"}]},
            {"key": "n_classes", "label": "目标地类数 (Clusters)", "type": "number", "default": 6, "min": 2, "max": 16, "step": 1},
            *_INDEX_OPTIONS,
            {"key": "use_pca", "label": "聚类前 PCA 主成分降维", "type": "boolean", "group": "预处理选项", "advanced": True, "default": False},
            {"key": "pca_components", "label": "PCA 保留主成分数", "type": "number", "group": "预处理选项", "advanced": True, "default": 3, "min": 2, "max": 10, "step": 1},
            {"key": "max_iter", "label": "最大迭代次数 (Max Iterations)", "type": "number", "group": "预处理选项", "advanced": True, "default": 200, "min": 20, "max": 1000, "step": 20},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "预处理选项", "advanced": True, "default": 42, "min": 0, "step": 1},
            {"key": "smooth_kernel", "label": "后处理平滑窗口 (0/3/5)", "type": "select", "group": "预处理选项", "default": "3", "options": [{"value": "0", "label": "无"}, {"value": "3", "label": "3×3 多数滤波"}, {"value": "5", "label": "5×5 多数滤波"}]},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出非监督分类名", "type": "text", "default": "LULC_Unsupervised_Map"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
from sklearn.preprocessing import StandardScaler
from sklearn.cluster import MiniBatchKMeans
from sklearn.mixture import GaussianMixture
from sklearn.metrics import silhouette_score

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None or stack.ndim < 2:
    raise ValueError("无法读取栅格波段。")
if stack.ndim == 2:
    stack = stack[None, :, :]
nb, h, w = stack.shape

if bool(PARAMS.get("use_indices", True)):
    cube, valid_mask = _extract_spectral_texture_features(stack, use_texture=False)
else:
    raw_cube = np.stack([stack[b].astype(np.float32) for b in range(nb)], axis=-1)
    valid_mask = np.all(np.isfinite(raw_cube), axis=-1)
    cube = np.where(valid_mask[..., None], raw_cube, np.nan)
X_all = cube.reshape(-1, cube.shape[-1])
v_mask = valid_mask.ravel()
X_v = X_all[v_mask]
if X_v.shape[0] < 10:
    raise ValueError(f"有效像元过少（仅 {X_v.shape[0]} 个），无法聚类。")
X_in = StandardScaler().fit_transform(X_v)
n_feat = int(X_in.shape[1])
if bool(PARAMS.get("use_pca", False)):
    from sklearn.decomposition import PCA
    n_comp = int(PARAMS.get("pca_components") or 3)
    if n_comp>min(n_feat,len(X_in)):
        raise ValueError(f"PCA 主成分数不能超过 {min(n_feat,len(X_in))}。")
    X_in = PCA(n_components=n_comp, random_state=42).fit_transform(X_in)
    n_feat = int(X_in.shape[1])

seed = int(PARAMS.get("random_seed", 42))
method = str(PARAMS.get("method") or "kmeans").lower()
k_req = int(PARAMS.get("n_classes") or 6)
k = k_req
if k>len(X_in) or len(np.unique(X_in,axis=0))<k:
    raise ValueError("有效样本或不同特征向量少于请求的类别数，请降低类别数。")

max_iter = int(PARAMS.get("max_iter") or 200)
if method == "gmm":
    rng = np.random.default_rng(seed)
    sub_idx = rng.choice(len(X_in), size=min(8000, len(X_in)), replace=False)
    gmm = GaussianMixture(n_components=k, covariance_type="diag", random_state=seed, max_iter=max_iter)
    gmm.fit(X_in[sub_idx])
    labels = gmm.predict(X_in) + 1
else:
    km = MiniBatchKMeans(n_clusters=k, random_state=seed, batch_size=2048, n_init=8, max_iter=max_iter)
    labels = km.fit_predict(X_in) + 1

pred_flat = np.zeros(h * w, dtype=np.int32)
pred_flat[v_mask] = labels
pred_map = pred_flat.reshape(h, w)
sk = int(PARAMS.get("smooth_kernel") or 3)
if sk in (3, 5):
    pred_map = _majority_filter_classes(pred_map, valid_mask, size=sk)

sil = float("nan")
try:
    rng = np.random.default_rng(seed)
    sidx = rng.choice(len(X_in), size=min(2000, len(X_in)), replace=False)
    if len(np.unique(labels[sidx])) >= 2:
        sil = float(silhouette_score(X_in[sidx], labels[sidx]))
except Exception as exc:
    print(f"[提示] 轮廓系数计算失败：{exc}")
sil_txt = f"{sil:.4f}" if np.isfinite(sil) else "N/A"
cls_names = {i: f"Cluster_{i}" for i in range(1, k + 1)}
out_name = str(PARAMS.get("output_name") or "LULC_Unsupervised_Map")
studio.add_raster(np.where(valid_mask,pred_map,np.nan), bounds=bounds, name=out_name, cmap="tab10", render_mode="categorical", class_names=cls_names, opacity=0.85)

valid_pred = pred_map[pred_map > 0]
valid_total = max(1, int(valid_pred.size))
vals, cnts = np.unique(valid_pred, return_counts=True)
rows = [{"光谱聚类": cls_names.get(int(v), str(v)), "像元数": int(c), "占比(%)": round(float(c / valid_total * 100), 2)} for v, c in zip(vals, cnts)]
dpi, lang = _setup_journal_style(PARAMS)
fig, ax = plt.subplots(figsize=(6.8, 3.8))
ax.bar([r["光谱聚类"] for r in rows], [r["占比(%)"] for r in rows], color="#0EA5E9", edgecolor="#1E293B", lw=0.5)
ax.set_ylabel("Area Share (%)" if lang == "en" else "像元占比 (%)")
ax.set_title(f"Unsupervised {method.upper()} (k={k}, Silhouette={sil_txt})", fontsize=9.8, fontweight="bold")
ax.grid(True, axis="y", linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_lulc_unsupervised",
    "toolName": f"非监督土地利用聚类 ({method.upper()})",
    "title": f"LULC 非监督聚类 · k={k}",
    "metrics": [
        {"label": "聚类数 k", "value": k, "tone": "accent"},
        {"label": "轮廓系数 (Silhouette)", "value": sil_txt, "tone": "good" if (np.isfinite(sil) and sil > 0.3) else "warn"},
        {"label": "有效特征维数", "value": n_feat, "tone": "info"},
        {"label": "有效像元数", "value": int(valid_pred.size), "tone": "info"},
    ],
    "figures": [{"title": "非监督地类占比分布", "dataUrl": url}],
    "table": {"columns": ["光谱聚类", "像元数", "占比(%)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[Unsupervised {method.upper()}] k={k} | 特征维数={n_feat} | Silhouette={sil_txt} | 输出={out_name}")
''',
    },

    # 4. LULC Change Detection & Transition Matrix
    {
        "id": "cv_lulc_change",
        "category": "geoai_cv",
        "subcategory": "LCZ 与土地利用分类",
        "name": "遥感变化检测与转移矩阵 (分类后 / CVA)",
        "nameEn": "Change Detection & Transition Matrix (Post-Classification / CVA)",
        "desc": "统一的双时相变化检测工具：分类栅格统计转移像元数和占比。连续影像按相同波段顺序计算欧氏距离，输出变化幅度与热点比例。",
        "paramsSchema": [
            {"key": "raster_t1", "label": "前期遥感/分类栅格 (T1)", "type": "raster_layer", "required": True},
            {"key": "raster_t2", "label": "后期遥感/分类栅格 (T2)", "type": "raster_layer", "required": True},
            {"key": "mode", "label": "检测模式", "type": "select", "default": "auto", "options": [{"value": "auto", "label": "自动识别（分类转移矩阵 / 连续差值 CVA）"}, {"value": "categorical", "label": "分类转移矩阵 (Post-Classification)"}, {"value": "cva", "label": "光谱变化矢量分析 (CVA + Otsu)"}]},
            {"key": "cva_threshold", "label": "连续变化阈值方法", "type": "select", "group": "连续变化检测参数", "advanced": True, "default": "otsu", "options": [{"value": "otsu", "label": "Otsu 自适应阈值"}, {"value": "percentile", "label": "高分位阈值 (Top 变化)"}]},
            {"key": "cva_percentile", "label": "显著变化分位阈值 (50–99.9%)", "type": "number", "group": "连续变化检测参数", "advanced": True, "default": 90, "min": 50, "max": 99.9, "step": 0.1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出变化检测栅格名", "type": "text", "default": "LULC_Change_Map"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
a1, b1, m1 = studio.get_raster_array(PARAMS["raster_t1"], band=1)
a2, b2, m2 = studio.get_raster_array(PARAMS["raster_t2"], band=1)
from raster_grid import align
mode = str(PARAMS.get("mode") or "auto").lower()
a2 = align(a2, b2, b1, "bilinear" if mode=="cva" else "nearest")
valid = np.isfinite(a1) & np.isfinite(a2)
if not valid.any():
    raise ValueError("双时相栅格无重叠有效像元（请检查 NoData 与空间范围）。")
u1 = np.unique(a1[valid])
u2 = np.unique(a2[valid])
is_cat = (mode == "categorical") or (mode == "auto" and len(m1["stack"])==len(m2["stack"])==1 and len(u1) <= 20 and len(u2) <= 20 and np.all(np.mod(u1,1)==0) and np.all(np.mod(u2,1)==0))

dpi, lang = _setup_journal_style(PARAMS)
out_name = str(PARAMS.get("output_name") or "LULC_Change_Map")

if is_cat:
    if len(m1["stack"])!=1 or len(m2["stack"])!=1:
        raise ValueError("分类转移需要两幅单波段分类图。")
    if np.any(np.mod(u1,1)) or np.any(np.mod(u2,1)):
        raise ValueError("分类转移矩阵需要整数类别编码。")
    if len(set(u1)|set(u2))>64:
        raise ValueError("类别过多，请确认输入是分类结果或选择连续变化。")
    v1 = np.rint(a1[valid]).astype(int)
    v2 = np.rint(a2[valid]).astype(int)
    classes = sorted(set(int(x) for x in np.unique(v1)) | set(int(x) for x in np.unique(v2)))
    nc = len(classes)
    idx_map = {c: i for i, c in enumerate(classes)}
    i1 = np.searchsorted(classes, v1)
    i2 = np.searchsorted(classes, v2)
    # 向量化 2D 联合直方图（取代逐像元 Python 循环）
    mat = np.bincount(i1 * nc + i2, minlength=nc * nc).reshape(nc, nc)
    chg_arr = np.full(a1.shape, np.nan, dtype=np.float32)
    chg_arr[valid] = (v1 != v2).astype(np.float32)
    chg_pct = float(np.mean(v1 != v2) * 100.0)
    studio.add_raster(
        chg_arr, bounds=b1, name=out_name, cmap="RdYlGn_r",
        render_mode="categorical", class_names={0: "未变化 (Unchanged)", 1: "发生转移 (Changed)"}, opacity=0.82,
    )
    fig, ax = plt.subplots(figsize=(6.4, 5.2))
    im = ax.imshow(mat, cmap="YlOrRd")
    lbs = [f"C{c}" for c in classes]
    ax.set_xticks(range(len(lbs))); ax.set_yticks(range(len(lbs)))
    ax.set_xticklabels(lbs); ax.set_yticklabels(lbs)
    for i in range(len(lbs)):
        for j in range(len(lbs)):
            ax.text(j, i, str(mat[i, j]), ha="center", va="center", fontsize=8,
                    color=("#FFFFFF" if mat[i, j] > mat.max() * 0.55 else "#0F172A"))
    plt.colorbar(im, ax=ax, fraction=0.046, pad=0.04, label="Pixels")
    ax.set_xlabel(f"T2 Class" if lang == "en" else "T2 后期类别"); ax.set_ylabel("T1 Class" if lang == "en" else "T1 前期类别")
    ax.set_title(f"LULC Transition Matrix (Changed={chg_pct:.1f}%)" if lang == "en" else f"土地利用类别转移矩阵 (变化={chg_pct:.1f}%)", fontsize=9.8, fontweight="bold")
    fig.tight_layout()
    url = _fig_to_data_url(fig, dpi=dpi)
    rows = [{"T1→T2": f"C{classes[i]} → C{classes[j]}", "像元数": int(mat[i, j]), "占比(%)": round(float(mat[i, j] / max(1, v1.size) * 100), 2)} for i in range(nc) for j in range(nc) if mat[i, j] > 0]
    rows.sort(key=lambda r: r["像元数"], reverse=True)
    studio.emit_analytics({
        "toolId": "cv_lulc_change", "toolName": "土地利用变化检测", "title": "双期土地利用转移矩阵",
        "metrics": [
            {"label": "变化像元比例", "value": f"{chg_pct:.2f}%", "tone": "warn"},
            {"label": "参与类别数", "value": nc, "tone": "info"},
            {"label": "有效对比较像元", "value": int(v1.size), "tone": "info"},
        ],
        "figures": [{"title": "类别转移矩阵热力图", "dataUrl": url}],
        "table": {"columns": ["T1→T2", "像元数", "占比(%)"], "rows": rows[:30]},
        "mapLayer": out_name,
    })
else:
    if len(m1["stack"]) != len(m2["stack"]):
        raise ValueError("连续变化分析需要两期影像波段数和波段顺序一致。")
    squared = np.zeros(a1.shape,dtype=np.float64)
    for left,right in zip(m1["stack"],m2["stack"]):
        right = align(right,b2,b1,"bilinear")
        squared += (left-right)**2
    diff = np.sqrt(squared)
    valid = np.isfinite(diff)
    if not valid.any():
        raise ValueError("两期全部波段之间无重叠有效像元。")
    diff_valid = diff[valid]
    tmethod = str(PARAMS.get("cva_threshold") or "otsu").lower()
    if tmethod == "percentile":
        pct_v = max(50.0, min(99.9, float(PARAMS.get("cva_percentile") or 90.0)))
        thr_val = float(np.percentile(diff_valid, pct_v))
        hotspot = (diff >= thr_val) & (diff>0) & valid
        thr_desc = f"P{pct_v:g}"
    else:
        u8 = _to_uint8_band(diff)
        thr_u8, mask = cv2.threshold(u8[valid], 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        hotspot = (u8 > thr_u8) & (diff>0) & valid
        if np.ptp(diff_valid)==0:
            hotspot = valid & (diff>0)
        thr_desc = "Otsu"
    chg_pct = float(np.mean(hotspot[valid]) * 100.0)
    studio.add_raster(diff, bounds=b1, name=out_name, cmap="Inferno", opacity=0.82)
    fig, ax = plt.subplots(figsize=(6.8, 3.8))
    ax.hist(diff_valid, bins=40, color="#F97316", edgecolor="#FFF", alpha=0.85)
    ax.set_xlabel("Absolute Change Magnitude |T2 - T1|" if lang == "en" else "变化幅度 |T2 - T1|")
    ax.set_ylabel("Pixel Count" if lang == "en" else "像元数")
    ax.set_title(f"CVA Change Distribution ({thr_desc} Hotspots={chg_pct:.1f}%)" if lang == "en" else f"双期变化强度分布 ({thr_desc} 显著热点={chg_pct:.1f}%)", fontsize=9.8, fontweight="bold")
    ax.grid(True, linestyle="--")
    fig.tight_layout()
    url = _fig_to_data_url(fig, dpi=dpi)
    studio.emit_analytics({
        "toolId": "cv_lulc_change", "toolName": "CVA 光谱变化检测", "title": "双期 CVA 变化强度检测",
        "metrics": [
            {"label": f"显著变化比例 ({thr_desc})", "value": f"{chg_pct:.2f}%", "tone": "warn"},
            {"label": "平均变化幅度", "value": round(float(np.mean(diff_valid)), 4), "tone": "accent"},
        ],
        "figures": [{"title": "变化强度直方图", "dataUrl": url}],
        "table": {"columns": ["统计指标", "数值"], "rows": [
            {"统计指标": "Mean |Δ|", "数值": round(float(np.mean(diff_valid)), 4)},
            {"统计指标": "P95 |Δ|", "数值": round(float(np.percentile(diff_valid, 95)), 4)},
            {"统计指标": f"显著变化占比(%) [{thr_desc}]", "数值": round(chg_pct, 2)},
        ]},
        "mapLayer": out_name,
    })
print(f"[Change Detection] Changed={chg_pct:.2f}% | 输出={out_name}")
''',
    },

    # 5. Building Vector Extraction & Orthogonalization
    {
        "id": "cv_building_extract",
        "category": "geoai_cv",
        "subcategory": "建筑提取与语义分割",
        "name": "建筑矢量提取与直角化规则化",
        "nameEn": "Building Footprint Extraction & Orthogonalization",
        "desc": "基于 NDBI/亮度/形态学顶帽提取高分影像建筑物掩膜，利用 OpenCV 轮廓追踪矢量化、最小面积过滤与最小外接矩形/Douglas-Peucker 直角规则化，直接输出建筑矢量面图层。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {
                "key": "extract_mode",
                "label": "建筑特征响应模式",
                "type": "select",
                "default": "ndbi_morph",
                "options": [
                    {"value": "ndbi_morph", "label": "NDBI 建筑指数 + 形态学闭运算 (多光谱推荐)"},
                    {"value": "tophat", "label": "OpenCV 白顶帽高亮屋顶提取 (高分影像)"},
                    {"value": "otsu_band1", "label": "单波段概率图 Otsu 自适应阈值提取"},
                ],
            },
            {"key": "threshold_pct", "label": "建筑响应分位阈值 (50–98%)", "type": "number", "default": 78, "min": 50, "max": 98, "step": 2},
            {"key": "min_pixels", "label": "最小建筑像元面积去噪 (Pixels)", "type": "number", "default": 8, "min": 2, "max": 500, "step": 2},
            {"key": "ndvi_penalty", "label": "植被抑制权重 (NDBI − w·NDVI，NDBI 模式生效)", "type": "number", "group": "建筑特征响应参数", "advanced": True, "default": 0.55, "min": 0.0, "max": 2.0, "step": 0.05},
            {"key": "tophat_kernel", "label": "白顶帽结构元素尺寸 (Top-Hat 模式生效)", "type": "number", "group": "建筑特征响应参数", "advanced": True, "default": 9, "min": 3, "max": 41, "step": 2},
            {"key": "simplify_eps", "label": "Douglas-Peucker 简化容差比例", "type": "number", "group": "建筑特征响应参数", "advanced": True, "default": 0.025, "min": 0.005, "max": 0.1, "step": 0.005},
            {"key": "min_area_m2", "label": "最小建筑面积过滤 (m²，0=不限制)", "type": "number", "group": "矢量化与规则化", "default": 0, "min": 0, "step": 10},
            {"key": "max_area_m2", "label": "最大建筑面积过滤 (m²，0=不限制，可剔除连片巨斑)", "type": "number", "group": "矢量化与规则化", "default": 0, "min": 0, "step": 100},
            {
                "key": "regularize_mode",
                "label": "建筑物轮廓规则化方法",
                "type": "select",
                "group": "矢量化与规则化",
                "default": "orthogonal_obb",
                "options": [
                    {"value": "orthogonal_obb", "label": "最小外接旋转矩形直角化 (Orthogonal OBB)"},
                    {"value": "approx_poly", "label": "Douglas-Peucker 多边形简化"},
                    {"value": "raw_contour", "label": "保留原始像素轮廓"},
                ],
            },
            {"key": "morph_kernel", "label": "OpenCV 形态学闭/开运算核尺寸", "type": "number", "group": "矢量化与规则化", "advanced": True, "default": 3, "min": 1, "max": 11, "step": 2},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出建筑矢量图层名", "type": "text", "default": "Extracted_Buildings_Vec"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None:
    raise ValueError("无法读取遥感影像数据。")
if stack.ndim == 2:
    stack = stack[None, :, :]
nb, h, w = stack.shape
valid_mask = np.all(np.isfinite(stack), axis=0)
emode = str(PARAMS.get("extract_mode") or "ndbi_morph").lower()

if emode == "ndbi_morph" and nb >= 5:
    nir, swir, red = stack[3].astype(np.float32), stack[4].astype(np.float32), stack[2].astype(np.float32)
    with np.errstate(divide="ignore", invalid="ignore"):
        ndbi = (swir - nir) / (swir + nir + 1e-6)
        ndvi = (nir - red) / (nir + red + 1e-6)
    score = ndbi - float(PARAMS.get("ndvi_penalty") if PARAMS.get("ndvi_penalty") is not None else 0.55) * np.maximum(0.0, ndvi)
    score_u8 = _to_uint8_band(score)
elif emode == "tophat":
    gray = _to_uint8_band(stack[min(2, nb - 1)])
    tk = max(3, int(PARAMS.get("tophat_kernel") or 9))
    if tk % 2 == 0:
        tk += 1
    k_th = cv2.getStructuringElement(cv2.MORPH_RECT, (tk, tk))
    score_u8 = cv2.morphologyEx(gray, cv2.MORPH_TOPHAT, k_th)
else:
    if emode == "ndbi_morph" and nb < 5:
        print(f"[提示] NDBI 模式需要 ≥5 波段影像（当前 {nb} 波段），已退回 Band 1 阈值提取。")
    score_u8 = _to_uint8_band(stack[0])

pct = float(PARAMS.get("threshold_pct") or 78)
if emode == "otsu_band1":
    _, bmask = cv2.threshold(score_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
else:
    thr_val = float(np.percentile(score_u8, pct))
    _, bmask = cv2.threshold(score_u8, thr_val, 255, cv2.THRESH_BINARY)
bmask = np.where(valid_mask, bmask, 0).astype(np.uint8)

mk = max(1, int(PARAMS.get("morph_kernel") or 3))
if mk % 2 == 0:
    mk += 1
kern = cv2.getStructuringElement(cv2.MORPH_RECT, (mk, mk))
bmask = cv2.morphologyEx(bmask, cv2.MORPH_CLOSE, kern)
bmask = cv2.morphologyEx(bmask, cv2.MORPH_OPEN, kern)

contours, _ = cv2.findContours(bmask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
min_px = max(2, int(PARAMS.get("min_pixels") or 8))
reg_mode = str(PARAMS.get("regularize_mode") or "orthogonal_obb").lower()

records = []
for cid, cnt in enumerate(contours):
    px_area = float(cv2.contourArea(cnt))
    if px_area < min_px:
        continue
    rect = cv2.minAreaRect(cnt)
    (_, _), (rw, rh), angle = rect
    if reg_mode == "orthogonal_obb":
        pts_px = cv2.boxPoints(rect)
    elif reg_mode == "approx_poly":
        eps = float(PARAMS.get("simplify_eps") or 0.025) * cv2.arcLength(cnt, True)
        pts_px = cv2.approxPolyDP(cnt, eps, True).reshape(-1, 2)
    else:
        pts_px = cnt.reshape(-1, 2)
    if len(pts_px) < 3:
        continue
    geo_pts = [_pixel_to_geo(p[0], p[1], bounds, w, h) for p in pts_px]
    poly = Polygon(geo_pts).buffer(0)
    if poly.is_empty or poly.geom_type not in ("Polygon", "MultiPolygon"):
        continue
    records.append({
        "bldg_id": len(records) + 1,
        "px_area": round(px_area, 1),
        "orient_deg": round(float(angle % 180.0), 1),
        "aspect": round(float(max(rw, rh) / max(1e-3, min(rw, rh))), 2),
        "solidity": round(float(px_area / max(1e-3, rw * rh)), 3),
        "geometry": poly,
    })

if not records:
    raise ValueError("当前阈值下未检测到满足最小像元面积的建筑图斑，请适当降低分位阈值或最小像元数。")

gdf = gpd.GeoDataFrame(records, crs="EPSG:4326")
gdf_utm = gdf.to_crs(gdf.estimate_utm_crs())
gdf["area_m2"] = np.round(gdf_utm.geometry.area.to_numpy(), 1)
gdf["perim_m"] = np.round(gdf_utm.geometry.length.to_numpy(), 1)
gdf["compactness"] = np.round(4.0 * np.pi * gdf["area_m2"] / np.maximum(1.0, gdf["perim_m"] ** 2), 3)
min_area = float(PARAMS.get("min_area_m2") or 0.0)
max_area = float(PARAMS.get("max_area_m2") or 0.0)
if min_area > 0:
    gdf = gdf[gdf["area_m2"] >= min_area].copy().reset_index(drop=True)
if max_area > 0:
    gdf = gdf[gdf["area_m2"] <= max_area].copy().reset_index(drop=True)
if len(gdf) == 0:
    raise ValueError("建筑面积过滤后没有剩余建筑图斑，请调整 min_area_m2 / max_area_m2 或阈值。")
gdf["bldg_id"] = range(1, len(gdf) + 1)

out_name = str(PARAMS.get("output_name") or "Extracted_Buildings_Vec")
studio.add_layer(gdf, name=out_name, color_by="area_m2", cmap="YlOrRd", opacity=0.82)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 4.0))
ax1.hist(gdf["area_m2"], bins=min(20, max(6, len(gdf) // 3)), color="#F97316", edgecolor="#FFF", alpha=0.86)
ax1.set_xlabel("Building Footprint Area (m²)" if lang == "en" else "建筑基底面积 (m²)")
ax1.set_ylabel("Building Count" if lang == "en" else "建筑栋数")
ax1.set_title(f"Extracted Buildings (N={len(gdf)}, Total={gdf['area_m2'].sum()/1e4:.2f} ha)", fontsize=9.6, fontweight="bold")
ax1.grid(True, linestyle="--")

ax2.hist(gdf["orient_deg"], bins=18, range=(0, 180), color="#3B82F6", edgecolor="#FFF", alpha=0.84)
ax2.set_xlabel("Principal Orientation (°)" if lang == "en" else "建筑主轴朝向角 (°)")
ax2.set_ylabel("Count" if lang == "en" else "栋数")
ax2.set_title("Building Orientation Distribution" if lang == "en" else f"建筑朝向分布 ({reg_mode})", fontsize=9.6, fontweight="bold")
ax2.grid(True, linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

top_tbl = gdf.drop(columns=["geometry"]).sort_values("area_m2", ascending=False).head(30).to_dict(orient="records")
studio.emit_analytics({
    "toolId": "cv_building_extract",
    "toolName": "建筑矢量提取与规则化",
    "title": f"建筑矢量提取 · {len(gdf)} 栋 ({reg_mode})",
    "metrics": [
        {"label": "提取建筑总数", "value": int(len(gdf)), "tone": "accent"},
        {"label": "建筑总占地 (公顷)", "value": round(float(gdf["area_m2"].sum() / 1e4), 3), "tone": "good"},
        {"label": "平均单栋面积 (m²)", "value": round(float(gdf["area_m2"].mean()), 1), "tone": "info"},
        {"label": "平均矩形紧凑度", "value": round(float(gdf["compactness"].mean()), 3), "tone": "info"},
    ],
    "figures": [{"title": "建筑基底面积与主轴朝向分布", "dataUrl": url}],
    "table": {"columns": ["bldg_id", "area_m2", "perim_m", "orient_deg", "aspect", "compactness"], "rows": top_tbl},
    "mapLayer": out_name,
    "mapFields": [
        {"field": "area_m2", "label": "建筑占地面积", "ramp": "YlOrRd", "mode": "3d"},
        {"field": "orient_deg", "label": "主轴朝向角", "ramp": "Viridis", "mode": "2d"},
    ],
})
print(f"[Building Extract] count={len(gdf)} | total_area={gdf['area_m2'].sum()/1e4:.3f} ha | layer={out_name}")
''',
    },

    # 6. Deep Learning Remote Sensing Semantic Segmentation (PyTorch U-Net / DeepLabV3+ / SegFormer)
    {
        "id": "dl_semantic_seg",
        "category": "geoai_cv",
        "subcategory": "建筑提取与语义分割",
        "name": "遥感深度语义分割 (U-Net / ASPP / SE)",
        "nameEn": "Deep Learning Remote Sensing Semantic Segmentation",
        "desc": "使用 PyTorch 在整幅影像上训练轻量编码器和解码器，可选择残差、ASPP 或 SE 通道注意力。无 ROI 时拟合聚类伪标签，伪标签一致率不能代表真实地类精度。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入多波段遥感影像", "type": "raster_layer", "required": True},
            {"key": "roi_layer", "label": "训练样本 ROI（留空使用聚类伪标签）", "type": "vector_layer"},
            {"key": "class_field", "label": "ROI 类别字段", "type": "field", "sourceParam": "roi_layer"},
            {
                "key": "architecture",
                "label": "语义分割网络架构 (Architecture)",
                "type": "select",
                "default": "unet",
                "options": [
                    {"value": "unet", "label": "U-Net 经典编解码跳跃连接网络"},
                    {"value": "deeplabv3p", "label": "U-Net + 多尺度空洞金字塔 (ASPP)"},
                    {"value": "resunet", "label": "ResUNet 残差编码语义分割网"},
                    {"value": "segformer", "label": "U-Net + SE 通道注意力"},
                ],
            },
            {"key": "num_classes", "label": "聚类伪标签类别数", "type": "number", "default": 5, "min": 2, "max": 12, "step": 1},
            {"key": "epochs", "label": "PyTorch 微调训练轮数 (Epochs)", "type": "number", "group": "深度学习训练参数", "default": 35, "min": 8, "max": 200, "step": 5},
            {"key": "lr", "label": "学习率 (Learning Rate)", "type": "number", "group": "深度学习训练参数", "default": 0.008, "min": 0.0005, "max": 0.05, "step": 0.001},
            {"key": "base_channels", "label": "基础通道宽度 (Base Channels)", "type": "number", "group": "深度学习训练参数", "advanced": True, "default": 24, "min": 12, "max": 64, "step": 4},
            {"key": "val_ratio", "label": "验证图斑/伪标签留出比例 (Val Ratio)", "type": "number", "group": "深度学习训练参数", "advanced": True, "default": 0.25, "min": 0.0, "max": 0.5, "step": 0.05},
            {"key": "random_seed", "label": "随机种子 (Random Seed)", "type": "number", "group": "深度学习训练参数", "advanced": True, "default": 42, "min": 0},
            {"key": "tta_flip", "label": "启用水平/垂直翻转测试增强 (TTA)", "type": "boolean", "group": "推理与后处理", "advanced": True, "default": True},
            {"key": "min_region_px", "label": "去除小于 N 像元的碎片图斑 (0=关闭)", "type": "number", "group": "推理与后处理", "advanced": True, "default": 0, "min": 0, "max": 500, "step": 5},
            {"key": "vectorize_mask", "label": "同步将分割掩膜矢量化为多边形图层", "type": "boolean", "group": "推理与后处理", "default": False},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出语义分割栅格名", "type": "text", "default": "DL_Semantic_Seg_Map"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.cluster import MiniBatchKMeans

_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None:
    raise ValueError("无法读取遥感影像。")
if stack.ndim == 2:
    stack = stack[None, :, :]
nb, h, w = stack.shape
tf = meta["transform"]

# NoData mask & z-score normalization over valid pixels only
valid_mask = np.all(np.isfinite(stack), axis=0)
if int(valid_mask.sum()) < 25:
    raise ValueError("影像有效像元过少，无法训练/推理语义分割。")
bands_norm = []
for b in range(nb):
    arr = stack[b].astype(np.float32)
    v = arr[valid_mask]
    bands_norm.append(np.where(valid_mask, (arr - float(v.mean())) / (float(v.std()) + 1e-6), 0.0).astype(np.float32))
img_np = np.stack(bands_norm, axis=0)

roi_name = str(PARAMS.get("roi_layer") or "").strip()
label_mask = np.full((h, w), -1, dtype=np.int64)
id_to_name = {}
supervised_mode = False
group_mask = np.zeros((h, w), dtype=np.int32)
if roi_name:
    try:
        rois = studio.get_layer(roi_name).to_crs(meta["crs"]).reset_index(drop=True)
        cfield = str(PARAMS.get("class_field") or "").strip()
        if not cfield or cfield not in rois.columns:
            cands = [c for c in rois.columns if c != "geometry" and any(k in c.lower() for k in ("class", "lulc", "lcz", "label", "type", "code"))]
            cfield = cands[0] if cands else [c for c in rois.columns if c != "geometry"][0]
        raw = rois[cfield]
        num_col = pd.to_numeric(raw, errors="coerce")
        is_num = bool(num_col.notna().any()) and num_col.notna().sum() == rois[cfield].notna().sum() and bool((num_col.dropna() % 1 == 0).all())
        rois = rois.reset_index(drop=True)
        keep_rows = rois.geometry.notna() & ~rois.geometry.is_empty
        name_cols = [c for c in rois.columns if c != "geometry" and "name" in c.lower()]
        if is_num:
            cid_vals = num_col.fillna(0).astype(int)
            if (cid_vals<0).any() or (cid_vals>16777215).any():
                raise ValueError("类别编码应为 0 至 16777215 的整数。")
            keep_rows = keep_rows & num_col.notna()
            rois_sub = rois[keep_rows].reset_index(drop=True)
            row_cid = cid_vals[keep_rows].to_numpy(dtype=int)
            class_ids = sorted(int(v) for v in np.unique(row_cid).tolist())
            for i, cid in enumerate(class_ids):
                nm = f"Class {cid}"
                if name_cols:
                    vs_nm = rois_sub.loc[row_cid == cid, name_cols[0]].dropna().astype(str)
                    if len(vs_nm) and vs_nm.iloc[0].strip():
                        nm = vs_nm.iloc[0].strip()
                id_to_name[i + 1] = nm
        else:
            txt = raw.astype(str).str.strip()
            uniq = sorted(v for v in txt.dropna().unique().tolist() if v and v.lower() != "nan")
            n2i = {nm: i for i, nm in enumerate(uniq)}
            keep_rows = keep_rows & txt.isin(uniq)
            rois_sub = rois[keep_rows].reset_index(drop=True)
            row_cid = txt[keep_rows].map(n2i).astype(int).to_numpy(dtype=int)
            class_ids = list(range(len(uniq)))
            id_to_name = {i + 1: nm for i, nm in enumerate(uniq)}
        c2i = {cid: i for i, cid in enumerate(class_ids)}
        for ridx, (_, row) in enumerate(rois_sub.iterrows()):
            m = geometry_mask([row.geometry], out_shape=(h, w), transform=tf, all_touched=False, invert=True) & valid_mask
            if np.any(label_mask[m]>=0):
                raise ValueError("训练样本重叠，请去除重复标记的像元。")
            label_mask[m] = c2i[int(row_cid[ridx])]
            group_mask[m] = ridx + 1
        if int((label_mask >= 0).sum()) >= 25 and len(np.unique(label_mask[label_mask >= 0]).tolist()) >= 2:
            supervised_mode = True
        else:
            raise ValueError("监督训练至少需要两个类别和 25 个有效样本像元。")
    except Exception as exc:
        raise ValueError(f"训练样本不可用：{exc}") from exc

if not supervised_mode:
    k_cls_req = max(2, min(12, int(PARAMS.get("num_classes") or 5)))
    k_cls = max(2, min(k_cls_req, max(2, int(valid_mask.sum()) // 2)))
    flat_valid_idx = np.flatnonzero(valid_mask.ravel())
    X_km = img_np.reshape(nb, -1).T[flat_valid_idx]
    km = MiniBatchKMeans(n_clusters=k_cls, random_state=42, batch_size=2048, n_init=6)
    pseudo = km.fit_predict(X_km).astype(np.int64)
    label_mask = np.full((h, w), -1, dtype=np.int64)
    label_mask.ravel()[flat_valid_idx] = pseudo
    id_to_name = {i + 1: f"SegClass_{i + 1}" for i in range(k_cls)}
    if k_cls != k_cls_req:
        print(f"[提示] 请求类别数 {k_cls_req} 超过有效像元支持范围，已调整为 {k_cls}。")

n_classes = len(id_to_name)
arch = str(PARAMS.get("architecture") or "unet").lower()
c0 = max(12, int(PARAMS.get("base_channels") or 24))
epochs = max(8, int(PARAMS.get("epochs") or 35))
lr = float(PARAMS.get("lr") or 0.008)
seed = int(PARAMS.get("random_seed", 42))
val_ratio = max(0.0, min(0.5, float(PARAMS.get("val_ratio") if PARAMS.get("val_ratio") is not None else 0.25)))
device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
dev_str = f"CUDA ({torch.cuda.get_device_name(0)[:18]})" if device.type == "cuda" else "CPU"
torch.manual_seed(seed)
np.random.seed(seed)

# Spatial validation split: hold out whole ROI polygons (supervised) or random labeled pixels (pseudo labels)
labeled_full = (label_mask >= 0) & valid_mask
val_mask = np.zeros((h, w), dtype=bool)
if val_ratio > 0 and labeled_full.any():
    rng = np.random.default_rng(seed)
    if supervised_mode and group_mask.max() > 0:
        val_groups = set()
        for k in range(n_classes):
            gs = sorted(int(v) for v in np.unique(group_mask[labeled_full & (label_mask == k)]).tolist())
            if len(gs) < 2:
                raise ValueError("要按图斑验证，每类至少需要两个有效独立样本。")
            if len(gs) >= 2:
                n_take = min(max(1, int(round(len(gs) * val_ratio))), len(gs) - 1)
                val_groups.update(int(v) for v in rng.choice(gs, size=n_take, replace=False).tolist())
        if val_groups:
            val_mask = np.isin(group_mask, sorted(val_groups)) & labeled_full
    else:
        ys, xs = np.nonzero(labeled_full)
        if len(ys) > 0:
            sel = rng.choice(len(ys), size=max(1, int(len(ys) * val_ratio)), replace=False)
            val_mask[ys[sel], xs[sel]] = True
train_mask = labeled_full & ~val_mask
for k in range(n_classes):
    if not (train_mask & (label_mask == k)).any():
        raise ValueError(f"类别 {k+1} 缺少训练像元，请补充样本或降低留出比例。")
train_label = np.where(train_mask, label_mask, -1).astype(np.int64)
if val_mask.any():
    eval_mask = val_mask
    eval_note = "按 ROI 图斑留出验证" if supervised_mode else "伪标签随机留出验证"
else:
    eval_mask = labeled_full
    eval_note = "训练集内拟合（未形成有效验证集）"

class _ConvBlock(nn.Module):
    def __init__(self, ci, co, residual=False):
        super().__init__()
        self.res = residual and (ci == co)
        self.net = nn.Sequential(
            nn.Conv2d(ci, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.GELU(),
            nn.Conv2d(co, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.GELU(),
        )
    def forward(self, x):
        return x + self.net(x) if self.res else self.net(x)

class _GeoSegNet(nn.Module):
    def __init__(self, in_c, out_c, ch, kind):
        super().__init__()
        self.kind = kind
        is_res = kind == "resunet"
        self.enc1 = _ConvBlock(in_c, ch, False)
        self.enc2 = _ConvBlock(ch, ch * 2, is_res)
        self.enc3 = _ConvBlock(ch * 2, ch * 4, is_res)
        if kind == "deeplabv3p":
            self.aspp1 = nn.Conv2d(ch * 4, ch * 2, 1)
            self.aspp2 = nn.Conv2d(ch * 4, ch * 2, 3, padding=2, dilation=2)
            self.aspp3 = nn.Conv2d(ch * 4, ch * 2, 3, padding=4, dilation=4)
            self.aspp_fuse = nn.Sequential(nn.Conv2d(ch * 6, ch * 4, 1, bias=False), nn.BatchNorm2d(ch * 4), nn.GELU())
        elif kind == "segformer":
            self.se_fc = nn.Sequential(nn.AdaptiveAvgPool2d(1), nn.Conv2d(ch * 4, ch, 1), nn.GELU(), nn.Conv2d(ch, ch * 4, 1), nn.Sigmoid())
        self.dec2 = _ConvBlock(ch * 4 + ch * 2, ch * 2, False)
        self.dec1 = _ConvBlock(ch * 2 + ch, ch, False)
        self.head = nn.Conv2d(ch, out_c, 1)

    def forward(self, x):
        e1 = self.enc1(x)
        e2 = self.enc2(F.max_pool2d(e1, 2, ceil_mode=True))
        b = self.enc3(F.max_pool2d(e2, 2, ceil_mode=True))
        if self.kind == "deeplabv3p":
            b = self.aspp_fuse(torch.cat([self.aspp1(b), self.aspp2(b), self.aspp3(b)], dim=1))
        elif self.kind == "segformer":
            b = b * self.se_fc(b)
        u2 = F.interpolate(b, size=e2.shape[2:], mode="bilinear", align_corners=False)
        d2 = self.dec2(torch.cat([u2, e2], dim=1))
        u1 = F.interpolate(d2, size=e1.shape[2:], mode="bilinear", align_corners=False)
        d1 = self.dec1(torch.cat([u1, e1], dim=1))
        return self.head(d1)

net = _GeoSegNet(nb, n_classes, c0, arch).to(device)
x_t = torch.tensor(img_np[None, ...], dtype=torch.float32, device=device)
y_t = torch.tensor(train_label[None, ...], dtype=torch.long, device=device)
eval_label = np.where(eval_mask, label_mask, -1)
y_eval_t = torch.tensor(eval_label[None, ...], dtype=torch.long, device=device)
opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=1e-4)
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
loss_fn = nn.CrossEntropyLoss(ignore_index=-1)

losses, val_losses, val_accs = [], [], []
best_val = -1.0
best_state = None
for _ in range(epochs):
    net.train()
    opt.zero_grad()
    logits = net(x_t)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    sched.step()
    losses.append(float(loss.item()))
    if val_mask.any():
        net.eval()
        with torch.no_grad():
            v_logits = net(x_t)
            v_loss = float(loss_fn(v_logits, y_eval_t).item())
            v_pred = v_logits.argmax(dim=1)
            m_v = y_eval_t >= 0
            v_acc = float((v_pred[m_v] == y_eval_t[m_v]).float().mean().item())
        val_losses.append(round(v_loss, 4))
        val_accs.append(round(v_acc * 100.0, 2))
        if v_acc >= best_val:
            best_val = v_acc
            best_state = {k: v.detach().cpu().clone() for k, v in net.state_dict().items()}
if best_state is not None:
    net.load_state_dict(best_state)
net.eval()
with torch.no_grad():
    probs = F.softmax(net(x_t), dim=1)
    if PARAMS.get("tta_flip", True):
        p_h = torch.flip(F.softmax(net(torch.flip(x_t, [3])), dim=1), [3])
        p_v = torch.flip(F.softmax(net(torch.flip(x_t, [2])), dim=1), [2])
        probs = (probs + p_h + p_v) / 3.0
    pred_cls = (probs.argmax(dim=1).squeeze(0).cpu().numpy() + 1).astype(np.int32)
    pred_cls = np.where(valid_mask, pred_cls, 0).astype(np.int32)
    conf_mean = float(probs.max(dim=1).values[0][torch.from_numpy(valid_mask).to(device)].mean().item()) if valid_mask.any() else 0.0

min_reg = int(PARAMS.get("min_region_px") or 0)
if min_reg > 0:
    from scipy.ndimage import label as nd_label
    cleaned = np.zeros_like(pred_cls)
    for k in range(1, n_classes + 1):
        comp, nc = nd_label(pred_cls == k)
        if nc > 0:
            sizes = np.bincount(comp.ravel())
            keep_mask = (comp > 0) & (sizes[comp] >= min_reg)
            cleaned[keep_mask] = k
    pred_cls = cleaned

# Validation metrics on held-out pixels (or clearly-labelled training fit if no holdout exists)
gt_eval = label_mask[eval_mask] + 1
pr_eval = pred_cls[eval_mask]
ious = []
for c in range(1, n_classes + 1):
    inter = int(np.sum((gt_eval == c) & (pr_eval == c)))
    union = int(np.sum((gt_eval == c) | (pr_eval == c)))
    if union > 0:
        ious.append(inter / union)
miou = float(np.mean(ious)) if ious else 0.0
oa = float(np.mean(gt_eval == pr_eval)) if gt_eval.size > 0 else 0.0

out_name = str(PARAMS.get("output_name") or f"DL_{arch.upper()}_Seg")
codes = class_ids if supervised_mode and is_num else list(range(1,n_classes+1))
export_labels = {codes[k-1]:v for k,v in id_to_name.items()}
mapped = np.asarray([np.nan]+codes,dtype=np.float32)[pred_cls]
studio.add_raster(mapped, bounds=bounds, name=out_name, cmap="tab10", render_mode="categorical", class_names=export_labels, opacity=0.86)

if PARAMS.get("vectorize_mask", False):
    from rasterio.features import shapes
    from shapely.geometry import shape
    vec_recs = []
    for geom,cid in shapes(pred_cls,mask=pred_cls>0,transform=tf):
        k = int(cid)
        vec_recs.append({"class_id":codes[k-1],"class_name":id_to_name[k],"geometry":shape(geom)})
    if vec_recs:
        studio.add_layer(gpd.GeoDataFrame(vec_recs,crs=bounds.crs),name=f"{out_name}_Polygons",color_by="class_id",cmap="Spectral",opacity=0.72)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 3.9))
ax1.plot(range(1, len(losses) + 1), losses, color="#7C3AED", lw=1.8, label="Train Loss")
if val_losses:
    ax1.plot(range(1, len(val_losses) + 1), val_losses, "--", color="#F59E0B", lw=1.4, label="Val Loss")
ax1.set_xlabel("Epoch" if lang == "en" else "训练轮次 (Epoch)")
ax1.set_ylabel("Cross-Entropy Loss")
ax1.set_title(f"{arch.upper()} Training Loss ({dev_str})", fontsize=9.8, fontweight="bold")
ax1.grid(True, linestyle="--")
ax1.legend(fontsize=8)

valid_pred = pred_cls[pred_cls > 0]
valid_total = max(1, int(valid_pred.size))
vals, cnts = np.unique(valid_pred, return_counts=True)
pcts = cnts / float(valid_total) * 100.0
ax2.barh([id_to_name.get(int(v), f"Class {v}") for v in vals][::-1], pcts[::-1], color="#10B981", edgecolor="#1E293B", lw=0.45)
ax2.set_xlabel("Segmented Area Share (%)" if lang == "en" else "语义分割像元占比 (%)")
ax2.set_title(f"{eval_note}: mIoU={miou*100:.1f}%, OA={oa*100:.1f}%", fontsize=9.4, fontweight="bold")
ax2.grid(True, axis="x", linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

rows = [{"语义类别": id_to_name.get(int(v), f"Class {v}"), "像元数": int(c), "占比(%)": round(float(c / valid_total * 100), 2)} for v, c in zip(vals, cnts)]
studio.emit_analytics({
    "toolId": "dl_semantic_seg",
    "toolName": f"遥感语义分割 ({arch.upper()})",
    "title": f"PyTorch {arch.upper()} 遥感语义分割",
    "metrics": [
        {"label": "mIoU", "value": f"{miou*100:.2f}%", "tone": "good"},
        {"label": "像素精度 (OA)", "value": f"{oa*100:.2f}%", "tone": "accent"},
        {"label": "平均置信度", "value": f"{conf_mean*100:.1f}%", "tone": "info"},
        {"label": "计算设备", "value": dev_str, "tone": "accent"},
        {"label": "验证方式", "value": eval_note, "tone": "info"},
    ],
    "figures": [{"title": "深度分割收敛曲线与类别占比", "dataUrl": url}],
    "table": {"columns": ["语义类别", "像元数", "占比(%)"], "rows": rows},
    "mapLayer": out_name,
})
print(f"[DL-Seg {arch.upper()}] device={dev_str} | {eval_note} | mIoU={miou*100:.2f}% | OA={oa*100:.2f}% | mode={'ROI监督' if supervised_mode else '自监督伪标签'}")
''',
    },

    # 7. OpenCV Edge Detection & Probabilistic Hough Road/Line Extraction
    {
        "id": "cv_edge_hough",
        "category": "geoai_cv",
        "subcategory": "OpenCV 计算机视觉提取",
        "name": "OpenCV 边缘与霍夫道路直线提取",
        "nameEn": "OpenCV Edge & Hough Line Extraction",
        "desc": "真 OpenCV (cv2) Canny/Sobel/Scharr 边缘提取 + HoughLinesP 概率霍夫直线检测，自动地理配准输出线状道路/边界矢量图层与方向统计图。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "处理波段号 (Band)", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "edge_operator", "label": "边缘检测算子", "type": "select", "default": "canny", "options": [{"value": "canny", "label": "Canny 双阈值边缘 (推荐)"}, {"value": "sobel", "label": "Sobel 一阶梯度幅值"}, {"value": "scharr", "label": "Scharr 高精梯度算子"}, {"value": "laplacian", "label": "Laplacian 二阶边缘"}]},
            {"key": "canny_low", "label": "Canny 低阈值", "type": "number", "group": "边缘与霍夫参数", "default": 45, "min": 5, "max": 200, "step": 5},
            {"key": "canny_high", "label": "Canny 高阈值", "type": "number", "group": "边缘与霍夫参数", "default": 135, "min": 20, "max": 255, "step": 5},
            {"key": "hough_threshold", "label": "霍夫累加投票阈值", "type": "number", "group": "边缘与霍夫参数", "default": 25, "min": 5, "max": 200, "step": 5},
            {"key": "min_line_px", "label": "最小线段像素长度", "type": "number", "group": "边缘与霍夫参数", "advanced": True, "default": 12, "min": 3, "max": 200, "step": 2},
            {"key": "max_line_gap", "label": "最大断线连接间距 (px)", "type": "number", "group": "边缘与霍夫参数", "advanced": True, "default": 5, "min": 1, "max": 50, "step": 1},
            {"key": "blur_ksize", "label": "高斯预平滑核尺寸", "type": "select", "group": "预处理与霍夫分辨率", "advanced": True, "default": "3", "options": [{"value": "3", "label": "3 × 3"}, {"value": "5", "label": "5 × 5"}, {"value": "7", "label": "7 × 7"}]},
            {"key": "blur_sigma", "label": "高斯平滑 σ", "type": "number", "group": "预处理与霍夫分辨率", "advanced": True, "default": 0.8, "min": 0.0, "max": 5.0, "step": 0.1},
            {"key": "hough_rho", "label": "霍夫距离分辨率 rho (px)", "type": "number", "group": "预处理与霍夫分辨率", "advanced": True, "default": 1, "min": 1, "max": 10, "step": 1},
            {"key": "hough_theta_deg", "label": "霍夫角度分辨率 theta (°)", "type": "number", "group": "预处理与霍夫分辨率", "advanced": True, "default": 1, "min": 0.1, "max": 10, "step": 0.1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出直线矢量图层名", "type": "text", "default": "OpenCV_Hough_Lines"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
gray = _to_uint8_band(arr)
blur_k = max(1, int(PARAMS.get("blur_ksize") or 3))
if blur_k % 2 == 0:
    blur_k += 1
blur_sigma = float(PARAMS.get("blur_sigma") if PARAMS.get("blur_sigma") is not None else 0.8)
blur = cv2.GaussianBlur(gray, (blur_k, blur_k), blur_sigma) if blur_sigma > 0 else gray
op = str(PARAMS.get("edge_operator") or "canny").lower()

if op == "sobel":
    gx = cv2.Sobel(blur, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(blur, cv2.CV_32F, 0, 1, ksize=3)
    mag = _to_uint8_band(np.sqrt(gx * gx + gy * gy))
    _, edges = cv2.threshold(mag, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
elif op == "scharr":
    gx = cv2.Scharr(blur, cv2.CV_32F, 1, 0)
    gy = cv2.Scharr(blur, cv2.CV_32F, 0, 1)
    mag = _to_uint8_band(np.sqrt(gx * gx + gy * gy))
    _, edges = cv2.threshold(mag, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
elif op == "laplacian":
    lap = _to_uint8_band(np.abs(cv2.Laplacian(blur, cv2.CV_32F, ksize=3)))
    _, edges = cv2.threshold(lap, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
else:
    edges = cv2.Canny(blur, float(PARAMS.get("canny_low") or 45), float(PARAMS.get("canny_high") or 135))

out_name = str(PARAMS.get("output_name") or "OpenCV_Hough_Lines")
studio.add_raster(edges.astype(np.float32), bounds=bounds, name=f"{out_name}_Edges", cmap="Inferno", opacity=0.72)

rho_res = max(1.0, float(PARAMS.get("hough_rho") or 1.0))
theta_res = np.deg2rad(max(0.1, float(PARAMS.get("hough_theta_deg") or 1.0)))
lines = cv2.HoughLinesP(
    edges, rho=rho_res, theta=theta_res,
    threshold=int(PARAMS.get("hough_threshold") or 25),
    minLineLength=int(PARAMS.get("min_line_px") or 12),
    maxLineGap=int(PARAMS.get("max_line_gap") or 5),
)
recs = []
if lines is not None:
    for lid, seg in enumerate(lines.reshape(-1, 4), 1):
        x1, y1, x2, y2 = seg
        p1 = _pixel_to_geo(x1, y1, bounds, w, h)
        p2 = _pixel_to_geo(x2, y2, bounds, w, h)
        ang = float((np.degrees(np.arctan2(y2 - y1, x2 - x1))) % 180.0)
        recs.append({"line_id": lid, "px_len": round(float(np.hypot(x2 - x1, y2 - y1)), 1), "azimuth_deg": round(ang, 1), "geometry": LineString([p1, p2])})

if recs:
    gdf = gpd.GeoDataFrame(recs, crs="EPSG:4326")
    gdf["len_m"] = np.round(gdf.to_crs(gdf.estimate_utm_crs()).geometry.length.to_numpy(), 1)
    studio.add_layer(gdf, name=out_name, color_by="len_m", cmap="Plasma", opacity=0.92)
    angs = gdf["azimuth_deg"].to_numpy()
    tot_km = float(gdf["len_m"].sum() / 1000.0)
else:
    gdf = None
    angs = np.array([])
    tot_km = 0.0

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.9))
ax1.imshow(edges, cmap="gray")
ax1.set_title(f"OpenCV {op.upper()} Edge Map ({np.mean(edges>0)*100:.1f}%)", fontsize=9.6, fontweight="bold")
ax1.axis("off")

if len(angs) > 0:
    ax2.hist(angs, bins=18, range=(0, 180), color="#38BDF8", edgecolor="#1E293B", lw=0.45)
ax2.set_xlabel("Line Azimuth (°)" if lang == "en" else "提取线段方位角 (°)")
ax2.set_ylabel("Segment Count" if lang == "en" else "线段数")
ax2.set_title(f"HoughLinesP Segments (N={len(recs)}, {tot_km:.2f} km)", fontsize=9.6, fontweight="bold")
ax2.grid(True, linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_edge_hough",
    "toolName": "OpenCV 边缘与霍夫直线提取",
    "title": f"OpenCV {op.upper()} + Hough 线特征提取",
    "metrics": [
        {"label": "提取线段数", "value": len(recs), "tone": "accent"},
        {"label": "总长度 (km)", "value": round(tot_km, 3), "tone": "good"},
        {"label": "边缘像元占比", "value": f"{np.mean(edges>0)*100:.2f}%", "tone": "info"},
    ],
    "figures": [{"title": "边缘检测与线段方位分布", "dataUrl": url}],
    "table": {"columns": ["line_id", "len_m", "px_len", "azimuth_deg"], "rows": gdf.drop(columns=["geometry"]).head(30).to_dict(orient="records") if gdf is not None else []},
    "mapLayer": out_name if recs else None,
    "mapFields": [{"field": "len_m", "label": "线段长度(m)", "ramp": "Plasma", "mode": "2d"}] if recs else [],
})
print(f"[OpenCV Edge+Hough] op={op} | segments={len(recs)} | total={tot_km:.3f} km")
''',
    },

    # 8. OpenCV CLAHE Enhancement & Morphological Filtering
    {
        "id": "cv_morphology_clahe",
        "category": "geoai_cv",
        "subcategory": "OpenCV 计算机视觉提取",
        "name": "OpenCV 影像增强与形态学滤波",
        "nameEn": "OpenCV CLAHE Enhancement & Morphology",
        "desc": "真 OpenCV CLAHE 局部自适应直方图均衡 + 双边保边去噪 + 数学形态学（开/闭/梯度/顶帽/黑帽）滤波，显著增强建筑物屋顶与道路纹理。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "处理波段号 (Band)", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "apply_clahe", "label": "启用 CLAHE 局部对比度增强", "type": "boolean", "default": True},
            {"key": "clahe_clip", "label": "CLAHE 对比度截断上限 (Clip Limit)", "type": "number", "default": 2.5, "min": 0.5, "max": 10.0, "step": 0.5},
            {"key": "denoise", "label": "去噪滤波器", "type": "select", "default": "bilateral", "options": [{"value": "none", "label": "不去噪"}, {"value": "bilateral", "label": "双边保边滤波 (Bilateral · 推荐)"}, {"value": "gaussian", "label": "高斯平滑 (Gaussian)"}, {"value": "median", "label": "中值去椒盐 (Median)"}]},
            {"key": "morph_op", "label": "形态学运算类型", "type": "select", "group": "形态学滤波参数", "default": "tophat", "options": [{"value": "none", "label": "仅增强不做形态学"}, {"value": "open", "label": "开运算 Opening (去小亮噪点)"}, {"value": "close", "label": "闭运算 Closing (填补暗孔洞)"}, {"value": "gradient", "label": "形态学梯度 Gradient (提边界)"}, {"value": "tophat", "label": "白顶帽 Top-Hat (提取高亮建筑/屋顶)"}, {"value": "blackhat", "label": "黑帽 Black-Hat (提取暗阴影/水体沟渠)"}]},
            {"key": "kernel_shape", "label": "结构元素形状", "type": "select", "group": "形态学滤波参数", "advanced": True, "default": "ellipse", "options": [{"value": "rect", "label": "矩形 (MORPH_RECT)"}, {"value": "ellipse", "label": "椭圆 (MORPH_ELLIPSE)"}, {"value": "cross", "label": "十字 (MORPH_CROSS)"}]},
            {"key": "kernel_size", "label": "结构元素核尺寸 (奇数)", "type": "number", "group": "形态学滤波参数", "default": 5, "min": 3, "max": 25, "step": 2},
            {"key": "clahe_grid", "label": "CLAHE 分块网格数 (tileGridSize, 8=标准)", "type": "number", "group": "增强与去噪细粒度参数", "advanced": True, "default": 8, "min": 2, "max": 16, "step": 1},
            {"key": "bilateral_d", "label": "双边滤波邻域直径 d", "type": "number", "group": "增强与去噪细粒度参数", "advanced": True, "default": 5, "min": 3, "max": 15, "step": 2},
            {"key": "bilateral_sigma", "label": "双边滤波 sigmaColor / sigmaSpace", "type": "number", "group": "增强与去噪细粒度参数", "advanced": True, "default": 40, "min": 5, "max": 150, "step": 5},
            {"key": "gaussian_sigma", "label": "高斯平滑 σ", "type": "number", "group": "增强与去噪细粒度参数", "advanced": True, "default": 1.0, "min": 0.1, "max": 5.0, "step": 0.1},
            {"key": "median_size", "label": "中值滤波核尺寸", "type": "select", "group": "增强与去噪细粒度参数", "advanced": True, "default": "3", "options": [{"value": "3", "label": "3 × 3"}, {"value": "5", "label": "5 × 5"}, {"value": "7", "label": "7 × 7"}]},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出增强栅格名", "type": "text", "default": "OpenCV_Enhanced_Raster"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
orig_u8 = _to_uint8_band(arr)
img = orig_u8.copy()

if PARAMS.get("apply_clahe", True):
    grid = max(2, min(16, int(PARAMS.get("clahe_grid") or 8)))
    clahe = cv2.createCLAHE(clipLimit=float(PARAMS.get("clahe_clip") or 2.5), tileGridSize=(grid, grid))
    img = clahe.apply(img)

dn = str(PARAMS.get("denoise") or "bilateral").lower()
if dn == "bilateral":
    bd = max(1, int(PARAMS.get("bilateral_d") or 5))
    bs = float(PARAMS.get("bilateral_sigma") or 40.0)
    img = cv2.bilateralFilter(img, d=bd, sigmaColor=bs, sigmaSpace=bs)
elif dn == "gaussian":
    gs = float(PARAMS.get("gaussian_sigma") or 1.0)
    gk = max(3, int(round(gs * 4)) | 1)
    img = cv2.GaussianBlur(img, (gk, gk), gs)
elif dn == "median":
    ms = int(PARAMS.get("median_size") or 3)
    if ms % 2 == 0:
        ms += 1
    img = cv2.medianBlur(img, ms)

mop = str(PARAMS.get("morph_op") or "tophat").lower()
ks = max(3, int(PARAMS.get("kernel_size") or 5))
if ks % 2 == 0:
    ks += 1
shape_map = {"rect": cv2.MORPH_RECT, "ellipse": cv2.MORPH_ELLIPSE, "cross": cv2.MORPH_CROSS}
kern = cv2.getStructuringElement(shape_map.get(str(PARAMS.get("kernel_shape") or "ellipse").lower(), cv2.MORPH_ELLIPSE), (ks, ks))
op_map = {"open": cv2.MORPH_OPEN, "close": cv2.MORPH_CLOSE, "gradient": cv2.MORPH_GRADIENT, "tophat": cv2.MORPH_TOPHAT, "blackhat": cv2.MORPH_BLACKHAT}
if mop in op_map:
    img = cv2.morphologyEx(img, op_map[mop], kern)

out_name = str(PARAMS.get("output_name") or f"OpenCV_{mop.upper()}")
studio.add_raster(np.where(np.isfinite(arr),img.astype(np.float32),np.nan), bounds=bounds, name=out_name, cmap="viridis", opacity=0.88)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.9))
ax1.imshow(orig_u8, cmap="gray")
ax1.set_title("Original Band (uint8)" if lang == "en" else "原始波段影像", fontsize=9.6, fontweight="bold")
ax1.axis("off")
ax2.imshow(img, cmap="viridis")
ax2.set_title(f"OpenCV Enhanced ({dn} + {mop}, k={ks})", fontsize=9.6, fontweight="bold")
ax2.axis("off")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_morphology_clahe",
    "toolName": "OpenCV 增强与形态学滤波",
    "title": f"OpenCV CLAHE + {mop.upper()} 滤波对比",
    "metrics": [
        {"label": "原始对比度 (Std)", "value": round(float(orig_u8.std()), 2), "tone": "info"},
        {"label": "增强后对比度 (Std)", "value": round(float(img.std()), 2), "tone": "good"},
        {"label": "形态学运算", "value": f"{mop.upper()} ({ks}×{ks})", "tone": "accent"},
    ],
    "figures": [{"title": "OpenCV 处理前后对比图", "dataUrl": url}],
    "table": {"columns": ["指标", "处理前", "处理后"], "rows": [
        {"指标": "Mean", "处理前": round(float(orig_u8.mean()), 2), "处理后": round(float(img.mean()), 2)},
        {"指标": "Std", "处理前": round(float(orig_u8.std()), 2), "处理后": round(float(img.std()), 2)},
        {"指标": "P95", "处理前": round(float(np.percentile(orig_u8, 95)), 2), "处理后": round(float(np.percentile(img, 95)), 2)},
    ]},
    "mapLayer": out_name,
})
print(f"[OpenCV Morph+CLAHE] op={mop} k={ks} | std {orig_u8.std():.2f} -> {img.std():.2f}")
''',
    },

    # 9. OpenCV Watershed OBIA Segmentation
    {
        "id": "cv_watershed_obia",
        "category": "geoai_cv",
        "subcategory": "OpenCV 计算机视觉提取",
        "name": "OpenCV 分水岭面向对象分割 (Watershed OBIA)",
        "nameEn": "OpenCV Watershed Object-Based Segmentation",
        "desc": "真 OpenCV 距离变换标记 + 分水岭 (cv2.watershed) 面向对象影像分割，自动将影像切分为均质地理对象并矢量化，统计每个图斑的光谱均值、面积与形状指数。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "dist_ratio", "label": "距离变换前景种子阈值 (0.15–0.75)", "type": "number", "default": 0.35, "min": 0.1, "max": 0.8, "step": 0.05},
            {"key": "min_obj_px", "label": "最小图斑对象像元数", "type": "number", "default": 10, "min": 3, "max": 500, "step": 2},
            {"key": "opening_iter", "label": "前景开运算迭代次数", "type": "number", "group": "形态学与种子控制", "advanced": True, "default": 1, "min": 1, "max": 5, "step": 1},
            {"key": "dilate_iter", "label": "确定背景膨胀迭代次数", "type": "number", "group": "形态学与种子控制", "advanced": True, "default": 2, "min": 1, "max": 6, "step": 1},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出 OBIA 对象矢量名", "type": "text", "default": "OpenCV_Watershed_Objects"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
_, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=1)
stack = meta["stack"]
if stack is None:
    raise ValueError("无法读取遥感影像。")
if stack.ndim == 2:
    stack = stack[None, :, :]
nb, h, w = stack.shape
if nb >= 3:
    bgr = np.stack([_to_uint8_band(stack[0]), _to_uint8_band(stack[1]), _to_uint8_band(stack[2])], axis=-1)
else:
    g0 = _to_uint8_band(stack[0])
    bgr = np.stack([g0, g0, g0], axis=-1)
gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
_, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
kern = np.ones((3, 3), np.uint8)
opening = cv2.morphologyEx(thresh, cv2.MORPH_OPEN, kern, iterations=max(1, int(PARAMS.get("opening_iter") or 1)))
sure_bg = cv2.dilate(opening, kern, iterations=max(1, int(PARAMS.get("dilate_iter") or 2)))
dist = cv2.distanceTransform(opening, cv2.DIST_L2, 5)
dr = float(PARAMS.get("dist_ratio") or 0.35)
_, sure_fg = cv2.threshold(dist, dr * float(dist.max() + 1e-6), 255, 0)
sure_fg = np.uint8(sure_fg)
unknown = cv2.subtract(sure_bg, sure_fg)
_, markers = cv2.connectedComponents(sure_fg)
markers = markers + 1
markers[unknown == 255] = 0
markers = cv2.watershed(bgr, markers)

min_px = max(3, int(PARAMS.get("min_obj_px") or 10))
recs = []
b0 = np.nan_to_num(stack[0].astype(np.float32), nan=0.0)
for label_id in np.unique(markers):
    if label_id <= 1:
        continue
    mask = (markers == label_id).astype(np.uint8) * 255
    px_cnt = int(np.sum(mask > 0))
    if px_cnt < min_px:
        continue
    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        continue
    cnt = max(cnts, key=cv2.contourArea)
    pts = [_pixel_to_geo(p[0], p[1], bounds, w, h) for p in cnt.reshape(-1, 2)]
    if len(pts) < 3:
        continue
    poly = Polygon(pts).buffer(0)
    if poly.is_empty:
        continue
    vals = b0[markers == label_id]
    recs.append({
        "obj_id": len(recs) + 1,
        "px_count": px_cnt,
        "spec_mean": round(float(np.mean(vals)), 3),
        "spec_std": round(float(np.std(vals)), 3),
        "geometry": poly,
    })

if not recs:
    raise ValueError("分水岭未切分出满足最小像元数的对象，请调低距离阈值或最小像元数。")

gdf = gpd.GeoDataFrame(recs, crs="EPSG:4326")
gdf["area_m2"] = np.round(gdf.to_crs(gdf.estimate_utm_crs()).geometry.area.to_numpy(), 1)
out_name = str(PARAMS.get("output_name") or "OpenCV_Watershed_Objects")
studio.add_layer(gdf, name=out_name, color_by="spec_mean", cmap="Viridis", opacity=0.78)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.9))
vis = bgr[:, :, ::-1].copy()
vis[markers == -1] = [255, 64, 64]
ax1.imshow(vis)
ax1.set_title(f"Watershed OBIA Boundaries (N={len(gdf)})", fontsize=9.6, fontweight="bold")
ax1.axis("off")
ax2.hist(gdf["area_m2"], bins=min(20, max(5, len(gdf) // 2)), color="#14B8A6", edgecolor="#FFF", alpha=0.86)
ax2.set_xlabel("Object Area (m²)" if lang == "en" else "分割图斑面积 (m²)")
ax2.set_ylabel("Object Count" if lang == "en" else "对象数")
ax2.set_title("OBIA Patch Area Distribution" if lang == "en" else "面向对象图斑面积分布", fontsize=9.6, fontweight="bold")
ax2.grid(True, linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_watershed_obia",
    "toolName": "OpenCV 分水岭 OBIA 分割",
    "title": f"Watershed 面向对象分割 · {len(gdf)} 个图斑",
    "metrics": [
        {"label": "分割对象总数", "value": len(gdf), "tone": "accent"},
        {"label": "平均图斑面积 (m²)", "value": round(float(gdf["area_m2"].mean()), 1), "tone": "good"},
        {"label": "总覆盖面积 (ha)", "value": round(float(gdf["area_m2"].sum() / 1e4), 3), "tone": "info"},
    ],
    "figures": [{"title": "分水岭边界叠加与图斑面积分布", "dataUrl": url}],
    "table": {"columns": ["obj_id", "area_m2", "px_count", "spec_mean", "spec_std"], "rows": gdf.drop(columns=["geometry"]).sort_values("area_m2", ascending=False).head(30).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [
        {"field": "spec_mean", "label": "对象光谱均值", "ramp": "Viridis", "mode": "2d"},
        {"field": "area_m2", "label": "图斑面积", "ramp": "Plasma", "mode": "3d"},
    ],
})
print(f"[OpenCV Watershed] objects={len(gdf)} | layer={out_name}")
''',
    },

    # 10. OpenCV Connected Components & Oriented Bounding Box Target Detection
    {
        "id": "cv_connected_objects",
        "category": "geoai_cv",
        "subcategory": "OpenCV 计算机视觉提取",
        "name": "OpenCV 连通域目标检测与几何统计",
        "nameEn": "OpenCV Connected Components & Oriented BBox",
        "desc": "真 OpenCV Otsu/自适应二值化 + connectedComponentsWithStats 连通域分析 + 最小外接旋转框 (minAreaRect)，提取离散地物目标矢量及长宽比/方向角/等效直径。",
        "paramsSchema": [
            {"key": "raster_layer", "label": "输入遥感影像图层", "type": "raster_layer", "required": True},
            {"key": "band", "label": "检测波段号 (Band)", "type": "number", "default": 1, "min": 1, "max": 16, "step": 1},
            {"key": "thresh_mode", "label": "二值化分割方法", "type": "select", "default": "otsu", "options": [{"value": "otsu", "label": "Otsu 大津法自动阈值"}, {"value": "adaptive", "label": "局部高斯自适应阈值 (Adaptive)"}, {"value": "percentile", "label": "高分位点阈值 (Top 15% 目标)"}]},
            {"key": "min_area_px", "label": "最小目标连通像元数", "type": "number", "default": 6, "min": 2, "max": 500, "step": 2},
            {"key": "invert", "label": "反向检测暗目标 (水体/阴影等)", "type": "boolean", "default": False},
            {"key": "adaptive_block", "label": "自适应阈值邻域窗口 (奇数，Adaptive 生效)", "type": "number", "group": "二值化细粒度参数", "advanced": True, "default": 15, "min": 3, "max": 99, "step": 2},
            {"key": "adaptive_c", "label": "自适应阈值常数 C (Adaptive 生效)", "type": "number", "group": "二值化细粒度参数", "advanced": True, "default": -4, "min": -30, "max": 30, "step": 1},
            {"key": "percentile_value", "label": "分位数阈值 (0–100，Percentile 生效)", "type": "number", "group": "二值化细粒度参数", "advanced": True, "default": 85, "min": 1, "max": 99, "step": 1},
            {"key": "connectivity", "label": "连通域邻接方式", "type": "select", "group": "二值化细粒度参数", "advanced": True, "default": "8", "options": [{"value": "4", "label": "4 邻域"}, {"value": "8", "label": "8 邻域"}]},
            *JOURNAL_PLOT_PARAMS,
            {"key": "output_name", "label": "输出检测目标矢量名", "type": "text", "default": "OpenCV_Detected_Targets"},
        ],
        "defaultCode": JOURNAL_FIG_HELPER + "\n\n" + _RASTER_CV_HELPER + '''
arr, bounds, meta = studio.get_raster_array(PARAMS["raster_layer"], band=int(PARAMS.get("band") or 1))
h, w = arr.shape
gray = _to_uint8_band(arr)
tmode = str(PARAMS.get("thresh_mode") or "otsu").lower()
if tmode == "adaptive":
    ab = max(3, int(PARAMS.get("adaptive_block") or 15))
    if ab % 2 == 0:
        ab += 1
    ac = float(PARAMS.get("adaptive_c") if PARAMS.get("adaptive_c") is not None else -4)
    bmask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, ab, ac)
elif tmode == "percentile":
    pv = max(1.0, min(99.0, float(PARAMS.get("percentile_value") or 85.0)))
    _, bmask = cv2.threshold(gray, float(np.percentile(gray, pv)), 255, cv2.THRESH_BINARY)
else:
    _, bmask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
if PARAMS.get("invert", False):
    bmask = cv2.bitwise_not(bmask)

conn = 4 if str(PARAMS.get("connectivity") or "8") == "4" else 8
num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(bmask, connectivity=conn)
min_px = max(2, int(PARAMS.get("min_area_px") or 6))
recs = []
for lid in range(1, num_labels):
    area_px = int(stats[lid, cv2.CC_STAT_AREA])
    if area_px < min_px:
        continue
    mask_i = (labels == lid).astype(np.uint8) * 255
    cnts, _ = cv2.findContours(mask_i, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        continue
    rect = cv2.minAreaRect(cnts[0])
    (_, _), (rw, rh), ang = rect
    box_pts = [_pixel_to_geo(p[0], p[1], bounds, w, h) for p in cv2.boxPoints(rect)]
    poly = Polygon(box_pts).buffer(0)
    if poly.is_empty:
        continue
    recs.append({
        "target_id": len(recs) + 1,
        "px_area": area_px,
        "aspect_ratio": round(float(max(rw, rh) / max(1e-3, min(rw, rh))), 2),
        "angle_deg": round(float(ang % 180.0), 1),
        "equiv_diam_px": round(float(np.sqrt(4.0 * area_px / np.pi)), 2),
        "geometry": poly,
    })

if not recs:
    raise ValueError("未检测到满足最小面积的连通目标，请调整阈值方法或最小像元数。")

gdf = gpd.GeoDataFrame(recs, crs="EPSG:4326")
gdf["area_m2"] = np.round(gdf.to_crs(gdf.estimate_utm_crs()).geometry.area.to_numpy(), 1)
out_name = str(PARAMS.get("output_name") or "OpenCV_Detected_Targets")
studio.add_layer(gdf, name=out_name, color_by="area_m2", cmap="Plasma", opacity=0.82)

dpi, lang = _setup_journal_style(PARAMS)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.9))
ax1.imshow(bmask, cmap="gray")
ax1.set_title(f"Binary Target Mask ({tmode.upper()}, N={len(gdf)})", fontsize=9.6, fontweight="bold")
ax1.axis("off")
ax2.scatter(gdf["equiv_diam_px"], gdf["aspect_ratio"], c=gdf["area_m2"], cmap="plasma", s=40, edgecolors="#1E293B", lw=0.4)
ax2.set_xlabel("Equivalent Diameter (px)" if lang == "en" else "目标等效直径 (px)")
ax2.set_ylabel("Aspect Ratio" if lang == "en" else "旋转外接框长宽比")
ax2.set_title("Target Morphology Scatter" if lang == "en" else "目标几何形态特征分布", fontsize=9.6, fontweight="bold")
ax2.grid(True, linestyle="--")
fig.tight_layout()
url = _fig_to_data_url(fig, dpi=dpi)

studio.emit_analytics({
    "toolId": "cv_connected_objects",
    "toolName": "OpenCV 连通域目标检测",
    "title": f"连通域目标提取 · {len(gdf)} 个目标",
    "metrics": [
        {"label": "检测目标数", "value": len(gdf), "tone": "accent"},
        {"label": "平均目标面积 (m²)", "value": round(float(gdf["area_m2"].mean()), 1), "tone": "good"},
        {"label": "平均长宽比", "value": round(float(gdf["aspect_ratio"].mean()), 2), "tone": "info"},
    ],
    "figures": [{"title": "二值目标掩膜与几何形态散点", "dataUrl": url}],
    "table": {"columns": ["target_id", "area_m2", "px_area", "aspect_ratio", "angle_deg", "equiv_diam_px"], "rows": gdf.drop(columns=["geometry"]).sort_values("area_m2", ascending=False).head(30).to_dict(orient="records")},
    "mapLayer": out_name,
    "mapFields": [
        {"field": "area_m2", "label": "目标面积", "ramp": "Plasma", "mode": "3d"},
        {"field": "aspect_ratio", "label": "长宽比", "ramp": "Viridis", "mode": "2d"},
    ],
})
print(f"[OpenCV Connected Objects] targets={len(gdf)} | layer={out_name}")
''',
    },
]
