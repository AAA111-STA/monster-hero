import { esriBasemaps, esriStyle } from './esriBasemaps';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  Clock,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SplitSquareHorizontal,
  SplitSquareVertical,
  X,
} from 'lucide-react';
import { ENGINE_URL, localHeaders } from '../api';
import { computeGraduatedBreaks, computeUniqueBreaks, lineDashFor } from '../symbology';
import type { GeoLayer } from '../types';

function addSingleLayerToMap(map: maplibregl.Map, layer: GeoLayer) {
  if (layer.layerType === 'raster' && layer.raster && layer.bounds) {
    const [w, s, e, n] = layer.bounds;
    const srcId = `swp-${layer.id}`;
    if (!map.getSource(srcId)) {
      map.addSource(srcId, {
        type: 'image',
        url: layer.raster.imageUrl,
        coordinates: [
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ],
      });
      map.addLayer({
        id: `${srcId}-lyr`,
        type: 'raster',
        source: srcId,
        paint: { 'raster-opacity': layer.style.opacity ?? 0.9, 'raster-fade-duration': 0 },
      });
    }
    return;
  }
  if (layer.layerType === 'tile' && layer.tileUrl) {
    const srcId = `swp-${layer.id}`;
    if (!map.getSource(srcId)) {
      map.addSource(srcId, { type: 'raster', tiles: [layer.tileUrl], tileSize: 256 });
      map.addLayer({
        id: `${srcId}-lyr`,
        type: 'raster',
        source: srcId,
        paint: { 'raster-opacity': layer.style.opacity ?? 0.9 },
      });
    }
    return;
  }
  if (layer.layerType === 'vector' && layer.geojson) {
    const srcId = `swp-${layer.id}`;
    if (!map.getSource(srcId)) {
      map.addSource(srcId, { type: 'geojson', data: layer.geojson as GeoJSON.GeoJSON });
      let colorExpr: maplibregl.ExpressionSpecification | string = layer.style.color || '#38BDF8';
      if (layer.style.mode === 'graduated') {
        const g = computeGraduatedBreaks(layer);
        if (g) colorExpr = g.expression as maplibregl.ExpressionSpecification;
      } else if (layer.style.mode === 'unique') {
        const u = computeUniqueBreaks(layer);
        if (u) colorExpr = u.expression as maplibregl.ExpressionSpecification;
      }
      map.addLayer({
        id: `${srcId}-fill`,
        type: 'fill',
        source: srcId,
        filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
        paint: { 'fill-color': colorExpr, 'fill-opacity': layer.style.opacity ?? 0.65 },
      });
      const dash = lineDashFor(layer.style.lineStyle);
      map.addLayer({
        id: `${srcId}-line`,
        type: 'line',
        source: srcId,
        paint: {
          'line-color': layer.style.strokeColor || layer.style.color || '#0EA5E9',
          'line-width': Math.max(1.2, layer.style.strokeWidth || 1.6),
          ...(dash ? { 'line-dasharray': dash } : {}),
        },
      });
      map.addLayer({
        id: `${srcId}-pt`,
        type: 'circle',
        source: srcId,
        filter: ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        paint: {
          'circle-radius': layer.style.pointSize || 5,
          'circle-color': colorExpr,
          'circle-stroke-color': '#0F172A',
          'circle-stroke-width': 1.2,
        },
      });
    }
  }
}

interface SwipeCompareOverlayProps {
  isZh: boolean;
  primaryMap: maplibregl.Map | null;
  layers: GeoLayer[];
  onClose: () => void;
}

