import {OfficeReader} from './OfficeReader';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileType2,
  Minus,
  Move,
  RotateCw,
  Save,
  Square,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { readWord,writeWord,editSlide,readNotes,writeNotes,changeCell,parseXml,patchWorkbook } from '../officeFormats';
import JSZip from 'jszip';

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { marked } from 'marked';
import {
  fileRevision,
  readWorkspaceBinary,
  readWorkspaceText,
  saveWorkspaceBinary,saveBinaryCopy,
  saveWorkspaceText,
} from '../api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface OfficeWindowState {
  id: string;
  name: string;
  ext: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  minimized: boolean;
  editing?:boolean;
  draft?:{revision:string;value:unknown};
  position?:{page:number;scale:number;sheet:string;start:number};
  maximized: boolean;
}

const DocumentContext=React.createContext<{win:OfficeWindowState;update:(patch:Partial<OfficeWindowState>)=>void}|null>(null);

// Keep the original document immutable. A draft only applies to its source revision.
function useDocumentDraft<T>(name:string,dirty:boolean,value:T){
  const context=React.useContext(DocumentContext);
  const initial=useRef(context?.win.draft);
  const wasDirty=useRef(false);
  const latest=useRef(context);
  latest.current=context;
  useEffect(()=>{
    if(dirty)latest.current?.update({draft:{revision:fileRevision(name),value}});
    else if(wasDirty.current)latest.current?.update({draft:undefined});
    wasDirty.current=dirty;
  },[name,dirty,value]);
  return ():T|undefined=>{
    if(!initial.current)return;
    if(initial.current.revision!==fileRevision(name))throw new Error('源文件已更改，保留草稿并暂停合并。请先恢复对应的文件版本。');
    return initial.current.value as T;
  };
}

export const OFFICE_EXTENSIONS = ['.xlsx', '.xls', '.pdf', '.docx', '.pptx', '.md', '.html', '.htm'];

export function isOfficeEditableFile(name: string): boolean {
  const low = (name || '').toLowerCase();
  return OFFICE_EXTENSIONS.some((e) => low.endsWith(e));
}

interface Props {
  windows: OfficeWindowState[];
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onUpdate: (id: string, patch: Partial<OfficeWindowState>) => void;
  onSaved: (name: string) => void;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64 || '');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(bin);
}

function useDocumentCopy(name:string,onSaved:(path:string)=>void) {
  const copy=useRef('');
  return async (bytes:Uint8Array)=>{
    const data=bytesToBase64(bytes);
    if (!copy.current){
      const path=name.replace(/(\.[^./]+)$/,'_编辑副本_'+Date.now()+'$1');
      if(path===name)throw new Error('不能确定文件扩展名');
      await saveBinaryCopy(path,data);
      copy.current=path;
    }else{
      await saveWorkspaceBinary(copy.current,data);
    }
    onSaved(copy.current);
    return '已保存副本 '+copy.current;
  };
}
function fileKind(name: string): 'excel' | 'pdf' | 'word' | 'ppt' | 'markdown' | 'html' | 'other' {
  const low = name.toLowerCase();
  if (low.endsWith('.xlsx') || low.endsWith('.xls')) return 'excel';
  if (low.endsWith('.pdf')) return 'pdf';
  if (low.endsWith('.docx')) return 'word';
  if (low.endsWith('.pptx')) return 'ppt';
  if (low.endsWith('.md') || low.endsWith('.markdown')) return 'markdown';
  if (low.endsWith('.html') || low.endsWith('.htm')) return 'html';
  return 'other';
}

function kindIcon(kind: string): React.ReactNode {
  if (kind === 'excel') return <FileSpreadsheet size={13} color="#22C55E" />;
  if (kind === 'pdf') return <FileType2 size={13} color="#EF4444" />;
  if (kind === 'word') return <FileText size={13} color="#3B82F6" />;
  if (kind === 'ppt') return <FileType2 size={13} color="#F97316" />;
  if (kind === 'markdown') return <FileCode2 size={13} color="#A78BFA" />;
  if (kind === 'html') return <FileCode2 size={13} color="#F59E0B" />;
  return <FileText size={13} />;
}

