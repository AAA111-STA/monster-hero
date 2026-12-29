import React, { useMemo, useState } from 'react';
import {
  Cloud,
  Code2,
  Database,
  Download,
  Globe,
  Layers,
  MapPin,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  fetchPublicDatasetApi,
  searchPublicDatasetsApi,
  type PublicDataScene,
  type PublicDataSearchResult,
} from '../api';
import type { GeoLayer } from '../types';

type PublicSourceId = 'sentinel2' | 'landsat' | 'cop_dem' | 'worldcover' | 'osm';

const DATA_SOURCES: Array<{
  id: PublicSourceId;
  titleZh: string;
  titleEn: string;
  res: string;
  descZh: string;
  accent: string;
}> = [
  { id: 'sentinel2', titleZh: 'Sentinel-2 L2A', titleEn: 'Sentinel-2 L2A', res: '10 m', descZh: '多光谱地表反射率（红/绿/蓝/近红外/短波红外）', accent: '#0EA5E9' },
  { id: 'landsat', titleZh: 'Landsat C2 L2', titleEn: 'Landsat C2 L2', res: '30 m', descZh: '长时序多光谱 + 热红外地表温度（LST）', accent: '#6366F1' },
  { id: 'cop_dem', titleZh: 'Copernicus DEM', titleEn: 'Copernicus GLO-30', res: '30 m', descZh: '全球数字高程模型，一键坡度/坡向/山体阴影', accent: '#10B981' },
  { id: 'worldcover', titleZh: 'ESA WorldCover', titleEn: 'ESA WorldCover', res: '10 m', descZh: '欧洲航天局全球 11 类高分土地覆盖产品', accent: '#F59E0B' },
  { id: 'osm', titleZh: 'OpenStreetMap 矢量', titleEn: 'OSM Overpass', res: '矢量', descZh: '建筑轮廓 / 路网 / 水系 / 公园绿地实时拉取', accent: '#EC4899' },
];

interface PublicDataHubModalProps {
  open: boolean;
  isZh: boolean;
  layers: GeoLayer[];
  currentBounds: [number, number, number, number];
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onOpenCodeInEditor?: (filename: string, code: string) => void;
  onClose: () => void;
}

