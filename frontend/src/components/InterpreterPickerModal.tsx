import React, { useMemo, useState } from 'react';
import { Check, Cpu, RefreshCw, Search, Terminal, X } from 'lucide-react';
import type { I18nStrings } from '../i18n';
import type { LocalEnvironments } from '../types';

interface InterpreterPickerModalProps {
  t: I18nStrings;
  environments: LocalEnvironments | null;
  loading: boolean;
  onRefresh: () => void;
  onSelectPython: (pythonPath: string) => void;
  onSelectR: (rPath: string) => void;
  onClose: () => void;
}

export const InterpreterPickerModal: React.FC<InterpreterPickerModalProps> = ({
  t,
  environments,
  loading,
  onRefresh,
  onSelectPython,
  onSelectR,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const filteredPy = useMemo(() => {
    const list = environments?.pythonEnvironments || [];
    if (!q) return list;
    return list.filter(
      (e) =>
        e.displayName.toLowerCase().includes(q) ||
        e.path.toLowerCase().includes(q) ||
        e.kind.toLowerCase().includes(q) ||
        e.envName.toLowerCase().includes(q)
    );
  }, [environments, q]);

  const filteredJup = useMemo(() => {
    const list = environments?.jupyterKernels || [];
    if (!q) return list;
    return list.filter(
      (k) =>
        k.displayName.toLowerCase().includes(q) ||
        k.name.toLowerCase().includes(q) ||
        k.pythonPath.toLowerCase().includes(q)
    );
  }, [environments, q]);

  const filteredR = useMemo(() => {
    const list = environments?.rEnvironments || [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        r.packages.join(',').toLowerCase().includes(q)
    );
  }, [environments, q]);

  const activePy = (environments?.activePythonPath || '').toLowerCase();
  const activeR = (environments?.activeRPath || '').toLowerCase();

  const kindLabel = (k: string) => {
    if (k === 'anaconda') return t.interpKindAnaconda;
    if (k === 'conda') return t.interpKindConda;
    if (k === 'arcgis') return t.interpKindArcgis;
    if (k === 'venv') return t.interpKindVenv;
    return t.interpKindSystem;
  };

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div className="palette-card interp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="interp-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Cpu size={14} color="var(--accent)" />
            <span style={{ fontWeight: 600, fontSize: 12.5 }}>{t.interpTitle}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              className="btn compact-btn"
              onClick={onRefresh}
              disabled={loading}
              title={t.interpRefresh}
            >
              <RefreshCw size={11} className={loading ? 'spin' : ''} />
              <span>{loading ? t.interpScanning : t.interpRefresh}</span>
            </button>
            <button className="icon-btn" onClick={onClose} title={t.closeBtn}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="palette-input-row">
          <Search size={13} color="var(--text-muted)" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.interpSearchPlaceholder}
          />
        </div>

        <div className="interp-body">
          {/* 1. Python / Anaconda / Conda / ArcGIS Interpreters */}
          <div className="interp-section-label">
            {t.interpSectionPython} ({filteredPy.length})
          </div>
          {filteredPy.map((env) => {
            const isActive = env.path.toLowerCase() === activePy;
            return (
              <button
                key={env.id}
                className={`interp-row ${isActive ? 'active' : ''}`}
                onClick={() => {
                  onSelectPython(env.path);
                  onClose();
                }}
              >
                <div className="interp-row-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <Terminal size={12} color={isActive ? 'var(--accent)' : 'var(--text-muted)'} />
                    <span className="interp-name">{env.displayName}</span>
                    <span className={`interp-badge kind-${env.kind}`}>{kindLabel(env.kind)}</span>
                    {env.isEngineDefault && <span className="interp-badge kind-default">{t.interpEngineDefault}</span>}
                    {env.hasGeopandas && <span className="interp-badge kind-pkg">GeoPandas</span>}
                    {env.hasJupyter && <span className="interp-badge kind-jup">Jupyter</span>}
                  </div>
                  {isActive && (
                    <span className="interp-active-tag">
                      <Check size={12} /> {t.interpCurrent}
                    </span>
                  )}
                </div>
                <div className="interp-path">{env.path}</div>
              </button>
            );
          })}

          {/* 2. Jupyter Kernelspecs */}
          {filteredJup.length > 0 && (
            <>
              <div className="interp-section-label">
                {t.interpSectionJupyter} ({filteredJup.length})
              </div>
              {filteredJup.map((ks) => {
                const isActive = Boolean(ks.pythonPath && ks.pythonPath.toLowerCase() === activePy);
                return (
                  <button
                    key={ks.name}
                    className={`interp-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      if (ks.pythonPath) onSelectPython(ks.pythonPath);
                      onClose();
                    }}
                  >
                    <div className="interp-row-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span className="interp-badge kind-jup">{t.interpKindKernel}</span>
                        <span className="interp-name">{ks.displayName}</span>
                        <span className="interp-badge">{ks.name}</span>
                      </div>
                      {isActive && (
                        <span className="interp-active-tag">
                          <Check size={12} /> {t.interpCurrent}
                        </span>
                      )}
                    </div>
                    <div className="interp-path">{ks.pythonPath || ks.resourceDir}</div>
                  </button>
                );
              })}
            </>
          )}

          {/* 3. R Language Interpreters */}
          <div className="interp-section-label">
            {t.interpSectionR} ({filteredR.length})
          </div>
          {filteredR.length === 0 ? (
            <div className="empty-state" style={{ padding: '10px 12px' }}>
              {t.interpEmptyR}
            </div>
          ) : (
            filteredR.map((renv) => {
              const isActive = renv.path.toLowerCase() === activeR;
              return (
                <button
                  key={renv.id}
                  className={`interp-row ${isActive ? 'active' : ''}`}
                  onClick={() => {
                    onSelectR(renv.path);
                    onClose();
                  }}
                >
                  <div className="interp-row-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
                      <span className="interp-badge kind-r">R</span>
                      <span className="interp-name">{renv.displayName}</span>
                      {renv.packages.slice(0, 6).map((pkg) => (
                        <span key={pkg} className="interp-badge kind-pkg">
                          {pkg}
                        </span>
                      ))}
                    </div>
                    {isActive && (
                      <span className="interp-active-tag">
                        <Check size={12} /> {t.interpCurrent}
                      </span>
                    )}
                  </div>
                  <div className="interp-path">{renv.path}</div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
