import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import type { I18nStrings } from '../i18n';
import type { GeoLayer } from '../types';

interface AttributeTableProps {
  t: I18nStrings;
  layer: GeoLayer | null;
  selectedFid: number | null;
  onSelectFeature: (fid: number) => void;
}

export const AttributeTable: React.FC<AttributeTableProps> = ({
  t,
  layer,
  selectedFid,
  onSelectFeature,
}) => {
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const filteredRows = useMemo(() => {
    if (!layer) return [];
    let rows = layer.rows;
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) =>
        layer.columns.some((c) => {
          const v = r[c];
          return v != null && String(v).toLowerCase().includes(q);
        })
      );
    }
    if (sortCol) {
      rows = [...rows].sort((a, b) => {
        const av = a[sortCol];
        const bv = b[sortCol];
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        const an = Number(av);
        const bn = Number(bv);
        const cmp = Number.isFinite(an) && Number.isFinite(bn) ? an - bn : String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [layer, query, sortCol, sortDir]);

  if (!layer) {
    return <div className="empty-state">{t.attrEmpty}</div>;
  }

  const toggleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const statSummary =
    layer.numericColumns && layer.numericColumns.length > 0 && layer.columnStats
      ? (() => {
          const col = sortCol && layer.columnStats[sortCol] ? sortCol : layer.numericColumns[0];
          const s = layer.columnStats[col];
          return s ? t.attrStatFormat(col, s.min, s.mean, s.max, s.std) : null;
        })()
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="attr-toolbar">
        <div className="attr-search">
          <Search size={12} color="var(--text-muted)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.attrSearchPlaceholder(layer.rows.length)}
          />
        </div>
        <div className="attr-stats">
          <span>{t.attrShowing(filteredRows.length, layer.rows.length)}</span>
          {statSummary && <span className="attr-stat-pill">{statSummary}</span>}
        </div>
      </div>

      <div className="attr-table-wrap">
        <table className="attr-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort('_fid')} style={{ cursor: 'pointer' }}>
                #FID
              </th>
              {layer.columns.map((col) => (
                <th key={col} onClick={() => toggleSort(col)} style={{ cursor: 'pointer' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {col}
                    {sortCol === col && (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row) => {
              const fid = Number(row._fid);
              return (
                <tr
                  key={fid}
                  className={selectedFid === fid ? 'selected' : ''}
                  onClick={() => onSelectFeature(fid)}
                >
                  <td style={{ color: 'var(--text-muted)' }}>{fid}</td>
                  {layer.columns.map((col) => (
                    <td key={col} title={row[col] == null ? '' : String(row[col])}>
                      {row[col] == null ? '—' : String(row[col])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
