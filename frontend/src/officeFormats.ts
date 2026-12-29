import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {PDFArray,PDFDict,PDFDocument,PDFHexString,PDFName,PDFString,degrees} from 'pdf-lib';

export function parseXml(text:string) {
  const doc = new DOMParser().parseFromString(text,'application/xml');
  if(doc.getElementsByTagName('parsererror').length) throw new Error('文档 XML 损坏，已停止保存。');
  return doc;
}
export async function readWord(bytes:Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const source = await zip.file('word/document.xml')?.async('string');
  if (!source) throw new Error('缺少 Word 正文。');
  const doc=parseXml(source);
  const runs: {node:Element;paragraph:number;text:string}[]=[];
  let depth=0, paragraph=0;
  for(const el of Array.from(doc.getElementsByTagName('*'))){
    if(el.localName==='p')paragraph++;
    if(el.localName==='fldChar'){
      const kind=el.getAttribute('w:fldCharType');
      if(kind==='begin')depth++;
      if(kind==='end')depth=Math.max(0,depth-1);
    }
    if(el.localName!=='t'||depth||!el.namespaceURI?.includes('wordprocessingml')) continue;
    let locked=false;
    for(let parent=el.parentElement;parent;parent=parent.parentElement){
      if(['fldSimple','del','sdt'].includes(parent.localName))locked=true;
    }
    if(!locked) runs.push({node:el,paragraph,text:el.textContent||''});
  }
  return {zip,doc,runs};
}
export async function writeWord(state:Awaited<ReturnType<typeof readWord>>, texts:string[]) {
  if(texts.length!==state.runs.length)throw new Error('文本段数量不一致，停止保存。');
  state.runs.forEach(({node},i)=>{
    if (texts[i]!==node.textContent){
      node.textContent=texts[i];
      node.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
    }
  });
  state.zip.file('word/document.xml',new XMLSerializer().serializeToString(state.doc));
  return state.zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}

export function editSlide<T extends {texts:string[]}>(slides:T[],page:number,part:number,value:string) {
  return slides.map((s,i)=>i!==page?s:{...s,texts:s.texts.map((t,j)=>j===part?value:t)});
}

export function changeCell(ws:XLSX.WorkSheet,row:number,col:number,text:string) {
  const key=XLSX.utils.encode_cell({r:row,c:col});
  const cell:XLSX.CellObject={...ws[key]};
  if(cell.F)throw new Error('不能修改数组公式的一部分');
  delete cell.w;delete cell.f;delete cell.r;delete cell.h;
  if(text.startsWith('=')&&text.length>1){
    cell.f=text.slice(1); cell.t='n'; delete cell.v;
  }else if(/^-?(0|[1-9]\d*)(\.\d+)?$/.test(text)&&text.replace(/\D/g,'').length<=15){
    cell.t='n';cell.v=Number(text);
  }else{cell.t='s';cell.v=text;}
  ws[key]=cell;
  const range=XLSX.utils.decode_range(ws['!ref']||'A1');
  range.s.r=Math.min(range.s.r,row);range.s.c=Math.min(range.s.c,col);
  range.e.r=Math.max(range.e.r,row);range.e.c=Math.max(range.e.c,col);
  ws['!ref']=XLSX.utils.encode_range(range);
}
const annotationName='GISStudio.Note';
function annotationText(dict:PDFDict,key:string){
  const v=dict.lookup(PDFName.of(key));
  return v instanceof PDFString || v instanceof PDFHexString?v.decodeText():'';
}
function ownNote(doc:PDFDocument,arr:PDFArray|undefined){
  for(let i=0;i<(arr?.size()||0);i++){
    const dict=doc.context.lookup(arr!.get(i));
    if(dict instanceof PDFDict && annotationText(dict,'NM')===annotationName)return {i,dict};
  }
}
export async function readNotes(bytes:Uint8Array){
  const doc=await PDFDocument.load(bytes,{updateMetadata:false});
  let old:string[]=[];
  try{const value=JSON.parse(doc.getSubject()||'{}');if(Array.isArray(value.notes))old=value.notes;}catch{}
  return doc.getPages().map((page,i)=>{
    const note=ownNote(doc,page.node.Annots());
    return note?annotationText(note.dict,'Contents'):String(old[i]||'');
  });
}
export async function writeNotes(bytes:Uint8Array,notes:string[],rotations:number[]){
  const doc=await PDFDocument.load(bytes,{updateMetadata:false});
  doc.getPages().forEach((page,i)=>{
    if(rotations[i]) page.setRotation(degrees((page.getRotation().angle+rotations[i])%360));
    const arr=page.node.Annots();
    const prev=ownNote(doc,arr);
    if(prev)arr!.remove(prev.i);
    if(!notes[i])return;
    const annotation=doc.context.obj({
      Type:'Annot',Subtype:'Text',Rect:[16,16,40,40],Name:'Comment',
      NM:PDFString.of(annotationName),Contents:PDFHexString.fromText(notes[i]),T:PDFString.of('GIS Studio'),
      F:4, C:[1,0.8,0.1],Open:false,
    });
    page.node.addAnnot(doc.context.register(annotation));
  });
  return doc.save();
}

