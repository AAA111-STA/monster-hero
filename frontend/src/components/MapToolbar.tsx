import React, { useRef, useState, useEffect } from 'react';
import {
  Map as MapIcon,
  Mountain,
  Globe,
  LayoutTemplate,
  Crosshair,
  SplitSquareHorizontal,
  Clock,
  Pentagon,
  Database,
  ShieldCheck,
  ChevronDown,
  Wrench,
} from 'lucide-react';
import './mapToolbar.css';

export type MapTool = 'probe' | 'swipe' | 'time' | 'samples' | null;
type View = 'data' | 'terrain' | 'gee' | 'layout';
type Action = NonNullable<MapTool> | 'public' | 'accuracy';
type Props = {
  view: View;
  tool: MapTool;
  zh: boolean;
  onView: (value: View) => void;
  onTool: (value: MapTool) => void;
  publicData?: () => void;
  accuracy?: () => void;
};

export function MapToolbar({ view, tool, zh, onView, onTool, publicData, accuracy }: Props) {
  const [expanded, setExpanded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const outside = (ev: PointerEvent) => {
      if (!ref.current?.contains(ev.target as Node)) setExpanded(false);
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setExpanded(false);
        ref.current?.querySelector<HTMLButtonElement>('.map-more')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [expanded]);
  const views: [View, typeof MapIcon, string, string][] = [
    ['data', MapIcon, '数据视图', 'Data'],
    ['terrain', Mountain, '3D 地形', '3D terrain'],
    ['gee', Globe, 'GEE 地图', 'GEE map'],
    ['layout', LayoutTemplate, '制图工作室 ↗', 'Cartography ↗'],
  ];
  const actions: [Action, typeof MapIcon, string, string, string][] = [
    ['probe', Crosshair, '像元光谱', 'Spectrum', '选择影像，单击地图读取该像元的各波段数值'],
    ['swipe', SplitSquareHorizontal, '卷帘对比', 'Swipe', '选择右侧图层或底图，拖动分隔线对比'],
    ['time', Clock, '时序动画', 'Time series', '按年份播放图层，可导出拼图和动画'],
    ['samples', Pentagon, '样本标注', 'Samples', '选择类别并绘制点、矩形或多边形样本'],
    ['public', Database, '公开数据', 'Public data', '在当前地图范围检索公开数据'],
    ['accuracy', ShieldCheck, '精度诊断', 'Validation', '查看分类混淆矩阵、空间验证和残差诊断'],
  ];
  const current = actions.find((a) => a[0] === tool);
  const hasTools = view === 'data' || view === 'terrain';
  return (
    <div
      className="map-hud-group map-tools"
      ref={ref}
      role="toolbar"
      aria-label={zh ? '地图视图与工具' : 'Map views and tools'}
    >
      <div className="map-views">
        {views.map(([id, Icon, cn, en]) => (
          <button
            key={id}
            type="button"
            className={'hud-pill ' + (view === id ? 'active' : '')}
            title={zh ? cn : en}
            aria-label={zh ? cn : en}
            aria-pressed={view === id}
            onClick={() => {
              setExpanded(false);
              onView(id);
            }}
          >
            <Icon size={14} />
            <span>{zh ? cn : en}</span>
          </button>
        ))}
      </div>
      {hasTools && (
        <>
          <button
            type="button"
            className={'hud-pill map-more ' + (tool ? 'in-use' : '')}
            aria-expanded={expanded}
            aria-label={zh ? '地图工具' : 'Map tools'}
            onClick={() => setExpanded((v) => !v)}
          >
            <Wrench size={13} />
            {current ? current[zh ? 2 : 3] : zh ? '地图工具' : 'Tools'}
            <ChevronDown size={12} />
          </button>
          <div className={'map-actions ' + (expanded ? 'expanded' : '')}>
            {actions.map(([id, Icon, cn, en, hint]) => {
              if ((id === 'public' && !publicData) || (id === 'accuracy' && !accuracy)) return null;
              return (
                <button
                  key={id}
                  type="button"
                  className={'hud-pill ' + (tool === id ? 'in-use' : '')}
                  title={zh ? hint : en}
                  aria-pressed={id === 'public' || id === 'accuracy' ? undefined : tool === id}
                  onClick={() => {
                    setExpanded(false);
                    if (id === 'public') publicData?.();
                    else if (id === 'accuracy') accuracy?.();
                    else onTool(tool === id ? null : id);
                  }}
                >
                  <Icon size={14} />
                  {zh ? cn : en}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
