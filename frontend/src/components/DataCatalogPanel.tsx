import React, { useMemo, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Map as MapIcon,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { I18nStrings } from '../i18n';
import type { CatalogNode, CatalogResult } from '../types';

export const CATALOG_DRAG_MIME = 'application/x-gis-catalog-item';

interface DataCatalogPanelProps {
  t: I18nStrings;
  catalog: CatalogResult | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenFolder: () => void;
  onLoadDataset: (node: CatalogNode) => void;
  onCiteDataset: (node: CatalogNode) => void;
}

function formatSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function filterTree(nodes: CatalogNode[], q: string): CatalogNode[] {
  if (!q) return nodes;
  const out: CatalogNode[] = [];
  for (const n of nodes) {
    const matchSelf = n.name.toLowerCase().includes(q) || n.ext.toLowerCase().includes(q);
    const filteredChildren = n.children ? filterTree(n.children, q) : undefined;
    if (matchSelf || (filteredChildren && filteredChildren.length > 0)) {
      out.push({ ...n, children: filteredChildren });
    }
  }
  return out;
}

export const DataCatalogPanel: React.FC<DataCatalogPanelProps> = ({
  t,
  catalog,
  loading,
  onRefresh,
  onOpenFolder,
  onLoadDataset,
  onCiteDataset,
}) => {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const visibleTree = useMemo(
    () => filterTree(catalog?.tree || [], query.trim().toLowerCase()),
    [catalog, query]
  );

  const toggleExpand = (key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? true) }));
  };

  const renderIcon = (node: CatalogNode) => {
    if (node.kind === 'folder') return <Folder size={13} color="#F59E0B" />;
    if (node.kind === 'gdb') return <Database size={13} color="#8B5CF6" />;
    if (node.kind === 'raster') return <ImageIcon size={13} color="#10B981" />;
    if (node.kind === 'table') return <FileSpreadsheet size={13} color="#06B6D4" />;
    return <MapIcon size={13} color="#3B82F6" />;
  };

  const renderNodes = (nodes: CatalogNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      const nodeKey = `${node.path}::${node.subLayer || ''}`;
      const hasChildren = Boolean(node.children && node.children.length > 0);
      const isOpen = expanded[nodeKey] ?? true;
      const isLoadable = node.kind !== 'folder' && !(node.kind === 'gdb' && hasChildren);

      return (
        <div key={nodeKey}>
          <div
            className={`catalog-row ${isLoadable ? 'draggable-item' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            draggable={isLoadable}
            onDragStart={(e) => {
              if (!isLoadable) return;
              const payload = JSON.stringify({
                path: node.path,
                name: node.name,
                subLayer: node.subLayer,
                kind: node.kind,
              });
              e.dataTransfer.setData(CATALOG_DRAG_MIME, payload);
              e.dataTransfer.setData('text/plain', node.path);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => {
              if (hasChildren) toggleExpand(nodeKey);
            }}
            onDoubleClick={() => {
              if (isLoadable) onLoadDataset(node);
            }}
            title={isLoadable ? `${node.path}\n${t.catalogDragHint}` : node.path}
          >
            {hasChildren ? (
              <span className="catalog-chevron">
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </span>
            ) : (
              <span className="catalog-grip">
                <GripVertical size={11} />
              </span>
            )}
            {renderIcon(node)}
            <span className="catalog-name">{node.name}</span>
            {node.size > 0 && <span className="catalog-size">{formatSize(node.size)}</span>}
            {isLoadable && (
              <div className="catalog-actions">
                <button
                  className="icon-btn"
                  style={{ width: 20, height: 20 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onLoadDataset(node);
                  }}
                  title={t.catalogAddLayer}
                >
                  <Plus size={12} color="var(--accent)" />
                </button>
                <button
                  className="icon-btn"
                  style={{ width: 20, height: 20 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCiteDataset(node);
                  }}
                  title={t.catalogCiteAgent}
                >
                  <AtSign size={11} />
                </button>
              </div>
            )}
          </div>
          {hasChildren && isOpen && <div>{renderNodes(node.children!, depth + 1)}</div>}
        </div>
      );
    });

  return (
    <div className="catalog-pane">
      {/* Workspace Folder Header */}
      <div className="catalog-top">
        <div className="catalog-folder-bar">
          <div className="catalog-folder-label" title={catalog?.root || ''}>
            <FolderOpen size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
            <span>{catalog?.name || 'scripts'}</span>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="btn compact-btn" onClick={onOpenFolder}>
              <FolderOpen size={11} />
              <span>{t.catalogOpenFolder}</span>
            </button>
            <button
              className="icon-btn"
              onClick={onRefresh}
              disabled={loading}
              title={t.catalogRefresh}
            >
              <RefreshCw size={12} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        <div className="sidebar-search">
          <Search size={12} color="var(--text-muted)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.catalogSearchPlaceholder}
          />
        </div>
      </div>

      {/* Recursive Spatial Data Tree */}
      <div className="catalog-tree">
        {visibleTree.length === 0 ? (
          <div className="empty-state" style={{ padding: 18 }}>
            {t.catalogEmpty}
          </div>
        ) : (
          renderNodes(visibleTree)
        )}
      </div>

      {/* Footer Count */}
      <div className="sidebar-footer">{t.catalogCount(catalog?.totalDatasets || 0)}</div>
    </div>
  );
};
