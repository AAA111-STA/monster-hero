import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, X, Search } from 'lucide-react';

export type MenuPlace = { x: number; y: number };
export type FlowContext = MenuPlace & {
  mode: 'node' | 'edge' | 'canvas' | 'port' | 'upstream' | 'guide' | 'tools' | 'downstream';
  id?: string;
  from?: string;
  replace?: string;
};
export type FlowChoice = {
  label: string;
  hint?: string;
  action: () => void;
  danger?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
};
type Props = {
  title: string;
  point: MenuPlace;
  choices: FlowChoice[];
  close: () => void;
  cancel: () => void;
  note?: string;
  filter?: boolean;
  children?: React.ReactNode;
};
export function FlowPopup({ title, point, choices, close, cancel, note, filter, children }: Props) {
  const ref = useRef<HTMLDivElement>(null),
    [query, search] = useState('');
  const shown = choices.filter(
    (c) =>
      !query.trim() || (c.label + ' ' + (c.hint || '')).toLowerCase().includes(query.trim().toLowerCase()),
  );
  useLayoutEffect(() => {
    const menu = ref.current!;
    function place() {
      const r = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(point.x + 4, window.innerWidth - r.width - 10)) + 'px';
      menu.style.top = Math.max(8, Math.min(point.y + 4, window.innerHeight - r.height - 10)) + 'px';
    }
    place();
    if (filter) menu.querySelector('input')?.focus();
    else menu.focus({ preventScroll: true });
    const ro = new ResizeObserver(place);
    ro.observe(menu);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [point, filter]);
  useEffect(() => {
    const hide = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', hide, true);
    return () => document.removeEventListener('pointerdown', hide, true);
  }, [close]);
  return (
    <div
      ref={ref}
      className="flow-popup"
      role="menu"
      aria-label={title}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancel();
          return;
        }
        e.stopPropagation();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const options = Array.from(
            ref.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]:enabled'),
          );
          const index = options.indexOf(document.activeElement as HTMLButtonElement);
          const next = e.key === 'ArrowDown' ? index + 1 : index < 1 ? options.length - 1 : index - 1;
          options[next % options.length]?.focus();
        }
      }}
    >
      <div className="flow-pop-head">
        <strong>{title}</strong>
        <button aria-label="关闭菜单" onClick={close}>
          <X />
        </button>
      </div>
      {note && <p>{note}</p>}
      {children}
      {filter && (
        <div className="flow-search">
          <Search />
          <input
            placeholder="搜索…"
            aria-label="筛选菜单"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      )}
      <div className="flow-choices">
        {shown.map((c, i) => (
          <button
            role="menuitem"
            key={i}
            disabled={c.disabled}
            className={c.danger ? 'flow-danger' : ''}
            onClick={() => {
              close();
              c.action();
            }}
          >
            {c.icon}
            <span>
              {c.label}
              {c.hint && <small>{c.hint}</small>}
            </span>
            {!c.danger && <ChevronRight />}
          </button>
        ))}
        {!!query && !shown.length && <p>没有找到匹配项</p>}
      </div>
    </div>
  );
}
