import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type { I18nStrings } from '../i18n';

export interface MenuBarActions {
  onNewScript: () => void;
  onNewNotebook: () => void;
  onNewRScript: () => void;
  onCreateCoderFile: (relPath: string, template?: string) => void;
  onOpenExternalIde: (editor: 'trae' | 'qoder') => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenRecentScript: (name: string) => void;
  onImportLayer: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onSaveAll: () => void;
  onToggleAutoSave: () => void;
  onRevertFile: () => void;
  onCloseEditor: () => void;
  onFindInFiles: () => void;
  onOpenPalette: () => void;
  onLayoutSplit: () => void;
  onLayoutCode: () => void;
  onLayoutMap: () => void;
  onToggleLeft: () => void;
  onToggleEditor: () => void;
  onToggleEditorFloat: () => void;
  onToggleBottom: () => void;
  onToggleBottomFloat: () => void;
  onResetWindowLayout: () => void;
  onToggleRight: () => void;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onRunScript: () => void;
  onResetKernel: () => void;
  onOpenTerminal: () => void;
  onOpenSettings: () => void;
  onOpenInterpreterPicker: () => void;
  onOpenMarketplace: () => void;
  onReplaySplash?: () => void;
}

interface MenuBarProps {
  t: I18nStrings;
  autoSave: boolean;
  recentFiles: string[];
  actions: MenuBarActions;
}

interface MenuItemSpec {
  label?: string;
  shortcut?: string;
  checked?: boolean;
  divider?: boolean;
  submenu?: MenuItemSpec[];
  run?: () => void;
}