export const SwipeCompareOverlay: React.FC<SwipeCompareOverlayProps> = ({
  isZh,
  primaryMap,
  layers,
  onClose,
}) => {
  const spatialLayers = useMemo(() => layers.filter((l) => l.layerType !== 'table'), [layers]);
  const [swipePct, setSwipePct] = useState(50);
  const [vertical, setVertical] = useState(false);
  const [rightTarget, setRightTarget] = useState<string>(
    spatialLayers.length >= 2 ? `layer:${spatialLayers[1].id}` : 'base:esri-sat',
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const swipeMapElRef = useRef<HTMLDivElement | null>(null);
  const swipeMapRef = useRef<maplibregl.Map | null>(null);
  const draggingRef = useRef(false);

  // Spawn synced secondary MapLibre GL map
  useEffect(() => {
    if (!swipeMapElRef.current || !primaryMap) return;
    const isBase = rightTarget.startsWith('base:');
    const baseKey = isBase ? rightTarget.slice(5) : 'esri-gray';
    const smap = new maplibregl.Map({
      transformRequest: (url) =>
        url.startsWith(ENGINE_URL + '/') ? { url, headers: Object.fromEntries(localHeaders(url)) } : { url },
      container: swipeMapElRef.current,
      style: esriStyle(baseKey)!,
      center: primaryMap.getCenter(),
      zoom: primaryMap.getZoom(),
      bearing: primaryMap.getBearing(),
      pitch: primaryMap.getPitch(),
      interactive: false,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    const syncLayers = () => {
      if (rightTarget.startsWith('layer:')) {
        const lid = rightTarget.slice(6);
        const hit = spatialLayers.find((l) => l.id === lid);
        if (hit) addSingleLayerToMap(smap, hit);
      }
    };
    smap.on('style.load', syncLayers);

    const syncCam = () => {
      smap.jumpTo({
        center: primaryMap.getCenter(),
        zoom: primaryMap.getZoom(),
        bearing: primaryMap.getBearing(),
        pitch: primaryMap.getPitch(),
      });
    };
    primaryMap.on('move', syncCam);
    const ro = new ResizeObserver(() => smap.resize());
    ro.observe(swipeMapElRef.current);
    swipeMapRef.current = smap;

    return () => {
      primaryMap.off('move', syncCam);
      ro.disconnect();
      smap.remove();
      swipeMapRef.current = null;
    };
  }, [primaryMap, rightTarget, spatialLayers]);

  // Drag divider handle smoothly
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const r = containerRef.current.getBoundingClientRect();
      if (vertical) {
        const pct = ((e.clientY - r.top) / Math.max(1, r.height)) * 100;
        setSwipePct(Math.max(4, Math.min(96, pct)));
      } else {
        const pct = ((e.clientX - r.left) / Math.max(1, r.width)) * 100;
        setSwipePct(Math.max(4, Math.min(96, pct)));
      }
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [vertical]);

  const rightLabel = rightTarget.startsWith('layer:')
    ? spatialLayers.find((l) => l.id === rightTarget.slice(6))?.name || '图层'
    : esriBasemaps.find((item) => 'base:' + item.id === rightTarget)?.label;

  return (
    <div ref={containerRef} className="rs-swipe-layer">
      {/* Clipped Synced Map Overlay */}
      <div
        className="rs-swipe-clip"
        style={{
          clipPath: vertical ? `inset(${swipePct}% 0 0 0)` : `inset(0 0 0 ${swipePct}%)`,
        }}
      >
        <div ref={swipeMapElRef} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Draggable Split Seam + Handle */}
      <div
        className={`rs-swipe-divider ${vertical ? 'vertical' : 'horizontal'}`}
        style={vertical ? { top: `${swipePct}%` } : { left: `${swipePct}%` }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          draggingRef.current = true;
        }}
      >
        <span className="rs-swipe-knob">
          {vertical ? <SplitSquareVertical size={14} /> : <SplitSquareHorizontal size={14} />}
        </span>
      </div>

      {/* Top Floating Swipe Control Pill */}
      <div className="rs-swipe-toolbar" onClick={(e) => e.stopPropagation()}>
        <span className="rs-swipe-side-badge">
          {vertical ? '上' : '左'}: {isZh ? '当前主视窗' : 'Primary View'}
        </span>
        <span style={{ opacity: 0.5 }}>⇄</span>
        <span className="rs-swipe-side-badge accent">{vertical ? '下' : '右'}:</span>
        <select className="rs-select-xs" value={rightTarget} onChange={(e) => setRightTarget(e.target.value)}>
          <optgroup label={isZh ? '对比底图' : 'Basemaps'}>
            {esriBasemaps.map((item) => (
              <option key={item.id} value={'base:' + item.id}>
                {isZh ? item.label : item.english}
              </option>
            ))}
          </optgroup>
          {spatialLayers.length > 0 && (
            <optgroup label={isZh ? '对比工作区图层' : 'Workspace Layers'}>
              {spatialLayers.map((l) => (
                <option key={l.id} value={`layer:${l.id}`}>
                  {l.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button
          type="button"
          className="rs-btn-xs"
          onClick={() => setVertical((v) => !v)}
          title={isZh ? '切换左右/上下卷帘' : 'Toggle Orientation'}
        >
          {vertical ? <SplitSquareHorizontal size={11} /> : <SplitSquareVertical size={11} />}
          {vertical ? (isZh ? '切左右' : 'H') : isZh ? '切上下' : 'V'}
        </button>
        <button type="button" className="rs-btn-xs" onClick={() => setSwipePct(50)}>
          50%
        </button>
        <button
          type="button"
          className="rs-icon-btn"
          onClick={onClose}
          title={isZh ? '退出卷帘对比' : 'Close Swipe'}
        >
          <X size={13} />
        </button>
      </div>

      <div className="rs-swipe-corner-tag right">{rightLabel}</div>
    </div>
  );
};

/* ==================== Time-Series Player & Animation Exporter ==================== */

interface TimeSeriesPlayerBarProps {
  isZh: boolean;
  primaryMap: maplibregl.Map | null;
  layers: GeoLayer[];
  onActivateFrame: (activeLayerId: string, allFrameIds: string[]) => void;
  onClose: () => void;
}

export const TimeSeriesPlayerBar: React.FC<TimeSeriesPlayerBarProps> = ({
  isZh,
  primaryMap,
  layers,
  onActivateFrame,
  onClose,
}) => {
  const frames = useMemo(() => {
    const spatial = layers.filter((l) => l.layerType === 'vector' || l.layerType === 'raster');
    return [...spatial].sort((a, b) => {
      const ya = Number((a.name.match(/(19|20)\d{2}/) || ['0'])[0]);
      const yb = Number((b.name.match(/(19|20)\d{2}/) || ['0'])[0]);
      if (ya && yb && ya !== yb) return ya - yb;
      return a.name.localeCompare(b.name);
    });
  }, [layers]);

  const run = useRef(0);
  const token = frames.map((l) => l.id).join(',');
  useEffect(
    () => () => {
      run.current++;
    },
    [token],
  );
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(1100);
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const safeIdx = frames.length ? frameIdx % frames.length : 0;
  const activeFrame = frames[safeIdx] || null;

  useEffect(() => {
    if (!activeFrame || frames.length < 2) return;
    onActivateFrame(
      activeFrame.id,
      frames.map((f) => f.id),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeIdx, token]);

  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const id = window.setInterval(() => {
      setFrameIdx((i) => (i + 1) % frames.length);
    }, speedMs);
    return () => window.clearInterval(id);
  }, [playing, speedMs, frames.length]);

  // Export publication multi-frame horizontal strip PNG
  const handleExportStripPng = async () => {
    if (!primaryMap || !frames.length) return;
    const job = ++run.current;
    setRecording(true);
    setPlaying(false);
    setNote(isZh ? '正在逐帧捕获时序演变成图…' : 'Capturing frames…');
    try {
      const shots: Array<{ label: string; dataUrl: string }> = [];
      for (let i = 0; i < frames.length; i++) {
        onActivateFrame(
          frames[i].id,
          frames.map((f) => f.id),
        );
        setFrameIdx(i);
        await new Promise((r) => setTimeout(r, 420));
        if (job !== run.current) return;
        shots.push({ label: frames[i].name, dataUrl: primaryMap.getCanvas().toDataURL('image/png') });
      }
      const w = 420;
      const src = primaryMap.getCanvas();
      const h = Math.max(1, Math.round(((w - 8) * src.height) / src.width));
      if (w * shots.length > 32000 || w * shots.length * h > 80000000)
        throw Error('拼图超过画布大小限制，请减少图层数量');
      const canvas = document.createElement('canvas');
      canvas.width = w * shots.length + 24;
      canvas.height = h + 56;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < shots.length; i++) {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(Error('帧图像解码失败'));
            el.src = shots[i].dataUrl;
          });
          const x = 12 + i * w;
          ctx.drawImage(img, x, 34, w - 8, h);
          ctx.strokeStyle = '#0F172A';
          ctx.strokeRect(x, 34, w - 8, h);
          ctx.fillStyle = '#0F172A';
          ctx.font = '700 13px "Times New Roman", SimSun, Arial';
          ctx.fillText(`(${String.fromCharCode(97 + i)}) ${shots[i].label}`, x + 4, 24);
        }
        const a = document.createElement('a');
        if (job !== run.current) return;
        a.href = canvas.toDataURL('image/png');
        a.download = `timeseries-strip-${Date.now()}.png`;
        a.click();
      }
      setNote(isZh ? `已导出 ${shots.length} 帧时序演变拼图 (PNG)` : 'Exported time-series strip PNG');
    } catch (err) {
      setNote(String(err));
    } finally {
      setRecording(false);
    }
  };

  // Record smooth WebM video animation directly from live map canvas
  const handleRecordWebm = async () => {
    if (!primaryMap || frames.length < 2 || typeof MediaRecorder === 'undefined') {
      setNote(isZh ? '至少需要 2 个图层才能录制时序动画视频。' : 'Need at least 2 layers to record.');
      return;
    }
    const job = ++run.current;
    setRecording(true);
    setPlaying(false);
    setNote(isZh ? '正在录制时序演变动画 (.webm)…' : 'Recording animation (.webm)…');
    let stream: MediaStream | undefined, recorder: MediaRecorder | undefined;
    try {
      const mapCanvas = primaryMap.getCanvas();
      stream = mapCanvas.captureStream(20);
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : 'video/webm',
      });
      recorder = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const donePromise = new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
      });
      rec.start();
      for (let loop = 0; loop < 2; loop++) {
        for (let i = 0; i < frames.length; i++) {
          onActivateFrame(
            frames[i].id,
            frames.map((f) => f.id),
          );
          setFrameIdx(i);
          await new Promise((r) => setTimeout(r, speedMs));
          if (job !== run.current) return;
        }
      }
      rec.stop();
      await donePromise;
      if (job !== run.current) return;
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `timeseries-animation-${Date.now()}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      setNote(isZh ? '已导出时序演变动画视频 (.webm，可直接插入 PPT)' : 'Exported WebM video');
    } catch (err) {
      setNote(String(err));
    } finally {
      if (recorder?.state === 'recording') recorder.stop();
      stream?.getTracks().forEach((t) => t.stop());
      setRecording(false);
    }
  };

  return (
    <div className="rs-time-bar" onClick={(e) => e.stopPropagation()}>
      <div className="rs-time-head">
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 11.5 }}
        >
          <Clock size={13} color="#38BDF8" />
          {isZh ? '多期遥感时序演变播放器' : 'Time-Series Player'}
        </span>
        <span className="carto-val-pill">
          {activeFrame && frames.length > 1
            ? `${safeIdx + 1}/${frames.length} · ${activeFrame.name}`
            : isZh
              ? '请先加载 ≥2 个图层'
              : 'Load ≥2 layers'}
        </span>
        <div style={{ flex: 1 }} />
        <select className="rs-select-xs" value={speedMs} onChange={(e) => setSpeedMs(Number(e.target.value))}>
          <option value={1800}>0.5×</option>
          <option value={1100}>1.0×</option>
          <option value={550}>2.0×</option>
        </select>
        <button
          type="button"
          className="rs-btn-xs"
          disabled={recording || !frames.length}
          onClick={() => void handleExportStripPng()}
        >
          <ImageIcon size={11} /> {isZh ? '导出拼图 PNG' : 'Strip PNG'}
        </button>
        <button
          type="button"
          className="rs-btn-xs primary"
          disabled={recording || frames.length < 2}
          onClick={() => void handleRecordWebm()}
        >
          <Film size={11} /> {recording ? '…' : isZh ? '录制动画 WebM' : 'Export WebM'}
        </button>
        <button type="button" className="rs-icon-btn" onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      <div className="rs-time-controls">
        <button
          type="button"
          className="rs-icon-btn"
          disabled={recording || frames.length < 2}
          onClick={() => setFrameIdx((i) => (i - 1 + frames.length) % frames.length)}
        >
          <SkipBack size={13} />
        </button>
        <button
          type="button"
          className="rs-btn-xs primary"
          aria-label={playing ? '暂停' : '播放'}
          disabled={recording || frames.length < 2}
          onClick={() => setPlaying((p) => !p)}
        >
          {playing ? <Pause size={12} /> : <Play size={12} />}
        </button>
        <button
          type="button"
          className="rs-icon-btn"
          disabled={recording || frames.length < 2}
          onClick={() => setFrameIdx((i) => (i + 1) % frames.length)}
        >
          <SkipForward size={13} />
        </button>

        <div className="rs-time-track">
          {frames.map((f, idx) => (
            <button
              key={f.id}
              disabled={recording}
              type="button"
              className={`rs-time-dot ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => {
                setPlaying(false);
                setFrameIdx(idx);
              }}
              title={f.name}
            >
              <span />
              <em>{(f.name.match(/(19|20)\d{2}/) || [f.name.slice(0, 6)])[0]}</em>
            </button>
          ))}
        </div>
      </div>

      {note && (
        <div className="rs-draw-hint" style={{ marginTop: 4 }}>
          {note}
        </div>
      )}
    </div>
  );
};
