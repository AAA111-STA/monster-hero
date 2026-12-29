import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, X } from 'lucide-react';
import { nativeMcp } from '../api';
import './blenderShelf.css';

type Item = { uid:string; files:string[]; at:number; name:string };
type Pick = {uid:string; index:number};
export type BlenderDestination = 'mechanism'|'figures'|'cartography';
export type BlenderTransfer = {target:BlenderDestination; pick:Pick; title:string; dataUrl?:string; aspect?:number};
const raster = /\.(png|jpe?g|webp)$/i;
const model = /\.glb$/i;
const basename = (s:string) => s.split(/[\\/]/).pop() || 'Blender';
const fetchAsset = (pick:Pick) => nativeMcp<{type:string;name:string;base64:string}>({method:'preview',...pick});
const dataUrl = (p:{type:string;base64:string})=>'data:'+p.type+';base64,'+p.base64;
async function sendAsset(target:BlenderDestination,pick:Pick,title:string,src?:string) {
  const detail:BlenderTransfer={target,pick,title};
  if(target!=='mechanism'){
    const url=src||dataUrl(await fetchAsset(pick));
    if(!/^data:image\/(png|jpeg|webp);base64,/.test(url))throw Error('请先选择渲染图片');
    const image=new Image();
    image.src=url;
    await image.decode();
    detail.dataUrl=url;
    detail.aspect=image.naturalWidth/image.naturalHeight;
  }
  window.dispatchEvent(new CustomEvent('studio-blender-transfer',{detail}));
}
export function BlenderActions({row,index}:{row:Item;index:number}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const file=row.files[index];
  if(!raster.test(file)&&!model.test(file))return null;
  async function go(target:BlenderDestination){
    setBusy(true);setError('');
    try{await sendAsset(target,{uid:row.uid,index},basename(file));}
    catch(e){setError(String(e));}
    finally{setBusy(false);}
  }
  return <div className="blend-send">
    <button disabled={busy} onClick={()=>void go('mechanism')}>学习台</button>
    {raster.test(file)&&<>
      <button disabled={busy} onClick={()=>void go('figures')}>分析图排版</button>
      <button disabled={busy} onClick={()=>void go('cartography')}>制图室</button>
    </>}
    {error&&<span role="alert">{error}</span>}
  </div>
}

function ModelPreview({bytes}:{bytes:string}){
  const host=useRef<HTMLDivElement>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const el=host.current!;
    let live=true;
    let dispose=()=>{};
    setError('');
    void (async()=>{
      const [T,{GLTFLoader},{OrbitControls}]=await Promise.all([import('three'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),import('three/examples/jsm/controls/OrbitControls.js')]);
      if(!live)return;
      const raw=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));
      const view=new DataView(raw.buffer);
      if(view.getUint32(0,true)!==0x46546c67||view.getUint32(16,true)!==0x4e4f534a)throw Error('GLB 文件无效');
      const manifest=JSON.parse(new TextDecoder().decode(raw.subarray(20,20+view.getUint32(12,true))));
      for(const resource of [...(manifest.buffers||[]),...(manifest.images||[])])
        if(resource.uri&&!resource.uri.startsWith('data:'))throw Error('仅支持已嵌入全部资源的 GLB');
      const scene=(await new GLTFLoader().parseAsync(raw.buffer,'')).scene;
      const clear=()=>{
        scene.traverse(obj=>{
          if(!(obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Points))return;
          obj.geometry.dispose();
          for(const mat of Array.isArray(obj.material)?obj.material:[obj.material]){
            for(const value of Object.values(mat))if(value instanceof T.Texture)value.dispose();
            mat.dispose();
          }
        });
      };
      if(!live){clear();return;}
      dispose=clear;
      const bounds=new T.Box3().setFromObject(scene);
      if(bounds.isEmpty())throw Error('模型没有可见几何体');
      const sphere=bounds.getBoundingSphere(new T.Sphere());
      const r=Math.max(sphere.radius,0.001);
      const world=new T.Scene();
      const light=new T.DirectionalLight(0xffffff,2.1);
      light.position.set(4,7,3);
      world.add(scene,new T.HemisphereLight(0xffffff,0xc8d3eb,1.8),light);
      const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
      renderer.setClearColor(0xf4f6fa);
      renderer.setPixelRatio(Math.min(devicePixelRatio,2));
      el.appendChild(renderer.domElement);
      const camera=new T.PerspectiveCamera(40,1,r/1000,r*100);
      const orbit=new OrbitControls(camera,renderer.domElement);
      orbit.target.copy(sphere.center);
      camera.position.copy(sphere.center).add(new T.Vector3(1,.78,1.4).normalize().multiplyScalar(3*r));
      orbit.maxDistance=r*30;
      orbit.update();
      const draw=()=>renderer.render(world,camera);
      orbit.addEventListener('change',draw);
      const resize=new ResizeObserver(()=>{
        if(!live||!el.clientWidth||!el.clientHeight)return;
        renderer.setSize(el.clientWidth,el.clientHeight);
        camera.aspect=el.clientWidth/el.clientHeight;
        camera.updateProjectionMatrix();
        draw();
      });
      resize.observe(el);
      dispose=()=>{resize.disconnect();orbit.dispose();clear();renderer.dispose();renderer.domElement.remove();};
    })().catch(e=>{if(live)setError(String(e));});
    return ()=>{live=false;dispose();};
  },[bytes]);
  return <div className="blend-model" ref={host}>{error&&<span role="alert">{error}</span>}</div>
}

