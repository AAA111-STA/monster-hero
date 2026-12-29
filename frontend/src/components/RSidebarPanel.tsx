import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FileCode2,
  Package,
  Play,
  Plus,
} from 'lucide-react';
import type { I18nStrings } from '../i18n';
import type { LocalEnvironments, ScriptEntry, WorkspaceVariable } from '../types';

interface RSidebarPanelProps {
  t: I18nStrings;
  environments: LocalEnvironments | null;
  rWorkspace: WorkspaceVariable[];
  rPlotHistory: string[];
  rPlotIdx: number;
  scripts: ScriptEntry[];
  onSetPlotIdx: (idx: number) => void;
  onOpenScript: (name: string) => void;
  onCreateRScript: () => void;
  onInsertCode: (snippet: string) => void;
  onOpenInterpreterPicker: () => void;
}

export const RSidebarPanel: React.FC<RSidebarPanelProps> = ({
  t,
  environments,
  rWorkspace,
  rPlotHistory,
  rPlotIdx,
  scripts,
  onSetPlotIdx,
  onOpenScript,
  onCreateRScript,
  onInsertCode,
  onOpenInterpreterPicker,
}) => {
  const [openEnv, setOpenEnv] = useState(true);
  const [openPkgs, setOpenPkgs] = useState(true);
  const [openPlots, setOpenPlots] = useState(true);
  const [openScripts, setOpenScripts] = useState(true);

  const activeR =
    environments?.rEnvironments.find(
      (r) => r.path.toLowerCase() === (environments.activeRPath || '').toLowerCase()
    ) || environments?.rEnvironments[0];
  const rScripts = scripts.filter((s) => s.name.toLowerCase().endsWith('.r'));

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="r-activity-glyph small">R</span>
          <span>{t.rSidebarTitle}</span>
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button className="icon-btn" onClick={onCreateRScript} title={t.nbNewRScript}>
            <Plus size={14} />
          </button>
          <button className="icon-btn" onClick={onOpenInterpreterPicker} title={t.interpSelectTooltip}>
            <Cpu size={13} />
          </button>
        </div>
      </div>

      <div className="sidebar-content" style={{ padding: 0 }}>
        {/* Active R Version Banner */}
        <div className="r-env-banner" onClick={onOpenInterpreterPicker} title={t.interpSelectTooltip}>
          <span className={`status-dot ${activeR ? 'ok' : 'warn'}`} />
          <span className="r-env-name">{activeR ? activeR.displayName : t.interpEmptyR}</span>
        </div>

        {/* Section 1: Global Environment (Workspace) */}
        <div className="vscode-tree-sec">
          <button className="vscode-tree-head" onClick={() => setOpenEnv((v) => !v)}>
            {openEnv ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{t.rSecWorkspace}</span>
            <span className="tree-count">{rWorkspace.length}</span>
          </button>
          {openEnv && (
            <div className="vscode-tree-body">
              {rWorkspace.length === 0 ? (
                <div className="tree-empty">{t.rWorkspaceEmpty}</div>
              ) : (
                rWorkspace.map((v) => (
                  <div key={v.name} className="r-var-row" title={v.preview}>
                    <span className="r-var-name">{v.name}</span>
                    <span className="r-var-meta">
                      {v.type} [{v.size}]
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Section 2: Installed Spatial R Packages */}
        <div className="vscode-tree-sec">
          <button className="vscode-tree-head" onClick={() => setOpenPkgs((v) => !v)}>
            {openPkgs ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{t.rSecPackages}</span>
            <span className="tree-count">{activeR?.packages.length || 0}</span>
          </button>
          {openPkgs && (
            <div className="vscode-tree-body">
              {(activeR?.packages || []).length === 0 ? (
                <div className="tree-empty">{t.interpEmptyR}</div>
              ) : (
                <div className="r-pkg-list">
                  {(activeR?.packages || []).map((pkg) => (
                    <button
                      key={pkg}
                      className="r-pkg-chip"
                      title={t.rInsertLibrary}
                      onClick={() => onInsertCode(`library(${pkg})\n`)}
                    >
                      <Package size={10} />
                      <span>{pkg}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 3: R Plot Viewer */}
        <div className="vscode-tree-sec">
          <button className="vscode-tree-head" onClick={() => setOpenPlots((v) => !v)}>
            {openPlots ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{t.rSecPlots}</span>
            <span className="tree-count">{rPlotHistory.length}</span>
          </button>
          {openPlots && (
            <div className="vscode-tree-body">
              {rPlotHistory.length === 0 ? (
                <div className="tree-empty">{t.rPlotsEmpty}</div>
              ) : (
                <div className="r-plot-viewer">
                  <div className="r-plot-toolbar">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                      <button
                        className="icon-btn"
                        disabled={rPlotIdx <= 0}
                        onClick={() => onSetPlotIdx(Math.max(0, rPlotIdx - 1))}
                      >
                        <ChevronLeft size={12} />
                      </button>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                        {rPlotIdx + 1}/{rPlotHistory.length}
                      </span>
                      <button
                        className="icon-btn"
                        disabled={rPlotIdx >= rPlotHistory.length - 1}
                        onClick={() => onSetPlotIdx(Math.min(rPlotHistory.length - 1, rPlotIdx + 1))}
                      >
                        <ChevronRight size={12} />
                      </button>
                    </div>
                    <a
                      href={rPlotHistory[rPlotIdx]}
                      download={`r-plot-${rPlotIdx + 1}.png`}
                      className="vscode-nb-btn"
                      style={{ textDecoration: 'none' }}
                    >
                      <Download size={10} />
                      <span>PNG</span>
                    </a>
                  </div>
                  <img src={rPlotHistory[rPlotIdx]} alt="R Plot" className="r-plot-img" />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 4: Workspace R Scripts */}
        <div className="vscode-tree-sec">
          <button className="vscode-tree-head" onClick={() => setOpenScripts((v) => !v)}>
            {openScripts ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{t.rSecScripts}</span>
            <span className="tree-count">{rScripts.length}</span>
          </button>
          {openScripts && (
            <div className="vscode-tree-body">
              {rScripts.map((s) => (
                <button key={s.name} className="r-script-row" onClick={() => onOpenScript(s.name)}>
                  <FileCode2 size={12} color="#60A5FA" />
                  <span>{s.name}</span>
                  <Play size={10} color="var(--text-muted)" style={{ marginLeft: 'auto' }} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
