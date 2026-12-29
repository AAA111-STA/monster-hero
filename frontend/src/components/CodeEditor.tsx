import React, { useRef } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import type { UiTheme } from '../i18n';

// Use bundled local monaco-editor so the IDE works 100% offline.
loader.config({ monaco });

interface CodeEditorProps {
  value: string;
  language?: string;
  theme: UiTheme;
  codeCompletionEnabled?: boolean;
  onChange: (next: string) => void;
  onRun: () => void;
  onRunSelection?: (selectedText: string) => void;
  onSave: () => void;
  onCursorChange?: (line: number, column: number) => void;
  onSelectionTextChange?: (selectedText: string) => void;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  value,
  language = 'python',
  theme,
  codeCompletionEnabled = true,
  onChange,
  onRun,
  onRunSelection,
  onSave,
  onCursorChange,
  onSelectionTextChange,
}) => {
  // Always keep latest callbacks in refs so Monaco Ctrl+Enter / Ctrl+S never capture stale tab closures
  const onRunRef = useRef(onRun);
  const onRunSelRef = useRef(onRunSelection);
  const onSaveRef = useRef(onSave);
  const onCursorRef = useRef(onCursorChange);
  const onSelTextRef = useRef(onSelectionTextChange);
  onRunRef.current = onRun;
  onRunSelRef.current = onRunSelection;
  onSaveRef.current = onSave;
  onCursorRef.current = onCursorChange;
  onSelTextRef.current = onSelectionTextChange;

  return (
    <Editor
      height="100%"
      language={language}
      defaultLanguage="python"
      value={value}
      onChange={(v) => onChange(v ?? '')}
      beforeMount={(m) => {
        m.editor.defineTheme('gis-studio-dark', {
          base: 'vs-dark',
          inherit: true,
          rules: [
            { token: 'comment', foreground: '6C7686', fontStyle: 'italic' },
            { token: 'keyword', foreground: '60A5FA' },
            { token: 'string', foreground: '34D399' },
            { token: 'number', foreground: 'FBBF24' },
            { token: 'identifier', foreground: 'E6EBF2' },
          ],
          colors: {
            'editor.background': '#1E2228',
            'editor.foreground': '#E6EBF2',
            'editor.lineHighlightBackground': '#252B34',
            'editorLineNumber.foreground': '#525B6B',
            'editorLineNumber.activeForeground': '#9AA4B2',
            'editor.selectionBackground': '#2F466B',
            'editorCursor.foreground': '#3B82F6',
            'editorGutter.background': '#1E2228',
          },
        });

        m.editor.defineTheme('gis-studio-light', {
          base: 'vs',
          inherit: true,
          rules: [
            { token: 'comment', foreground: '64748B', fontStyle: 'italic' },
            { token: 'keyword', foreground: '2563EB' },
            { token: 'string', foreground: '047857' },
            { token: 'number', foreground: 'B45309' },
            { token: 'identifier', foreground: '0F172A' },
          ],
          colors: {
            'editor.background': '#FFFFFF',
            'editor.foreground': '#0F172A',
            'editor.lineHighlightBackground': '#F1F5F9',
            'editorLineNumber.foreground': '#94A3B8',
            'editorLineNumber.activeForeground': '#334155',
            'editor.selectionBackground': '#DBEAFE',
            'editorCursor.foreground': '#2563EB',
            'editorGutter.background': '#FFFFFF',
          },
        });
      }}
      theme={theme === 'light' ? 'gis-studio-light' : 'gis-studio-dark'}
      onMount={(editor, m) => {
        editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
          const model = editor.getModel();
          const sel = editor.getSelection();
          if (onRunSelRef.current && model && sel) {
            const txt = sel.isEmpty() ? model.getLineContent(sel.startLineNumber) : model.getValueInRange(sel);
            if (txt.trim()) {
              onRunSelRef.current(txt);
              return;
            }
          }
          onRunRef.current();
        });
        editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => onSaveRef.current());
        editor.onDidChangeCursorPosition((ev) => {
          onCursorRef.current?.(ev.position.lineNumber, ev.position.column);
          const model = editor.getModel();
          const sel = editor.getSelection();
          if (onSelTextRef.current && model && sel) {
            const txt = sel.isEmpty() ? model.getLineContent(sel.startLineNumber) : model.getValueInRange(sel);
            onSelTextRef.current(txt);
          }
        });
      }}
      options={{
        fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Consolas', monospace",
        fontSize: 13,
        lineHeight: 20,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        padding: { top: 10, bottom: 10 },
        renderLineHighlight: 'line',
        tabSize: 4,
        smoothScrolling: true,
        cursorBlinking: 'smooth',
        bracketPairColorization: { enabled: true },
        quickSuggestions: codeCompletionEnabled ? { other: true, comments: false, strings: true } : false,
        suggestOnTriggerCharacters: codeCompletionEnabled,
        wordBasedSuggestions: codeCompletionEnabled ? 'currentDocument' : 'off',
        snippetSuggestions: codeCompletionEnabled ? 'top' : 'none',
        parameterHints: { enabled: codeCompletionEnabled },
        hover: { enabled: codeCompletionEnabled },
      }}
    />
  );
};