export function BlenderShelf({target,initial,consume}:{target:BlenderDestination;initial?:Pick|null;consume?:()=>void}){
  const [open,setOpen]=useState(false);
  const [items,setItems]=useState<Item[]>([]);
  const [pick,setPick]=useState<Pick|null>(null);
  const [asset,setAsset]=useState<Awaited<ReturnType<typeof fetchAsset>>>();
  const [error,setError]=useState('');
  const preview=useRef<HTMLDivElement>(null);
  const learning=target==='mechanism';
  useEffect(()=>{
    if(initial){setPick(initial);setOpen(true);consume?.();}
  },[initial]);
  useEffect(()=>{
    let live=true;
    let generation=0;
    async function load(){
      const seq=++generation;
      try{
        const r=await nativeMcp<{rows:Item[]}>({method:'blender-results'});
        if(!live||seq!==generation)return;
        setItems(r.rows);
        setPick(old=>{
          if(old&&r.rows.some(row=>row.uid===old.uid))return old;
          for(const row of r.rows){
            const index=row.files.findIndex(f=>learning?model.test(f):raster.test(f));
            if(index>=0)return {uid:row.uid,index};
          }
          return null;
        });
      }catch(e){if(live)setError(String(e));}
    }
    void load();
    const onRow=(e:Event)=>{const row=(e as CustomEvent).detail;
      if(['blender-mcp','mcp-for-blender'].includes(row?.id)&&row.files?.length){
        if(learning&&!open&&row.files.some((f:string)=>model.test(f)||raster.test(f))){
          const i=row.files.findIndex((f:string)=>model.test(f));
          setPick({uid:row.uid,index:i>=0?i:row.files.findIndex((f:string)=>raster.test(f))});
        }
        void load();
      }};
    window.addEventListener('studio-mcp-row',onRow);
    return ()=>{live=false;window.removeEventListener('studio-mcp-row',onRow);};
  },[open,learning]);
  useEffect(()=>{
    let live=true;
    setAsset(undefined);
    if(open&&pick){
      setError('');
      void fetchAsset(pick).then(a=>{if(live)setAsset(a);}).catch(e=>{if(live)setError(String(e));});
    }
    return ()=>{live=false;};
  },[open,pick]);
  useEffect(()=>{
    if(!open)return;
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape')setOpen(false);
      if(['Escape','Delete','Backspace','Home','g','r','s'].includes(e.key))e.stopImmediatePropagation();
    };
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  },[open]);
  async function insert(to:BlenderDestination){
    if(!pick||!asset)return;
    try{
      const isModel=model.test(asset.name);
      const src=isModel?preview.current?.querySelector('canvas')?.toDataURL('image/png'):dataUrl(asset);
      if(!src)throw Error('请等待模型加载完成');
      await sendAsset(to,pick,asset.name.replace(/\.glb$/i,' · 当前视角'),src);
      setOpen(false);
    }catch(e){setError(String(e));}
  }
  const dialog=<div className={'blend-shelf '+(learning?'in-learning':'in-layout')} role="dialog" aria-label="Blender 结果库" onMouseDown={e=>e.stopPropagation()}>
    <header><Box size={16}/><strong>Blender 结果</strong><span>当前工作区</span>
      <button title="关闭 Blender 结果" onClick={()=>setOpen(false)}><X size={16}/></button></header>
    <div className="blend-body">
      <aside>{items.flatMap(row=>row.files.map((f,index)=>{
        if(!(raster.test(f)||learning&&model.test(f)))return null;
        return <button key={row.uid+index} aria-pressed={pick?.uid===row.uid&&pick.index===index}
          onClick={()=>setPick({uid:row.uid,index})} title={basename(f)}>
          <b>{model.test(f)?'3D':'图'}</b><span>{basename(f)}<small>{new Date(row.at).toLocaleString()}</small></span>
        </button>
      }))}</aside>
      <div className="blend-preview" ref={preview}>
        {error&&<span role="alert">{error}</span>}
        {!asset&&!error&&<span>{pick?'正在加载…':'暂无结果。请在插件商城或智能体中运行 Blender 渲染。'}</span>}
        {asset&&(model.test(asset.name)?<ModelPreview bytes={asset.base64}/>:<img alt={asset.name} src={dataUrl(asset)}/>)}
      </div>
    </div>
    <footer><span>{asset&&model.test(asset.name)?'左键旋转 · 滚轮缩放 · 右键平移':'PNG / JPEG / WebP'}</span>
      {target!=='cartography'&&<button disabled={!asset} onClick={()=>void insert('figures')}>置入分析图排版</button>}
      {target!=='figures'&&<button disabled={!asset} onClick={()=>void insert('cartography')}>置入制图室</button>}
    </footer>
  </div>;
  return <>
    <button className={learning?'blend-library-button':'carto-tool-chip'} type="button" title="打开 Blender 结果" onClick={()=>setOpen(true)}>
      <Box size={13}/> Blender {learning?'结果 ':''}{items.length||''}
    </button>
    {open&&createPortal(dialog,learning?document.querySelector('.blender-stage')||document.body:document.body)}
  </>
}
