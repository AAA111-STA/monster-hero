import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Terminal as TermIcon, Trash2 } from 'lucide-react';
import { AGENT_BRIDGE_URL, subscribeBridge, kernelCommand } from '../api';
import type { I18nStrings } from '../i18n';

interface TerminalPanelProps {
  t: I18nStrings;
  kernelReady: boolean;
}

interface ShellInfo {
  id: string;
  name?: string;
  path?: string;
  available?: boolean;
}

interface TermEntry {
  id: string;
  command: string;
  cwd: string;
  output: string;
  exitCode?: number | null;
  running: boolean;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({ t }) => {
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [selectedShell, setSelectedShell] = useState<string>('powershell');
  const [cwd, setCwd] = useState<string>('gis_studio');
  const [cmd, setCmd] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState<number>(-1);
  const [entries, setEntries] = useState<TermEntry[]>([]);
  const [running, setRunning] = useState(false);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeEntryIdRef = useRef<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [shRes, stRes] = await Promise.all([
          kernelCommand<{ shells?: ShellInfo[]; selected?: { shell?: string } }>('list_shells'),
          kernelCommand<{ cwd?: string }>('session_state'),
        ]);
        const list = (shRes.result?.shells || []).filter((s) => s.available !== false);
        setShells(list);
        if (shRes.result?.selected?.shell) setSelectedShell(shRes.result.selected.shell);
        else if (list[0]?.id) setSelectedShell(list[0].id);
        if (stRes.result?.cwd) setCwd(stRes.result.cwd);
      } catch {
        // fallback defaults remain
      }
    })();
  }, []);

  useEffect(() => {
    const es = subscribeBridge();
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type !== 'event') return;
        const targetId = msg.terminalId || activeEntryIdRef.current;
        if (msg.event === 'terminal_output') {
          setEntries((prev) => {
            const idx = prev.findIndex((e) => (targetId && e.id === targetId) || e.running);
            if (idx < 0) return prev;
            return prev.map((e, i) => (i === idx ? { ...e, output: String(msg.text || '') } : e));
          });
        } else if (msg.event === 'terminal_end') {
          setRunning(false);
          activeEntryIdRef.current = null;
          setEntries((prev) => {
            const idx = prev.findIndex((e) => (targetId && e.id === targetId) || e.running);
            if (idx < 0) return prev;
            return prev.map((e, i) =>
              i === idx
                ? {
                    ...e,
                    output: msg.text != null ? String(msg.text) : e.output,
                    exitCode: msg.exitCode ?? (msg.error ? 1 : 0),
                    running: false,
                  }
                : e
            );
          });
          setTimeout(() => inputRef.current?.focus(), 30);
        }
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, []);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [entries, running]);

  const runCmd = async (override?: string) => {
    const text = (override ?? cmd).trim();
    if (!text) return;

    if (text.toLowerCase() === 'clear' || text.toLowerCase() === 'cls') {
      setEntries([]);
      setCmd('');
      return;
    }

    if (running) return;
    setHistory((prev) => [text, ...prev.filter((h) => h !== text)].slice(0, 50));
    setHistIdx(-1);
    if (!override) setCmd('');
    setRunning(true);

    const tempId = `term_${Date.now()}`;
    activeEntryIdRef.current = tempId;
    setEntries((prev) => [...prev, { id: tempId, command: text, cwd, output: '', running: true }]);

    try {
      const shellPayload = selectedShell ? { shell: selectedShell } : undefined;
      const res = await kernelCommand<{ terminalId?: string; cwd?: string }>(
        'start_terminal',
        { command: text, terminal: shellPayload },
        60000
      );
      const realId = res.result?.terminalId || tempId;
      if (activeEntryIdRef.current === tempId) {
        activeEntryIdRef.current = realId;
      }
      if (res.result?.cwd) setCwd(res.result.cwd);
      if (realId !== tempId) {
        setEntries((prev) => prev.map((e) => (e.id === tempId ? { ...e, id: realId } : e)));
      }
    } catch (err) {
      setRunning(false);
      activeEntryIdRef.current = null;
      setEntries((prev) =>
        prev.map((e) =>
          e.id === tempId ? { ...e, output: String(err), exitCode: 1, running: false } : e
        )
      );
    }
  };

  const abortCmd = async () => {
    try {
      await kernelCommand('abort_terminal');
    } finally {
      setRunning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void runCmd();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = Math.min(history.length - 1, histIdx + 1);
      setHistIdx(next);
      setCmd(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setCmd('');
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setCmd(history[next]);
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && running) {
      e.preventDefault();
      void abortCmd();
    }
  };

  const isPowerShell = selectedShell === 'powershell';
  const isCmd = selectedShell === 'cmd';
  const promptPrefix = isPowerShell ? `PS ${cwd}>` : isCmd ? `${cwd}>` : `${cwd}$`;
  const promptFor = (dir: string) =>
    isPowerShell ? `PS ${dir}>` : isCmd ? `${dir}>` : `${dir}$`;
  const lsCommand = isPowerShell ? 'Get-ChildItem scripts' : isCmd ? 'dir scripts' : 'ls scripts';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="attr-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <TermIcon size={12} color="var(--accent)" />
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.termShellLabel}</span>
          <select
            className="mini-select"
            value={selectedShell}
            onChange={(e) => setSelectedShell(e.target.value)}
          >
            {shells.length === 0 ? (
              <>
                <option value="powershell">PowerShell</option>
                <option value="cmd">CMD</option>
              </>
            ) : (
              shells.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name || s.id}
                </option>
              ))
            )}
          </select>
          <button className="mini-chip" onClick={() => void runCmd('python --version')}>
            python --version
          </button>
          <button className="mini-chip" onClick={() => void runCmd(lsCommand)}>
            ls scripts
          </button>
          <button className="mini-chip" onClick={() => void runCmd('git status -s')}>
            git status
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {running && (
            <button className="btn btn-danger compact-btn" onClick={() => void abortCmd()}>
              <Square size={10} />
              <span>{t.termStop}</span>
            </button>
          )}
          <button className="icon-btn" onClick={() => setEntries([])} title={t.termClear}>
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Click-anywhere Interactive VS Code Terminal Surface */}
      <div
        ref={bodyRef}
        className="terminal-surface"
        onClick={() => inputRef.current?.focus()}
      >
        {entries.length === 0 && (
          <div className="terminal-welcome">
            输入命令后按 Enter 运行，Ctrl+C 停止当前命令，输入 cd 可切换目录。
          </div>
        )}
        {entries.map((entry) => (
          <div key={entry.id} className="terminal-block">
            <div className="terminal-cmd-line">
              <span className="terminal-prompt">
                {promptFor(entry.cwd)}
              </span>
              <span className="terminal-cmd-text">{entry.command}</span>
              {entry.exitCode !== undefined && entry.exitCode !== 0 && (
                <span className="terminal-exit-err">[exit {entry.exitCode}]</span>
              )}
            </div>
            {entry.output && <pre className="terminal-out-pre">{entry.output}</pre>}
          </div>
        ))}

        {/* Live Inline Interactive Prompt */}
        <div className="terminal-inline-prompt">
          <span className="terminal-prompt">{promptPrefix}</span>
          <input
            ref={inputRef}
            className="terminal-inline-input"
            value={cmd}
            readOnly={running}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={running ? '命令运行中，按 Ctrl+C 停止…' : t.termPlaceholder}
            spellCheck={false}
            autoComplete="off"
          />
          {!running && cmd.trim() && (
            <button
              className="btn btn-primary compact-btn"
              onClick={() => void runCmd()}
            >
              <Play size={10} />
              <span>{t.termRun}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
