import React, { useEffect, useMemo, useState } from 'react';
import { FileCode2, Search } from 'lucide-react';
import { readScript } from '../api';
import type { I18nStrings } from '../i18n';
import type { ScriptEntry } from '../types';

interface SearchPanelProps {
  t: I18nStrings;
  scripts: ScriptEntry[];
  onOpenScript: (name: string) => void;
}

interface SearchHit {
  script: string;
  line: number;
  preview: string;
}

export const SearchPanel: React.FC<SearchPanelProps> = ({ t, scripts, onOpenScript }) => {
  const [query, setQuery] = useState('');
  const [cache, setCache] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      for (const s of scripts) {
        try {
          next[s.name] = await readScript(s.name);
        } catch {
          // ignore
        }
      }
      if (!cancelled) setCache(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [scripts]);

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: SearchHit[] = [];
    for (const [script, text] of Object.entries(cache)) {
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          results.push({ script, line: i + 1, preview: lines[i].trim() });
          if (results.length >= 120) return results;
        }
      }
    }
    return results;
  }, [cache, query]);

  const fileCount = useMemo(() => new Set(hits.map((h) => h.script)).size, [hits]);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span>{t.searchTitle}</span>
      </div>
      <div className="sidebar-toolbar">
        <div className="sidebar-search">
          <Search size={12} color="var(--text-muted)" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
          />
        </div>
        {query.trim() && (
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            {t.searchMatchesCount(fileCount, hits.length)}
          </div>
        )}
      </div>

      <div className="sidebar-content">
        {!query.trim() ? (
          <div className="empty-state">{t.searchEmpty}</div>
        ) : hits.length === 0 ? (
          <div className="empty-state">{t.searchNoMatch}</div>
        ) : (
          hits.map((h, idx) => (
            <div
              key={`${h.script}:${h.line}:${idx}`}
              className="search-hit-item"
              onClick={() => onOpenScript(h.script)}
            >
              <div className="search-hit-head">
                <FileCode2 size={12} color="var(--accent)" />
                <span>{h.script}</span>
                <span className="search-hit-ln">:{h.line}</span>
              </div>
              <div className="search-hit-code">{h.preview}</div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
