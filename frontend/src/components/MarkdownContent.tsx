import React, { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Info, Sparkles } from 'lucide-react';

interface MarkdownContentProps {
  text: string;
  className?: string;
}

const SECTION_COLORS = [
  { bg: 'rgba(56, 189, 248, 0.16)', border: 'rgba(56, 189, 248, 0.45)', fg: '#38BDF8' }, // Sky
  { bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(16, 185, 129, 0.45)', fg: '#34D399' }, // Emerald
  { bg: 'rgba(167, 139, 250, 0.16)', border: 'rgba(167, 139, 250, 0.45)', fg: '#A78BFA' }, // Violet
  { bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(245, 158, 11, 0.45)', fg: '#FBBF24' }, // Amber
  { bg: 'rgba(244, 114, 182, 0.16)', border: 'rgba(244, 114, 182, 0.45)', fg: '#F472B6' }, // Pink
  { bg: 'rgba(45, 212, 191, 0.16)', border: 'rgba(45, 212, 191, 0.45)', fg: '#2DD4BF' }, // Teal
];

function classifyCodeChip(codeText: string): string {
  const s = codeText.trim().toLowerCase();
  if (s.endsWith('.py') || s === 'python') return 'chip-py';
  if (s.endsWith('.ipynb') || s.includes('notebook')) return 'chip-nb';
  if (s.endsWith('.r') || s === 'r') return 'chip-r';
  if (s.endsWith('.tif') || s.endsWith('.tiff') || s.endsWith('.img')) return 'chip-raster';
  if (s.endsWith('.geojson') || s.endsWith('.shp') || s.endsWith('.gpkg') || s.endsWith('.kml')) return 'chip-vector';
  if (s.endsWith('.csv') || s.endsWith('.xlsx') || s.endsWith('.xls')) return 'chip-table';
  if (s.endsWith('/') || s.includes(':\\') || s.includes(':/')) return 'chip-path';
  if (s === 'true' || s.startsWith('ok:') || s.includes('success')) return 'chip-ok';
  if (s === 'false' || s.includes('error') || s.includes('fail')) return 'chip-warn';
  return 'chip-default';
}

function classifyCategoryBadge(cellText: string): string | null {
  const s = cellText.trim().toLowerCase();
  if (s === 'python' || s === 'py') return 'cat-py';
  if (s === 'notebook' || s === 'jupyter' || s === 'ipynb') return 'cat-nb';
  if (s === 'r' || s === 'r语言') return 'cat-r';
  if (s === '栅格' || s === 'raster' || s === '影像') return 'cat-raster';
  if (s === '矢量' || s === 'vector') return 'cat-vector';
  if (s === '表格' || s === 'table' || s === 'csv') return 'cat-table';
  if (s.includes('当前编辑器') || s.includes('活跃') || s.includes('active')) return 'cat-active';
  return null;
}

/** Parse inline Markdown (`code`, **bold**, *italic*, [link](url)) into color-coded safe React nodes. */
function renderInline(input: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(<React.Fragment key={`${keyPrefix}_t_${k++}`}>{input.slice(lastIdx, match.index)}</React.Fragment>);
    }
    const full = match[0];
    if (full.startsWith('`') && full.endsWith('`')) {
      const inner = full.slice(1, -1);
      nodes.push(
        <code key={`${keyPrefix}_c_${k++}`} className={`md-inline-code ${classifyCodeChip(inner)}`}>
          {inner}
        </code>
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      nodes.push(
        <a
          key={`${keyPrefix}_a_${k++}`}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="md-link"
        >
          {match[2]}
        </a>
      );
    } else if (full.startsWith('**') && full.endsWith('**')) {
      const inner = full.slice(2, -2).trim();
      nodes.push(
        <strong key={`${keyPrefix}_b_${k++}`} className="md-strong">
          {renderInline(inner, `${keyPrefix}_bi_${k}`)}
        </strong>
      );
    } else if (full.startsWith('*') && full.endsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}_i_${k++}`}>
          {renderInline(full.slice(1, -1), `${keyPrefix}_ii_${k}`)}
        </em>
      );
    }
    lastIdx = match.index + full.length;
  }

  if (lastIdx < input.length) {
    nodes.push(<React.Fragment key={`${keyPrefix}_tail_${k++}`}>{input.slice(lastIdx)}</React.Fragment>);
  }
  return nodes;
}

/** Highlight leading `Key：value` or `Key: value` inside bullet items for instant scannability. */
function renderBulletText(text: string, keyPrefix: string): React.ReactNode {
  const kv = text.match(/^([\u4e00-\u9fa5A-Za-z0-9_\-/\s]{1,16})([：:])\s*(.+)$/);
  if (kv && !kv[1].includes('`') && !kv[1].includes('**')) {
    const label = kv[1].trim();
    const catCls = classifyCategoryBadge(label);
    return (
      <>
        <span className={`md-kv-key ${catCls || ''}`}>{label}</span>
        <span className="md-kv-sep">{kv[2]}</span>
        <span>{renderInline(kv[3], `${keyPrefix}_v`)}</span>
      </>
    );
  }
  return renderInline(text, keyPrefix);
}

const CodeFenceBlock: React.FC<{ lang: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);
  const low = (lang || 'code').toLowerCase();
  const langCls =
    low === 'python' || low === 'py'
      ? 'chip-py'
      : low === 'r'
      ? 'chip-r'
      : low === 'json'
      ? 'chip-nb'
      : low === 'bash' || low === 'sh' || low === 'powershell'
      ? 'chip-raster'
      : 'chip-default';

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className={`md-code-lang-pill ${langCls}`}>{lang || 'code'}</span>
        <button
          type="button"
          className="md-code-copy"
          onClick={() => {
            void navigator.clipboard?.writeText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
          title="复制代码"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="md-code-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function renderSectionBanner(rawTitle: string, sectionIndex: number, key: string): React.ReactNode {
  const numMatch = rawTitle.match(/^(\d+)[.、]\s*(.+)$/);
  const palette = SECTION_COLORS[sectionIndex % SECTION_COLORS.length];
  if (numMatch) {
    return (
      <div key={key} className="md-section-banner" style={{ borderLeftColor: palette.fg }}>
        <span
          className="md-section-num"
          style={{ background: palette.bg, borderColor: palette.border, color: palette.fg }}
        >
          {numMatch[1]}
        </span>
        <span className="md-section-label">{renderInline(numMatch[2].trim(), `${key}_t`)}</span>
      </div>
    );
  }
  return (
    <div key={key} className="md-section-banner" style={{ borderLeftColor: palette.fg }}>
      <span className="md-section-label">{renderInline(rawTitle.trim(), `${key}_t`)}</span>
    </div>
  );
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ text, className = '' }) => {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let bKey = 0;
  let sectionIdx = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) i += 1;
      blocks.push(<CodeFenceBlock key={`b_${bKey++}`} lang={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // 2. Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`b_${bKey++}`} className="md-hr" />);
      i += 1;
      continue;
    }

    // 3. ATX Headings (# / ## / ### / ####) -> Color-coded section banner!
    const headMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headMatch) {
      blocks.push(renderSectionBanner(headMatch[2].trim(), sectionIdx++, `b_${bKey++}`));
      i += 1;
      continue;
    }

    // 4. Standalone bold section header line like `**2. 已加载地图图层**`
    const boldHeadMatch = trimmed.match(/^\*\*(.+?)\*\*$/);
    if (boldHeadMatch && !trimmed.slice(2, -2).includes('**')) {
      blocks.push(renderSectionBanner(boldHeadMatch[1].trim(), sectionIdx++, `b_${bKey++}`));
      i += 1;
      continue;
    }

    // 5. GFM Pipe Table with semantic colored category pills in column 0
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && !isTableSeparator(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const tk = bKey++;
      blocks.push(
        <div key={`b_${tk}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h, `th_${tk}_${hi}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => {
                    const cellVal = r[ci] ?? '';
                    const catCls = ci === 0 ? classifyCategoryBadge(cellVal) : null;
                    return (
                      <td key={ci}>
                        {catCls ? (
                          <span className={`md-cat-pill ${catCls}`}>{cellVal}</span>
                        ) : (
                          renderInline(cellVal, `td_${tk}_${ri}_${ci}`)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // 6. Blockquote -> Semantic colored Callout Card
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const joined = qLines.join(' ');
      const tone =
        /警告|注意|风险|caution|warning/i.test(joined)
          ? 'warn'
          : /完成|成功|结论|总结|tip|已验证/i.test(joined)
          ? 'ok'
          : 'info';
      const qk = bKey++;
      blocks.push(
        <div key={`b_${qk}`} className={`md-callout tone-${tone}`}>
          <span className="md-callout-icon">
            {tone === 'warn' ? <AlertTriangle size={13} /> : tone === 'ok' ? <CheckCircle2 size={13} /> : <Info size={13} />}
          </span>
          <div className="md-callout-body">
            {qLines.map((ql, qi) => (
              <div key={qi}>{renderInline(ql, `q_${qk}_${qi}`)}</div>
            ))}
          </div>
        </div>
      );
      continue;
    }

    // 7. Standalone Callout Paragraph starting with `说明：` / `注意：` / `提示：` / `结论：` / `建议：`
    const calloutLine = trimmed.match(/^(说明|提示|建议|注意|警告|结论|总结)([：:])\s*(.+)$/);
    if (calloutLine) {
      const tag = calloutLine[1];
      const tone = tag === '注意' || tag === '警告' ? 'warn' : tag === '结论' || tag === '总结' ? 'ok' : tag === '建议' ? 'violet' : 'info';
      const ck = bKey++;
      blocks.push(
        <div key={`b_${ck}`} className={`md-callout tone-${tone}`}>
          <span className="md-callout-icon">
            {tone === 'warn' ? (
              <AlertTriangle size={13} />
            ) : tone === 'ok' ? (
              <CheckCircle2 size={13} />
            ) : tone === 'violet' ? (
              <Sparkles size={13} />
            ) : (
              <Info size={13} />
            )}
          </span>
          <div className="md-callout-body">
            <strong style={{ marginRight: 4 }}>{tag}{calloutLine[2]}</strong>
            {renderInline(calloutLine[3], `co_${ck}`)}
          </div>
        </div>
      );
      i += 1;
      continue;
    }

    // 8. Bullet List (- / * / •) with indentation & colored key highlight
    if (/^(\s*)([-*•])\s+(.+)$/.test(line)) {
      const items: Array<{ indent: number; text: string }> = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*•])\s+(.+)$/);
        if (m) {
          items.push({ indent: Math.min(2, Math.floor(m[1].length / 2)), text: m[3] });
          i += 1;
        } else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length > 0 && !lines[i].trim().startsWith('|')) {
          items[items.length - 1].text += ' ' + lines[i].trim();
          i += 1;
        } else {
          break;
        }
      }
      const lk = bKey++;
      blocks.push(
        <ul key={`b_${lk}`} className="md-ul">
          {items.map((it, idx) => (
            <li key={idx} className={it.indent > 0 ? `md-li-sub level-${it.indent}` : 'md-li'}>
              {renderBulletText(it.text, `li_${lk}_${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // 9. Ordered List (1. / 2.)
    if (/^(\s*)\d+\.\s+(.+)$/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)\d+\.\s+(.+)$/);
        if (m) {
          items.push(m[2]);
          i += 1;
        } else {
          break;
        }
      }
      const ok = bKey++;
      blocks.push(
        <ol key={`b_${ok}`} className="md-ol">
          {items.map((it, idx) => (
            <li key={idx}>{renderBulletText(it, `oli_${ok}_${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // 10. Normal paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !/^\*\*(.+?)\*\*$/.test(lines[i].trim()) &&
      !/^(说明|提示|建议|注意|警告|结论|总结)[：:]/.test(lines[i].trim()) &&
      !/^(\s*)([-*•])\s+/.test(lines[i]) &&
      !/^(\s*)\d+\.\s+/.test(lines[i]) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    const pk = bKey++;
    blocks.push(
      <p key={`b_${pk}`} className="md-p">
        {pLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p_${pk}_${pi}`)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className={`md-prose ${className}`}>{blocks}</div>;
};