export const OfficeFileWindows: React.FC<Props> = ({ windows, onFocus, onClose, onUpdate, onSaved }) => {
  const minimized = windows.filter((w) => w.minimized);
  return (
    <>
      {windows.map((w) => (
        <OfficeFileWindow key={w.id} win={w} onFocus={onFocus} onClose={onClose} onUpdate={onUpdate} onSaved={onSaved} />
      ))}
      {minimized.length > 0 && (
        <div
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 34,
            transform: 'translateX(-50%)',
            display: 'flex',
            gap: 6,
            padding: '5px 8px',
            borderRadius: 8,
            background: 'rgba(15,23,42,0.92)',
            border: '1px solid #334155',
            zIndex: 99999,
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
          }}
        >
          {minimized.map((w) => (
            <button
              key={w.id}
              className="btn-xs"
              onClick={() => {
                onUpdate(w.id, { minimized: false });
                onFocus(w.id);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px' }}
              title={`还原 ${w.name}`}
            >
              {kindIcon(fileKind(w.name))}
              <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
};

const OfficeFileWindow: React.FC<{
  win: OfficeWindowState;
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onUpdate: (id: string, patch: Partial<OfficeWindowState>) => void;
  onSaved: (name: string) => void;
}> = ({ win, onFocus, onClose, onUpdate, onSaved }) => {
  const kind = fileKind(win.name);
  const canRead=['word','excel','pdf','ppt'].includes(kind);
  const [reading,setReading]=useState(canRead&&!win.editing&&!win.draft);
  const [maximized, setMaximized] = useState(win.maximized);
  const [dirty, setDirty] = useState(false);
  useEffect(()=>{
    function notify(dirty:boolean){window.dispatchEvent(new CustomEvent('gis-office',{detail:{id:win.id,dirty}}));}
    notify(dirty);
    return ()=>notify(false);
  },[dirty,win.id]);
  useEffect(() => setMaximized(win.maximized), [win.maximized]);

  const dragRef = useRef<{ mode: 'move' | 'e' | 's' | 'se'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent, mode: 'move' | 'e' | 's' | 'se') => {
    if (e.button !== 0) return;
    if (maximized && mode === 'move') return;
    e.preventDefault();
    e.stopPropagation();
    onFocus(win.id);
    dragRef.current = { mode, sx: e.clientX, sy: e.clientY, ox: win.x, oy: win.y, ow: win.w, oh: win.h };
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.sx;
      const dy = ev.clientY - d.sy;
      if (d.mode === 'move') {
        onUpdate(win.id, {
          x: Math.max(0, Math.min(window.innerWidth - 140, d.ox + dx)),
          y: Math.max(30, Math.min(window.innerHeight - 50, d.oy + dy)),
        });
      } else {
        const patch: Partial<OfficeWindowState> = {};
        if (d.mode === 'e' || d.mode === 'se') patch.w = Math.max(420, Math.min(window.innerWidth - d.ox - 4, d.ow + dx));
        if (d.mode === 's' || d.mode === 'se') patch.h = Math.max(300, Math.min(window.innerHeight - d.oy - 4, d.oh + dy));
        onUpdate(win.id, patch);
      }
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const style: React.CSSProperties = maximized
    ? { position: 'fixed', left: 0, top: 0, width: '100vw', height: '100vh', zIndex: win.z }
    : { position: 'fixed', left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z };



  return (
    <div
      style={{
        ...style,
        background: 'var(--bg-primary, #111827)',
        border: '1px solid var(--border, #334155)',
        borderRadius: maximized ? 0 : 10,
        boxShadow: '0 18px 50px rgba(0,0,0,0.55)',
        display: win.minimized?'none':'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        color: 'var(--text-primary, #e5e7eb)',
      }}
      data-office-window={win.id}
      onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault();e.stopPropagation();e.currentTarget.querySelector<HTMLButtonElement>('[data-save-office]')?.click();
      }}}
      onMouseDown={() => onFocus(win.id)}
    >
      <div
        onPointerDown={(e) => onPointerDown(e, 'move')}
        onDoubleClick={() => {
          const next = !maximized;
          setMaximized(next);
          onUpdate(win.id, { maximized: next });
        }}
        style={{
          height: 36,
          minHeight: 36,
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          padding: '0 8px 0 10px',
          background: 'var(--bg-elevated, #1f2937)',
          borderBottom: '1px solid var(--border, #334155)',
          cursor: maximized ? 'default' : 'move',
          userSelect: 'none',
        }}
      >
        <Move size={12} opacity={0.5} />
        {kindIcon(kind)}
        {canRead&&<button className="office-view-toggle" onPointerDown={e=>e.stopPropagation()}
          title={dirty?'请先保存副本':'切换原文预览和编辑副本'} disabled={dirty}
          onClick={()=>{setReading(!reading);onUpdate(win.id,{editing:reading})}}>{reading?'编辑副本':'查看原文'}</button>}
        <span style={{ flex: 1, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={win.name}>
          {win.name}{dirty ? ' ●' : ''}
        </span>
        <button
          className="icon-btn"
          title="最小化"
          onClick={(e) => {
            e.stopPropagation();
            onUpdate(win.id, { minimized: true });
          }}
          style={{ width: 24, height: 24 }}
        >
          <Minus size={13} />
        </button>
        <button
          className="icon-btn"
          title={maximized ? '还原' : '最大化'}
          onClick={(e) => {
            e.stopPropagation();
            const next = !maximized;
            setMaximized(next);
            onUpdate(win.id, { maximized: next });
          }}
          style={{ width: 24, height: 24 }}
        >
          <Square size={11} />
        </button>
        <button
          className="icon-btn"
          title="关闭"
          onClick={(e) => {
            e.stopPropagation();
            if (dirty && !window.confirm(`「${win.name}」有未保存的修改，确定关闭并放弃修改吗？`)) return;
            onClose(win.id);
          }}
          style={{ width: 24, height: 24 }}
        >
          <X size={13} />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <DocumentContext.Provider value={{win,update:patch=>onUpdate(win.id,patch)}}>
        {reading?<OfficeReader name={win.name} position={win.position} onPosition={position=>onUpdate(win.id,{position})}/>:<>
        {kind === 'excel' && <ExcelEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'pdf' && <PdfEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'word' && <WordEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'ppt' && <PptEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'markdown' && <MarkdownEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'html' && <HtmlEditor name={win.name} onSaved={onSaved} onDirtyChange={setDirty} />}
        {kind === 'other' && <div style={{ padding: 16, fontSize: 12 }}>暂不支持该文件类型。</div>}
        </>}
        </DocumentContext.Provider>
      </div>

      {!maximized && (
        <>
          <div onPointerDown={(e) => onPointerDown(e, 'e')} style={{ position: 'absolute', right: 0, top: 10, bottom: 10, width: 6, cursor: 'ew-resize' }} />
          <div onPointerDown={(e) => onPointerDown(e, 's')} style={{ position: 'absolute', left: 10, right: 10, bottom: 0, height: 6, cursor: 'ns-resize' }} />
          <div onPointerDown={(e) => onPointerDown(e, 'se')} style={{ position: 'absolute', right: 0, bottom: 0, width: 14, height: 14, cursor: 'nwse-resize' }} />
        </>
      )}
    </div>
  );
};

/* ------------------------------- Shared toolbar ------------------------------- */
const EditorBar: React.FC<{
  dirty: boolean;
  saving: boolean;
  message?: string | null;
  error?: string | null;
  onSave: () => void;
  note?: string;
  children?: React.ReactNode;
}> = ({ dirty, saving, message, error, onSave, note, children }) => (
  <>
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '6px 10px',
      borderBottom: '1px solid var(--border, #334155)',
      background: 'var(--bg-secondary, #171f2f)',
      flexWrap: 'wrap',
    }}
  >
    {children}
    <span style={{ flex: 1 }} />
    {error && <span style={{ fontSize: 11, color: '#F87171', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis' }} title={error}>{error}</span>}
    {message && !error && <span style={{ fontSize: 11, color: '#22C55E' }}>{message}</span>}
    <span style={{ fontSize: 11, color: dirty ? '#F59E0B' : 'var(--text-muted)' }}>{dirty ? '未保存' : '已保存'}</span>
    <button data-save-office className="btn-primary-xs" disabled={saving || !dirty} onClick={onSave} style={{ padding: '4px 10px' }}>
      <Save size={11} />
      <span>{saving ? '保存中...' : '保存'}</span>
    </button>
  </div>
  {note ? (
    <div style={{ padding: '4px 10px', fontSize: 11, color: '#FBBF24', background: 'rgba(245,158,11,0.08)', borderBottom: '1px solid var(--border, #334155)', lineHeight: 1.5 }}>
      {note}
    </div>
  ) : null}
  </>
);

/* --------------------------------- Markdown --------------------------------- */
const MarkdownEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const recover=useDocumentDraft(name,dirty,text);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    readWorkspaceText(name)
      .then((c) => {
        if (alive) {
          const draft=recover();
          setText(draft??c);
          setDirty(draft!==undefined);
        }
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [name]);

  const html = useMemo(() => {
    try {
      return marked.parse(text || '') as string;
    } catch {
      return text;
    }
  }, [text]);

  const save = async () => {
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      await saveWorkspaceText(name, text);
      setDirty(false);
      setMsg('已保存');
      onSaved(name);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()}>
        {(['split', 'edit', 'preview'] as const).map((m) => (
          <button key={m} className={mode === m ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setMode(m)} style={{ padding: '3px 8px' }}>
            {m === 'split' ? '分栏' : m === 'edit' ? '源码' : '预览'}
          </button>
        ))}
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在读取 Markdown...</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          {mode !== 'preview' && (
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setDirty(true);
              }}
              spellCheck={false}
              style={{
                flex: 1,
                minWidth: 0,
                resize: 'none',
                border: 0,
                outline: 'none',
                padding: 14,
                background: '#0b1220',
                color: '#e5e7eb',
                fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                fontSize: 12.5,
                lineHeight: 1.65,
              }}
            />
          )}
          {mode !== 'edit' && (
            <div
              style={{
                flex: 1,
                minWidth: 0,
                overflow: 'auto',
                padding: '18px 22px',
                background: '#0f172a',
                lineHeight: 1.7,
                fontSize: 13.5,
              }}
              children={<iframe title="Markdown 预览" sandbox="" style={{width:"100%",height:"100%",border:0,background:"white"}} srcDoc={html}/>}
            />
          )}
        </div>
      )}
    </>
  );
};

/* ----------------------------------- HTML ----------------------------------- */
const HtmlEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const recover=useDocumentDraft(name,dirty,text);
  useEffect(() => {
    let alive = true;
    readWorkspaceText(name)
      .then((c) => {
        if (alive) {
          const draft=recover();
          setText(draft??c);
          setDirty(draft!==undefined);
        }
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [name]);

  const save = async () => {
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      await saveWorkspaceText(name, text);
      setDirty(false);
      setMsg('已保存');
      onSaved(name);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()}>
        {(['split', 'edit', 'preview'] as const).map((m) => (
          <button key={m} className={mode === m ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setMode(m)} style={{ padding: '3px 8px' }}>
            {m === 'split' ? '分栏' : m === 'edit' ? '源码' : '预览'}
          </button>
        ))}
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在读取 HTML...</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          {mode !== 'preview' && (
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setDirty(true);
              }}
              spellCheck={false}
              style={{
                flex: 1,
                minWidth: 0,
                resize: 'none',
                border: 0,
                outline: 'none',
                padding: 14,
                background: '#0b1220',
                color: '#e5e7eb',
                fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                fontSize: 12.5,
                lineHeight: 1.65,
              }}
            />
          )}
          {mode !== 'edit' && (
            <iframe
              title={`html-preview-${name}`}
              srcDoc={text}
              sandbox="allow-scripts allow-forms allow-modals"
              style={{ flex: 1, minWidth: 0, border: 0, background: '#fff' }}
            />
          )}
        </div>
      )}
    </>
  );
};

