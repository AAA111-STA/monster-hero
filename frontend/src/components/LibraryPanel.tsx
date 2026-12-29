import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  MessageSquarePlus,
  Paperclip,
  Search,
  Trash2,
} from 'lucide-react';
import { importLibraryFile, removeLibraryItem, searchLibraryItems } from '../api';
import type { I18nStrings } from '../i18n';
import type { LibraryItem } from '../types';

interface LibraryPanelProps {
  t: I18nStrings;
  onCiteItem: (item: LibraryItem) => void;
  onItemsChange?: (items: LibraryItem[]) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({ t, onCiteItem, onItemsChange }) => {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await searchLibraryItems(query, kind);
      setItems(res.items || []);
      onItemsChange?.(res.items || []);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [kind, onItemsChange, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length || importing) return;
    setImporting(true);
    setError(null);
    try {
      for (const f of arr) {
        await importLibraryFile(f);
      }
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setImporting(false);
    }
  };

  const handleRemove = async (id: string) => {
    try {
      await removeLibraryItem(id);
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const renderKindIcon = (k: LibraryItem['kind']) => {
    if (k === 'image') return <FileImage size={14} color="var(--success)" />;
    if (k === 'table') return <FileSpreadsheet size={14} color="var(--warning)" />;
    if (k === 'document') return <FileText size={14} color="var(--accent)" />;
    return <Paperclip size={14} color="var(--text-muted)" />;
  };

  const kindLabel = (k: LibraryItem['kind']) => {
    if (k === 'image') return t.libraryKindImage;
    if (k === 'document') return t.libraryKindDocument;
    if (k === 'table') return t.libraryKindTable;
    return t.libraryKindOther;
  };

  return (
    <aside
      className="sidebar"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.tsv,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.json,.geojson,.py"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div className="sidebar-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <BookOpen size={13} />
          <span>{t.libraryTitle}</span>
        </span>
        <button
          className="btn compact-btn"
          disabled={importing}
          onClick={() => inputRef.current?.click()}
          title={t.libraryAdd}
        >
          <FolderPlus size={12} />
          <span>{importing ? t.libraryAdding : t.libraryAdd}</span>
        </button>
      </div>

      <div className="sidebar-toolbar">
        <div className="sidebar-search">
          <Search size={12} color="var(--text-muted)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.librarySearchPlaceholder}
          />
        </div>
        <select className="prop-select" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t.libraryFilterAll}</option>
          <option value="document">{t.libraryFilterDocument}</option>
          <option value="image">{t.libraryFilterImage}</option>
          <option value="table">{t.libraryFilterTable}</option>
          <option value="other">{t.libraryFilterOther}</option>
        </select>
      </div>

      <div className={`sidebar-content ${dragOver ? 'drop-active' : ''}`}>
        {error && <div className="inline-error">{error}</div>}
        {items.length === 0 ? (
          <div className="empty-state">{t.libraryEmpty}</div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="layer-card">
              <div className="layer-card-top">
                {renderKindIcon(item.kind)}
                <span className="layer-name" title={item.fileName}>
                  {item.title}
                </span>
                <div className="layer-controls">
                  <button
                    className="icon-btn"
                    onClick={() => onCiteItem(item)}
                    title={t.libraryCite}
                  >
                    <MessageSquarePlus size={13} />
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => void handleRemove(item.id)}
                    title={t.libraryRemove}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              <div className="layer-meta">
                <span className="layer-type-tag vector">{kindLabel(item.kind)}</span>
                <span>{formatSize(item.sizeBytes)}</span>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer">{t.libraryFooterCount(items.length)}</div>
    </aside>
  );
};
