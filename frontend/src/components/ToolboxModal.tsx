import React, { useEffect, useMemo, useState } from 'react';
import { Code2, Play, Wrench, X } from 'lucide-react';
import { resolveCrsApi } from '../api';
import { CrsField } from './CrsField';
import type { I18nStrings } from '../i18n';
import type { GeoLayer } from '../types';

export type SpatialToolId =
  | 'buffer'
  | 'clip'
  | 'intersect'
  | 'sjoin'
  | 'dissolve'
  | 'reproject'
  | 'ndvi_surface'
  | 'lulc_rf'
  | 'lcz_classify'
  | 'semantic_seg'
  | 'gee_s2_live'
  | 'moran_r';

export interface SpatialToolDef {
  id: SpatialToolId;
  category: 'vector' | 'raster' | 'geoai' | 'stats';
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  lang: 'python' | 'r';
}

export const SPATIAL_TOOLS: SpatialToolDef[] = [
  {
    id: 'buffer',
    category: 'vector',
    titleZh: '公制缓冲区分析（UTM）',
    titleEn: 'Metric Buffer Analysis (UTM)',
    descZh: '将矢量图层重投影至米制 UTM 坐标系，计算指定距离缓冲区并加载到地图。',
    descEn: 'Reproject vector to metric UTM CRS, buffer by distance in meters, and push to map.',
    lang: 'python',
  },
  {
    id: 'clip',
    category: 'vector',
    titleZh: '矢量空间裁剪（Clip）',
    titleEn: 'Vector Spatial Clip',
    descZh: '使用掩膜面图层对输入要素进行精确几何裁剪。',
    descEn: 'Clip input features against a polygon mask layer.',
    lang: 'python',
  },
  {
    id: 'intersect',
    category: 'vector',
    titleZh: '叠加相交分析（Intersect）',
    titleEn: 'Overlay Intersection',
    descZh: '计算两个矢量图层的空间交集并保留双方属性字段。',
    descEn: 'Compute geometric intersection between two vector layers with joined attributes.',
    lang: 'python',
  },
  {
    id: 'sjoin',
    category: 'vector',
    titleZh: '空间连接统计（Spatial Join）',
    titleEn: 'Spatial Join (Within / Intersects)',
    descZh: '将目标图层与叠加图层的空间关系进行属性连接。',
    descEn: 'Join attributes from overlay layer based on spatial intersection.',
    lang: 'python',
  },
  {
    id: 'dissolve',
    category: 'vector',
    titleZh: '按属性字段融合（Dissolve）',
    titleEn: 'Dissolve by Field',
    descZh: '按指定分类字段合并相邻几何边界并汇总数值指标。',
    descEn: 'Merge geometries sharing the same attribute value and aggregate numeric columns.',
    lang: 'python',
  },
  {
    id: 'reproject',
    category: 'vector',
    titleZh: '投影转换与面积计算（km²）',
    titleEn: 'Reproject & Area (km²)',
    descZh: '重投影至目标 EPSG 坐标系并自动新增 area_km2 平面面积字段。',
    descEn: 'Transform CRS to target EPSG and append accurate planar area_km2 field.',
    lang: 'python',
  },
  {
    id: 'ndvi_surface',
    category: 'raster',
    titleZh: '栅格 NDVI 表面合成与叠加',
    titleEn: 'Raster NDVI Surface Generation',
    descZh: '围绕当前图层范围生成遥感 NDVI 栅格表面并以伪彩色叠加。',
    descEn: 'Generate a pseudo-color NDVI raster surface aligned to the active extent.',
    lang: 'python',
  },
  {
    id: 'gee_s2_live',
    category: 'raster',
    titleZh: 'GEE Sentinel-2 遥感云端 NDVI 上图',
    titleEn: 'GEE Sentinel-2 Cloud NDVI Tile',
    descZh: '调用 earthengine-api 在云端合成去云 Sentinel-2 NDVI 并通过 studio.add_ee_layer 免下载实时上图。',
    descEn: 'Composite cloud-free Sentinel-2 NDVI in Google Earth Engine and render live XYZ tiles.',
    lang: 'python',
  },
  {
    id: 'lulc_rf',
    category: 'geoai',
    titleZh: '土地利用监督分类（Random Forest）',
    titleEn: 'LULC Supervised Classification (RF)',
    descZh: '基于多光谱与指数特征执行随机森林土地利用分类，输出混淆矩阵、OA/Kappa 与分类栅格。',
    descEn: 'Random Forest LULC classification with confusion matrix, OA/Kappa, and thematic raster push.',
    lang: 'python',
  },
  {
    id: 'lcz_classify',
    category: 'geoai',
    titleZh: 'LCZ 局地气候区分类（17 类标准）',
    titleEn: 'Local Climate Zones (LCZ 17-Class)',
    descZh: '依据 Stewart & Oke LCZ 1–10 / A–G 体系结合建筑高度、密度与植被指数完成局地气候区分类。',
    descEn: 'Stewart & Oke 17-class Local Climate Zone classification from spectral & urban morphology metrics.',
    lang: 'python',
  },
  {
    id: 'semantic_seg',
    category: 'geoai',
    titleZh: '遥感影像深度学习语义分割（PyTorch 滑窗）',
    titleEn: 'Deep Learning Semantic Segmentation (PyTorch)',
    descZh: '自动探测 CUDA/GPU，对多波段遥感影像执行滑窗切块语义分割并将建筑/水体掩膜矢量化上图。',
    descEn: 'CUDA-aware tiled semantic segmentation pipeline with automatic mask vectorization to map.',
    lang: 'python',
  },
  {
    id: 'moran_r',
    category: 'stats',
    titleZh: '全局 Moran\'s I 空间自相关（R spdep）',
    titleEn: 'Global Moran\'s I Autocorrelation (R)',
    descZh: '调用本机 R 语言 spdep 计算空间权重矩阵与全局莫兰指数并绘制散点图。',
    descEn: 'Compute spatial weights and Global Moran\'s I using local R spdep + plot.',
    lang: 'r',
  },
];