export const MenuBar: React.FC<MenuBarProps> = ({ t, autoSave, recentFiles, actions }) => {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [openSubIdx, setOpenSubIdx] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openKey) {
      setOpenSubIdx(null);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenKey(null);
        setOpenSubIdx(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openKey]);

  const menus: Array<{ key: string; title: string; items: MenuItemSpec[] }> = [
    {
      key: 'file',
      title: t.menuFile,
      items: [
        { label: t.menuNewTextFile, shortcut: 'Ctrl+N', run: actions.onNewScript },
        {
          label: '新建代码文件',
          submenu: [
            { label: 'Python 脚本', shortcut: '.py', run: actions.onNewScript },
            { label: 'Jupyter 笔记本', shortcut: '.ipynb', run: actions.onNewNotebook },
            { label: 'R 空间脚本', shortcut: '.R', run: actions.onNewRScript },
            { divider: true },
            { label: 'TypeScript', shortcut: '.ts', run: () => actions.onCreateCoderFile('.ts') },
            { label: 'JavaScript', shortcut: '.js', run: () => actions.onCreateCoderFile('.js') },
            { label: 'HTML 页面', shortcut: '.html', run: () => actions.onCreateCoderFile('.html') },
            { label: 'CSS 样式', shortcut: '.css', run: () => actions.onCreateCoderFile('.css') },
            { divider: true },
            { label: 'C++ 源码', shortcut: '.cpp', run: () => actions.onCreateCoderFile('.cpp') },
            { label: 'Java 类文件', shortcut: '.java', run: () => actions.onCreateCoderFile('.java') },
            { label: 'Go 源码', shortcut: '.go', run: () => actions.onCreateCoderFile('.go') },
            { label: 'Rust 源码', shortcut: '.rs', run: () => actions.onCreateCoderFile('.rs') },
            { divider: true },
            { label: 'Shell 脚本', shortcut: '.sh', run: () => actions.onCreateCoderFile('.sh') },
            { label: 'SQL 查询', shortcut: '.sql', run: () => actions.onCreateCoderFile('.sql') },
            { label: 'JSON 配置', shortcut: '.json', run: () => actions.onCreateCoderFile('.json') },
            { label: 'YAML 配置', shortcut: '.yaml', run: () => actions.onCreateCoderFile('.yaml') },
            { label: 'Markdown 文档', shortcut: '.md', run: () => actions.onCreateCoderFile('.md') },
          ],
        },
        {
          label: '新建 AI 编码规则',
          submenu: [
            { label: 'Trae 项目规则', shortcut: '.trae/rules', run: () => actions.onCreateCoderFile('.trae/rules/project_rules.md', 'trae_rule') },
            { label: 'Trae 技能文件', shortcut: '.trae/skills', run: () => actions.onCreateCoderFile(`.trae/skills/gis_skill_${Date.now() % 100}/SKILL.md`, 'trae_skill') },
            { divider: true },
            { label: 'Qoder 项目规则', shortcut: '.qoder/rules', run: () => actions.onCreateCoderFile('.qoder/rules/gis_rules.md', 'qoder_rule') },
            { label: 'Qoder Quest 规范', shortcut: '.qoder/quests', run: () => actions.onCreateCoderFile(`.qoder/quests/quest_${Date.now() % 100}.md`, 'qoder_quest') },
            { label: 'Qoder 技能文件', shortcut: '.qoder/skills', run: () => actions.onCreateCoderFile(`.qoder/skills/qoder_gis_${Date.now() % 100}/SKILL.md`, 'qoder_skill') },
            { divider: true },
            { label: 'Codex 智能体指令', shortcut: 'AGENTS.md', run: () => actions.onCreateCoderFile('AGENTS.md', 'agents_md') },
            { label: 'Claude 项目说明', shortcut: 'CLAUDE.md', run: () => actions.onCreateCoderFile('CLAUDE.md', 'claude_md') },
          ],
        },
        { divider: true },
        { label: t.menuOpenFile, shortcut: 'Ctrl+O', run: actions.onOpenFile },
        { label: t.menuOpenFolder, shortcut: 'Ctrl+K Ctrl+O', run: actions.onOpenFolder },
        { label: t.menuImportLayer, run: actions.onImportLayer },
        {
          label: t.menuOpenRecent,
          submenu:
            recentFiles.length > 0
              ? recentFiles.slice(0, 8).map((f) => ({
                  label: f,
                  run: () => actions.onOpenRecentScript(f),
                }))
              : [{ label: t.scriptsEmpty }],
        },
        {
          label: '在外部 IDE 打开',
          submenu: [
            { label: 'Trae IDE', shortcut: 'Trae', run: () => actions.onOpenExternalIde('trae') },
            { label: 'Qoder IDE', shortcut: 'Qoder', run: () => actions.onOpenExternalIde('qoder') },
          ],
        },
        { divider: true },
        { label: t.menuSave, shortcut: 'Ctrl+S', run: actions.onSave },
        { label: t.menuSaveAs, shortcut: 'Ctrl+Shift+S', run: actions.onSaveAs },
        { label: t.menuSaveAll, shortcut: 'Ctrl+K S', run: actions.onSaveAll },
        { divider: true },
        { label: t.menuAutoSave, checked: autoSave, run: actions.onToggleAutoSave },
        {
          label: t.menuPreferences,
          submenu: [
            { label: t.menuOpenSettings, run: actions.onOpenSettings },
            { label: t.menuSelectInterpreter, run: actions.onOpenInterpreterPicker },
            { label: t.menuOpenMarketplace, run: actions.onOpenMarketplace },
            { divider: true },
            { label: t.menuToggleTheme, run: actions.onToggleTheme },
            { label: t.menuToggleLang, run: actions.onToggleLang },
          ],
        },
        { divider: true },
        { label: t.menuRevertFile, run: actions.onRevertFile },
        { label: t.menuCloseEditor, shortcut: 'Ctrl+F4', run: actions.onCloseEditor },
      ],
    },
    {
      key: 'edit',
      title: t.menuEdit,
      items: [
        { label: t.menuFindInFiles, shortcut: 'Ctrl+Shift+F', run: actions.onFindInFiles },
        { label: t.menuCmdPalette, shortcut: 'Ctrl+K', run: actions.onOpenPalette },
      ],
    },
    {
      key: 'view',
      title: t.menuView,
      items: [
        { label: t.menuViewSplit, run: actions.onLayoutSplit },
        { label: t.menuViewCode, run: actions.onLayoutCode },
        { label: t.menuViewMap, run: actions.onLayoutMap },
        { divider: true },
        { label: t.menuToggleLeft, shortcut: 'Ctrl+B', run: actions.onToggleLeft },
        { label: t.menuToggleEditor, run: actions.onToggleEditor },
        { label: t.menuToggleBottom, shortcut: 'Ctrl+J', run: actions.onToggleBottom },
        { label: t.menuToggleRight, run: actions.onToggleRight },
        { divider: true },
        { label: t.menuFloatEditor, run: actions.onToggleEditorFloat },
        { label: t.menuFloatBottom, run: actions.onToggleBottomFloat },
        { label: t.menuResetLayout, run: actions.onResetWindowLayout },
        { divider: true },
        { label: t.menuOpenMarketplace, run: actions.onOpenMarketplace },
        { label: t.menuToggleTheme, run: actions.onToggleTheme },
        { label: t.menuToggleLang, run: actions.onToggleLang },
      ],
    },
    {
      key: 'run',
      title: t.menuRun,
      items: [
        { label: t.menuRunActive, shortcut: 'Ctrl+Enter', run: actions.onRunScript },
        { label: t.menuSelectInterpreter, run: actions.onOpenInterpreterPicker },
        { label: t.menuResetKernel, run: actions.onResetKernel },
      ],
    },
    {
      key: 'terminal',
      title: t.menuTerminal,
      items: [{ label: t.menuOpenTerminal, shortcut: 'Ctrl+J', run: actions.onOpenTerminal }],
    },
    {
      key: 'help',
      title: t.menuHelp,
      items: [
        { label: t.menuOpenSettings, run: actions.onOpenSettings },
        ...(actions.onReplaySplash
          ? [{ label: t.menuHelp.includes('帮助') ? '重播 3D 启动动画' : 'Replay 3D Startup Intro', run: actions.onReplaySplash }]
          : []),
        { divider: true },
        { label: t.menuAbout, run: () => window.alert(t.menuAboutText) },
      ],
    },
  ];

  return (
    <div ref={barRef} className="vscode-menubar">
      {menus.map((m) => (
        <div key={m.key} className="vscode-menu-group">
          <button
            className={`vscode-menu-trigger ${openKey === m.key ? 'open' : ''}`}
            onClick={() => {
              setOpenKey((prev) => (prev === m.key ? null : m.key));
              setOpenSubIdx(null);
            }}
            onMouseEnter={() => {
              if (openKey) {
                setOpenKey(m.key);
                setOpenSubIdx(null);
              }
            }}
          >
            {m.title}
          </button>

          {openKey === m.key && (
            <div className="vscode-menu-dropdown">
              {m.items.map((item, i) =>
                item.divider ? (
                  <div key={i} className="popover-divider" />
                ) : item.submenu ? (
                  <div
                    key={i}
                    className="vscode-menu-subwrap"
                    onMouseEnter={() => setOpenSubIdx(i)}
                  >
                    <button className="vscode-menu-item">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="menu-check-slot" />
                        <span>{item.label}</span>
                      </span>
                      <ChevronRight size={12} color="var(--text-muted)" />
                    </button>
                    {openSubIdx === i && (
                      <div className="vscode-menu-submenu">
                        {item.submenu.map((sub, si) =>
                          sub.divider ? (
                            <div key={si} className="popover-divider" />
                          ) : (
                            <button
                              key={si}
                              className="vscode-menu-item"
                              onClick={() => {
                                setOpenKey(null);
                                setOpenSubIdx(null);
                                sub.run?.();
                              }}
                            >
                              <span>{sub.label}</span>
                              {sub.shortcut && <span className="vscode-menu-shortcut">{sub.shortcut}</span>}
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    key={i}
                    className="vscode-menu-item"
                    onMouseEnter={() => setOpenSubIdx(null)}
                    onClick={() => {
                      setOpenKey(null);
                      setOpenSubIdx(null);
                      item.run?.();
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="menu-check-slot">
                        {item.checked ? <Check size={11} color="var(--accent)" /> : null}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.shortcut && <span className="vscode-menu-shortcut">{item.shortcut}</span>}
                  </button>
                )
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