// Patch only cells the user changed. Keep relationships, drawings, hidden sheets,
// named ranges, formulas without a cached value, and original cell styles.
export async function patchWorkbook(bytes:Uint8Array, edits:Map<string,Map<string,XLSX.CellObject>>) {
  const zip=await JSZip.loadAsync(bytes);
  const read=async (path:string)=>{
    const f=zip.file(path);
    if(!f)throw Error('未找到工作簿部件 '+path);
    return parseXml(await f.async('string'));
  };
  const workbook=await read('xl/workbook.xml');
  const rels=await read('xl/_rels/workbook.xml.rels');
  const serialize=new XMLSerializer();
  for(const [name,changes] of edits){
    const sheet=Array.from(workbook.getElementsByTagNameNS('*','sheet')).find(n=>n.getAttribute('name')===name);
    const id=sheet?.getAttribute('r:id');
    const target=Array.from(rels.getElementsByTagNameNS('*','Relationship')).find(n=>n.getAttribute('Id')===id)?.getAttribute('Target');
    if(!id||!target)throw Error('缺少工作表关系 '+name);
    const path=new URL(target,'https://workbook.local/xl/workbook.xml').pathname.slice(1);
    const doc=await read(path);
    const data=doc.getElementsByTagNameNS('*','sheetData')[0];
    const tag=(n:string)=>doc.createElementNS(data.namespaceURI,n);
    const child=(p:Element,n:string,value:string)=>{const el=tag(n);el.textContent=value;p.appendChild(el);return el;};
    const dimension=doc.getElementsByTagNameNS('*','dimension')[0];
    const range=XLSX.utils.decode_range(dimension?.getAttribute('ref')||'A1');
    for (const [ref,value] of changes) {
      const pos=XLSX.utils.decode_cell(ref);
      const rows=Array.from(data.children);
      let row=rows.find(n=>Number(n.getAttribute('r'))===pos.r+1);
      if (!row){
        row=tag('row');row.setAttribute('r',String(pos.r+1));
        data.insertBefore(row,rows.find(n=>Number(n.getAttribute('r'))>pos.r+1)||null);
      }
      const cells=Array.from(row.children);
      let cell=cells.find(n=>n.getAttribute('r')===ref);
      if(!cell){
        cell=tag('c');cell.setAttribute('r',ref);
        row.insertBefore(cell,cells.find(n=>XLSX.utils.decode_cell(n.getAttribute('r')||'A1').c>pos.c)||null);
      }
      if(cell.querySelector('f[t="shared"], f[t="array"]'))throw Error('请在 Excel 中修改共享或数组公式。');
      cell.replaceChildren();cell.removeAttribute('t');
      if(value.f) child(cell,'f',value.f);
      else if(value.t==='n')child(cell,'v',String(value.v));
      else {
        cell.setAttribute('t','inlineStr');
        const inner=tag('is');cell.appendChild(inner);
        child(inner,'t',String(value.v??'')).setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
      }
      range.e.c=Math.max(range.e.c,pos.c);range.e.r=Math.max(range.e.r,pos.r);
      range.s.c=Math.min(range.s.c,pos.c);range.s.r=Math.min(range.s.r,pos.r);
    }
    if(dimension)dimension.setAttribute('ref',XLSX.utils.encode_range(range));
    zip.file(path,serialize.serializeToString(doc));
  }
  const calc=workbook.getElementsByTagNameNS('*','calcPr')[0];
  if(calc){calc.setAttribute('fullCalcOnLoad','1');calc.setAttribute('forceFullCalc','1');}
  zip.file('xl/workbook.xml',serialize.serializeToString(workbook));
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