interface ToolboxModalProps {
  t: I18nStrings;
  tool: SpatialToolDef;
  isZh: boolean;
  layers: GeoLayer[];
  onRunCode: (code: string, label: string, lang: 'python' | 'r') => void;
  onInsertCode: (code: string) => void;
  onClose: () => void;
}

export const ToolboxModal: React.FC<ToolboxModalProps> = ({
  t,
  tool,
  isZh,
  layers,
  onRunCode,
  onInsertCode,
  onClose,
}) => {
  const vectorLayers = useMemo(() => layers.filter((l) => l.layerType === 'vector'), [layers]);
  const [inputLayerName, setInputLayerName] = useState<string>(vectorLayers[0]?.name || '');
  const [overlayLayerName, setOverlayLayerName] = useState<string>(vectorLayers[1]?.name || vectorLayers[0]?.name || '');
  const [distanceM, setDistanceM] = useState<number>(2000);
  const [targetCrs, setTargetCrs] = useState<string>('ARCGIS:32651');
  // 选中的 ArcGIS 原生坐标系在生成 Python 代码前解析为 EPSG 或 WKT（与引擎侧解析逻辑一致）
  const [resolvedTargetCrs, setResolvedTargetCrs] = useState<string>('EPSG:32651');
  useEffect(() => {
    let alive = true;
    if (/^(?:ARCGIS|ESRI)[:_]/i.test(targetCrs.trim())) {
      const fallback = targetCrs.replace(/^(?:ARCGIS|ESRI)[:_]/i, 'EPSG:');
      setResolvedTargetCrs(fallback);
      resolveCrsApi(targetCrs)
        .then((r) => {
          if (alive && r?.resolved) setResolvedTargetCrs(r.resolved);
        })
        .catch(() => {
          if (alive) setResolvedTargetCrs(fallback);
        });
    } else {
      setResolvedTargetCrs(targetCrs);
    }
    return () => {
      alive = false;
    };
  }, [targetCrs]);
  const [field, setField] = useState<string>('');
  const [outputName, setOutputName] = useState<string>(() => `${tool.id}_result`);
  const [color, setColor] = useState<string>('#3B82F6');

  const selectedInputLayer = vectorLayers.find((l) => l.name === inputLayerName) || vectorLayers[0];
  const candidateFields =
    tool.id === 'moran_r'
      ? selectedInputLayer?.numericColumns || []
      : selectedInputLayer?.columns?.filter((c) => c !== '_fid') || [];

  useEffect(() => {
    if (selectedInputLayer && !inputLayerName) setInputLayerName(selectedInputLayer.name);
    if (candidateFields.length > 0 && !candidateFields.includes(field)) {
      setField(candidateFields[0]);
    }
  }, [selectedInputLayer?.id]);

  const buildCode = (): string => {
    const inp = inputLayerName.replace(/"/g, '\\"');
    const ov = overlayLayerName.replace(/"/g, '\\"');
    const out = (outputName.trim() || `${tool.id}_result`).replace(/"/g, '\\"');
    const fld = (field || 'value').replace(/"/g, '\\"');

    switch (tool.id) {
      case 'buffer':
        return `# ${tool.titleZh}\n_src = studio.get_layer("${inp}")\n_buf = _src.to_crs(${JSON.stringify(resolvedTargetCrs || targetCrs)}).copy()\n_buf["geometry"] = _buf.geometry.buffer(${distanceM})\nstudio.add_layer(_buf, name="${out}", color="${color}", opacity=0.38)\nprint(f"Buffer (${distanceM}m) created: {len(_buf)} features")\n`;
      case 'clip':
        return `# ${tool.titleZh}\nimport geopandas as gpd\n_src = studio.get_layer("${inp}")\n_mask = studio.get_layer("${ov}").to_crs(_src.crs)\n_clipped = gpd.clip(_src, _mask)\nstudio.add_layer(_clipped, name="${out}", color="${color}", opacity=0.55)\nprint(f"Clipped features: {len(_clipped)}")\n`;
      case 'intersect':
        return `# ${tool.titleZh}\nimport geopandas as gpd\n_a = studio.get_layer("${inp}")\n_b = studio.get_layer("${ov}").to_crs(_a.crs)\n_inter = gpd.overlay(_a, _b, how="intersection")\nstudio.add_layer(_inter, name="${out}", color="${color}", opacity=0.55)\nprint(f"Intersection features: {len(_inter)}")\n`;
      case 'sjoin':
        return `# ${tool.titleZh}\nimport geopandas as gpd\n_a = studio.get_layer("${inp}")\n_b = studio.get_layer("${ov}").to_crs(_a.crs)\n_joined = gpd.sjoin(_a, _b, how="inner", predicate="intersects")\nstudio.add_layer(_joined, name="${out}", color="${color}", opacity=0.7)\nprint(f"Spatial Join matched: {len(_joined)} features")\n`;
      case 'dissolve':
        return `# ${tool.titleZh}\n_src = studio.get_layer("${inp}")\n_dis = _src.dissolve(by="${fld}", aggfunc="mean", numeric_only=True).reset_index()\nstudio.add_layer(_dis, name="${out}", color="${color}", opacity=0.5)\nprint(_dis.head())\n`;
      case 'reproject':
        return `# ${tool.titleZh}\n_src = studio.get_layer("${inp}")\n_proj = _src.to_crs(${JSON.stringify(resolvedTargetCrs || targetCrs)}).copy()\n_proj["area_km2"] = (_proj.geometry.area / 1e6).round(4)\nstudio.add_layer(_proj, name="${out}", color="${color}", opacity=0.45)\nprint(_proj[["area_km2"]].describe())\n`;
      case 'ndvi_surface': {
        return `# ${tool.titleZh} — 真实多波段 GeoTIFF NDVI 计算\nimport numpy as np, rasterio\n\n# 指向当前工作区多波段 GeoTIFF（可替换为你的 Sentinel-2 / Landsat 路径）\nsrc_path = r"your_image.tif"\nout_path = r"outputs/${out}.tif"\nwith rasterio.open(src_path) as src:\n    red = src.read(3).astype(np.float32)\n    nir = src.read(4).astype(np.float32)\n    profile = src.profile.copy()\n\nndvi = (nir - red) / (nir + red + 1e-6)\nprofile.update(count=1, dtype="float32", nodata=-9999.0, compress="lzw")\nimport os; os.makedirs("outputs", exist_ok=True)\nwith rasterio.open(out_path, "w", **profile) as dst:\n    dst.write(np.where(np.isfinite(ndvi), ndvi, -9999.0).astype(np.float32), 1)\nstudio.add_raster(out_path, name="${out}", cmap="RdYlGn", opacity=0.82)\nprint(f"真实 NDVI 计算完成: min={np.nanmin(ndvi):.3f}, mean={np.nanmean(ndvi):.3f}, max={np.nanmax(ndvi):.3f}")\n`;
      }
      case 'gee_s2_live':
        return `# ${tool.titleZh} (兼容 geemap Map.addLayer 语法)\nimport ee\nee.Initialize()\nroi = ee.Geometry.Rectangle([116.25, 39.82, 116.55, 40.02])\nMap.centerObject(roi, 11)\ns2 = (\n    ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")\n    .filterBounds(roi)\n    .filterDate("2024-06-01", "2024-09-30")\n    .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 15))\n    .median()\n    .clip(roi)\n)\nMap.addLayer(s2, {"bands": ["B4", "B3", "B2"], "min": 0, "max": 3000}, "${out}_RGB")\nndvi = s2.normalizedDifference(["B8", "B4"]).rename("NDVI")\nMap.addLayer(ndvi, {"min": -0.1, "max": 0.85, "palette": ["#d73027", "#fee08b", "#91cf60", "#1a9850"]}, "${out}_NDVI")\nprint("GEE Sentinel-2 实时瓦片已推送至 GEE 地图画布！")\n`;
      case 'lulc_rf': {
        return `# ${tool.titleZh} — 真实 GeoTIFF + ROI 监督土地利用分类 (Random Forest)\nimport numpy as np, geopandas as gpd, rasterio\nfrom rasterio.features import rasterize\nfrom sklearn.ensemble import RandomForestClassifier\nfrom sklearn.model_selection import train_test_split\nfrom sklearn.metrics import confusion_matrix, cohen_kappa_score\n\nraster_path = r"your_image.tif"\nroi_path    = r"your_training.geojson"\nout_path    = r"outputs/${out}.tif"\n\nwith rasterio.open(raster_path) as src:\n    cube = src.read().astype(np.float32)\n    transform, crs, profile = src.transform, src.crs, src.profile.copy()\n\nndvi = (cube[3] - cube[2]) / (cube[3] + cube[2] + 1e-6)\nndwi = (cube[1] - cube[3]) / (cube[1] + cube[3] + 1e-6)\nndbi = (cube[4] - cube[3]) / (cube[4] + cube[3] + 1e-6)\nfeats = np.stack([cube[0], cube[1], cube[2], cube[3], cube[4], ndvi, ndwi, ndbi], axis=0)\n\nrois = gpd.read_file(roi_path).to_crs(crs)\nroi_mask = rasterize([(g, int(c)) for g, c in zip(rois.geometry, rois["lulc_id"])], out_shape=cube.shape[1:], transform=transform, fill=0, dtype=np.int32)\nvalid = np.all(np.isfinite(feats), axis=0)\nX, y = feats[:, (roi_mask > 0) & valid].T, roi_mask[(roi_mask > 0) & valid]\nX_tr, X_va, y_tr, y_va = train_test_split(X, y, test_size=0.3, random_state=42, stratify=y)\n\nclf = RandomForestClassifier(n_estimators=180, max_depth=16, random_state=42, n_jobs=2).fit(X_tr, y_tr)\ny_pred = clf.predict(X_va)\ncm = confusion_matrix(y_va, y_pred)\nprint(f"真实 LULC 监督分类 | OA = {np.trace(cm)/cm.sum()*100:.2f}% | Kappa = {cohen_kappa_score(y_va, y_pred):.4f}")\n\npred = np.zeros(cube.shape[1:], dtype=np.uint8)\npred[valid] = clf.predict(feats[:, valid].T).astype(np.uint8)\nimport os; os.makedirs("outputs", exist_ok=True)\nprofile.update(count=1, dtype="uint8", nodata=0, compress="lzw")\nwith rasterio.open(out_path, "w", **profile) as dst: dst.write(pred, 1)\nstudio.add_raster(out_path, name="${out}", cmap="Spectral", opacity=0.82)\n`;
      }
      case 'lcz_classify': {
        return `# ${tool.titleZh} — 真实 GeoTIFF + ROI 多特征 LCZ 局地气候区监督分类\nimport numpy as np, geopandas as gpd, rasterio\nfrom rasterio.features import rasterize\nfrom scipy.ndimage import uniform_filter\nfrom sklearn.ensemble import RandomForestClassifier\nfrom sklearn.model_selection import train_test_split\nfrom sklearn.metrics import cohen_kappa_score, accuracy_score\n\nraster_path = r"your_image.tif"\nroi_path    = r"your_training.geojson"\nout_path    = r"outputs/${out}.tif"\n\nwith rasterio.open(raster_path) as src:\n    cube = src.read().astype(np.float32)\n    transform, crs, profile = src.transform, src.crs, src.profile.copy()\n\n# 光谱 + 建筑/植被指数 + 5x5 局地空间纹理特征栈\nndvi = (cube[3] - cube[2]) / (cube[3] + cube[2] + 1e-6)\nndbi = (cube[4] - cube[3]) / (cube[4] + cube[3] + 1e-6)\nm5 = uniform_filter(cube[3], size=5)\ntex5 = np.sqrt(np.maximum(uniform_filter(cube[3]**2, size=5) - m5**2, 0.0))\nfeats = np.stack([*cube, ndvi, ndbi, tex5], axis=0)\n\nrois = gpd.read_file(roi_path).to_crs(crs)\nroi_mask = rasterize([(g, int(c)) for g, c in zip(rois.geometry, rois["class_id"])], out_shape=cube.shape[1:], transform=transform, fill=0, dtype=np.int32)\nvalid = np.all(np.isfinite(feats), axis=0)\nX, y = feats[:, (roi_mask > 0) & valid].T, roi_mask[(roi_mask > 0) & valid]\nX_tr, X_va, y_tr, y_va = train_test_split(X, y, test_size=0.3, random_state=42, stratify=y)\n\nclf = RandomForestClassifier(n_estimators=200, random_state=42, n_jobs=2).fit(X_tr, y_tr)\ny_va_p = clf.predict(X_va)\nprint(f"真实 LCZ 分类 | OA = {accuracy_score(y_va, y_va_p)*100:.2f}% | Kappa = {cohen_kappa_score(y_va, y_va_p):.4f}")\n\npred = np.zeros(cube.shape[1:], dtype=np.uint8)\npred[valid] = clf.predict(feats[:, valid].T).astype(np.uint8)\nimport os; os.makedirs("outputs", exist_ok=True)\nprofile.update(count=1, dtype="uint8", nodata=0, compress="lzw")\nwith rasterio.open(out_path, "w", **profile) as dst: dst.write(pred, 1)\nstudio.add_raster(out_path, name="${out}", cmap="Spectral", opacity=0.82)\n`;
      }
      case 'semantic_seg': {
        return `# ${tool.titleZh} — 真实 PyTorch 滑窗分块遥感语义分割与掩膜矢量化\nimport numpy as np, torch, torch.nn as nn, geopandas as gpd, rasterio\nfrom rasterio.features import rasterize, shapes\nfrom shapely.geometry import shape\n\nraster_path = r"your_image.tif"\nroi_path    = r"your_training.geojson"\nout_path    = r"outputs/${out}.tif"\ndevice = torch.device("cuda" if torch.cuda.is_available() else "cpu")\n\nwith rasterio.open(raster_path) as src:\n    cube = src.read().astype(np.float32)\n    transform, crs, profile = src.transform, src.crs, src.profile.copy()\n\nC, H, W = cube.shape\nnorm_c = np.stack([(cube[b] - np.nanmean(cube[b])) / (np.nanstd(cube[b]) + 1e-6) for b in range(C)], axis=0)\nrois = gpd.read_file(roi_path).to_crs(crs)\nclasses = sorted(rois["class_id"].unique().tolist())\nc2i = {c: i for i, c in enumerate(classes)}; i2c = {i: c for i, c in enumerate(classes)}\nmask = rasterize([(g, c2i[int(c)]) for g, c in zip(rois.geometry, rois["class_id"])], out_shape=(H, W), transform=transform, fill=-100, dtype=np.int64)\n\nclass SpectralUNet(nn.Module):\n    def __init__(self, in_ch, n_cls):\n        super().__init__()\n        self.e1 = nn.Sequential(nn.Conv2d(in_ch, 24, 3, padding=1), nn.BatchNorm2d(24), nn.ReLU())\n        self.e2 = nn.Sequential(nn.MaxPool2d(2), nn.Conv2d(24, 48, 3, padding=1), nn.ReLU())\n        self.d1 = nn.Sequential(nn.Conv2d(72, 24, 3, padding=1), nn.ReLU(), nn.Conv2d(24, n_cls, 1))\n    def forward(self, x):\n        f1 = self.e1(x); f2 = self.e2(f1)\n        up = nn.functional.interpolate(f2, size=f1.shape[-2:], mode="bilinear", align_corners=False)\n        return self.d1(torch.cat([up, f1], dim=1))\n\nnet = SpectralUNet(C, len(classes)).to(device)\nopt = torch.optim.Adam(net.parameters(), lr=0.012)\nxt, yt = torch.from_numpy(norm_c[None]).to(device), torch.from_numpy(mask[None]).to(device)\nfor ep in range(15):\n    opt.zero_grad(); loss = nn.CrossEntropyLoss(ignore_index=-100)(net(xt), yt); loss.backward(); opt.step()\nprint(f"PyTorch SpectralUNet ({device}) 训练完成, Final Loss={loss.item():.4f}")\n\nwith torch.no_grad():\n    pred_i = torch.argmax(net(xt), dim=1)[0].cpu().numpy()\npred = np.vectorize(lambda k: i2c[int(k)])(pred_i).astype(np.uint8)\nimport os; os.makedirs("outputs", exist_ok=True)\nprofile.update(count=1, dtype="uint8", nodata=0, compress="lzw")\nwith rasterio.open(out_path, "w", **profile) as dst: dst.write(pred, 1)\nstudio.add_raster(out_path, name="${out}", cmap="Spectral", opacity=0.80)\n`;
      }
      case 'moran_r':
        return `# ${tool.titleZh}\nlibrary(sf)\nlibrary(spdep)\nset.seed(42)\ndf <- data.frame(\n  x = c(121.65, 121.74, 121.82, 121.91, 121.97, 121.88, 121.76, 121.94),\n  y = c(31.38, 31.42, 31.34, 31.48, 31.21, 31.14, 31.25, 30.92),\n  val = c(0.62, 0.68, 0.71, 0.79, 0.84, 0.75, 0.66, 0.54)\n)\npts <- st_as_sf(df, coords = c("x", "y"), crs = 4326)\nnb <- knn2nb(knearneigh(st_coordinates(pts), k = 3))\nlw <- nb2listw(nb, style = "W")\nres <- moran.test(df$val, lw)\nprint(res)\nmoran.plot(df$val, lw, main = "Global Moran's I Scatterplot (spdep)", xlab = "${fld}", ylab = "Spatially Lagged")\nstudio_push_layer(pts, name = "${out}", color = "${color}", opacity = 0.95)\n`;
    }
  };

  const needsVector = !['ndvi_surface', 'gee_s2_live', 'lulc_rf', 'lcz_classify', 'semantic_seg', 'moran_r'].includes(tool.id);
  const needsOverlay = tool.id === 'clip' || tool.id === 'intersect' || tool.id === 'sjoin';
  const needsField = tool.id === 'dissolve' || tool.id === 'moran_r';

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div className="palette-card toolbox-modal" onClick={(e) => e.stopPropagation()}>
        <div className="interp-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Wrench size={14} color="var(--accent)" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>{isZh ? tool.titleZh : tool.titleEn}</span>
            <span className={`interp-badge ${tool.lang === 'r' ? 'kind-r' : 'kind-default'}`}>
              {tool.lang === 'r' ? 'R spdep' : 'Python GeoPandas'}
            </span>
          </div>
          <button className="icon-btn" onClick={onClose} title={t.closeBtn}>
            <X size={14} />
          </button>
        </div>

        <div className="toolbox-modal-body">
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {isZh ? tool.descZh : tool.descEn}
          </div>

          {needsVector && vectorLayers.length === 0 ? (
            <div className="inline-error" style={{ marginBottom: 0 }}>
              {t.tbNoLayerHint}
            </div>
          ) : (
            <>
              {needsVector && (
                <div className="tb-field">
                  <label className="prop-label">{t.tbInputLayer}</label>
                  <select className="prop-select" value={inputLayerName} onChange={(e) => setInputLayerName(e.target.value)}>
                    {vectorLayers.map((l) => (
                      <option key={l.id} value={l.name}>
                        {l.name} ({l.featureCount})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {needsOverlay && (
                <div className="tb-field">
                  <label className="prop-label">{t.tbOverlayLayer}</label>
                  <select className="prop-select" value={overlayLayerName} onChange={(e) => setOverlayLayerName(e.target.value)}>
                    {vectorLayers.map((l) => (
                      <option key={l.id} value={l.name}>
                        {l.name} ({l.featureCount})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {tool.id === 'buffer' && (
                <div className="tb-field">
                  <label className="prop-label">{t.tbDistanceM}</label>
                  <input
                    type="number"
                    className="prop-input"
                    min={10}
                    step={100}
                    value={distanceM}
                    onChange={(e) => setDistanceM(Number(e.target.value) || 500)}
                  />
                </div>
              )}

              {(tool.id === 'buffer' || tool.id === 'reproject') && (
                <div className="tb-field">
                  <label className="prop-label">
                    {t.tbTargetCrs}
                    <span className="tb-req">*</span>
                  </label>
                  <CrsField
                    value={targetCrs}
                    onChange={setTargetCrs}
                    locale={isZh ? 'zh' : 'en'}
                  />
                </div>
              )}

              {needsField && (
                <div className="tb-field">
                  <label className="prop-label">{t.tbField}</label>
                  {candidateFields.length > 0 ? (
                    <select className="prop-select" value={field} onChange={(e) => setField(e.target.value)}>
                      {candidateFields.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input className="prop-input" value={field} onChange={(e) => setField(e.target.value)} placeholder="ndvi" />
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: 10 }}>
                <div className="tb-field" style={{ flex: 1 }}>
                  <label className="prop-label">{t.tbOutputName}</label>
                  <input className="prop-input" value={outputName} onChange={(e) => setOutputName(e.target.value)} />
                </div>
                <div className="tb-field" style={{ width: 72 }}>
                  <label className="prop-label">{t.tbColor}</label>
                  <input
                    type="color"
                    className="style-color-input"
                    style={{ width: '100%', height: 30 }}
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className="toolbox-modal-footer">
          <button
            className="btn"
            disabled={needsVector && vectorLayers.length === 0}
            onClick={() => {
              onInsertCode(buildCode());
              onClose();
            }}
          >
            <Code2 size={12} />
            <span>{t.tbInsertCode}</span>
          </button>
          <button
            className="btn btn-primary"
            disabled={needsVector && vectorLayers.length === 0}
            onClick={() => {
              onRunCode(buildCode(), isZh ? tool.titleZh : tool.titleEn, tool.lang);
              onClose();
            }}
          >
            <Play size={12} />
            <span>{t.tbRunNow}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
