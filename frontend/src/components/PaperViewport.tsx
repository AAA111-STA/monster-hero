import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import './paperViewport.css';

type View = 'fill' | 'fit' | number;

// Only the display scale changes. Both studios keep their own physical page and export geometry.
export function usePaperViewport(widthMm: number, heightMm: number) {
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>('fill');
  const w = size.w || widthMm,
    h = size.h || heightMm;
  const fit = Math.min(Math.max(1, w - 20) / widthMm, Math.max(1, h - 20) / heightMm);
  const fill = Math.max(w / widthMm, h / heightMm);
  const px = view === 'fill' ? fill : fit * (view === 'fit' ? 1 : view);
  const width = widthMm * px,
    height = heightMm * px;
  const scale = px / fit;
  const maxZoom = Math.max(6, (2 * fill) / fit);
  const zoom = useCallback((ratio: number) => setView(Math.max(0.25, Math.min(maxZoom, ratio))), [maxZoom]);
  useLayoutEffect(() => {
    const el = stage.current!;
    const read = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (w && h) setSize((v) => (v.w === w && v.h === h ? v : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = stage.current!;
    const container = el.closest<HTMLElement>('[data-paper-view]')!;
    const rulers = () => {
      const x = Math.max(0, (el.clientWidth - width) / 2) - el.scrollLeft;
      const y = Math.max(0, (el.clientHeight - height) / 2) - el.scrollTop;
      container.style.setProperty('--sheet-x', x + 'px');
      container.style.setProperty('--sheet-y', y + 'px');
    };
    el.scrollLeft = Math.max(0, (width - el.clientWidth) / 2);
    el.scrollTop = Math.max(0, (height - el.clientHeight) / 2);
    rulers();
    el.addEventListener('scroll', rulers, { passive: true });
    return () => el.removeEventListener('scroll', rulers);
  }, [width, height, w, h, view]);
  return { stage, px, width, height, scale, zoom, view, setView };
}

export function PaperViewButtons({
  paper,
  zh = true,
}: {
  paper: ReturnType<typeof usePaperViewport>;
  zh?: boolean;
}) {
  return (
    <div className="paper-modes" role="group" aria-label={zh ? '画布显示' : 'Page view'}>
      <button
        type="button"
        aria-pressed={paper.view === 'fill'}
        onClick={() => paper.setView('fill')}
        title={zh ? '等比例铺满编辑区，滚动查看边缘' : 'Fill the workspace and scroll to see the edges'}
      >
        {zh ? '铺满' : 'Fill'}
      </button>
      <button
        type="button"
        aria-pressed={paper.view === 'fit'}
        onClick={() => paper.setView('fit')}
        title={zh ? '查看完整页面和页边距' : 'Fit the entire page'}
      >
        {zh ? '整页' : 'Fit'}
      </button>
    </div>
  );
}