export const PublicDataHubModal: React.FC<PublicDataHubModalProps> = ({
  open,
  isZh,
  layers,
  currentBounds,
  onLayersUpdated,
  onOpenCodeInEditor,
  onClose,
}) => {
  const [source, setSource] = useState<PublicSourceId>('sentinel2');
  const [bbox, setBbox] = useState<[number, number, number, number]>(currentBounds);
  const [startDate, setStartDate] = useState('2024-06-01');
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [maxCloud, setMaxCloud] = useState(20);
  const [osmCategory, setOsmCategory] = useState('building');
  const [searching, setSearching] = useState(false);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [result, setResult] = useState<PublicDataSearchResult | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const layersWithBounds = useMemo(() => layers.filter((l) => l.bounds && l.bounds.length === 4), [layers]);

  React.useEffect(()=>{if(open){setBbox(currentBounds);setFeedback(null)}},[open,currentBounds]);
  React.useEffect(()=>setResult(null),[bbox,source,startDate,endDate,maxCloud,osmCategory]);
  if (!open) return null;

  const bboxAreaKm2 = (() => {
    const [w, s, e, n] = bbox;
    const midLat = ((s + n) * 0.5 * Math.PI) / 180;
    const kmX = Math.abs(e - w) * 111.32 * Math.cos(midLat);
    const kmY = Math.abs(n - s) * 110.57;
    return Math.max(0.01, kmX * kmY);
  })();

  const handleSearch = async () => {
    const [w,s,e,n]=bbox;
    if(!bbox.every(Number.isFinite)||w>=e||s>=n||w< -180||e>180||s< -90||n>90){setFeedback('请检查经纬度范围，跨日期变更线时请分两次检索。');return}
    if(!startDate||!endDate||startDate>endDate){setFeedback('请核对检索起止日期。');return}
    setSearching(true);
    setFeedback(null);
    try {
      const res = await searchPublicDatasetsApi({
        source,
        bbox,
        startDate,
        endDate,
        maxCloud,
        osmCategory,
        limit: 12,
      });
      setResult(res);
      setFeedback(res.message);
    } catch (err) {
      setFeedback(isZh ? `检索失败：${String(err)}` : String(err));
    } finally {
      setSearching(false);
    }
  };

  const handleFetchScene = async (scene: PublicDataScene, mode: 'clip' | 'footprint' = 'clip') => {
    setFetchingId(`${scene.id}:${mode}`);
    setFeedback(null);
    try {
      const res = await fetchPublicDatasetApi({
        source,
        bbox,
        osmCategory: scene.osmCategory || osmCategory,
        mode,
        sceneId: scene.id,
        assetUrl: scene.assetUrl,
        datetime: scene.datetime,
        cloudCover: scene.cloudCover,
        geometry: scene.geometry,
      });
      if (res.layers) onLayersUpdated(res.layers);
      setFeedback(res.message);
    } catch (err) {
      setFeedback(isZh ? `拉取失败：${String(err)}` : String(err));
    } finally {
      setFetchingId(null);
    }
  };

  return (
    <div className="rs-modal-backdrop" onClick={onClose}>
      <div className="rs-modal-shell rs-datahub-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rs-modal-header">
          <div className="rs-panel-title">
            <span className="carto-brand-gem">
              <Globe size={14} />
            </span>
            <span>{isZh ? '公开遥感与地理数据一键检索中心' : 'Public RS & Geospatial Data Hub'}</span>
            <span className="carto-pro-pill">STAC · DEM · OSM</span>
          </div>
          <button type="button" className="rs-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="rs-datahub-grid">
          {/* Left Source & ROI Filter Sidebar */}
          <div className="rs-datahub-left">
            <div className="rs-label">{isZh ? '1. 选择公开数据源' : '1. Data Source'}</div>
            <div className="rs-source-list">
              {DATA_SOURCES.map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  className={`rs-source-card ${source === ds.id ? 'active' : ''}`}
                  onClick={() => setSource(ds.id)}
                >
                  <div className="rs-source-top">
                    <span className="rs-class-dot" style={{ background: ds.accent }} />
                    <strong>{isZh ? ds.titleZh : ds.titleEn}</strong>
                    <span className="rs-res-chip">{ds.res}</span>
                  </div>
                  <small>{ds.descZh}</small>
                </button>
              ))}
            </div>

            <div className="rs-section-card" style={{ marginTop: 10 }}>
              <div className="rs-section-row">
                <span className="rs-label">{isZh ? '2. 研究区范围 (ROI BBox)' : '2. Study Area BBox'}</span>
                <button
                  type="button"
                  className="rs-btn-xs"
                  onClick={() => setBbox(currentBounds.map((v) => Number(v.toFixed(4))) as [number, number, number, number])}
                >
                  <MapPin size={10} /> {isZh ? '用当前视窗' : 'Viewport'}
                </button>
              </div>
              {layersWithBounds.length > 0 && (
                <select
                  className="rs-select-xs"
                  defaultValue=""
                  onChange={(e) => {
                    const lyr = layersWithBounds.find((l) => l.id === e.target.value);
                    if (lyr?.bounds) setBbox(lyr.bounds.map((v) => Number(v.toFixed(4))) as [number, number, number, number]);
                  }}
                >
                  <option value="">{isZh ? '或一键继承已有图层范围…' : 'Or inherit from layer…'}</option>
                  {layersWithBounds.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              )}
              <div className="rs-bbox-inputs">
                {(['西 W', '南 S', '东 E', '北 N'] as const).map((lbl, idx) => (
                  <label key={lbl}>
                    <span>{lbl}</span>
                    <input
                      type="number"
                      step={0.01}
                      value={bbox[idx]}
                      onChange={(e) => {
                        const next = [...bbox] as [number, number, number, number];
                        next[idx] = Number(e.target.value);
                        setBbox(next);
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="rs-draw-hint">
                {isZh ? `估算研究区面积：${bboxAreaKm2.toFixed(1)} km²` : `Est. area: ${bboxAreaKm2.toFixed(1)} km²`}
              </div>
            </div>

            {(source === 'sentinel2' || source === 'landsat') && (
              <div className="rs-section-card" style={{ marginTop: 8 }}>
                <div className="rs-label">{isZh ? '3. 时间与云量过滤' : '3. Time & Cloud'}</div>
                <div className="rs-export-grid">
                  <input type="date" className="rs-input-xs" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  <input type="date" className="rs-input-xs" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
                <label className="carto-field" style={{ marginTop: 4 }}>
                  <div className="carto-field-head">
                    <span>{isZh ? '最大云量上限' : 'Max Cloud Cover'}</span>
                    <span className="carto-val-pill">≤ {maxCloud}%</span>
                  </div>
                  <input type="range" className="carto-slider" min={0} max={100} step={5} value={maxCloud} onChange={(e) => setMaxCloud(Number(e.target.value))} />
                </label>
              </div>
            )}

            {source === 'osm' && (
              <div className="rs-section-card" style={{ marginTop: 8 }}>
                <div className="rs-label">{isZh ? '3. OSM 矢量要素类别' : '3. OSM Feature Category'}</div>
                <select className="rs-select-xs" value={osmCategory} onChange={(e) => setOsmCategory(e.target.value)}>
                  <option value="building">{isZh ? '建筑物轮廓 (building)' : 'Buildings'}</option>
                  <option value="highway">{isZh ? '道路交通网 (highway)' : 'Road Network'}</option>
                  <option value="water">{isZh ? '河流与湖泊水系 (water)' : 'Water Bodies'}</option>
                  <option value="green">{isZh ? '公园绿地与林地 (green)' : 'Parks & Forests'}</option>
                  <option value="landuse">{isZh ? '土地利用地块 (landuse)' : 'Landuse Polygons'}</option>
                </select>
              </div>
            )}

            <button type="button" className="rs-primary-full" style={{ marginTop: 10 }} disabled={searching} onClick={() => void handleSearch()}>
              <Search size={13} />
              <span>{searching ? (isZh ? '正在检索云端目录…' : 'Searching STAC…') : isZh ? '开始检索研究区公开数据' : 'Search Public Data'}</span>
            </button>
          </div>

          {/* Right Search Results & One-Click Fetch */}
          <div className="rs-datahub-right">
            <div className="rs-datahub-bar">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
                <Database size={13} color="#38BDF8" />
                {result
                  ? `${result.collectionLabel || result.source.toUpperCase()} · ${result.items.length} ${isZh ? '条结果' : 'items'}`
                  : isZh
                  ? '点击左侧「开始检索研究区公开数据」查看可用景/要素'
                  : 'Click Search to discover scenes in your ROI'}
              </span>
              {result?.pythonScript && onOpenCodeInEditor && (
                <button
                  type="button"
                  className="rs-btn-xs"
                  onClick={() => {
                    onOpenCodeInEditor(`fetch_${source}_roi.py`, result.pythonScript);
                    onClose();
                  }}
                >
                  <Code2 size={11} /> {isZh ? '生成 Python 批下载脚本' : 'Open Python Script'}
                </button>
              )}
            </div>

            {feedback && (
              <div className="rs-status-note" style={{ margin: '8px 12px 0' }}>
                <Sparkles size={12} color="#38BDF8" />
                <span>{feedback}</span>
              </div>
            )}

            <div className="rs-scene-list">
              {!result ? (
                <div className="rs-empty-state">
                  <Globe size={34} color="rgba(56,189,248,0.45)" />
                  <div>{isZh ? '直连 STAC 开放遥感目录 · Copernicus DEM · OpenStreetMap' : 'Direct STAC · Copernicus DEM · OpenStreetMap'}</div>
                  <small>
                    {isZh
                      ? '无需翻墙配置繁琐令牌，支持在线按研究区 ROI 裁剪下载 COG 栅格或实时拉取 OSM 矢量入图。'
                      : 'Search scenes by ROI & cloud cover, clip COG windows on the fly, or stream OSM vectors.'}
                  </small>
                </div>
              ) : result.items.length === 0 ? (
                <div className="rs-empty-state">
                  <Cloud size={30} color="#94A3B8" />
                  <div>{result.online ? (isZh ? '当前条件未匹配到影像景' : 'No matching scenes') : isZh ? '当前网络暂无法直连公共 STAC 服务器' : 'Offline / STAC unreachable'}</div>
                  <small>{isZh ? '请调整日期、云量或检查网络连接。' : 'Adjust filters or check the network.'}</small>
                </div>
              ) : (
                result.items.map((item) => (
                  <div key={item.id} className="rs-scene-card">
                    <div className="rs-scene-thumb">
                      {item.thumbnail ? (
                        <img src={item.thumbnail} alt={item.id} loading="lazy" />
                      ) : (
                        <Globe size={22} color="#38BDF8" />
                      )}
                    </div>
                    <div className="rs-scene-info">
                      <div className="rs-scene-title">{item.title}</div>
                      <div className="rs-scene-meta">
                        <span>{item.datetime || '—'}</span>
                        {item.cloudCover !== null && (
                          <span className="rs-cloud-pill">
                            <Cloud size={10} /> {item.cloudCover}%
                          </span>
                        )}
                        <span>{item.collection}</span>
                      </div>
                      {item.bands.length > 0 && (
                        <div className="rs-band-chips">
                          {item.bands.slice(0, 6).map((b) => (
                            <span key={b}>{b}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="rs-scene-actions">
                      {source !== 'osm' && (
                        <button
                          type="button"
                          className="rs-btn-xs"
                          disabled={fetchingId !== null}
                          onClick={() => void handleFetchScene(item, 'footprint')}
                        >
                          {fetchingId === `${item.id}:footprint` ? '…' : isZh ? '加载边界' : 'Footprint'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="rs-btn-xs primary"
                        disabled={fetchingId !== null}
                        onClick={() => void handleFetchScene(item, 'clip')}
                      >
                        <Download size={11} />
                        {fetchingId === `${item.id}:clip`
                          ? isZh
                            ? '拉取中…'
                            : 'Fetching…'
                          : source === 'osm'
                          ? isZh
                            ? '拉取矢量入图'
                            : 'Fetch OSM'
                          : isZh
                          ? '裁剪下载入图'
                          : 'Clip & Load'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
