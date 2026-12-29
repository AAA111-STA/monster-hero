"""Build the Windows payload using an allow-list. Run with runtime/venv/Scripts/python.exe."""
import argparse
import struct
import hashlib
import json
from pathlib import Path
import shutil
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'build' / 'releases'
VERSION = json.loads((ROOT/'wails.json').read_text(encoding='utf-8'))["info"]["productVersion"]


def tree(z, source, dest, skip=()):
    if not source.is_dir():
        raise FileNotFoundError(source)
    blocked = {'.git','.svn','__pycache__','.ipynb_checkpoints','.github','.vscode','.idea','__MACOSX',*skip}
    for p in source.rglob('*'):
        rel = p.relative_to(source)
        if any(v in blocked for v in rel.parts) or p.is_symlink() or not p.is_file():
            continue
        if p.name.startswith('.env') or p.suffix in {'.pyc','.pyo','.log'} or p.name in {'_virtualenv.pth','_virtualenv.py','.npmrc','.pypirc'}:
            continue
        z.write(p,str(Path(dest)/rel))


def base():
    if sys.version_info[:2]!=(3,11) or sys.prefix==sys.base_prefix:
        raise RuntimeError("Build with the locked Python 3.11 virtual environment.")
    src=Path(sys.base_prefix)
    with zipfile.ZipFile(OUT/'dependencies.zip','w',zipfile.ZIP_DEFLATED,compresslevel=1) as z:
        for p in src.iterdir():
            if p.is_file() and (p.suffix in {'.dll','.exe'} or p.name=='LICENSE.txt'):
                z.write(p,'runtime/python/'+p.name)
        for folder in ['Lib','DLLs','tcl','include','libs']:
            tree(z,src/folder,'runtime/python/'+folder,{'site-packages'})
        tree(z,Path(sys.prefix)/'Lib/site-packages','runtime/python/Lib/site-packages')
        print('Python bundled',flush=True)
        for name in ['node.exe','LICENSE']:
            f=ROOT/'agent-runtime/node'/name
            if f.exists():
                z.write(f,'agent-runtime/node/'+name)
        if 'agent-runtime/node/node.exe' not in z.namelist():
            node = Path(shutil.which('node') or 'node')
            z.write(node, 'agent-runtime/node/node.exe')
            z.write(node.parent/'LICENSE', 'agent-runtime/node/LICENSE')
        tree(z,ROOT/'agent-runtime/runtime','agent-runtime/runtime',{'node'})
        for pack in (ROOT/'skills/skills').iterdir():
            if not pack.is_dir() or not any(pack.glob('LICENSE*')):
                continue
            tree(z,pack,'skills/skills/'+pack.name,{'examples','example','demo','samples','sample_data','test','tests','fixtures','data','node_modules'})
        print('Agent runtime and marketplace bundled',flush=True)


def add_release_sources(z):
    for folder, ext in [('engine','*.py'),('engine/data','*.json'),('agent-bridge','*.mjs'),('mcp-servers','*.mjs'),('mcp-servers','*.py')]:
        for p in (ROOT/folder).rglob(ext):
            if p.name != 'qgis-mcp.mjs' and 'custom_models' not in p.parts and '__pycache__' not in p.parts:
                z.write(p, str(p.relative_to(ROOT)))
    for p in ['engine/requirements-win-py311.lock','engine/requirements.txt','engine/save_illustrator.ps1']:
        z.write(ROOT/p, p)


def finalize():
    pkg=OUT/'release.zip'
    shutil.copyfile(OUT/'dependencies.zip',pkg)
    with zipfile.ZipFile(pkg,'a',zipfile.ZIP_DEFLATED,compresslevel=3) as z:
        add_release_sources(z)
        z.write(ROOT/'build/bin/gis-studio-rc.exe','gis-studio.exe')
        z.writestr('installed.json',json.dumps({'version':VERSION}))
        for name in z.namelist():
            if name.startswith(('data/','data_uploads/','logs/','scripts/','.workbuddy/')) or name in ('engine/gee_config.json','.studio_env.json'):
                raise ValueError(name)
    target=OUT/f'Monster-Hero-{VERSION}-Setup.exe'
    with target.open('wb') as out:
        for name in ['setup-stub.exe',pkg.name]:
            if name==pkg.name:
                out.write(b'GIS_STUDIO_OFFLINE_2'+struct.pack('<Q',pkg.stat().st_size))
            with (OUT/name).open('rb') as f:
                shutil.copyfileobj(f,out,2**20)
    with target.open('rb') as f:
        digest=hashlib.file_digest(f,'sha256').hexdigest()
    target.with_suffix('.sha256').write_text(f'{digest}  {target.name}\n')
    print(target,target.stat().st_size,digest)

    dist = ROOT/'frontend/dist'
    if not (dist/'index.html').is_file():
        raise FileNotFoundError('frontend/dist/index.html is missing. Run npm run build in frontend first.')
    browser = OUT/f'Monster-Hero-{VERSION}-Browser.zip'
    shutil.copyfile(OUT/'dependencies.zip',browser)
    with zipfile.ZipFile(browser,'a',zipfile.ZIP_DEFLATED,compresslevel=3) as z:
        add_release_sources(z)
        for p in dist.rglob('*'):
            if p.is_file():
                z.write(p, 'frontend/dist/'+str(p.relative_to(dist)).replace('\\','/'))
        for name in ['scripts/start_browser_workbench.py','scripts/start_beta_browser.py','scripts/bootstrap_runtime.ps1',
                     'monster-hero.cmd','README.md','LICENSE']:
            if (ROOT/name).is_file():
                z.write(ROOT/name, name)
        z.writestr('installed-browser.json', json.dumps({'version': VERSION}))
        for name in z.namelist():
            if name.startswith(('data/','data_uploads/','logs/','.workbuddy/')) or name in ('gis-studio.exe','engine/gee_config.json','.studio_env.json'):
                raise ValueError(name)
    with browser.open('rb') as f:
        bdigest = hashlib.file_digest(f,'sha256').hexdigest()
    browser.with_suffix('.sha256').write_text(f'{bdigest}  {browser.name}\n')
    print(browser,browser.stat().st_size,bdigest)


if __name__=='__main__':
    OUT.mkdir(parents=True,exist_ok=True)
    parser=argparse.ArgumentParser()
    parser.add_argument('phase',choices=['base','final'])
    args=parser.parse_args()
    base() if args.phase=='base' else finalize()
