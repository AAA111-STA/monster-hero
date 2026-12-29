#!/usr/bin/env node
// Monster Hero Web UI launcher.
// Usage: npx github:AAA111-STA/monster-hero web [--port 5280] [--no-open]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('-') ? args[0] : 'web';
const forward = command === 'web' ? (args[0] === 'web' ? args.slice(1) : args) : [];

function usage() {
  console.log(`Monster Hero 遥感智能工作台 Web UI

用法:
  npx github:AAA111-STA/monster-hero web [--port 5280] [--no-open]
  monster-hero web [--port 5280] [--no-open]

说明:
  第一次在源码或 npx 目录运行时会自动安装前端依赖并构建页面；
  Python 运行时优先使用自带 runtime，其次使用系统 Python 3.11 (py -3.11) 创建的 runtime\\venv。
  桌面安装包和 Browser.zip 不需要这一步，直接双击即可运行。`);
}

if (['-h', '--help', 'help'].includes(args[0] || '')) {
  usage();
  process.exit(0);
}
if (command !== 'web') {
  console.error(`未知命令: ${command}`);
  usage();
  process.exit(1);
}

let port = Number(process.env.MONSTER_HERO_WEB_PORT || 5280);
const passthrough = [];
for (let i = 0; i < forward.length; i += 1) {
  const a = forward[i];
  if (a === '--port') {
    port = Number(forward[i + 1]);
    i += 1;
  } else if (a.startsWith('--port=')) {
    port = Number(a.slice(7));
  } else {
    passthrough.push(a);
  }
}
if (!Number.isFinite(port) || port < 1024 || port > 65535) {
  console.error('端口无效，示例: monster-hero web --port 5280');
  process.exit(1);
}

function fail(message) {
  console.error(`\n[monster-hero] ${message}\n`);
  process.exit(1);
}

function runInherit(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// 1) 前端构建缺失时自动安装并构建
const distIndex = join(ROOT, 'frontend', 'dist', 'index.html');
if (!existsSync(distIndex)) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  console.log('[monster-hero] 未找到前端构建，正在安装前端依赖并构建（首次会慢一些）...');
  runInherit(npm, ['ci', '--prefix', 'frontend'], { shell: process.platform === 'win32' });
  runInherit(npm, ['run', 'build', '--prefix', 'frontend'], { shell: process.platform === 'win32' });
  if (!existsSync(distIndex)) fail('前端构建失败，未生成 frontend/dist/index.html。');
}

// 2) 找 Python 运行时
function fileExists(p) {
  try { return statSync(p).isFile(); } catch { return false; }
}

function findPython() {
  if (process.env.MONSTER_HERO_PYTHON && fileExists(process.env.MONSTER_HERO_PYTHON)) {
    return process.env.MONSTER_HERO_PYTHON;
  }
  const candidates = process.platform === 'win32'
    ? [join(ROOT, 'runtime', 'python', 'python.exe'), join(ROOT, 'runtime', 'venv', 'Scripts', 'python.exe')]
    : [join(ROOT, 'runtime', 'python', 'bin', 'python3'), join(ROOT, 'runtime', 'venv', 'bin', 'python3')];
  for (const p of candidates) if (fileExists(p)) return p;

  if (process.platform === 'win32') {
    const venvPy = join(ROOT, 'runtime', 'venv', 'Scripts', 'python.exe');
    // 尝试用系统 Python 3.11 或 uv 初始化运行时
    let basePython = '';
    const uv = spawnSync('uv', ['python', 'find', '--system', '3.11'], { encoding: 'utf8' });
    if (uv.status === 0 && uv.stdout.trim()) basePython = uv.stdout.trim().split(/\r?\n/)[0].trim();
    if (!basePython) {
      const py = spawnSync('py', ['-3.11', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
      if (py.status === 0 && py.stdout.trim()) basePython = py.stdout.trim();
    }
    const plain = spawnSync('python', ['-c', 'import sys; assert sys.version_info[:2]==(3,11) and sys.maxsize>2**32; print(sys.executable)'], { encoding: 'utf8' });
    if (!basePython && plain.status === 0 && plain.stdout.trim()) basePython = plain.stdout.trim();
    if (!basePython) {
      fail('未找到 Python 3.11 x64 运行时。请先安装 Python 3.11 或 uv，然后重试；也可以直接下载 Release 里的 Setup.exe 或 Browser.zip（自带运行时，不需要安装 Python）。');
    }
    console.log('[monster-hero] 首次运行，正在准备 Python 运行时（会下载依赖，可能需要几分钟）...');
    runInherit('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'bootstrap_runtime.ps1'), '-BasePython', basePython]);
    if (!fileExists(venvPy)) fail('Python 运行时初始化失败。');
    return venvPy;
  }
  fail('当前只提供 Windows 版运行时，请在 Windows 上运行。');
}

const python = findPython();

// 3) npx 安装时把数据放到固定目录，避免升级缓存后丢数据
const home = process.env.MONSTER_HERO_HOME
  || process.env.GIS_STUDIO_HOME
  || (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'MonsterHero', 'Web')
    : join(homedir(), '.monster-hero', 'web'));
if (!process.env.MONSTER_HERO_HOME && !process.env.GIS_STUDIO_HOME) mkdirSync(home, { recursive: true });

const env = {
  ...process.env,
  MONSTER_HERO_HOME: home,
  GIS_STUDIO_WEB_PORT: String(port),
};

console.log(`[monster-hero] 启动 Web UI...`);
const child = spawn(python, ['-B', '-u', join(ROOT, 'scripts', 'start_browser_workbench.py'), '--foreground', ...passthrough], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (!child.killed) child.kill(sig);
  });
}
child.on('exit', (code) => process.exit(code ?? 0));