/* ----------------------------------- Excel ---------------------------------- */
const ExcelEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const saveCopy=useDocumentCopy(name,onSaved);
  const wbRef = useRef<XLSX.WorkBook | null>(null);
  const matrixRef = useRef<any[][]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [sheet, setSheet] = useState('');
  const [matrix, setMatrix] = useState<any[][]>([]);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const source=useRef(new Uint8Array());
  const edits=useRef(new Map<string,Map<string,XLSX.CellObject>>());
  const delta=useMemo(()=>({sheet,changes:Array.from(edits.current,([tab,cells])=>({tab,cells:Array.from(cells)}))}),[sheet,matrix]);
  const recover=useDocumentDraft(name,dirty,delta);
  const loadSheet = (sn: string) => {
    const wb = wbRef.current;
    if (!wb) return;
    const ws = wb.Sheets[sn];
    const aoa = ws ? XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '',range:0 }) : [];
    const rows = aoa.length ? aoa : [['']];
    if(ws?.['!ref']){
      const range=XLSX.utils.decode_range(ws['!ref']);
      for(const row of rows) for(let k=0;k<range.s.c;k++)row.unshift('');
      for(const [key,cell] of Object.entries(ws)){
        if(key.startsWith('!')||!cell.f)continue;
        const pos=XLSX.utils.decode_cell(key);
        if(rows[pos.r])rows[pos.r][pos.c]='='+cell.f;
      }
    }
    const width = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 1)));
    const norm = rows.map((r) => {
      const arr = Array.isArray(r) ? r.slice() : [r];
      while (arr.length < width) arr.push('');
      return arr;
    });
    matrixRef.current = norm;
    setMatrix(norm);
    setSheet(sn);
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    readWorkspaceBinary(name)
      .then((res) => {
        if (!alive) return;
        source.current=new Uint8Array(base64ToBytes(res.contentBase64));
        const wb = XLSX.read(source.current, { type: 'array', cellDates: false, sheetStubs:true,cellFormula:true });
        wbRef.current = wb;
        setSheetNames(wb.SheetNames);
        const saved=recover();
        for(const {tab,cells} of saved?.changes||[]){
          const ws=wb.Sheets[tab];
          for(const [addr,cell] of cells){
            const {r,c}=XLSX.utils.decode_cell(addr);
            changeCell(ws,r,c,cell.f?'='+cell.f:String(cell.v??''));
            ws[addr]=cell;
          }
          edits.current.set(tab,new Map(cells));
        }
        if (wb.SheetNames.length) loadSheet(saved?.sheet||wb.SheetNames[0]);
        setDirty(!!saved);
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [name]);

  const updateCell = (r: number, c: number, v: string) => {
    const ws=wbRef.current?.Sheets[sheet];
    if(!ws)return;
    try{changeCell(ws,r,c,v);}catch(e){setErr(String(e));return;}
    if(!edits.current.has(sheet))edits.current.set(sheet,new Map());
    const addr=XLSX.utils.encode_cell({r,c});
    edits.current.get(sheet)!.set(addr,ws[addr]);
    const next = matrixRef.current.slice();
    if(next[r])next[r]=next[r].slice();
    while (next.length <= r) next.push(Array(next[0]?.length || 1).fill(''));
    while (next[r].length <= c) next[r].push('');
    next[r][c] = v;
    matrixRef.current = next;
    setMatrix(next);
    setDirty(true);
  };

  const addRow = () => {
    const cols = matrixRef.current[0]?.length || 3;
    const next = [...matrixRef.current.map((r) => r.slice()), Array(cols).fill('')];
    matrixRef.current = next;
    setMatrix(next);
    setDirty(true);
  };

  const switchSheet = (sn: string) => {
    const wb = wbRef.current;

    loadSheet(sn);
  };

  const save = async () => {
    const wb = wbRef.current;
    if (!wb) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {

      const bookType = name.toLowerCase().endsWith('.xls') ? 'biff8' : 'xlsx';
      const out = bookType==='xlsx'?await patchWorkbook(source.current,edits.current):
        new Uint8Array(XLSX.write(wb,{bookType,type:'array'}));
      setMsg(await saveCopy(out));
      setDirty(false);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()} note="仅保存到副本。保留未编辑的公式，请用 Excel 重新计算。复杂图表、宏和部分样式可能变化。">
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {sheetNames.map((sn) => (
            <button key={sn} className={sheet === sn ? 'btn-primary-xs' : 'btn-xs'} onClick={() => switchSheet(sn)} style={{ padding: '3px 8px' }}>
              {sn}
            </button>
          ))}
        </div>
        <button className="btn-xs" onClick={addRow} style={{ padding: '3px 8px' }}>+ 行</button>
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在读取 Excel...</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', background: '#0b1220' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12, minWidth: '100%' }}>
            <thead>
              <tr>
                <th style={cornerCellStyle}>#</th>
                {Array.from({ length: Math.max(1, matrix[0]?.length || 1) }).map((_, c) => (
                  <th key={c} style={headCellStyle}>{XLSX.utils.encode_col(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.map((row, r) => (
                <tr key={r}>
                  <td style={cornerCellStyle}>{r + 1}</td>
                  {row.map((val, c) => (
                    <td key={c} style={{ border: '1px solid #263244', padding: 0 }}>
                      <input
                        disabled={saving} value={val === null || val === undefined ? '' : String(val)}
                        onChange={(e) => updateCell(r, c, e.target.value)}
                        style={{
                          width: '100%',
                          minWidth: 88,
                          padding: '5px 7px',
                          background: '#0f172a',
                          color: '#e5e7eb',
                          border: 0,
                          outline: 'none',
                          fontSize: 12,
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};
const headCellStyle: React.CSSProperties = { border: '1px solid #263244', padding: '4px 8px', background: '#172033', color: '#93c5fd', fontSize: 11, fontWeight: 600 };
const cornerCellStyle: React.CSSProperties = { border: '1px solid #263244', padding: '4px 8px', background: '#172033', color: '#64748b', fontSize: 10 };

/* ------------------------------------ Word ----------------------------------- */
const WordEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const saveCopy=useDocumentCopy(name,onSaved);
  const documentState=useRef<Awaited<ReturnType<typeof readWord>>|null>(null);
  const [texts,setTexts]=useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const recover=useDocumentDraft(name,dirty,texts);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    readWorkspaceBinary(name)
      .then(async (res) => {
        const bytes = base64ToBytes(res.contentBase64);
        const data=await readWord(bytes);
        if (alive) {
          documentState.current=data;
          const draft=recover();
          setTexts(draft??data.runs.map(run=>run.text));
          setDirty(!!draft);
        }
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [name]);

  const save = async () => {
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      if(!documentState.current)throw new Error('请先完成读取。');
      setMsg(await saveCopy(await writeWord(documentState.current,texts)));
      setDirty(false);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()} note="仅编辑正文中的文字片段，保留原有图表、域及版式。内容写入新副本，改动后请核对分页。">
        <span>Word 正文</span>
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在解析 Word...</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 18, background: '#1a2232' }}>
          <div style={{background:'#fff',color:'#172033',padding:'24px 32px',minHeight:'100%'}}>
            {!texts.length && '未找到可编辑的正文文字。'}
            {texts.map((text,i)=><label key={i} style={{display:'block',marginBottom:8}}>
              <small>段落 {documentState.current!.runs[i].paragraph} · 文本 {i+1}</small>
              <input style={{width:'100%',padding:6,color:'#172033',background:'#fff',border:'1px solid #ddd'}} disabled={saving} value={text}
                onChange={e=>{const v=e.target.value;setTexts(prev=>prev.map((t,j)=>j===i?v:t));setDirty(true);}}/>
            </label>)}
          </div>
        </div>
      )}
    </>
  );
};

/* ------------------------------------ PPT ------------------------------------ */
interface PptSlide {
  path: string;
  xml: string;
  texts: string[];
}
const PptEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const saveCopy=useDocumentCopy(name,onSaved);
  const zipRef = useRef<JSZip | null>(null);
  const [slides, setSlides] = useState<PptSlide[]>([]);
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const draftData=useMemo(()=>({current,texts:slides.map(s=>s.texts)}),[current,slides]);
  const recover=useDocumentDraft(name,dirty,draftData);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    readWorkspaceBinary(name)
      .then(async (res) => {
        const zip = await JSZip.loadAsync(base64ToBytes(res.contentBase64));
        zipRef.current = zip;
        const names = Object.keys(zip.files)
          .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
          .sort((a, b) => Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0));
        const parsed: PptSlide[] = [];
        for (const path of names) {
          const xml = await zip.files[path].async('string');
          const doc = parseXml(xml);
          const nodes = Array.from(doc.getElementsByTagName('a:t'));
          parsed.push({ path, xml, texts: nodes.map((n) => n.textContent || '') });
        }
        if (alive) {
          const draft=recover();
          setSlides(draft?parsed.map((slide,i)=>({...slide,texts:draft.texts[i]})):parsed);
          setCurrent(draft?.current??0);
          setDirty(!!draft);
        }
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [name]);

  const updateText = (idx: number, value: string) => {
    setSlides(prev=>editSlide(prev,current,idx,value));
    setDirty(true);
  };

  const save = async () => {
    const zip = zipRef.current;
    if (!zip) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const serializer = new XMLSerializer();
      for (const s of slides) {
        const doc = parseXml(s.xml);
        const nodes = Array.from(doc.getElementsByTagName('a:t'));
        nodes.forEach((node, i) => {
          node.textContent = s.texts[i] ?? '';
        });
        zip.file(s.path, serializer.serializeToString(doc));
      }
      const out = await zip.generateAsync({ type: 'uint8array' });
      setMsg(await saveCopy(out));
      setDirty(false);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  const slide = slides[current];
  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()} note="PPT 编辑提示：当前仅支持修改幻灯片中已有的文字内容，仅保存到新副本，请核对长文字排版。">
        <button className="btn-xs" disabled={current <= 0} onClick={() => setCurrent((n) => Math.max(0, n - 1))} style={{ padding: '3px 7px' }}>
          <ChevronLeft size={12} />
        </button>
        <span style={{ fontSize: 11.5 }}>幻灯片 {slides.length ? current + 1 : 0} / {slides.length}</span>
        <button className="btn-xs" disabled={current >= slides.length - 1} onClick={() => setCurrent((n) => Math.min(slides.length - 1, n + 1))} style={{ padding: '3px 7px' }}>
          <ChevronRight size={12} />
        </button>
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在解析 PPT...</div>
      ) : !slide ? (
        <div style={{ padding: 16, fontSize: 12 }}>未在 PPT 中找到幻灯片内容。</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', padding: 14, gap: 10, background: '#0b1220' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>编辑当前幻灯片中的文字（保留原始版式与图形，保存时写回 .pptx）</div>
          {slide.texts.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前幻灯片没有可编辑文字，仅含图片/图形。</div>}
          {slide.texts.map((txt, idx) => (
            <label key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#94a3b8' }}>
              <span>文本 {idx + 1}</span>
              <textarea
                disabled={saving} value={txt}
                onChange={(e) => updateText(idx, e.target.value)}
                rows={Math.max(2, Math.min(8, txt.split('\n').length + 1))}
                style={{
                  resize: 'vertical',
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: '1px solid #334155',
                  background: '#111827',
                  color: '#e5e7eb',
                  fontSize: 13,
                  lineHeight: 1.55,
                  outline: 'none',
                }}
              />
            </label>
          ))}
        </div>
      )}
    </>
  );
};

/* ------------------------------------ PDF ------------------------------------ */
const PdfEditor: React.FC<{ name: string; onSaved: (name: string) => void; onDirtyChange?: (d: boolean) => void }> = ({ name, onSaved, onDirtyChange }) => {
  const saveCopy=useDocumentCopy(name,onSaved);
  const bytesRef = useRef<Uint8Array | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [rotations, setRotations] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const draftData=useMemo(()=>({notes,rotations}),[notes,rotations]);
  const recover=useDocumentDraft(name,dirty,draftData);
  useEffect(() => {
    let alive = true;
    let pdfDoc: any = null;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument>|undefined;
    setLoading(true);
    readWorkspaceBinary(name)
      .then(async (res) => {
        const bytes = base64ToBytes(res.contentBase64);
        bytesRef.current = bytes;
        loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        pdfDoc = await loadingTask.promise;
        if (!alive) {
          void loadingTask.destroy().catch(()=>{});
          return;
        }
        setNumPages(pdfDoc.numPages);
        const draft=recover();
        setNotes(draft?.notes??await readNotes(bytes));
        setRotations(draft?.rotations??Array.from({ length: pdfDoc.numPages }, () => 0));
        setDirty(!!draft);
        setLoading(false);
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        // Render pages
        const root = containerRef.current;
        if (root) root.innerHTML = '';
        for (let p = 1; p <= pdfDoc.numPages; p++) {
          if (!alive || !root) break;
          const page = await pdfDoc.getPage(p);
          const viewport = page.getViewport({ scale: 1.15 });
          const wrap = document.createElement('div');
          wrap.style.margin = '0 auto 14px';
          wrap.style.background = '#fff';
          wrap.style.boxShadow = '0 2px 12px rgba(0,0,0,0.45)';
          wrap.style.width = `${viewport.width}px`;
          wrap.dataset.page = String(p);
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.display = 'block';
          wrap.appendChild(canvas);
          root.appendChild(wrap);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            // pdfjs-dist v4/5 API: render accepts canvas + canvasContext
            const renderTask = (page as any).render({ canvas, canvasContext: ctx, viewport });
            await renderTask.promise;
          }
        }
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      if (loadingTask) void loadingTask.destroy().catch(()=>{});
    };
  }, [name]);

  const save = async () => {
    if (!bytesRef.current) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      setMsg(await saveCopy(await writeNotes(bytesRef.current,notes,rotations)));
      setDirty(false);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <EditorBar dirty={dirty} saving={saving} message={msg} error={err} onSave={() => void save()} note="PDF 编辑提示：当前支持页面旋转和批注，不能直接修改 PDF 原有正文；中文批注保存为标准页面便笺，仅写入副本。">
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>PDF 共 {numPages} 页 · 可为每页添加批注/旋转并保存</span>
      </EditorBar>
      {loading ? (
        <div style={{ padding: 16, fontSize: 12 }}>正在渲染 PDF...</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
          <div ref={containerRef} style={{ flex: 1, overflow: 'auto', padding: 14, background: '#0b1220' }} />
          <div style={{ width: 260, borderLeft: '1px solid var(--border, #334155)', overflow: 'auto', padding: 10, background: '#111827' }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>页面批注 / 旋转</div>
            {Array.from({ length: numPages }).map((_, idx) => (
              <div key={idx} style={{ marginBottom: 10, border: '1px solid #263244', borderRadius: 6, padding: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 11 }}>第 {idx + 1} 页</span>
                  <button
                    className="btn-xs"
                    style={{ padding: '2px 6px' }}
                    onClick={() => {
                      setRotations((prev) => prev.map((v, i) => (i === idx ? v + 90 : v)));
                      setDirty(true);
                    }}
                  >
                    <RotateCw size={11} /> 旋转
                  </button>
                </div>
                <textarea
                  disabled={saving} value={notes[idx] || ''}
                  placeholder="输入本页批注..."
                  onChange={(e) => {
                    const v = e.target.value;
                    setNotes((prev) => prev.map((n, i) => (i === idx ? v : n)));
                    setDirty(true);
                  }}
                  rows={3}
                  style={{ width: '100%', resize: 'vertical', background: '#0b1220', color: '#e5e7eb', border: '1px solid #334155', borderRadius: 4, padding: 6, fontSize: 11.5 }}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
};