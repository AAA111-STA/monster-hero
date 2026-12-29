/**
 * GIS Studio — Monster Hero Agent Kernel HTTP + SSE Bridge
 *
 * Bridges the copied Monster Hero / DeepSeek Harness Node Agent Kernel
 * (LF JSONL stdio protocol v1) to GIS Studio's React workbench and Python GIS engine,
 * while providing persistent Research Library, Conversation Store, and Model/Plugin settings.
 */

import {createNativeHub} from './native-mcp.mjs';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { rename, cp, mkdir, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STUDIO_ROOT = resolve(__dirname, '..');
const AGENT_RUNTIME_DIR = join(STUDIO_ROOT, 'agent-runtime');
function bundledNodePath() {
  for (const rel of [['agent-runtime', 'node', 'node.exe'], ['agent-runtime', 'node', 'bin', 'node'], ['agent-runtime', 'node', 'node']]) {
    const candidate = join(STUDIO_ROOT, ...rel);
    if (existsSync(candidate)) return candidate;
  }
  return '';
}
const USER_ROOT = process.env.GIS_STUDIO_HOME || STUDIO_ROOT;
const DATA_DIR = join(USER_ROOT, 'data');
const sessionKey = process.env.GIS_STUDIO_ENGINE_TOKEN || '';
const LIBRARY_DIR = join(DATA_DIR, 'library');
const LIBRARY_FILES_DIR = join(LIBRARY_DIR, 'files');
const LIBRARY_INDEX_PATH = join(LIBRARY_DIR, 'index.json');
const ATTACHMENTS_DIR = join(DATA_DIR, 'attachments');
const CONV_DIR = join(DATA_DIR, 'conversations');
const SETTINGS_PATH = join(DATA_DIR, 'settings.json');
const PROJECTS_PATH = join(DATA_DIR, 'work-projects.json');
const DEEPSEEK_AUTH_PATH = join(DATA_DIR, 'deepseek-auth.json');
const MONSTER_HOME = join(DATA_DIR, 'monster-hero');
const AUTH_DIR = join(DATA_DIR, 'auth');
const AUTH_USERS_PATH = join(AUTH_DIR, 'users.json');
const AUTH_SESSIONS_PATH = join(AUTH_DIR, 'sessions.json');
const AUTH_OAUTH_CONFIG_PATH = join(AUTH_DIR, 'oauth-config.json');

const BRIDGE_PORT = Number(process.env.GIS_STUDIO_AGENT_PORT || 18766);
const BRIDGE_SELF_URL = `http://127.0.0.1:${BRIDGE_PORT}`;
let workbenchUiState = {
  activity: 'explorer', leftOpen: true, layoutMode: 'split',
  rightTab: 'agent', rightOpen: true, theme: 'dark', locale: 'zh',
  activeMechanismTopic: '', activeLearningProjectId: null, activeLearningSceneId: null, updatedAt: null,
};
const GIS_ENGINE_URL = process.env.GIS_STUDIO_ENGINE_URL || 'http://127.0.0.1:18765';

await Promise.all([
  mkdir(DATA_DIR, { recursive: true }),
  mkdir(LIBRARY_FILES_DIR, { recursive: true }),
  mkdir(ATTACHMENTS_DIR, { recursive: true }),
  mkdir(CONV_DIR, { recursive: true }),
  mkdir(join(DATA_DIR, 'learning-projects'), { recursive: true }),
  mkdir(MONSTER_HOME, { recursive: true }),
  mkdir(join(MONSTER_HOME, 'deepseek-account'), { recursive: true }),
  mkdir(AUTH_DIR, { recursive: true }),
]);

/* -------------------------------------------------------------------------- */
/*  Local User Accounts, Sessions & Personal Profiles                         */
/* -------------------------------------------------------------------------- */

let authUsers = [];
let authSessions = {};
let authWriteChain = Promise.resolve();
try {
  if (existsSync(AUTH_USERS_PATH)) authUsers = JSON.parse(readFileSync(AUTH_USERS_PATH, 'utf8')) || [];
  if (existsSync(AUTH_SESSIONS_PATH)) authSessions = JSON.parse(readFileSync(AUTH_SESSIONS_PATH, 'utf8')) || {};
} catch (err) {
  console.warn('[auth] Failed to load account store:', err?.message || err);
}
// prune expired sessions on load
{
  const now = Date.now();
  for (const [tok, sess] of Object.entries(authSessions)) {
    if (!sess || !sess.userId || (sess.expiresAt && sess.expiresAt < now)) delete authSessions[tok];
  }
}

function persistAuthStore() {
  authWriteChain = authWriteChain
    .then(() => Promise.all([
      writeFile(AUTH_USERS_PATH, JSON.stringify(authUsers, null, 2), 'utf8'),
      writeFile(AUTH_SESSIONS_PATH, JSON.stringify(authSessions, null, 2), 'utf8'),
    ]))
    .catch(err => console.warn('[auth] persist warn:', err?.message || err));
  return authWriteChain;
}

function hashUserPassword(password, salt = randomBytes(16).toString('hex')) {
  const derived = scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyUserPassword(password, stored) {
  try {
    const [salt, hex] = String(stored || '').split(':');
    if (!salt || !hex) return false;
    const a = Buffer.from(hex, 'hex');
    const b = scryptSync(String(password), salt, 64);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch { return false; }
}

const AUTH_ACCOUNT_TYPES = ['username', 'phone', 'email', 'qq', 'wechat'];

function normalizeAuthAccount(accountType, rawAccount) {
  let type = String(accountType || 'username').trim().toLowerCase();
  if (!AUTH_ACCOUNT_TYPES.includes(type)) type = 'username';
  let account = String(rawAccount || '').trim();
  if (type === 'phone' || type === 'qq') account = account.replace(/[\s-]/g, '');
  if (type === 'email' || type === 'wechat') account = account.toLowerCase();
  return { type, account };
}

function validateAuthAccount(type, account) {
  if (!account) return '请输入注册账号。';
  if (type === 'username') {
    if (!/^[\w\u4e00-\u9fa5-]{2,24}$/u.test(account)) return '用户名需为 2-24 位中文、字母、数字、下划线或短横线。';
  } else if (type === 'phone') {
    if (!/^1[3-9]\d{9}$/.test(account)) return '请输入正确的 11 位中国大陆手机号。';
  } else if (type === 'email') {
    if (account.length > 80 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(account)) return '请输入正确的邮箱地址，例如 name@example.com。';
  } else if (type === 'qq') {
    if (!/^[1-9]\d{4,11}$/.test(account)) return '请输入正确的 QQ 号（5-12 位数字，不能以 0 开头）。';
  } else if (type === 'wechat') {
    if (!/^[a-z][a-z0-9_-]{5,19}$/.test(account)) return '请输入正确的微信号（6-20 位字母、数字、下划线或短横线，字母开头）。';
  }
  return '';
}

function authUserIdentityFields(u) {
  return [u?.username, u?.phone, u?.email, u?.qq, u?.wechat]
    .filter(Boolean)
    .map(v => String(v).trim().toLowerCase());
}

function findAuthUserByAccount(rawAccount) {
  const raw = String(rawAccount || '').trim();
  if (!raw) return null;
  const compact = raw.replace(/[\s-]/g, '').toLowerCase();
  const lower = raw.toLowerCase();
  return authUsers.find((u) => {
    const fields = authUserIdentityFields(u);
    return fields.includes(lower) || fields.includes(compact);
  }) || null;
}

function publicAuthUser(u) {
  if (!u) return null;
  const accountType = AUTH_ACCOUNT_TYPES.includes(u.accountType) ? u.accountType : 'username';
  return {
    id: u.id,
    username: u.username,
    account: u.username,
    accountType,
    displayName: u.displayName || u.username,
    bio: u.bio || '',
    avatar: u.avatar || '',
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function createAuthSession(userId) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  authSessions[token] = { userId, createdAt: now, expiresAt: now + 30 * 24 * 3600 * 1000 };
  persistAuthStore();
  return token;
}

function getAuthUserFromReq(req) {
  const hdr = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(hdr);
  if (!m) return null;
  const token = m[1].trim();
  const sess = authSessions[token];
  if (!sess || (sess.expiresAt && sess.expiresAt < Date.now())) {
    if (sess) { delete authSessions[token]; persistAuthStore(); }
    return null;
  }
  const user = authUsers.find(u => u.id === sess.userId);
  return user ? { user, token } : null;
}

function normalizeAvatarDataUrl(raw) {
  if (!raw) return '';
  const s = String(raw);
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(s)) return null;
  if (s.length > 2_500_000) return null; // ~1.8MB image cap
  return s;
}

/* -------------------------------------------------------------------------- */
/*  QQ / WeChat OAuth 2.0 authorization login (direct provider authorization)  */
/* -------------------------------------------------------------------------- */

const OAUTH_PROVIDERS = ['qq', 'wechat'];
let oauthConfigCache = null;
const oauthPendingStates = new Map();
const oauthStateResults = new Map();

function loadOAuthConfigStore() {
  if (oauthConfigCache) return oauthConfigCache;
  const empty = {
    qq: { appId: '', appSecret: '', redirectUri: '' },
    wechat: { appId: '', appSecret: '', redirectUri: '' },
  };
  try {
    if (existsSync(AUTH_OAUTH_CONFIG_PATH)) {
      const raw = decodeStore(readFileSync(AUTH_OAUTH_CONFIG_PATH, 'utf8')) || {};
      for (const p of OAUTH_PROVIDERS) {
        empty[p] = {
          appId: String(raw[p]?.appId || ''),
          appSecret: String(raw[p]?.appSecret || ''),
          redirectUri: String(raw[p]?.redirectUri || ''),
        };
      }
    }
  } catch (err) {
    console.warn('[auth-oauth] failed to read config:', err?.message || err);
  }
  oauthConfigCache = empty;
  return oauthConfigCache;
}

function getOAuthProviderConfig(provider) {
  const store = loadOAuthConfigStore();
  const fileCfg = store[provider] || { appId: '', appSecret: '', redirectUri: '' };
  if (provider === 'qq') {
    return {
      appId: String(process.env.MH_QQ_OAUTH_APP_ID || fileCfg.appId || '').trim(),
      appSecret: String(process.env.MH_QQ_OAUTH_APP_KEY || process.env.MH_QQ_OAUTH_APP_SECRET || fileCfg.appSecret || '').trim(),
      redirectUri: String(process.env.MH_QQ_OAUTH_REDIRECT_URI || fileCfg.redirectUri || `http://127.0.0.1:${BRIDGE_PORT}/auth/oauth/qq/callback`).trim(),
    };
  }
  return {
    appId: String(process.env.MH_WECHAT_OAUTH_APP_ID || fileCfg.appId || '').trim(),
    appSecret: String(process.env.MH_WECHAT_OAUTH_APP_SECRET || fileCfg.appSecret || '').trim(),
    redirectUri: String(process.env.MH_WECHAT_OAUTH_REDIRECT_URI || fileCfg.redirectUri || `http://127.0.0.1:${BRIDGE_PORT}/auth/oauth/wechat/callback`).trim(),
  };
}

function publicOAuthProviders() {
  const out = {};
  for (const p of OAUTH_PROVIDERS) {
    const cfg = getOAuthProviderConfig(p);
    out[p] = {
      provider: p,
      configured: Boolean(cfg.appId && cfg.appSecret),
      appId: cfg.appId,
      redirectUri: cfg.redirectUri,
      hasSecret: Boolean(cfg.appSecret),
    };
  }
  return out;
}

async function saveOAuthProviderConfig(body) {
  const provider = String(body?.provider || '').trim().toLowerCase();
  if (!OAUTH_PROVIDERS.includes(provider)) throw new Error('不支持的授权平台。');
  const store = loadOAuthConfigStore();
  const appId = String(body.appId || '').trim();
  const appSecret = String(body.appSecret || '').trim();
  const redirectUri = String(body.redirectUri || '').trim() || `http://127.0.0.1:${BRIDGE_PORT}/auth/oauth/${provider}/callback`;
  if (!appId) throw new Error(provider === 'qq' ? '请填写 QQ 互联应用的 APP ID。' : '请填写微信开放平台应用的 AppID。');
  if (!appSecret && !store[provider]?.appSecret) throw new Error(provider === 'qq' ? '请填写 QQ 互联应用的 APP Key。' : '请填写微信开放平台应用的 AppSecret。');
  if (!/^https?:\/\//i.test(redirectUri)) throw new Error('回调地址需以 http:// 或 https:// 开头。');
  store[provider] = { appId, appSecret: appSecret || store[provider].appSecret, redirectUri };
  await atomicJson(AUTH_OAUTH_CONFIG_PATH,store);
  return publicOAuthProviders();
}

function buildOAuthAuthorizeUrl(provider, state) {
  const cfg = getOAuthProviderConfig(provider);
  if (!cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      code: 'oauth_not_configured',
      needsConfig: true,
      message: provider === 'qq'
        ? '尚未配置 QQ 互联授权凭证，请填写 QQ 互联应用的 APP ID 与 APP Key。'
        : '尚未配置微信开放平台授权凭证，请填写微信开放平台应用的 AppID 与 AppSecret。',
      providers: publicOAuthProviders(),
    };
  }
  const redirect = encodeURIComponent(cfg.redirectUri);
  let url = '';
  if (provider === 'qq') {
    url = `https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=${encodeURIComponent(cfg.appId)}&redirect_uri=${redirect}&state=${encodeURIComponent(state)}&scope=get_user_info`;
  } else {
    url = `https://open.weixin.qq.com/connect/qrconnect?appid=${encodeURIComponent(cfg.appId)}&redirect_uri=${redirect}&response_type=code&scope=snsapi_login&state=${encodeURIComponent(state)}#wechat_redirect`;
  }
  return { ok: true, url, redirectUri: cfg.redirectUri };
}

async function oauthFetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json, text/plain, */*' } });
    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      const m = text.match(/callback\s*\(\s*(\{[\s\S]*?\})\s*\)/);
      if (m) {
        try { data = JSON.parse(m[1]); } catch {}
      }
      if (!data) {
        const params = new URLSearchParams(text);
        if (params.get('access_token')) {
          data = Object.fromEntries(params.entries());
        } else {
          data = { raw: text.slice(0, 500) };
        }
      }
    }
    if (!data || typeof data !== 'object') data = { raw: text.slice(0, 500) };
    if (!resp.ok && !data.error && !data.errcode) data.error = `HTTP ${resp.status} ${resp.statusText}`;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function exchangeOAuthCodeForProfile(provider, code) {
  const cfg = getOAuthProviderConfig(provider);
  if (!cfg.appId || !cfg.appSecret) throw new Error('尚未配置该平台的授权凭证。');
  const redirect = encodeURIComponent(cfg.redirectUri);
  if (provider === 'qq') {
    const tokenUrl = `https://graph.qq.com/oauth2.0/token?grant_type=authorization_code&client_id=${encodeURIComponent(cfg.appId)}&client_secret=${encodeURIComponent(cfg.appSecret)}&code=${encodeURIComponent(code)}&redirect_uri=${redirect}&fmt=json`;
    const tokenData = await oauthFetchJson(tokenUrl);
    if (!tokenData.access_token) {
      throw new Error(`QQ 授权换取令牌失败：${tokenData.error_description || tokenData.error || tokenData.msg || '未知错误'}`);
    }
    const meData = await oauthFetchJson(`https://graph.qq.com/oauth2.0/me?access_token=${encodeURIComponent(tokenData.access_token)}&fmt=json`);
    if (!meData.openid) {
      throw new Error(`QQ 授权获取用户身份失败：${meData.error_description || meData.error || meData.msg || '未返回 openid'}`);
    }
    let nickname = 'QQ 用户';
    let avatar = '';
    try {
      const info = await oauthFetchJson(`https://graph.qq.com/user/get_user_info?access_token=${encodeURIComponent(tokenData.access_token)}&oauth_consumer_key=${encodeURIComponent(cfg.appId)}&openid=${encodeURIComponent(meData.openid)}`);
      if (info.ret === 0 || info.nickname) {
        nickname = String(info.nickname || nickname).slice(0, 30);
        avatar = String(info.figureurl_qq_2 || info.figureurl_qq_1 || info.figureurl_qq_1 || '').trim();
      }
    } catch {}
    return { provider: 'qq', openId: String(meData.openid), unionId: String(meData.unionid || ''), nickname, avatar };
  }
  const tokenData = await oauthFetchJson(`https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(cfg.appId)}&secret=${encodeURIComponent(cfg.appSecret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`);
  if (!tokenData.access_token || !tokenData.openid) {
    throw new Error(`微信授权换取令牌失败：${tokenData.errmsg || tokenData.error || '未知错误'}`);
  }
  let nickname = '微信用户';
  let avatar = '';
  let unionId = String(tokenData.unionid || '');
  try {
    const info = await oauthFetchJson(`https://api.weixin.qq.com/sns/userinfo?access_token=${encodeURIComponent(tokenData.access_token)}&openid=${encodeURIComponent(tokenData.openid)}`);
    if (!info.errcode) {
      nickname = String(info.nickname || nickname).slice(0, 30);
      avatar = String(info.headimgurl || '').trim();
      if (info.unionid) unionId = String(info.unionid);
    }
  } catch {}
  return { provider: 'wechat', openId: String(tokenData.openid), unionId, nickname, avatar };
}

function findOrCreateOAuthUser(profile) {
  const openIdField = profile.provider === 'qq' ? 'qqOpenId' : 'wechatOpenId';
  let user = authUsers.find((u) => String(u[openIdField] || '') === profile.openId);
  const now = new Date().toISOString();
  if (!user) {
    const prefix = profile.provider === 'qq' ? 'qq_' : 'wx_';
    const safeId = profile.openId.replace(/[^\w]/g, '').slice(0, 12) || randomUUID().slice(0, 8);
    let base = `${prefix}${safeId}`;
    let username = base;
    let n = 1;
    while (authUsers.some((u) => authUserIdentityFields(u).includes(username.toLowerCase()))) {
      username = `${base}_${n++}`;
    }
    user = {
      id: `u-${randomUUID().slice(0, 12)}`,
      username,
      accountType: profile.provider,
      displayName: (profile.nickname || (profile.provider === 'qq' ? 'QQ 用户' : '微信用户')).slice(0, 30),
      bio: '',
      avatar: profile.avatar || '',
      passwordHash: '',
      oauthProvider: profile.provider,
      [openIdField]: profile.openId,
      oauthUnionId: profile.unionId || '',
      createdAt: now,
      updatedAt: now,
    };
    authUsers.push(user);
  } else {
    if (!user.avatar && profile.avatar) user.avatar = profile.avatar;
    if (!user.displayName || user.displayName === user.username) user.displayName = (profile.nickname || user.displayName || user.username).slice(0, 30);
    user.oauthProvider = profile.provider;
    user[openIdField] = profile.openId;
    if (profile.unionId) user.oauthUnionId = profile.unionId;
    user.updatedAt = now;
  }
  return user;
}

async function completeOAuthAuthorization(provider, code) {
  if (!OAUTH_PROVIDERS.includes(provider)) throw new Error('不支持的授权平台。');
  if (!code) throw new Error('缺少授权码 code。');
  const profile = await exchangeOAuthCodeForProfile(provider, code);
  const user = findOrCreateOAuthUser(profile);
  const token = createAuthSession(user.id);
  await persistAuthStore();
  return { token, user: publicAuthUser(user) };
}

function extractOAuthCode(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const qCode = u.searchParams.get('code');
      if (qCode) return qCode;
      const hash = new URLSearchParams(String(u.hash || '').replace(/^#/, ''));
      return hash.get('code') || '';
    } catch { return ''; }
  }
  return raw;
}

/* -------------------------------------------------------------------------- */
/*  Persistent Settings, Research Library & Conversation Stores               */
/* -------------------------------------------------------------------------- */

const DEFAULT_SETTINGS = {
  harness: 'deepseek',
  permissionMode: 'ask',
  activeProfileId: null,
  profiles: [],
  mcpServers: [],
  researchRoot: USER_ROOT,
  preferences: {
    showUsage: true,
    showContextUsage: true,
    colorfulWidgets: true,
    showWeather: true,
    weatherCity: '北京',
    followUpBehavior: 'steer',
    speechLanguage: 'zh-CN',
  },
};

async function readSettings() {
  try {
    const raw = await readFile(SETTINGS_PATH, 'utf8');
    const settings = { ...DEFAULT_SETTINGS, ...decodeStore(raw) };
    // Retire only Studio's bundled service. User-defined servers stay intact.
    settings.mcpServers = (settings.mcpServers || []).filter(s => !(s.studioNative && s.name === 'qgis-mcp'));
    return settings;
  } catch (e) {
    if(e.code!=='ENOENT')throw e;
    return { ...DEFAULT_SETTINGS };
  }
}

async function saveSettings(patch) {
  const current = await readSettings();
  const next = {
    ...current,
    ...patch,
    preferences: {
      ...DEFAULT_SETTINGS.preferences,
      ...(current.preferences || {}),
      ...(patch.preferences || {}),
    },
  };
  await atomicJson(SETTINGS_PATH,next);
  return next;
}

async function readDeepSeekAuth() {
  try {
    const raw = await readFile(DEEPSEEK_AUTH_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveDeepSeekAuth(data) {
  if (!data) {
    if (existsSync(DEEPSEEK_AUTH_PATH)) await unlink(DEEPSEEK_AUTH_PATH);
    return;
  }
  await writeFile(DEEPSEEK_AUTH_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function discoverCodexCli() {
  const home = homedir();
  const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const candidates = [];

  // 1. OpenAI Codex Desktop
  const desktopBin = join(localAppData, 'OpenAI', 'Codex', 'bin');
  if (existsSync(desktopBin)) {
    try {
      const dirs = readdirSync(desktopBin)
        .map((d) => join(desktopBin, d))
        .filter((p) => {
          try { return statSync(p).isDirectory(); } catch { return false; }
        })
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      for (const d of dirs) candidates.push(join(d, 'codex.exe'));
    } catch {}
  }

  // 2. VS Code OpenAI ChatGPT / Codex extension (newest version first)
  const vscodeExt = join(home, '.vscode', 'extensions');
  if (existsSync(vscodeExt)) {
    try {
      const dirs = readdirSync(vscodeExt)
        .filter((d) => d.startsWith('openai.chatgpt-'))
        .map((d) => join(vscodeExt, d))
        .sort()
        .reverse();
      for (const d of dirs) {
        candidates.push(join(d, 'bin', 'windows-x86_64', 'codex.exe'));
      }
    } catch {}
  }

  // 3. Global npm / local bin
  candidates.push(
    join(appData, 'npm', 'codex.cmd'),
    join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
    join(home, '.local', 'bin', 'codex.exe'),
    join(home, '.bun', 'bin', 'codex.exe')
  );

  // 4. PATH entries
  for (const dir of String(process.env.PATH || '').split(';')) {
    const clean = dir.trim().replace(/^"|"$/g, '');
    if (clean) {
      candidates.push(join(clean, 'codex.exe'), join(clean, 'codex.cmd'));
    }
  }

  return candidates.find((p) => existsSync(p)) || '';
}

function detectWindowsProxy() {
  const existing = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (existing) return existing;
  if (process.platform !== 'win32') return '';
  try {
    const res = spawnSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable'],
      { encoding: 'utf8', windowsHide: true, timeout: 2500 }
    );
    if (!/0x1/i.test(res.stdout || '')) return '';
    const srv = spawnSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
      { encoding: 'utf8', windowsHide: true, timeout: 2500 }
    );
    const m = (srv.stdout || '').match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    if (!m) return '';
    let addr = m[1].trim();
    if (addr.includes('=')) {
      const httpsPart = addr.split(';').find((p) => /^https=/i.test(p)) || addr.split(';').find((p) => /^http=/i.test(p));
      addr = httpsPart ? httpsPart.split('=')[1] : addr.split(';')[0];
    }
    if (!addr) return '';
    if (!/^https?:\/\//i.test(addr)) addr = `http://${addr}`;
    return addr;
  } catch {
    return '';
  }
}

function openExternalUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return;
  try {
    if (process.platform === 'win32') {
      // Native Win32 ShellExecute via rundll32: passes URL as a single argv (zero shell `&` truncation, always pops foreground browser!)
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', String(url)], {
        detached: true,
        stdio: 'ignore',
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [String(url)], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [String(url)], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {}
}

async function saveAttachmentFile(filename, contentBase64) {
  const safeName = basename(filename || 'attachment.bin').replace(/[<>:"/\\|?*]/g, '_');
  const id = randomUUID().replace(/-/g, '').slice(0, 12);
  const target = join(ATTACHMENTS_DIR, `${id}_${safeName}`);
  const buf = Buffer.from(contentBase64, 'base64');
  await writeFile(target, buf);
  const ext = extname(safeName).toLowerCase();
  const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
  return { id, fileName: safeName, path: target, sizeBytes: buf.length, isImage };
}

/* --------------------- WorkProjects Store (Port of WorkProjects.cs) --------------------- */

// Per-user Windows DPAPI. Protect a complete settings store if it contains a credential.
// Existing plaintext installs are read without modification until the next explicit save.
function dpapi(text,operation){
  const script="Add-Type -AssemblyName System.Security; $ErrorActionPreference='Stop'; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $o=[Security.Cryptography.ProtectedData]::"+operation+"($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($o))";
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{input:text,encoding:'utf8',timeout:12000,windowsHide:true,maxBuffer:16*1024*1024});
  if(r.status!==0||!r.stdout)throw Error('当前 Windows 用户无法读写受保护的凭据。原配置已保留。');
  return r.stdout;
}
const storeCache=new Map();
function decodeStore(raw){
  const parsed=JSON.parse(raw);
  if(!parsed.dpapiV1)return parsed;
  if(!storeCache.has(raw)){
    const plain=Buffer.from(dpapi(parsed.dpapiV1,'Unprotect'),'base64').toString('utf8');
    if(storeCache.size>=4)storeCache.clear();
    storeCache.set(raw,plain);
  }
  return JSON.parse(storeCache.get(raw));
}
function encodeStore(value){
  let secret=false;
  const raw=JSON.stringify(value,(k,v)=>{
    if(/^(apiKey|appSecret|accessToken|refreshToken|password|authorization)$/i.test(k)&&v)secret=true;
    return v;
  },2);
  return process.platform==='win32'&&secret ? JSON.stringify({dpapiV1:dpapi(Buffer.from(raw).toString('base64'),'Protect')}) : raw;
}
async function atomicJson(path,value) {
  const temp=path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temp,encodeStore(value),{encoding:'utf8',mode:0o600,flag:'wx'});
    await rename(temp,path);
  } finally {await unlink(temp).catch(()=>{});}
}

async function readProjectsStore() {
  try {
    const raw = await readFile(PROJECTS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      activeId: parsed.activeId ?? null,
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
    };
  } catch (err) {
    if(err.code!=='ENOENT') throw err;
    const defaultProj = {
      id: 'proj_gis_studio',
      name: basename(USER_ROOT),
      researchRoot: USER_ROOT,
      geodatabases: [],
    };
    const initial = { activeId: defaultProj.id, projects: [defaultProj] };
    await writeFile(PROJECTS_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
}

async function writeProjectsStore(store) {
  await atomicJson(PROJECTS_PATH,store);
  return store;
}

async function scanGeodatabases(root) {
  const gdbs = [];
  try {
    const entries = await readdir(root, { withFileTypes: true });
    for (const ent of entries) {
      const ext = extname(ent.name).toLowerCase();
      if ((ext === '.gdb' && ent.isDirectory()) || ['.gpkg', '.mdb', '.sde'].includes(ext)) {
        gdbs.push(join(root, ent.name));
      }
    }
  } catch {
    // ignore permission errors
  }
  return gdbs;
}

function browseWindowsFolder(initialDir) {
  return new Promise((resolvePath, rejectPath) => {
    const startDir = existsSync(String(initialDir || '')) ? String(initialDir) : STUDIO_ROOT;
    // Prefer modern Windows 10/11 Explorer folder dialog (IFileOpenDialog via Python Tk 8.6.13+ HiDPI TopMost)
    const pyScript = [
      'import ctypes, sys, tkinter as tk',
      'from tkinter import filedialog',
      'try:',
      '    ctypes.windll.shcore.SetProcessDpiAwareness(1)',
      'except Exception:',
      '    pass',
      'root = tk.Tk()',
      'root.withdraw()',
      'root.attributes("-topmost", True)',
      'root.update()',
      'chosen = filedialog.askdirectory(parent=root, initialdir=sys.argv[1], title="选择文件夹 / Select Folder", mustexist=True)',
      'root.destroy()',
      'if chosen:',
      '    print(chosen)',
    ].join('\n');

    const pyExe = process.env.GIS_STUDIO_PYTHON && existsSync(process.env.GIS_STUDIO_PYTHON)
      ? process.env.GIS_STUDIO_PYTHON
      : 'python';

    const child = spawn(pyExe, ['-c', pyScript, startDir], {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.stderr.on('data', (d) => (err += d.toString('utf8')));
    child.on('error', () => {
      // Modern Explorer fallback via WinForms OpenFileDialog (never legacy XP FolderBrowserDialog)
      const safeInit = startDir.replace(/'/g, "''");
      const psFallback = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择文件夹'
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = '选择此文件夹'
if (Test-Path '${safeInit}') { $dlg.InitialDirectory = '${safeInit}' }
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Split-Path -Path $dlg.FileName -Parent }
`;
      const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', psFallback], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let pOut = '';
      ps.stdout.on('data', (d) => (pOut += d.toString('utf8')));
      ps.on('error', rejectPath);
      ps.on('close', () => resolvePath(pOut.trim() || null));
    });
    child.on('close', (code) => {
      if (code !== 0 && !out.trim() && err.trim()) {
        rejectPath(new Error(err.trim()));
      } else {
        const picked = out.trim().replace(/\//g, '\\');
        resolvePath(picked || null);
      }
    });
  });
}

async function fetchWeatherForCity(cityName = '北京') {
  const q = String(cityName || '北京').trim() || '北京';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=zh&format=json`;
    const geoRes = await fetch(geoUrl, { signal: ctrl.signal });
    if (geoRes.ok) {
      const geo = await geoRes.json();
      const loc = geo?.results?.[0];
      if (loc) {
        const fcUrl = `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`;
        const fcRes = await fetch(fcUrl, { signal: ctrl.signal });
        if (fcRes.ok) {
          const fc = await fcRes.json();
          const cur = fc?.current || {};
          return {
            city: loc.name || q,
            admin: loc.admin1 || loc.country || '',
            temperature: cur.temperature_2m ?? null,
            humidity: cur.relative_humidity_2m ?? null,
            windSpeed: cur.wind_speed_10m ?? null,
            weatherCode: cur.weather_code ?? 0,
            updatedAt: new Date().toISOString(),
          };
        }
      }
    }
  } catch {
    // Fallback below when offline or open-meteo is unreachable
  } finally {
    clearTimeout(timer);
  }
  return {
    city: q,
    admin: '',
    temperature: null,
    humidity: null,
    windSpeed: null,
    weatherCode: 0,
    updatedAt: new Date().toISOString(),
  };
}

function classifyLibraryKind(filename) {
  const ext = extname(filename).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tif', '.tiff'].includes(ext)) return 'image';
  if (['.csv', '.tsv', '.xlsx', '.xls'].includes(ext)) return 'table';
  if (['.pdf', '.docx', '.doc', '.txt', '.md', '.rmd', '.py', '.json', '.geojson'].includes(ext)) return 'document';
  return 'other';
}

async function readLibraryIndex() {
  try {
    const raw = await readFile(LIBRARY_INDEX_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

async function writeLibraryIndex(items) {
  await writeFile(LIBRARY_INDEX_PATH, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
}

function resolveLibraryFile(entry) {
  return join(LIBRARY_FILES_DIR, entry.id, entry.fileName);
}

async function searchLibrary({ query = '', kind = '' } = {}) {
  const items = await readLibraryIndex();
  const q = String(query || '').trim().toLowerCase();
  const k = String(kind || '').trim().toLowerCase();
  const filtered = items
    .filter((item) => (!k || item.kind === k) && (!q || `${item.title} ${item.fileName}`.toLowerCase().includes(q)))
    .sort((a, b) => String(b.addedUtc || '').localeCompare(String(a.addedUtc || '')))
    .map((item) => {
      const filePath = resolveLibraryFile(item);
      return { ...item, path: filePath, exists: existsSync(filePath) };
    });
  return { items: filtered, total: filtered.length };
}

async function importLibraryFile(filename, contentBase64) {
  const safeName = basename(filename || 'unnamed.txt').replace(/[<>:"/\\|?*]/g, '_');
  const id = randomUUID().replace(/-/g, '');
  const dir = join(LIBRARY_FILES_DIR, id);
  await mkdir(dir, { recursive: true });
  const target = join(dir, safeName);
  const buf = Buffer.from(contentBase64, 'base64');
  await writeFile(target, buf);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const entry = {
    id,
    title: safeName,
    fileName: safeName,
    kind: classifyLibraryKind(safeName),
    sizeBytes: buf.length,
    sha256,
    addedUtc: new Date().toISOString(),
  };
  const items = await readLibraryIndex();
  items.unshift(entry);
  await writeLibraryIndex(items);
  return { ...entry, path: target, exists: true };
}

async function readLibraryItemContent(id, maxChars = 16000) {
  const items = await readLibraryIndex();
  const entry = items.find((i) => i.id === id);
  if (!entry) throw new Error(`Library item not found: ${id}`);
  const filePath = resolveLibraryFile(entry);
  if (!existsSync(filePath)) throw new Error(`Stored file missing: ${entry.fileName}`);
  const ext = extname(entry.fileName).toLowerCase();
  if (['.txt', '.md', '.csv', '.tsv', '.json', '.geojson', '.py', '.rmd', '.xml', '.yml', '.yaml'].includes(ext)) {
    const text = await readFile(filePath, 'utf8');
    return {
      entry,
      contentType: 'text',
      text: text.slice(0, maxChars),
      truncated: text.length > maxChars,
      totalLength: text.length,
    };
  }
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    const buf = await readFile(filePath);
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
    return {
      entry,
      contentType: 'image',
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      path: filePath,
    };
  }
  // For PDF/DOCX/XLSX, return metadata + path so Python/kernel tools can parse with pypdf/openpyxl/python-docx
  return {
    entry,
    contentType: 'binary',
    path: filePath,
    note: `Binary document located at ${filePath}. Use gis_run_python or read tools to parse tables/text.`,
  };
}

async function removeLibraryItem(id) {
  const items = await readLibraryIndex();
  const entry = items.find((i) => i.id === id);
  if (!entry) return;
  const next = items.filter((i) => i.id !== id);
  await writeLibraryIndex(next);
  await rm(join(LIBRARY_FILES_DIR, id), { recursive: true, force: true });
}

async function listConversations() {
  const names = await readdir(CONV_DIR);
  const out = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(CONV_DIR, name), 'utf8');
      out.push(JSON.parse(raw));
    } catch {
      // skip corrupt
    }
  }
  out.sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return String(b.updatedUtc || '').localeCompare(String(a.updatedUtc || ''));
  });
  return out;
}

async function saveConversation(conv) {
  const id = String(conv.id || randomUUID());
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  const record = { ...conv, id: safeId, updatedUtc: new Date().toISOString() };
  await writeFile(join(CONV_DIR, `${safeId}.json`), JSON.stringify(record, null, 2), 'utf8');
  return record;
}

async function deleteConversation(id) {
  const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
  const p = join(CONV_DIR, `${safeId}.json`);
  if (existsSync(p)) await unlink(p);
}

/* -------------------------------------------------------------------------- */
/*  Knowledge Projects (Generative 3D Learning Studio)                        */
/* -------------------------------------------------------------------------- */

const LEARNING_PROJECTS_DIR = join(DATA_DIR, 'learning-projects');
const LEARNING_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function learningProjectFilePath(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('缺少知识项目 ID');
  return join(LEARNING_PROJECTS_DIR, `${safe}.json`);
}

function summarizeLearningProject(project) {
  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  const active = scenes.find((s) => s.id === project.activeSceneId) || scenes[scenes.length - 1] || null;
  return {
    id: project.id,
    name: project.name,
    description: project.description || '',
    createdAt: project.createdAt || null,
    updatedAt: project.updatedAt || null,
    activeSceneId: active ? active.id : null,
    activeSceneTitle: active?.scene?.title || '',
    activeSceneSubject: active?.scene?.subject || '',
    sceneCount: scenes.length,
    scenes: scenes.map((s) => ({
      id: s.id,
      title: s.scene?.title || s.title || '未命名可视化',
      subject: s.scene?.subject || 'other',
      prompt: s.prompt || '',
      createdAt: s.createdAt || null,
      updatedAt: s.updatedAt || null,
      formulaCount: Array.isArray(s.scene?.formulaCards) ? s.scene.formulaCards.length : 0,
      stepCount: Array.isArray(s.scene?.steps) ? s.scene.steps.length : 0,
    })),
  };
}

async function listLearningProjects() {
  await mkdir(LEARNING_PROJECTS_DIR, { recursive: true });
  const names = await readdir(LEARNING_PROJECTS_DIR).catch(() => []);
  const out = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(LEARNING_PROJECTS_DIR, name), 'utf8');
      const project = JSON.parse(raw);
      if (project && project.id && project.name) out.push(summarizeLearningProject(project));
    } catch {}
  }
  out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return out;
}

async function readLearningProject(id) {
  const file = learningProjectFilePath(id);
  if (!existsSync(file)) throw new Error('知识项目不存在或已被删除');
  const raw = await readFile(file, 'utf8');
  const project = JSON.parse(raw);
  if (!project || typeof project !== 'object') throw new Error('知识项目文件损坏');
  if (!Array.isArray(project.scenes)) project.scenes = [];
  return project;
}

async function saveLearningProject(project) {
  await mkdir(LEARNING_PROJECTS_DIR, { recursive: true });
  const record = { ...project, updatedAt: new Date().toISOString() };
  await writeFile(learningProjectFilePath(record.id), JSON.stringify(record, null, 2), 'utf8');
  return record;
}

async function createLearningProjectRecord({ name, description } = {}) {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('请填写知识项目名称');
  const now = new Date().toISOString();
  const project = {
    id: `lp-${randomUUID().slice(0, 8)}`,
    name: cleanName,
    description: String(description || '').trim().slice(0, 600),
    createdAt: now,
    updatedAt: now,
    activeSceneId: null,
    scenes: [],
  };
  return await saveLearningProject(project);
}

async function deleteLearningProjectRecord(id) {
  const file = learningProjectFilePath(id);
  if (existsSync(file)) await unlink(file);
  return { ok: true, id };
}

async function generateSceneIntoProject(body = {}) {
  let project = null;
  const requestedProjectId = String(body.projectId || '').trim();
  if (requestedProjectId && LEARNING_PROJECT_ID_RE.test(requestedProjectId)) {
    try { project = await readLearningProject(requestedProjectId); } catch {}
  }
  if (!project) {
    const fallbackId = String(workbenchUiState.activeLearningProjectId || '').trim();
    if (fallbackId && LEARNING_PROJECT_ID_RE.test(fallbackId)) {
      try { project = await readLearningProject(fallbackId); } catch {}
    }
  }
  if (!project) {
    const all = await listLearningProjects();
    if (all.length) {
      try { project = await readLearningProject(all[0].id); } catch {}
    }
  }
  if (!project) {
    const promptText = String(body.prompt || '').trim();
    const autoName = promptText ? `知识项目 · ${promptText.replace(/\s+/g, ' ').slice(0, 20)}` : '我的知识项目';
    project = await createLearningProjectRecord({ name: autoName, description: '由工作台智能体在学习台自动创建的知识项目' });
  }

  const prompt = String(body.prompt || '').trim();
  if (!prompt) throw new Error('缺少可视化需求描述');
  if (prompt.length > 4000) throw new Error('描述过长，请精简到 4000 字以内');

  const mode = body.mode === 'replace' || body.mode === 'update' ? 'replace' : 'new';
  const targetSceneId = String(body.sceneId || body.currentSceneId || project.activeSceneId || '').trim();
  const existing = project.scenes.find((s) => s.id === targetSceneId) || null;
  const currentScene = mode === 'replace' && existing?.scene ? existing.scene : (body.currentScene && typeof body.currentScene === 'object' ? body.currentScene : null);

  const result = await generateLearningSceneWithModel({
    prompt,
    locale: body.locale || workbenchUiState.locale || 'zh',
    currentScene,
  });
  const now = new Date().toISOString();
  const sceneId = mode === 'replace' && existing ? existing.id : `ls-${randomUUID().slice(0, 8)}`;
  const entry = {
    id: sceneId,
    title: result.scene.title,
    prompt,
    model: result.model || '',
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    scene: result.scene,
  };
  if (mode === 'replace' && existing) {
    const idx = project.scenes.indexOf(existing);
    project.scenes[idx] = entry;
  } else {
    project.scenes.push(entry);
  }
  if (project.scenes.length > 30) project.scenes = project.scenes.slice(-30);
  project.activeSceneId = sceneId;
  project.updatedAt = now;
  project = await saveLearningProject(project);

  const summary = summarizeLearningProject(project);
  broadcastEvent({ type: 'event', event: 'host_learning_scene_updated', projectId: project.id, sceneId, project: summary });
  return { project, sceneEntry: entry, summary, model: result.model || '' };
}

/* -------------------------------------------------------------------------- */
/*  GIS Studio Host Tools (exposed to Monster Hero Agent Kernel)              */
/* -------------------------------------------------------------------------- */

const HOST_TOOLS = [
  {
    name: 'gis_list_layers',
    description:
      'List all spatial vector and raster layers currently loaded in the GIS Studio MapLibre viewport, including CRS, feature/pixel count, bounds, columns, and summary stats.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'gis_inspect_layer',
    description: 'Inspect detailed schema, numeric column statistics, and sample attribute rows of a loaded layer by name or ID.',
    parameters: {
      type: 'object',
      properties: {
        layer: { type: 'string', description: 'Layer name or layer ID' },
        limit: { type: 'integer', description: 'Max sample rows to return (default 10)' },
      },
      required: ['layer'],
    },
  },
  {
    name: 'gis_run_python',
    description:
      'Execute Python geospatial code inside GIS Studio Python kernel (pre-loaded with geopandas as gpd, pandas as pd, numpy as np, shapely, pyproj, rasterio, studio). Calling studio.add_layer(...) or studio.add_raster(...) updates the live MapLibre canvas immediately.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Runnable Python geospatial script' },
        reset: { type: 'boolean', description: 'Whether to reset kernel variables/layers before running' },
      },
      required: ['code'],
    },
  },
  {
    name: 'gis_run_r',
    description:
      'Execute R spatial analysis code via local Rscript (sf, terra, spdep, ggplot2). Call studio_push_layer(sf_obj, name="...", color="...") to push sf layers onto the GIS Studio map canvas.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'R code to execute' },
      },
      required: ['code'],
    },
    permissionCategory: 'execute',
  },
  {
    name: 'gis_list_workspace_data',
    description:
      'List all spatial datasets (.shp, .gdb feature classes, .gpkg, .geojson, .tif, .csv) in the currently opened GIS Studio workspace folder.',
    parameters: { type: 'object', properties: {} },
    permissionCategory: 'read',
  },
  {
    name: 'gis_load_file',
    description:
      'Load a local spatial dataset (.shp, .geojson, .gpkg, .tif, .csv, or .gdb layer) from the workspace directly onto the GIS Studio map canvas and left Layers panel.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute file path to load' },
        name: { type: 'string', description: 'Optional display layer name' },
        subLayer: { type: 'string', description: 'Optional layer name inside .gdb or .gpkg container' },
      },
      required: ['path'],
    },
    permissionCategory: 'read',
  },
  {
    name: 'gis_list_scripts',
    description: 'List all Python spatial analysis scripts saved in the GIS Studio workspace.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'gis_read_script',
    description: 'Read the full Python source code of a workspace script by filename.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Script filename, e.g. 03_raster_ndvi_dem.py' } },
      required: ['name'],
    },
  },
  {
    name: 'gis_write_script',
    description: 'Save or update a Python (.py), R (.R), or Jupyter Notebook (.ipynb) script in the GIS Studio workspace.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Filename ending in .py, .R, or .ipynb' },
        content: { type: 'string', description: 'Full file content' },
      },
      required: ['name', 'content'],
    },
  },
  {
    name: 'gis_write_notebook',
    description:
      'Create or update a real Jupyter Notebook (.ipynb) in the GIS Studio workspace with Markdown and runnable Python/GEE/R cells (e.g. GEE Sentinel-2 analysis using `import ee` + `Map.addLayer` + `Map.centerObject`), and optionally execute its cells onto the live map.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Notebook filename ending in .ipynb, e.g. gee_sentinel2_analysis.ipynb' },
        cells: {
          type: 'array',
          description: 'Ordered list of cells: { type: "markdown"|"code", source: string, language?: "python"|"r" }',
          items: { type: 'object' },
        },
        runAll: { type: 'boolean', description: 'If true, execute code cells immediately and push layers to the live map.' },
      },
      required: ['name', 'cells'],
    },
  },
  {
    name: 'gee_search_datasets',
    description: 'Search Google Earth Engine remote sensing datasets (Sentinel-1/2, Landsat LST, Dynamic World, WorldCover, LCZ, WorldPop, SRTM DEM, MODIS, ERA5).',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Keyword such as sentinel, lst, lcz, dem, population, sar.' } },
      required: [],
    },
  },
  {
    name: 'gee_run_code',
    description:
      'Execute GEE Python (`import ee`, `geemap.Map()`, `Map.addLayer(img, vis, name)`, `Map.centerObject(roi, 11)`) in the live GIS Studio kernel and push live GEE cloud tiles onto the GEE Interactive Map.',
    parameters: {
      type: 'object',
      properties: { code: { type: 'string', description: 'Runnable GEE Python script' } },
      required: ['code'],
    },
  },
  {
    name: 'gee_inspect_asset',
    description: 'Inspect a GEE Asset / Dataset ID via ee.data.getAsset() to check bands, properties, and metadata.',
    parameters: {
      type: 'object',
      properties: { assetId: { type: 'string', description: 'e.g. COPERNICUS/S2_SR_HARMONIZED' } },
      required: ['assetId'],
    },
  },
  {
    name: 'gee_inspect_point',
    description: 'Query real GEE cloud pixel band values at (lon, lat) across active GEE layers using ee.Image.reduceRegion.',
    parameters: {
      type: 'object',
      properties: {
        lon: { type: 'number' },
        lat: { type: 'number' },
        scale: { type: 'integer', description: 'Scale in meters (default 30)' },
      },
      required: ['lon', 'lat'],
    },
  },
  {
    name: 'gee_export_geotiff',
    description: 'Clip and download an active GEE Map layer via getDownloadURL into workspace GeoTIFF, push to map, and archive into Results Vault.',
    parameters: {
      type: 'object',
      properties: {
        layerName: { type: 'string', description: 'Active GEE layer name added via Map.addLayer' },
        bounds: { type: 'array', items: { type: 'number' }, description: 'Optional [west, south, east, north]' },
        scale: { type: 'integer', description: 'Export resolution in meters (default 30)' },
      },
      required: ['layerName'],
    },
  },
  {
    name: 'gis_search_library',
    description: 'Search the persistent GIS Studio Research Library (PDF papers, Word docs, Excel/CSV tables, images, notes) by keyword or kind.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional filename/title keyword' },
        kind: { type: 'string', description: 'Optional filter: image, document, table, other' },
      },
      required: [],
    },
  },
  {
    name: 'gis_read_library_item',
    description: 'Read text content or file path of a Research Library item by its entry id.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Library entry id returned by gis_search_library' },
      },
      required: ['id'],
    },
  },
  {
    name: 'gis_render_3d',
    description: 'Render a thematic 3D visualization (3D prism extrusion or 3D spike columns) for a map layer and numeric attribute (e.g. population density, building height, SHAP contribution), automatically switching the map to 3D pitch.',
    parameters: {
      type: 'object',
      properties: {
        layerName: { type: 'string', description: 'Loaded map layer name' },
        heightField: { type: 'string', description: 'Numeric field mapped to 3D height' },
        colorField: { type: 'string', description: 'Optional independent field mapped to color ramp (bivariate 3D)' },
        ramp: { type: 'string', description: 'Color ramp: YlOrRd, Viridis, Plasma, RdYlGn, Blues, Spectral' },
        scale: { type: 'number', description: 'Height multiplier (default auto)' },
      },
      required: ['layerName', 'heightField'],
    },
  },
  {
    name: 'gis_fishnet_extract',
    description: 'Generate a metric fishnet / hexagonal grid over a study layer and extract zonal statistics from loaded raster/vector layers onto each cell.',
    parameters: {
      type: 'object',
      properties: {
        boundaryLayer: { type: 'string', description: 'Boundary or reference layer name' },
        cellSizeMeters: { type: 'number', description: 'Grid resolution in meters, e.g. 500 or 1000' },
        gridShape: { type: 'string', description: 'square or hex' },
        sourceLayers: { type: 'array', items: { type: 'string' }, description: 'Raster/vector layers to sample' },
        outputName: { type: 'string', description: 'Output fishnet layer name' },
      },
      required: ['boundaryLayer'],
    },
  },
  {
    name: 'gis_ml_shap',
    description: 'Run XGBoost / Random Forest / LightGBM + SHAP explainability on a loaded layer or CSV/XLSX table, producing 300 DPI scatter, residual, and SHAP figures and optionally mapping predictions, residuals, and SHAP contributions onto the map.',
    parameters: {
      type: 'object',
      properties: {
        layerName: { type: 'string', description: 'Loaded map layer name (optional if tablePath is provided)' },
        tablePath: { type: 'string', description: 'Workspace CSV/XLSX file path (optional if layerName is provided)' },
        target: { type: 'string', description: 'Target numeric column to predict' },
        features: { type: 'array', items: { type: 'string' }, description: 'Feature column names (optional; auto-selects numeric columns)' },
        modelType: { type: 'string', description: 'xgboost, random_forest, lightgbm, or ridge' },
        mapToCanvas: { type: 'boolean', description: 'Push prediction, residual, and top SHAP maps to canvas' },
      },
      required: ['target'],
    },
  },
  {
    name: 'gis_list_toolbox',
    description: 'List all GIS Studio analysis toolbox categories (vector, rs, analytics, terrain_3d, native_mcp) and their registered tools (built-in, upgraded, and custom AI-created tools).',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Optional category filter: vector | rs | analytics | terrain_3d | native_mcp' },
      },
    },
  },
  {
    name: 'gis_create_toolbox_tool',
    description: 'Create and register a brand-new reusable, upgradable Python analysis tool directly into any GIS Studio Toolbox category (vector, rs, analytics, terrain_3d, native_mcp). The UI immediately refreshes with a dynamic parameter form generated from paramsSchema.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Display name of the tool (e.g. "城市热岛时空分异诊断")' },
        nameEn: { type: 'string', description: 'Optional English name' },
        category: { type: 'string', description: 'Category ID: vector | rs | analytics | terrain_3d | native_mcp' },
        subcategory: { type: 'string', description: 'Optional subcategory label (e.g. "AI 定制分析")' },
        desc: { type: 'string', description: 'Brief description of what the tool computes' },
        paramsSchema: {
          type: 'array',
          description: 'Declarative UI parameter definitions: [{key, label, type: "vector_layer"|"raster_layer"|"field"|"fields_multi"|"number"|"text"|"select"|"boolean"|"table_path", default, options?, sourceParam?, required?}]',
          items: { type: 'object' },
        },
        code: {
          type: 'string',
          description: 'Executable Python source code reading PARAMS[...] and using studio.get_layer / studio.get_raster_array / studio.load_analysis_table / studio.add_layer / studio.add_raster / studio.emit_analytics(...).',
        },
        author: { type: 'string', description: 'Optional author/agent name' },
      },
      required: ['name', 'category', 'code'],
    },
  },
  {
    name: 'gis_update_toolbox_tool',
    description: 'Upgrade or modify the Python source code of an existing built-in or custom GIS Studio Toolbox tool. Persists cleanly so every future run uses the upgraded implementation.',
    parameters: {
      type: 'object',
      properties: {
        toolId: { type: 'string', description: 'Target tool ID (from gis_list_toolbox)' },
        code: { type: 'string', description: 'New complete Python source code for the tool' },
      },
      required: ['toolId', 'code'],
    },
  },
  {
    name: 'gis_run_toolbox_tool',
    description: 'Execute a GIS Studio Toolbox tool by toolId and params, updating the map canvas and Analytics Results window live.',
    parameters: {
      type: 'object',
      properties: {
        toolId: { type: 'string', description: 'Tool ID to run' },
        params: { type: 'object', description: 'Parameter key-value map matching tool paramsSchema' },
      },
      required: ['toolId'],
    },
  },
  {
    name: 'gis_get_ui_state',
    description: 'Return the current workbench navigation state (active activity panel, layout mode, right dock tab, theme, locale, active knowledge project and scene).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'learning_list_projects',
    description:
      '【生成式 3D 学习台 / Generative 3D Learning Studio】List all knowledge projects (知识项目) created by the user, including each project id, name, description and number of saved 3D visualizations. Use this to resolve the project the user is talking about.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'learning_get_project',
    description:
      '【生成式 3D 学习台】Read a knowledge project (defaults to the currently open project in the Learning Studio) with its saved visualizations and the active 3D scene metadata. Call this before modifying or extending the current visualization.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Knowledge project id (lp-...). Omit to use the active project.' },
      },
      required: [],
    },
  },
  {
    name: 'learning_create_project',
    description:
      '【生成式 3D 学习台】Create a new knowledge project (知识项目) in the Learning Studio so the user can collect visualizations under a topic. Returns the new project id.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Project name, e.g. 遥感物理基础' },
        description: { type: 'string', description: 'Optional project goal / scope' },
      },
      required: ['name'],
    },
  },
  {
    name: 'learning_generate_scene',
    description:
      '【生成式 3D 学习台 · 核心可视化工具】Generate a complete interactive Three.js teaching/visualization scene for the active knowledge project and show it immediately in the Learning Studio canvas. Use this WHENEVER the user in the Learning Studio asks to visualize / explain / understand any concept, principle, mechanism, mathematical formula, remote-sensing physics, urban climate process, algorithm or structure (or asks to modify/extend the current 3D scene). You only need to pass a rich, self-contained visualization brief in prompt; the tool designs geometry, animated variables, step-by-step explanation, formula cards and a quick check, saves the scene into the project and updates the canvas. Returns a compact summary (scene id, title, steps, formulas) — do not re-output the whole scene JSON.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Detailed visualization brief: what concept/formula to show, which elements/regions/rays/vectors to construct, which parameters should be adjustable, what formulas to explain, and the learner level. Written in the user language.',
        },
        projectId: { type: 'string', description: 'Target knowledge project id (lp-...). Omit to use the currently open project; auto-creates one if none exists.' },
        mode: {
          type: 'string',
          description: '"new" (default) creates a new visualization in the project; "replace" updates/re-renders the active visualization in place.',
        },
        sceneId: { type: 'string', description: 'For mode="replace": target scene id. Omit to replace the active scene.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'gis_ui_navigate',
    description: 'Navigate/control the GIS Studio workbench UI: open any left activity interface (explorer/search/layers/toolbox/remote/mechanism/library/plugins/r_panel), switch layout mode (split/code/map), right dock tab (agent/catalog/vault/symbology), mechanism lab topic, theme, language, or open settings.',
    parameters: {
      type: 'object',
      properties: {
        activity: { type: 'string', description: 'explorer | search | layers | toolbox | remote | mechanism | library | plugins | r_panel' },
        leftOpen: { type: 'boolean', description: 'Open (true) or collapse (false) the left sidebar' },
        layoutMode: { type: 'string', description: 'split | code | map' },
        rightTab: { type: 'string', description: 'agent | catalog | vault | symbology' },
        rightOpen: { type: 'boolean' },
        mechanismTopic: { type: 'string', description: '生成式 3D 学习台中要打开的知识项目 id（lp-...），留空则只切换到学习台界面' },
        theme: { type: 'string', description: 'dark | light' },
        locale: { type: 'string', description: 'zh | en' },
        openSettings: { type: 'boolean', description: 'Open the agent/model/settings panel' },
      },
    },
  },
  {
    name: 'gis_workspace_catalog',
    description: 'Scan and return the Data Catalog of the current workspace: spatial vector/raster/table files, scripts and folders.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'gis_search_workspace',
    description: 'Full-text/file-name search across the current GIS Studio workspace (scripts, notebooks, notes, data files) for the Explorer/Search interfaces.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keyword (file name or file content)' },
        limit: { type: 'integer', description: 'Max matched files (default 30)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'gis_remove_layer',
    description: 'Remove a layer from the live map canvas by layerId or layer name.',
    parameters: {
      type: 'object',
      properties: { layerId: { type: 'string' }, name: { type: 'string' } },
    },
  },
  {
    name: 'gis_reorder_layers',
    description: 'Reorder live map layers (top to bottom) by a list of layer IDs or names.',
    parameters: {
      type: 'object',
      properties: { order: { type: 'array', items: { type: 'string' }, description: 'Layer IDs or names in desired order' } },
      required: ['order'],
    },
  },
  {
    name: 'gis_list_vault',
    description: 'List archived analysis results in the Results Vault (figures, tables, code, spatial layers).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'gis_load_vault_item',
    description: 'Load a Results Vault spatial result back onto the live map canvas.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Vault item id' } },
      required: ['id'],
    },
  },
  {
    name: 'gis_export_vault',
    description: 'Export selected Results Vault items as a ZIP archive.',
    parameters: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' } } },
      required: ['ids'],
    },
  },
  {
    name: 'gis_list_library',
    description: 'List or search the persistent Research Library (papers, documents, tables, images).',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, kind: { type: 'string' } },
    },
  },
  {
    name: 'gis_list_remote_hosts',
    description: 'List configured SSH hosts and local WSL distributions for the Remote Explorer interface.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'gis_remote_exec',
    description: 'Execute a shell command on a configured SSH host or WSL distribution (Remote Explorer).',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'ssh | wsl' },
        alias: { type: 'string', description: 'SSH host alias (for ssh)' },
        distro: { type: 'string', description: 'WSL distribution name (for wsl)' },
        command: { type: 'string', description: 'Shell command to run' },
        cwd: { type: 'string' },
      },
      required: ['target', 'command'],
    },
  },
];

async function fetchEngine(path, init) {
  const headers = new Headers(init?.headers);
  if (sessionKey) headers.set('X-GIS-Token', sessionKey);
  const res = await fetch(`${GIS_ENGINE_URL}${path}`, { ...init, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || `GIS Engine HTTP ${res.status}`);
  return data;
}

async function executeHostTool(name, args = {}) {
  switch (name) {
    case 'gis_list_layers': {
      const data = await fetchEngine('/layers');
      const layers = (data.layers || []).map((l) => ({
        id: l.id,
        name: l.name,
        layerType: l.layerType,
        geomType: l.geomType,
        crs: l.crs,
        featureCount: l.featureCount,
        bounds: l.bounds,
        columns: l.columns,
        numericColumns: l.numericColumns,
        columnStats: l.columnStats,
        rasterStats: l.raster?.stats
          ? {
              min: l.raster.stats.min,
              max: l.raster.stats.max,
              mean: l.raster.stats.mean,
              std: l.raster.stats.std,
              width: l.raster.stats.width,
              height: l.raster.stats.height,
              cmap: l.raster.stats.cmap,
            }
          : undefined,
      }));
      return { count: layers.length, layers };
    }
    case 'gis_inspect_layer': {
      const data = await fetchEngine('/layers');
      const target = String(args.layer || '').toLowerCase();
      const found = (data.layers || []).find(
        (l) => l.id.toLowerCase() === target || l.name.toLowerCase() === target || l.name.toLowerCase().includes(target)
      );
      if (!found) throw new Error(`Layer not found: ${args.layer}`);
      const limit = Math.max(1, Math.min(30, Number(args.limit) || 10));
      return {
        id: found.id,
        name: found.name,
        layerType: found.layerType,
        geomType: found.geomType,
        crs: found.crs,
        featureCount: found.featureCount,
        bounds: found.bounds,
        columns: found.columns,
        numericColumns: found.numericColumns,
        columnStats: found.columnStats,
        sampleRows: (found.rows || []).slice(0, limit),
      };
    }
    case 'gis_run_python': {
      const res = await fetchEngine('/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: String(args.code || ''), reset: Boolean(args.reset) }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [], elapsedMs: res.elapsedMs, mapViewHint: res.mapViewHint || null });
      }
      return {
        ok: res.ok,
        elapsedMs: res.elapsedMs,
        stdout: res.stdout,
        stderr: res.stderr,
        error: res.error,
        layerCount: (res.layers || []).length,
        layers: (res.layers || []).map((l) => ({
          id: l.id,
          name: l.name,
          layerType: l.layerType,
          geomType: l.geomType,
          featureCount: l.featureCount,
          crs: l.crs,
        })),
      };
    }
    case 'gis_run_r': {
      const res = await fetchEngine('/execute-r', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: String(args.code || '') }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [], elapsedMs: res.elapsedMs, mapViewHint: res.mapViewHint || null });
      }
      return {
        ok: res.ok,
        elapsedMs: res.elapsedMs,
        stdout: res.stdout,
        stderr: res.stderr,
        error: res.error,
        plotCount: (res.images || []).length,
        layerCount: (res.layers || []).length,
      };
    }
    case 'gis_list_workspace_data':
      return await fetchEngine('/catalog');
    case 'gis_load_file': {
      const res = await fetchEngine('/load-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: String(args.path || ''),
          name: args.name ? String(args.name) : undefined,
          subLayer: args.subLayer ? String(args.subLayer) : undefined,
        }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [], elapsedMs: res.elapsedMs, mapViewHint: res.mapViewHint || null });
      }
      return {
        ok: res.ok,
        layer: res.layer?.name,
        variableName: res.variableName,
        layerCount: (res.layers || []).length,
      };
    }
    case 'gis_list_scripts':
      return await fetchEngine('/scripts');
    case 'gis_read_script':
      return await fetchEngine(`/scripts/${encodeURIComponent(String(args.name || ''))}`);
    case 'gis_write_script': {
      const res = await fetchEngine('/scripts/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: String(args.name || ''), content: String(args.content || '') }),
      });
      broadcastEvent({ type: 'event', event: 'host_scripts_updated', name: args.name });
      return res;
    }
    case 'gis_write_notebook': {
      const rawName = String(args.name || 'gee_analysis.ipynb').trim();
      const nbName = rawName.toLowerCase().endsWith('.ipynb') ? rawName : `${rawName}.ipynb`;
      const cells = Array.isArray(args.cells) ? args.cells : [];
      const nbJson = {
        nbformat: 4,
        nbformat_minor: 5,
        metadata: { kernelspec: { display_name: 'GIS Studio Python (GEE + GeoPandas)', language: 'python', name: 'python3' } },
        cells: cells.map((c, idx) => ({
          id: `cell_${idx + 1}`,
          cell_type: c.type === 'markdown' ? 'markdown' : 'code',
          metadata: { gis_lang: c.language === 'r' ? 'r' : 'python' },
          source: String(c.source || ''),
          ...(c.type === 'markdown' ? {} : { execution_count: null, outputs: [] }),
        })),
      };
      const savedRes = await fetchEngine('/scripts/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nbName, content: JSON.stringify(nbJson, null, 2) }),
      });
      broadcastEvent({ type: 'event', event: 'host_scripts_updated', name: nbName });
      let runResults = [];
      if (args.runAll) {
        for (const c of cells) {
          if (c.type !== 'markdown' && String(c.source || '').trim()) {
            const r = await fetchEngine('/notebook/execute-cell', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code: String(c.source), language: c.language === 'r' ? 'r' : 'python' }),
            });
            runResults.push({ ok: r.ok, stdout: (r.stdout || '').slice(0, 600), error: r.error });
            if (r.ok) {
              broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: r.layers || [], elapsedMs: r.elapsedMs, mapViewHint: r.mapViewHint || null });
            }
          }
        }
      }
      return { ok: true, name: savedRes.name || nbName, cellCount: cells.length, runResults };
    }
    case 'gee_search_datasets': {
      const st = await fetchEngine('/gee/status');
      const q = String(args.query || '').toLowerCase();
      const all = st.datasets || [];
      const hits = all.filter((d) => !q || `${d.id} ${d.name} ${d.category} ${d.desc}`.toLowerCase().includes(q));
      return { count: hits.length, datasets: hits, eeInstalled: st.installed, authenticated: st.authenticated };
    }
    case 'gee_run_code': {
      const res = await fetchEngine('/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: String(args.code || '') }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [], elapsedMs: res.elapsedMs, mapViewHint: res.mapViewHint || { geeUsed: true } });
      }
      return { ok: res.ok, stdout: res.stdout, error: res.error, elapsedMs: res.elapsedMs, layerCount: (res.layers || []).length };
    }
    case 'gee_inspect_asset':
      return await fetchEngine('/gee/inspect-asset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId: String(args.assetId || '') }) });
    case 'gee_inspect_point':
      return await fetchEngine('/gee/inspect-point', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lon: Number(args.lon), lat: Number(args.lat), scale: Number(args.scale || 30) }) });
    case 'gee_export_geotiff': {
      const res = await fetchEngine('/gee/export-geotiff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
      if (res.ok) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [] });
      return res;
    }
    case 'gis_search_library':
      return await searchLibrary(args);
    case 'gis_read_library_item':
      return await readLibraryItemContent(String(args.id || ''));
    case 'gis_render_3d': {
      const res = await fetchEngine('/analysis/render-3d', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [], switch3d: true });
      }
      return { ok: res.ok, layer: res.layer?.name, style: res.layer?.style };
    }
    case 'gis_fishnet_extract': {
      const res = await fetchEngine('/analysis/fishnet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers || [] });
      }
      return { ok: res.ok, layer: res.layer?.name, cellCount: res.layer?.featureCount, columns: res.layer?.columns };
    }
    case 'gis_ml_shap': {
      const res = await fetchEngine('/analysis/ml-shap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (res.ok) {
        if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers });
        if (res.figures?.length) broadcastEvent({ type: 'event', event: 'host_figures_updated', figures: res.figures });
      }
      return {
        ok: res.ok,
        modelType: res.modelType,
        metrics: res.metrics,
        topFeatures: res.topFeatures,
        figureCount: (res.figures || []).length,
        mappedLayers: res.mappedLayers || [],
      };
    }
    case 'gis_list_toolbox': {
      const cat = await fetchEngine('/toolbox/catalog');
      const filterCat = String(args.category || '').trim();
      const tools = (cat.tools || [])
        .filter((t) => !filterCat || t.category === filterCat)
        .map((t) => ({
          id: t.id,
          category: t.category,
          subcategory: t.subcategory,
          name: t.name,
          desc: t.desc,
          isCustom: t.isCustom,
          isUpgraded: t.isUpgraded,
          paramsSchema: t.paramsSchema,
        }));
      return { ok: true, categories: cat.categories, totalCount: tools.length, tools };
    }
    case 'gis_create_toolbox_tool': {
      const res = await fetchEngine('/toolbox/custom/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...args,
          author: args.author || 'Monster Hero Agent',
        }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_toolbox_updated', toolId: res.tool?.id, action: 'created' });
      }
      return { ok: res.ok, tool: res.tool ? { id: res.tool.id, name: res.tool.name, category: res.tool.category } : null };
    }
    case 'gis_update_toolbox_tool': {
      const res = await fetchEngine('/toolbox/save-override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toolId: String(args.toolId || ''),
          code: String(args.code || ''),
          updatedBy: 'Monster Hero Agent',
        }),
      });
      if (res.ok) {
        broadcastEvent({ type: 'event', event: 'host_toolbox_updated', toolId: res.tool?.id, action: 'upgraded' });
      }
      return { ok: res.ok, tool: res.tool ? { id: res.tool.id, name: res.tool.name, isUpgraded: res.tool.isUpgraded } : null };
    }
    case 'gis_run_toolbox_tool': {
      const res = await fetchEngine('/toolbox/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolId: String(args.toolId || ''), params: args.params || {} }),
      });
      if (res.ok) {
        if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers, elapsedMs: res.elapsedMs, mapViewHint: res.mapViewHint || null });
        if (res.analytics) broadcastEvent({ type: 'event', event: 'host_analytics_updated', analytics: res.analytics });
      }
      return {
        ok: res.ok,
        toolId: res.toolId,
        elapsedMs: res.elapsedMs,
        stdout: res.stdout,
        error: res.error,
        metrics: res.analytics?.metrics || [],
        layerCount: (res.layers || []).length,
      };
    }
    case 'gis_get_ui_state':
      return workbenchUiState;
    case 'learning_list_projects': {
      const projects = await listLearningProjects();
      return { count: projects.length, activeProjectId: workbenchUiState.activeLearningProjectId || null, projects: projects.map((p) => ({ id: p.id, name: p.name, description: p.description, sceneCount: p.sceneCount, activeSceneTitle: p.activeSceneTitle, updatedAt: p.updatedAt })) };
    }
    case 'learning_get_project': {
      const requestedId = String(args.projectId || workbenchUiState.activeLearningProjectId || '').trim();
      if (!requestedId) {
        const all = await listLearningProjects();
        return { project: null, projects: all.map((p) => ({ id: p.id, name: p.name, sceneCount: p.sceneCount })), note: '当前没有打开的知识项目。' };
      }
      const project = await readLearningProject(requestedId);
      const active = project.scenes.find((s) => s.id === project.activeSceneId) || project.scenes[project.scenes.length - 1] || null;
      const sc = active?.scene || null;
      return {
        project: summarizeLearningProject(project),
        activeScene: sc ? {
          id: active.id,
          title: sc.title,
          subtitle: sc.subtitle || '',
          subject: sc.subject || 'other',
          summary: sc.summary || '',
          variables: (sc.variables || []).map((v) => ({ key: v.key, label: v.label, min: v.min, max: v.max, value: v.value, unit: v.unit || '' })),
          stepTitles: (sc.steps || []).map((s) => s.title),
          formulaCards: (sc.formulaCards || []).map((f) => ({ title: f.title || '', formula: f.formula, note: f.note || '' })),
        } : null,
      };
    }
    case 'learning_create_project': {
      const project = await createLearningProjectRecord({ name: args.name, description: args.description });
      const summary = summarizeLearningProject(project);
      broadcastEvent({ type: 'event', event: 'host_learning_projects_updated', projectId: project.id, project: summary });
      return { ok: true, project: summary, note: '知识项目已创建。接下来调用 learning_generate_scene 即可在该项目中生成 3D 可视化。' };
    }
    case 'learning_generate_scene': {
      const result = await generateSceneIntoProject({
        projectId: args.projectId,
        prompt: args.prompt,
        mode: args.mode,
        sceneId: args.sceneId || args.currentSceneId,
        locale: workbenchUiState.locale || 'zh',
      });
      const sc = result.sceneEntry.scene;
      return {
        ok: true,
        projectId: result.project.id,
        projectName: result.project.name,
        sceneId: result.sceneEntry.id,
        mode: args.mode === 'replace' || args.mode === 'update' ? 'replace' : 'new',
        model: result.model,
        title: sc.title,
        subtitle: sc.subtitle || '',
        subject: sc.subject || 'other',
        summary: sc.summary || '',
        objectCount: (sc.objects || []).length,
        variables: (sc.variables || []).map((v) => ({ key: v.key, label: v.label, min: v.min, max: v.max, value: v.value, unit: v.unit || '' })),
        steps: (sc.steps || []).map((s) => s.title),
        formulaCards: (sc.formulaCards || []).map((f) => `${f.title || '公式'}: ${f.formula}`),
        hasQuiz: Boolean(sc.quiz),
        note: '3D 场景已保存到知识项目并显示在学习台画布中。请向用户简要说明：画面中看什么、拖动哪些参数观察什么变化、核心公式含义；不要输出 JSON。',
      };
    }
    case 'gis_ui_navigate': {
      const allowedActivities = ['explorer', 'search', 'layers', 'toolbox', 'remote', 'mechanism', 'library', 'plugins', 'r_panel'];
      const command = {};
      if (typeof args.activity === 'string' && allowedActivities.includes(args.activity)) command.activity = args.activity;
      if (typeof args.leftOpen === 'boolean') command.leftOpen = args.leftOpen;
      if (['split', 'code', 'map'].includes(args.layoutMode)) command.layoutMode = args.layoutMode;
      if (['agent', 'catalog', 'vault', 'symbology'].includes(args.rightTab)) command.rightTab = args.rightTab;
      if (typeof args.rightOpen === 'boolean') command.rightOpen = args.rightOpen;
      if (typeof args.mechanismTopic === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(args.mechanismTopic)) {
        command.mechanismTopic = args.mechanismTopic;
        command.activity = 'mechanism';
      }
      if (['dark', 'light'].includes(args.theme)) command.theme = args.theme;
      if (['zh', 'en'].includes(args.locale)) command.locale = args.locale;
      if (args.openSettings) { command.openSettings = true; command.rightTab = 'agent'; command.rightOpen = true; }
      if (Object.keys(command).length === 0) throw new Error('No valid UI navigation fields provided.');
      broadcastEvent({ type: 'event', event: 'ui_command', command });
      return { ok: true, command, note: 'UI command broadcast to connected GIS Studio workbench.' };
    }
    case 'gis_workspace_catalog':
      return await fetchEngine('/catalog');
    case 'gis_search_workspace': {
      const settings = await readSettings();
      const root = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
      const q = String(args.query || '').trim().toLowerCase();
      if (!q) return { query: '', count: 0, matches: [] };
      const limit = Math.max(1, Math.min(80, Number(args.limit) || 30));
      const skip = new Set(['node_modules', '.git', '__pycache__', 'dist', 'build', 'agent-runtime', '.venv', 'venv', 'data_uploads', 'frontend', 'engine']);
      const textExts = new Set(['.py', '.r', '.md', '.txt', '.json', '.geojson', '.csv', '.tsv', '.ipynb', '.html', '.yml', '.yaml', '.sql']);
      const matches = [];
      const walk = (dir, depth) => {
        if (depth > 4 || matches.length >= limit) return;
        let entries = [];
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (matches.length >= limit) break;
          if (ent.name.startsWith('.') || skip.has(ent.name)) continue;
          const full = join(dir, ent.name);
          if (ent.isDirectory()) { walk(full, depth + 1); continue; }
          const ext = extname(ent.name).toLowerCase();
          const nameHit = ent.name.toLowerCase().includes(q);
          let snippet = '';
          let contentHit = false;
          if (!nameHit && textExts.has(ext)) {
            try {
              const st = statSync(full);
              if (st.size <= 2 * 1024 * 1024) {
                const txt = readFileSync(full, 'utf8');
                const pos = txt.toLowerCase().indexOf(q);
                if (pos >= 0) {
                  contentHit = true;
                  snippet = txt.slice(Math.max(0, pos - 60), pos + q.length + 100).replace(/\s+/g, ' ');
                }
              }
            } catch {}
          }
          if (nameHit || contentHit) {
            matches.push({ path: full, relative: full.replace(root, '').replace(/^[\\/]/, ''), name: ent.name, size: statSync(full).size, matchedIn: nameHit ? 'name' : 'content', snippet });
          }
        }
      };
      walk(root, 0);
      return { query: args.query, count: matches.length, matches };
    }
    case 'gis_remove_layer': {
      if (args.layerId) {
        const res = await fetchEngine('/layers/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layerId: String(args.layerId) }) });
        if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers });
        return res;
      }
      const data = await fetchEngine('/layers');
      const target = String(args.name || '').toLowerCase();
      const hit = (data.layers || []).find((l) => l.name.toLowerCase() === target || l.id.toLowerCase() === target);
      if (!hit) throw new Error(`Layer not found: ${args.name}`);
      const res = await fetchEngine('/layers/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layerId: hit.id }) });
      if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers });
      return res;
    }
    case 'gis_reorder_layers': {
      let order = Array.isArray(args.order) ? args.order : String(args.order || '').split(',').map((x) => x.trim()).filter(Boolean);
      const data = await fetchEngine('/layers');
      order = order.map((key) => {
        const hit = (data.layers || []).find((l) => l.id === key || l.name === key);
        return hit ? hit.id : key;
      });
      const res = await fetchEngine('/layers/reorder', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order }) });
      if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers });
      return res;
    }
    case 'gis_list_vault':
      return await fetchEngine('/vault/items');
    case 'gis_load_vault_item': {
      const res = await fetchEngine('/vault/load-to-map', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: String(args.id || '') }) });
      if (res.layers) broadcastEvent({ type: 'event', event: 'host_layers_updated', layers: res.layers });
      return res;
    }
    case 'gis_export_vault':
      return await fetchEngine('/vault/export-zip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: args.ids || [] }) });
    case 'gis_list_library':
      return await searchLibrary({ query: args.query || '', kind: args.kind || '' });
    case 'gis_list_remote_hosts': {
      let hosts = []; let wsl = [];
      try { hosts = (await fetchEngine('/remote/ssh/hosts')).hosts || []; } catch {}
      try { wsl = (await fetchEngine('/remote/wsl/distros')).distros || []; } catch {}
      return { sshHosts: hosts, wslDistros: wsl };
    }
    case 'gis_remote_exec': {
      const target = String(args.target || 'ssh').toLowerCase();
      if (target === 'wsl') {
        return await fetchEngine('/remote/wsl/exec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ distro: String(args.distro || ''), command: String(args.command || ''), cwd: args.cwd ? String(args.cwd) : undefined }) });
      }
      return await fetchEngine('/remote/ssh/exec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alias: String(args.alias || ''), command: String(args.command || ''), cwd: args.cwd ? String(args.cwd) : undefined }) });
    }
    default:
      throw new Error(`Unknown GIS Studio host tool: ${name}`);
  }
}

/* -------------------------------------------------------------------------- */
/*  Monster Hero Agent Kernel Child Process Manager (LF JSONL Protocol v1)    */
/* -------------------------------------------------------------------------- */

const sseClients = new Set();

function broadcastEvent(payload) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch {
      sseClients.delete(res);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Workbench Terminal: one command per Enter, persistent cwd (no PTY needed)  */
/* -------------------------------------------------------------------------- */

const TERMINAL_OUTPUT_LIMIT = 500000;
const terminalState = {
  cwd: '',
  shell: process.platform === 'win32' ? 'powershell' : 'zsh',
  child: null,
  terminalId: null,
  output: '',
  flushTimer: null,
  shellsCache: null,
  wslCwd: '',
};

function stripTerminalAnsi(text) {
  return String(text || '')
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '')
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r(?!\n)/g, '\n');
}

function findFirstExisting(paths) {
  for (const p of paths) {
    if (p && existsSync(p)) return p;
  }
  return '';
}

function discoverShells() {
  if (terminalState.shellsCache) return terminalState.shellsCache;
  let list = [];
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const ps = findFirstExisting([
      join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      join(systemRoot, 'Sysnative', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ]);
    const pwsh = findFirstExisting([
      join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
      join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '6', 'pwsh.exe'),
    ]);
    const powershellPath = ps || pwsh || 'powershell.exe';
    list.push({ id: 'powershell', name: ps ? 'Windows PowerShell' : 'PowerShell', path: powershellPath, available: Boolean(ps || pwsh || true) });
    const cmd = process.env.ComSpec || join(systemRoot, 'System32', 'cmd.exe');
    list.push({ id: 'cmd', name: '命令提示符 (CMD)', path: cmd, available: existsSync(cmd) || cmd.toLowerCase().endsWith('cmd.exe') });
    const gitBashCandidates = [
      join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
      join(process.env.ProgramW6432 || 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
      join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
      join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'bin', 'bash.exe'),
    ];
    for (const dir of String(process.env.PATH || process.env.Path || '').split(delimiter)) {
      if (!dir) continue;
      for (const exe of ['git.exe', 'git.cmd']) {
        const gitExe = join(dir, exe);
        if (!existsSync(gitExe)) continue;
        const gitRoot = dirname(dir);
        gitBashCandidates.push(join(gitRoot, 'bin', 'bash.exe'), join(gitRoot, 'usr', 'bin', 'bash.exe'));
        break;
      }
    }
    const gitBash = findFirstExisting(gitBashCandidates);
    if (gitBash) list.push({ id: 'git-bash', name: 'Git Bash', path: gitBash, available: true });
    const wsl = join(systemRoot, 'System32', 'wsl.exe');
    if (existsSync(wsl)) {
      let wslReady = false;
      try {
        const probe = spawnSync(wsl, ['-e', 'sh', '-c', 'true'], { windowsHide: true, timeout: 8000 });
        wslReady = probe.status === 0;
      } catch {}
      list.push({ id: 'wsl', name: 'WSL (Linux)', path: wsl, available: wslReady });
    }
  } else {
    const candidates =
      process.platform === 'darwin'
        ? [['zsh', '/bin/zsh'], ['bash', '/bin/bash'], ['sh', '/bin/sh']]
        : [['bash', '/bin/bash'], ['zsh', '/bin/zsh'], ['sh', '/bin/sh']];
    for (const [id, p] of candidates) {
      if (existsSync(p)) list.push({ id, name: id, path: p, available: true });
    }
    if (!list.length) list.push({ id: 'sh', name: 'sh', path: '/bin/sh', available: true });
  }
  terminalState.shellsCache = list;
  if (!list.some((s) => s.id === terminalState.shell)) {
    terminalState.shell = list[0]?.id || terminalState.shell;
  }
  return list;
}

async function ensureTerminalCwd() {
  if (terminalState.cwd && existsSync(terminalState.cwd)) return terminalState.cwd;
  let candidate = '';
  try {
    const settings = await readSettings();
    if (settings?.researchRoot && existsSync(settings.researchRoot)) candidate = settings.researchRoot;
  } catch {}
  if (!candidate && kernel.sessionState?.cwd && existsSync(kernel.sessionState.cwd)) candidate = kernel.sessionState.cwd;
  if (!candidate || !existsSync(candidate)) candidate = STUDIO_ROOT;
  terminalState.cwd = resolve(candidate);
  return terminalState.cwd;
}

function terminalEnv(shellId = '') {
  const env = { ...process.env };
  delete env.PYTHONHOME;
  env.PYTHONUTF8 = shellId === 'cmd' ? '0' : '1';
  env.PYTHONIOENCODING = shellId === 'cmd' ? 'gbk' : 'utf-8';
  env.PYTHONUNBUFFERED = '1';
  env.NO_COLOR = '1';
  env.TERM = 'xterm-256color';
  const extras = [
    join(STUDIO_ROOT, 'runtime', 'python'),
    join(STUDIO_ROOT, 'runtime', 'python', 'Scripts'),
    join(STUDIO_ROOT, 'runtime', 'python', 'bin'),
    join(STUDIO_ROOT, 'runtime', 'venv', 'Scripts'),
    join(STUDIO_ROOT, 'runtime', 'venv', 'bin'),
    join(STUDIO_ROOT, 'agent-runtime', 'node'),
    join(STUDIO_ROOT, 'agent-runtime', 'node', 'bin'),
  ].filter((p) => existsSync(p));
  const currentPath = env.PATH || env.Path || '';
  const nextPath = [...extras, currentPath].filter(Boolean).join(delimiter);
  env.PATH = nextPath;
  if (process.platform === 'win32') env.Path = nextPath;
  return env;
}

function windowsToWslPath(winPath) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(String(winPath || ''));
  if (!m) return String(winPath || '').replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

function shSingleQuote(text) {
  return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

function resolveWslCdCommand(rawCommand, currentWslCwd, winCwd, wslExe) {
  const m = /^\s*(?:cd|chdir)\b\s*(.*)$/i.exec(rawCommand);
  if (!m) return null;
  let rest = m[1].trim();
  if (!rest) rest = '~';
  if (rest === '-') return { error: '暂不支持 cd -，请直接输入目标目录。' };
  if (/[;&|<>]/.test(rest)) return null;
  const script = `cd ${shSingleQuote(currentWslCwd)} && cd ${rest} && pwd`;
  try {
    const r = spawnSync(wslExe, ['-e', 'bash', '-lc', script], {
      cwd: winCwd,
      windowsHide: true,
      timeout: 12000,
      encoding: 'utf8',
    });
    if (r.status === 0) {
      const lines = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
      if (lines.length) return { cwd: lines[lines.length - 1].trim() };
    }
    const err = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
    return { error: err || `无法进入目录：${rest}` };
  } catch (err) {
    return { error: `WSL 目录切换失败：${err?.message || err}` };
  }
}

function buildTerminalSpec(shellId, command, cwd = '') {
  const shells = discoverShells();
  const chosen = shells.find((s) => s.id === shellId) || shells[0];
  const shell = chosen?.id || 'powershell';
  if (process.platform !== 'win32') {
    const exe = chosen?.path || '/bin/sh';
    return { shell, exe, args: ['-c', command] };
  }
  if (shell === 'cmd') {
    const exe = chosen?.path || process.env.ComSpec || 'cmd.exe';
    // cmd.exe does not understand Node's default backslash-escaped quotes.
    // Build its command line verbatim and wrap in the outer quotes understood by `/s`.
    return { shell, exe, args: ['/d', '/s', '/c', `"chcp 65001>nul & ${command}"`], verbatim: true };
  }
  if (shell === 'git-bash') {
    return { shell, exe: chosen?.path, args: ['--noprofile', '--norc', '-c', command] };
  }
  if (shell === 'wsl') {
    if (!terminalState.wslCwd) terminalState.wslCwd = windowsToWslPath(cwd);
    const script = `cd ${shSingleQuote(terminalState.wslCwd)} && ${command}`;
    return { shell, exe: chosen?.path || 'wsl.exe', args: ['-e', 'bash', '-lc', script] };
  }
  const exe = chosen?.path || 'powershell.exe';
  const wrapped =
    "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; " +
    command;
  const isPwsh = /pwsh\.exe$/i.test(exe);
  const args = isPwsh ? ['-NoLogo', '-NoProfile', '-Command', wrapped] : ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrapped];
  return { shell, exe, args };
}

function resolveCdCommand(rawCommand, currentCwd) {
  const m = /^\s*(?:cd|chdir|set-location|sl)\b\s*(.*)$/i.exec(rawCommand);
  if (!m) return null;
  let rest = m[1].trim();
  rest = rest.replace(/^\/d\s+/i, '').trim();
  if (!rest || rest === '~') return { cwd: homedir() };
  if (rest === '-') return { error: '暂不支持 cd -，请直接输入目标目录。' };
  // Only a plain directory change; anything chained is executed as a normal command.
  if (/[;&|<>]/.test(rest)) return null;
  let target = rest.replace(/^["']|["']$/g, '').trim();
  if (!target) return { error: '请指定要进入的目录。' };
  if (target.startsWith('~')) target = join(homedir(), target.slice(1).replace(/^[/\\]+/, ''));
  const absolute = resolve(currentCwd, target);
  try {
    if (!statSync(absolute).isDirectory()) return { error: `不是目录：${absolute}` };
  } catch {
    return { error: `目录不存在：${absolute}` };
  }
  return { cwd: absolute };
}

function abortTerminalChild() {
  const child = terminalState.child;
  if (!child || !child.pid) return false;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
      setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      }, 1500);
    }
  } catch {}
  return true;
}

function broadcastTerminalOutput(terminalId, text) {
  broadcastEvent({ type: 'event', event: 'terminal_output', terminalId, text });
}

async function startTerminalCommand(body) {
  if (terminalState.child) {
    return { ok: false, status: 409, error: '已有命令正在运行，请等待结束或先点击“停止”。' };
  }
  const rawCommand = String(body?.command || '').trim();
  if (!rawCommand) return { ok: false, status: 400, error: '请输入要运行的命令。' };
  const cwd = await ensureTerminalCwd();

  const requestedShell = String(body?.terminal?.shell || terminalState.shell || '').trim();
  const shells = discoverShells();
  if (shells.some((s) => s.id === requestedShell && s.available !== false)) {
    terminalState.shell = requestedShell;
  }
  const activeShellId = terminalState.shell;

  if (activeShellId === 'wsl') {
    const wslExe = shells.find((s) => s.id === 'wsl')?.path || 'wsl.exe';
    if (!terminalState.wslCwd) terminalState.wslCwd = windowsToWslPath(cwd);
    const wslCd = resolveWslCdCommand(rawCommand, terminalState.wslCwd, cwd, wslExe);
    if (wslCd) {
      if (wslCd.error) return { ok: false, status: 400, error: wslCd.error };
      terminalState.wslCwd = wslCd.cwd;
      const terminalId = `term_${randomUUID()}`;
      setTimeout(() => {
        broadcastEvent({ type: 'event', event: 'terminal_end', terminalId, text: '', exitCode: 0, cwd: terminalState.cwd });
      }, 15);
      return { ok: true, result: { started: true, terminalId, cwd: terminalState.cwd, shell: activeShellId } };
    }
  } else {
    const cdResult = resolveCdCommand(rawCommand, cwd);
    if (cdResult) {
      if (cdResult.error) return { ok: false, status: 400, error: cdResult.error };
      terminalState.cwd = cdResult.cwd;
      terminalState.wslCwd = '';
      const terminalId = `term_${randomUUID()}`;
      setTimeout(() => {
        broadcastEvent({ type: 'event', event: 'terminal_end', terminalId, text: '', exitCode: 0, cwd: terminalState.cwd });
      }, 15);
      return { ok: true, result: { started: true, terminalId, cwd: terminalState.cwd, shell: activeShellId } };
    }
  }

  const spec = buildTerminalSpec(activeShellId, rawCommand, cwd);
  const terminalId = `term_${randomUUID()}`;

  let child;
  try {
    child = spawn(spec.exe, spec.args, {
      cwd,
      env: terminalEnv(spec.shell),
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spec.verbatim),
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return { ok: false, status: 500, error: `无法启动终端：${err?.message || err}` };
  }

  terminalState.child = child;
  terminalState.terminalId = terminalId;
  terminalState.output = '';

  // Hidden CMD has no console handle for `chcp 65001`, so its builtins and
  // redirected Python output use the system ANSI code page (GBK on Chinese Windows).
  const useGbk = process.platform === 'win32' && spec.shell === 'cmd';
  const gbkOut = useGbk ? new TextDecoder('gbk') : null;
  const gbkErr = useGbk ? new TextDecoder('gbk') : null;
  const outDecoder = useGbk
    ? { write: (chunk) => gbkOut.decode(chunk, { stream: true }), end: () => gbkOut.decode() }
    : new StringDecoder('utf8');
  const errDecoder = useGbk
    ? { write: (chunk) => gbkErr.decode(chunk, { stream: true }), end: () => gbkErr.decode() }
    : new StringDecoder('utf8');
  let finished = false;
  let lastSentOutput = '';

  const pushText = (text) => {
    if (!text) return;
    terminalState.output += stripTerminalAnsi(text);
    if (terminalState.output.length > TERMINAL_OUTPUT_LIMIT) {
      terminalState.output = terminalState.output.slice(-TERMINAL_OUTPUT_LIMIT);
    }
  };
  const flushOutput = () => {
    if (terminalState.child !== child) return;
    if (terminalState.output === lastSentOutput) return;
    lastSentOutput = terminalState.output;
    broadcastTerminalOutput(terminalId, terminalState.output);
  };
  terminalState.flushTimer = setInterval(flushOutput, 80);

  child.stdout?.on('data', (chunk) => pushText(outDecoder.write(chunk)));
  child.stderr?.on('data', (chunk) => pushText(errDecoder.write(chunk)));

  const finish = (code, signal, errorMessage) => {
    if (finished) return;
    finished = true;
    clearInterval(terminalState.flushTimer);
    terminalState.flushTimer = null;
    pushText(outDecoder.end());
    pushText(errDecoder.end());
    if (errorMessage) pushText((terminalState.output ? '\n' : '') + errorMessage + '\n');
    if (terminalState.child === child) terminalState.child = null;
    terminalState.terminalId = null;
    const finalOutput = terminalState.output;
    broadcastEvent({
      type: 'event',
      event: 'terminal_end',
      terminalId,
      text: finalOutput,
      exitCode: typeof code === 'number' ? code : signal ? -1 : 1,
      cwd: terminalState.cwd,
    });
  };

  child.on('error', (err) => finish(1, null, `无法启动终端：${err?.message || err}`));
  child.on('close', (code, signal) => finish(code, signal, ''));

  return {
    ok: true,
    result: { started: true, terminalId, cwd, shell: spec.shell, pid: child.pid },
  };
}

async function handleTerminalCommand(type, body = {}) {
  if (type === 'list_shells') {
    const shells = discoverShells();
    return { ok: true, result: { shells, selected: { shell: terminalState.shell }, cwd: await ensureTerminalCwd() } };
  }
  if (type === 'session_state') {
    return {
      ok: true,
      result: { cwd: await ensureTerminalCwd(), shell: terminalState.shell, running: Boolean(terminalState.child) },
    };
  }
  if (type === 'start_terminal') return startTerminalCommand(body);
  if (type === 'abort_terminal') {
    const aborted = abortTerminalChild();
    return { ok: true, result: { aborted } };
  }
  return null;
}

class MonsterKernelBridge {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.initialized = false;
    this.sessionState = null;
    this.currentModel = null;
    this.currentHarness = 'deepseek';
    this.currentPermissions = { mode: 'ask' };
    this.pending = new Map();
    this.buffer = '';
    this.readyResolvers = [];
    this.lastError = null;
  }

  resolveNodeBinary() {
    const bundled = bundledNodePath();
    if (bundled) return bundled;
    return process.execPath;
  }

  async start() {
    if (this.proc && !this.proc.killed) return;
    const entry = join(AGENT_RUNTIME_DIR, 'runtime', 'index.mjs');
    if (!existsSync(entry)) {
      this.lastError = `Monster Hero runtime entry not found: ${entry}`;
      console.error('[agent-bridge]', this.lastError);
      return;
    }
    const nodeBin = this.resolveNodeBinary();
    const codexCli = discoverCodexCli();
    const sysProxy = detectWindowsProxy();
    const nodeArgs = sysProxy ? ['--use-env-proxy', entry] : [entry];
    const env = {
      ...process.env,
      MONSTER_HERO_HOME: MONSTER_HOME,
      GIS_AGENT_DATA_DIR: MONSTER_HOME,
      GIS_AGENT_DEEPSEEK_HOME: join(MONSTER_HOME, 'deepseek-account'),
      GIS_AGENT_CODEX_HOME: join(MONSTER_HOME, 'codex'),
      GIS_AGENT_CODEX_CLI: codexCli,
      GIS_AGENT_CODEX_ROUTE: 'auto',
      NO_PROXY: 'localhost,127.0.0.1,::1',
      no_proxy: 'localhost,127.0.0.1,::1',
    };
    if (sysProxy) {
      env.HTTPS_PROXY = env.HTTP_PROXY = env.https_proxy = env.http_proxy = sysProxy;
    }
    console.log(
      `[agent-bridge] Spawning Monster Hero Agent Kernel (codex=${codexCli || 'none'}, proxy=${sysProxy || 'direct'})`
    );
    this.ready = false;
    this.initialized = false;
    this.lastError = null;

    const proc = spawn(nodeBin, nodeArgs, {
      cwd: join(AGENT_RUNTIME_DIR, 'runtime'),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });
    this.proc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) this.handleLine(line);
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      const msg = chunk.trim();
      if (msg) console.error('[kernel stderr]', msg);
    });

    proc.on('exit', (code, signal) => {
      console.warn(`[agent-bridge] Monster Hero kernel exited (code=${code}, signal=${signal})`);
      this.ready = false;
      this.initialized = false;
      this.proc = null;
      for (const [, p] of this.pending) p.reject(new Error('Agent kernel exited unexpectedly.'));
      this.pending.clear();
      broadcastEvent({ type: 'event', event: 'kernel_status', ready: false });
    });

    await this.waitReady(90000);
    await this.bootstrapSession();
  }

  waitReady(timeoutMs = 90000) {
    if (this.ready) return Promise.resolve();
    return new Promise((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error('Agent kernel handshake timeout')), timeoutMs);
      this.readyResolvers.push(() => {
        clearTimeout(timer);
        resolveReady();
      });
    });
  }

  async bootstrapSession() {
    const settings = await readSettings();
    const extDir = join(MONSTER_HOME, 'extensions');
    const skillsDir = join(extDir, 'skills');
    const skillsJson = join(extDir, 'skills.json');
    await mkdir(skillsDir, { recursive: true });

    this.currentHarness = settings.harness || 'deepseek';
    this.currentPermissions = { mode: settings.permissionMode || 'ask' };
    const workRoot = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
    const initRes = await this.request('initialize', {
      host: { application: 'GIS Studio', version: '1.0.0' },
      harness: this.currentHarness,
      project: { researchRoot: workRoot, geodatabases: [] },
      storage: { directory: join(MONSTER_HOME, 'native-sessions') },
      extensions: {
        directory: extDir,
        mcpServers: Array.isArray(settings.mcpServers) ? settings.mcpServers : [],
      },
      permissions: { mode: this.currentPermissions.mode, root: workRoot },
      tools: HOST_TOOLS,
    }, 180000); // A cold start of several locally configured MCP servers can exceed one minute.
    this.lastError = null;
    this.initialized = true;
    this.sessionState = initRes.result;
    console.log('[agent-bridge] Monster Hero Agent Kernel initialized:', this.sessionState?.sessionId);

    // 不再自动播种旧的内置 GIS Skills；技能统一由插件商城（skills/skills 新下载技能库）按需安装。

    // Restore active saved model profile if configured
    const active = (settings.profiles || []).find((p) => p.profileId === settings.activeProfileId);
    if (active && active.modelId && active.baseUrl) {
      try {
        await this.request('configure_model', { model: active }, 15000);
        this.currentModel = active;
      } catch (err) {
        console.warn('[agent-bridge] Failed to auto-configure saved model:', err.message);
      }
    }
    broadcastEvent({ type: 'event', event: 'kernel_status', ready: true, session: this.sessionState });
  }

  sendRaw(obj) {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error('Monster Hero Agent Kernel process is not running.');
    }
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(type, body = {}, timeoutMs = 45000) {
    // Only the in-memory kernel request receives the desktop session token.
    const attach=s=>s.studioNative&&nativeHub.ids.has(s.name)
      ? {...nativeHub.config(s.name,s.enabled!==false),env:{GIS_STUDIO_AGENT_PORT:String(BRIDGE_PORT),GIS_STUDIO_ENGINE_TOKEN:sessionKey}}
      :s;
    if(type==='initialize'&&body.extensions?.mcpServers)body={...body,extensions:{...body.extensions,mcpServers:body.extensions.mcpServers.map(attach)}};
    if(type==='configure_mcp'&&body.server)body={...body,server:attach(body.server)};
    const id = randomUUID().replace(/-/g, '');
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectReq(new Error(`Kernel request timeout: ${type}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolveReq(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          rejectReq(err);
        },
      });
      try {
        this.sendRaw({ ...body, type, id });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectReq(err);
      }
    });
  }

  async handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      console.warn('[agent-bridge] Non-JSON line from kernel:', line.slice(0, 200));
      return;
    }

    if (msg.type === 'response') {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        if (msg.success) p.resolve(msg);
        else p.reject(new Error(msg.error || 'Kernel command failed'));
      }
      return;
    }

    if (msg.type === 'event' && msg.event === 'ready') {
      this.ready = true;
      for (const fn of this.readyResolvers.splice(0)) fn();
      return;
    }

    // Intercept host tool_call and execute against GIS Studio engine / Library automatically
    if (msg.type === 'event' && msg.event === 'tool_call') {
      broadcastEvent(msg);
      void this.handleHostToolCall(msg);
      return;
    }

    if (msg.type === 'event' && msg.event === 'permissions_changed') {
      this.currentPermissions = { mode: msg.mode || this.currentPermissions.mode };
    }

    // Persist DeepSeek Harness official OAuth login token + live status/models for the DeepSeek Harness plugin (without hijacking Monster Hero API profiles)
    if (msg.type === 'event' && msg.event === 'deepseek_login') {
      if (msg.success && msg.token) {
        const token = String(msg.token);
        console.log('[agent-bridge] DeepSeek 官方账号授权成功，开始保存令牌');
        // 先把令牌落盘：后续资料/模型请求即使超时失败，也不会丢掉这次登录结果
        await saveDeepSeekAuth({
          token,
          account: msg.account || null,
          wallets: [],
          models: [],
          savedAt: new Date().toISOString(),
        });
        // Never leak raw OAuth token to frontend SSE
        broadcastEvent({ type: 'event', event: 'deepseek_login', success: true, account: msg.account || null });
        // 立刻推送已登录插件列表，让工作台毫秒级切入对话态（无需等待 25s 状态/模型拉取）
        await broadcastAgentPluginsUpdated();
        void (async () => {
          let statusInfo = { signedIn: true, account: msg.account || null, wallets: [], bonusWallets: [] };
          let modelEntries = [];
          try {
            const st = await this.request('deepseek_status', { token }, 25000);
            if (st.result?.signedIn) statusInfo = st.result;
          } catch {}
          try {
            const md = await this.request('deepseek_models', { token }, 25000);
            modelEntries = md.result?.models || [];
          } catch {}
          const modelIds = modelEntries
            .map((m) => (typeof m === 'string' ? m : m?.id || m?.modelId || ''))
            .filter(Boolean);
          await saveDeepSeekAuth({
            token,
            account: statusInfo.account || msg.account || null,
            wallets: statusInfo.wallets || [],
            models: modelIds,
            savedAt: new Date().toISOString(),
          });
          // 官方账号登录结果只同步到插件侧（模型 ID + 状态），不改写用户已配置的 API 模型档案
          await syncDeepSeekPluginModel(modelIds[0] || '');
          broadcastEvent({
            type: 'event',
            event: 'deepseek_account_updated',
            ...statusInfo,
            models: modelEntries,
            activeModelId: modelIds[0] || '',
          });
          await broadcastAgentPluginsUpdated();
        })();
        return;
      }
      // 登录失败/取消同样通知工作台，界面立即结束等待态并显示真实原因
      console.warn('[agent-bridge] DeepSeek 登录未完成：', msg.error || msg.code || 'cancelled');
      broadcastEvent({
        type: 'event',
        event: 'deepseek_login',
        success: false,
        cancelled: Boolean(msg.cancelled),
        code: msg.code || '',
        error: msg.error || 'DeepSeek 登录未完成，请重试。',
      });
      return;
    }

    broadcastEvent(msg);
  }

  async handleHostToolCall(msg) {
    const { callId, name, arguments: args } = msg;
    try {
      const result = await executeHostTool(name, args);
      await this.request('tool_result', { callId, result, isError: false }, 30000);
    } catch (err) {
      try {
        await this.request('tool_result', { callId, result: String(err?.message || err), isError: true }, 30000);
      } catch {
        // already cancelled
      }
    }
  }
}

const nativeHub=createNativeHub({root:STUDIO_ROOT,engine:fetchEngine,readSettings,detect:detectLocalToolPath,uvx:detectUvxPath,
  emit:row=>broadcastEvent({type:'event',event:'studio_mcp_result',row})});
const kernel = new MonsterKernelBridge();
void kernel.start().catch((err) => {
  kernel.lastError = String(err?.message || err);
  console.error('[agent-bridge] Kernel startup error:', err);
});

/* -------------------------------------------------------------------------- */
/*  HTTP + SSE Server                                                         */
/* -------------------------------------------------------------------------- */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': res.gisOrigin || 'http://wails.localhost',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const allowed = ['http://wails.localhost','https://wails.localhost','wails://wails','http://localhost:5280','http://127.0.0.1:5280'];
  if (origin && !allowed.includes(origin)) return sendJson(res, 403, { error: 'Origin not allowed' });
  res.gisOrigin = origin;
  res.setHeader('Vary', 'Origin');
  const isCallback = req.method === 'GET' && /^\/auth\/oauth\/(qq|wechat)\/callback(?:\?|$)/i.test(req.url || '');
  if (req.method !== 'OPTIONS' && !isCallback && sessionKey && req.headers['x-gis-token'] !== sessionKey) {
    return sendJson(res, 401, { error: '本地会话已失效，请重启工作台。' });
  }
  if (req.method === 'GET' && req.url === '/session') return sendJson(res, 200, { ok: true });
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': res.gisOrigin || 'http://wails.localhost',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-GIS-Token',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://127.0.0.1:${BRIDGE_PORT}`);
  const pathname = url.pathname;

  try {
    // 1. Live SSE stream of all Monster Hero Agent Kernel events
    if (req.method === 'GET' && pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': res.gisOrigin || 'http://wails.localhost',
      });
      res.write(`data: ${JSON.stringify({ type: 'event', event: 'kernel_status', ready: kernel.ready && kernel.initialized, session: kernel.sessionState })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // 2. Health & Diagnostics
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        kernelReady: kernel.ready && kernel.initialized,
        engine: 'monster-hero-agent',
        harness: kernel.currentHarness,
        model: kernel.currentModel,
        permissions: kernel.currentPermissions,
        session: kernel.sessionState,
        lastError: kernel.lastError,
      });
    }

    if (req.method === 'GET' && pathname === '/ui/state') {
      return sendJson(res, 200, workbenchUiState);
    }
    if (req.method === 'POST' && pathname === '/ui/state') {
      const body = await readJsonBody(req);
      workbenchUiState = { ...workbenchUiState, ...body, updatedAt: new Date().toISOString() };
      return sendJson(res, 200, workbenchUiState);
    }
    if (req.method === 'POST' && pathname === '/ui/command') {
      const body = await readJsonBody(req);
      broadcastEvent({ type: 'event', event: 'ui_command', command: body });
      return sendJson(res, 200, { ok: true, command: body });
    }
    if (req.method === 'GET' && pathname === '/host-tools') {
      return sendJson(res, 200, { tools: HOST_TOOLS.map((t) => ({ name: t.name, description: t.description })) });
    }
    if (req.method === 'POST' && pathname === '/host-tool') {
      try {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name) return sendJson(res, 400, { ok: false, error: 'Missing tool name' });
        const result = await executeHostTool(name, body.args && typeof body.args === 'object' ? body.args : {});
        return sendJson(res, 200, { ok: true, tool: name, result });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
      }
    }


    // 3. Forward command to Monster Hero Agent Kernel
    if (req.method === 'POST' && pathname === '/kernel/command') {
      const { type, body = {}, timeoutMs = 120000 } = await readJsonBody(req);
      if (!type) return sendJson(res, 400, { error: 'Missing command type' });

      // The workbench terminal runs directly in the bridge so it works even
      // while the agent kernel is starting or no model profile is configured.
      const terminalReply = await handleTerminalCommand(type, body);
      if (terminalReply) {
        if (!terminalReply.ok) {
          return sendJson(res, terminalReply.status || 400, { error: terminalReply.error || '终端命令执行失败' });
        }
        return sendJson(res, 200, { type: 'response', id: randomUUID(), success: true, result: terminalReply.result });
      }

      if (!kernel.ready || !kernel.initialized) {
        if (!kernel.proc) await kernel.start();
        else await kernel.waitReady(30000);
      }

      if (type === 'initialize') {
        const settings = await readSettings();
        // Built-in Monster Hero GIS Agent runs exclusively on single-core DeepSeek Harness
        const nextHarness = 'deepseek';
        const switchingHarness = nextHarness !== kernel.currentHarness;
        kernel.currentHarness = nextHarness;
        await saveSettings({ harness: nextHarness });
        const workRoot = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
        const resolvedSessionFile = switchingHarness
          ? null
          : body.sessionFile && existsSync(body.sessionFile)
          ? body.sessionFile
          : null;
        const initRes = await kernel.request(
          'initialize',
          {
            host: { application: 'GIS Studio', version: '1.0.0' },
            harness: nextHarness,
            project: { researchRoot: workRoot, geodatabases: [] },
            storage: { directory: join(MONSTER_HOME, 'native-sessions') },
            extensions: {
              directory: join(MONSTER_HOME, 'extensions'),
              mcpServers: settings.mcpServers || [],
            },
            permissions: { mode: kernel.currentPermissions.mode, root: workRoot },
            tools: HOST_TOOLS,
            ...body,
            harness: nextHarness,
            sessionFile: resolvedSessionFile,
          },
          timeoutMs
        );
        kernel.sessionState = initRes.result;
        kernel.initialized = true;
        kernel.lastError = null;
        broadcastEvent({type:'event', event:'kernel_status', ready:true, session:kernel.sessionState});
        if (nextHarness === 'deepseek') {
          const active = (settings.profiles || []).find((p) => p.profileId === settings.activeProfileId);
          if (active?.modelId && active?.baseUrl) {
            const configured = withDeepSeekAccountHeaders(active, await readDeepSeekAuth());
            await kernel.request('configure_model', { model: configured }, 15000).catch(() => {});
            kernel.currentModel = configured;
          }
        }
        return sendJson(res, 200, initRes);
      }

      // Inject persisted DeepSeek OAuth token for status/models/logout automatically
      const cmdBody = { ...body };
      if (['deepseek_status', 'deepseek_models', 'deepseek_logout'].includes(type) && !cmdBody.token) {
        const auth = await readDeepSeekAuth();
        if (auth?.token) cmdBody.token = auth.token;
      }
      // 官方账号模型档案的令牌只在服务端注入请求头，前端拿不到原始 token
      if (type === 'configure_model' && cmdBody.model?.profileId === 'deepseek_official_account') {
        cmdBody.model = withDeepSeekAccountHeaders(cmdBody.model, await readDeepSeekAuth());
      }

      let reply;
      if (type === 'codex_status') {
        try {
          reply = await kernel.request(type, cmdBody, timeoutMs);
        } catch (err) {
          reply = {
            id: 'codex_status',
            success: true,
            result: { signedIn: false, available: false, error: String(err?.message || err) },
          };
        }
      } else {
        reply = await kernel.request(type, cmdBody, timeoutMs);
      }

      if (type === 'deepseek_logout') {
        await saveDeepSeekAuth(null);
        const settings = await readSettings();
        const nextProfiles = (settings.profiles || []).filter((p) => p.profileId !== 'deepseek_official_account');
        const nextActive =
          settings.activeProfileId === 'deepseek_official_account'
            ? nextProfiles[0]?.profileId || null
            : settings.activeProfileId;
        await saveSettings({ profiles: nextProfiles, activeProfileId: nextActive });
        // 退出后插件模型回落到官方默认值，并通知工作台立即刷新登录状态
        await syncDeepSeekPluginModel('');
        void broadcastAgentPluginsUpdated();
      }

      // Automatically open browser OAuth page on Windows for both Codex and DeepSeek login
      if ((type === 'codex_login' || type === 'deepseek_login') && reply.result?.url) {
        openExternalUrl(reply.result.url);
      }

      if (type === 'configure_model' && body.model) {
        kernel.currentModel = body.model;
      }
      if ((type === 'set_permissions' || type === 'configure_permissions') && body.permissions?.mode) {
        kernel.currentPermissions = body.permissions;
        await saveSettings({ permissionMode: body.permissions.mode });
      }
      if (type === 'new_session' && reply.result) {
        kernel.sessionState = reply.result;
      }
      return sendJson(res, 200, reply);
    }

    // 4. Settings (Model Profiles, Harness, Permission Mode, MCP Servers)
    if (req.method === 'GET' && pathname === '/settings') {
      return sendJson(res, 200, await readSettings());
    }
    if (req.method === 'POST' && pathname === '/settings') {
      const patch = await readJsonBody(req);
      const saved = await saveSettings(patch);
      return sendJson(res, 200, saved);
    }

    // 5. Research Library Store (Port of LibraryStore.cs)
    if (req.method === 'GET' && pathname === '/library') {
      const query = url.searchParams.get('query') || '';
      const kind = url.searchParams.get('kind') || '';
      return sendJson(res, 200, await searchLibrary({ query, kind }));
    }
    if (req.method === 'POST' && pathname === '/library/import') {
      const { filename, contentBase64 } = await readJsonBody(req);
      if (!filename || !contentBase64) return sendJson(res, 400, { error: 'Missing filename or contentBase64' });
      const item = await importLibraryFile(filename, contentBase64);
      return sendJson(res, 200, { item });
    }
    if (req.method === 'GET' && pathname.startsWith('/library/read/')) {
      const id = decodeURIComponent(pathname.slice('/library/read/'.length));
      return sendJson(res, 200, await readLibraryItemContent(id));
    }
    if (req.method === 'DELETE' && pathname.startsWith('/library/')) {
      const id = decodeURIComponent(pathname.slice('/library/'.length));
      await removeLibraryItem(id);
      return sendJson(res, 200, { ok: true });
    }

    // 6. Conversation Store (Port of ConversationStore.cs)
    if (req.method === 'GET' && pathname === '/conversations') {
      return sendJson(res, 200, { conversations: await listConversations() });
    }
    if (req.method === 'POST' && pathname === '/conversations/save') {
      const body = await readJsonBody(req);
      const saved = await saveConversation(body);
      return sendJson(res, 200, { conversation: saved });
    }
    if (req.method === 'DELETE' && pathname.startsWith('/conversations/')) {
      const id = decodeURIComponent(pathname.slice('/conversations/'.length));
      await deleteConversation(id);
      return sendJson(res, 200, { ok: true });
    }

    // 7. Attachments Upload (Images & Documents for Agent Prompt Context)
    if (req.method === 'POST' && pathname === '/attachments/upload') {
      const { filename, contentBase64 } = await readJsonBody(req);
      if (!filename || !contentBase64) return sendJson(res, 400, { error: 'Missing filename or contentBase64' });
      const att = await saveAttachmentFile(filename, contentBase64);
      return sendJson(res, 200, { attachment: att });
    }

    // 8. Weather Lookup (Port of Weather.cs)
    if (req.method === 'GET' && pathname === '/weather') {
      const city = url.searchParams.get('city') || '北京';
      const data = await fetchWeatherForCity(city);
      return sendJson(res, 200, data);
    }

    // 9. Research Projects Store & Native Windows Folder Picker (Port of WorkProjects.cs & ProjectChooser.cs)
    if (req.method === 'GET' && pathname === '/projects') {
      return sendJson(res, 200, await readProjectsStore());
    }
    if (req.method === 'POST' && pathname === '/projects/browse-folder') {
      const { initialDir } = await readJsonBody(req);
      const selected = await browseWindowsFolder(initialDir || STUDIO_ROOT);
      return sendJson(res, 200, { path: selected });
    }
    if (req.method === 'POST' && pathname === '/projects/save') {
      const { name, researchRoot } = await readJsonBody(req);
      const target = resolve(String(researchRoot || ''));
      const info = await stat(target);
      if (!info.isDirectory()) return sendJson(res, 400, { error: 'Not a valid directory' });
      const store = await readProjectsStore();
      const gdbs = await scanGeodatabases(target);
      const existing = store.projects.find((p) => p.researchRoot.toLowerCase() === target.toLowerCase());
      const project = {
        id: existing?.id || `proj_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
        name: String(name || basename(target) || target).trim(),
        researchRoot: target,
        geodatabases: gdbs,
      };
      store.projects = [...store.projects.filter((p) => p.id !== project.id), project];
      store.activeId = project.id;
      await writeProjectsStore(store);
      const saved = await saveSettings({ researchRoot: target });
      if (kernel.ready) {
        const initRes = await kernel.request(
          'initialize',
          {
            host: { application: 'GIS Studio', version: '1.0.0' },
            harness: saved.harness || 'deepseek',
            project: { researchRoot: target, geodatabases: gdbs },
            storage: { directory: join(MONSTER_HOME, 'native-sessions') },
            extensions: { directory: join(MONSTER_HOME, 'extensions'), mcpServers: saved.mcpServers || [] },
            permissions: { mode: saved.permissionMode || 'ask', root: target },
            tools: HOST_TOOLS,
          },
          60000
        );
        kernel.sessionState = initRes.result;
      }
      return sendJson(res, 200, { ...store, project });
    }
    if (req.method === 'POST' && pathname === '/projects/select') {
      const { projectId } = await readJsonBody(req);
      const store = await readProjectsStore();
      const targetProj = projectId ? store.projects.find((p) => p.id === projectId) : null;
      store.activeId = targetProj ? targetProj.id : null;
      await writeProjectsStore(store);
      const rootDir = targetProj?.researchRoot && existsSync(targetProj.researchRoot) ? targetProj.researchRoot : STUDIO_ROOT;
      const saved = await saveSettings({ researchRoot: targetProj ? rootDir : '' });
      if (kernel.ready) {
        const initRes = await kernel.request(
          'initialize',
          {
            host: { application: 'GIS Studio', version: '1.0.0' },
            harness: saved.harness || 'deepseek',
            project: targetProj ? { researchRoot: rootDir, geodatabases: targetProj.geodatabases || [] } : {},
            storage: { directory: join(MONSTER_HOME, 'native-sessions') },
            extensions: { directory: join(MONSTER_HOME, 'extensions'), mcpServers: saved.mcpServers || [] },
            permissions: { mode: saved.permissionMode || 'ask', root: rootDir },
            tools: HOST_TOOLS,
          },
          60000
        );
        kernel.sessionState = initRes.result;
      }
      return sendJson(res, 200, { ...store, activeProject: targetProj });
    }
    if (req.method === 'DELETE' && pathname.startsWith('/projects/')) {
      const id = decodeURIComponent(pathname.slice('/projects/'.length));
      const store = await readProjectsStore();
      store.projects = store.projects.filter((p) => p.id !== id);
      if (store.activeId === id) store.activeId = store.projects[0]?.id || null;
      await writeProjectsStore(store);
      return sendJson(res, 200, store);
    }
    if (req.method === 'POST' && pathname === '/workspace/select') {
      const { researchRoot } = await readJsonBody(req);
      const target = resolve(String(researchRoot || STUDIO_ROOT));
      const info = await stat(target);
      if (!info.isDirectory()) return sendJson(res, 400, { error: 'Not a valid directory' });
      const gdbs = await scanGeodatabases(target);
      const saved = await saveSettings({ researchRoot: target });
      if (kernel.ready) {
        try {
          const initRes = await kernel.request(
            'initialize',
            {
              host: { application: 'GIS Studio', version: '1.0.0' },
              harness: saved.harness || 'deepseek',
              project: { researchRoot: target, geodatabases: gdbs },
              storage: { directory: join(MONSTER_HOME, 'native-sessions') },
              extensions: { directory: join(MONSTER_HOME, 'extensions'), mcpServers: saved.mcpServers || [] },
              permissions: { mode: saved.permissionMode || 'ask', root: target },
              tools: HOST_TOOLS,
            },
            60000
          );
          kernel.sessionState = initRes.result;
        } catch {}
      }
      return sendJson(res, 200, { ok: true, researchRoot: target, geodatabases: gdbs, settings: saved });
    }

    // 10. VS Code–Style External Agent Plugins Host (8 Plugins: Codex, Antigravity, Trae, Claude Code, Qoder, Kimi Code, Doubao, ZCode)
    if (req.method === 'GET' && pathname === '/agent-plugins/catalog') {
      const store=await readExternalPluginStore();
      return sendJson(res,200,{plugins:AGENT_PLUGIN_DEFS.map(def=>{
        const saved=store[def.id]||{};
        return {...def,enabled:!!saved.enabled,modelId:saved.modelId||def.defaultModel,
          availableModels:def.defaultModels||[], cliDetected:false, hasApiKey:!!saved.apiKey,accountLabel:'',cliPath:'',desktopAppPath:''};
      })});
    }
    if (req.method === 'GET' && pathname === '/agent-plugins') {
      return sendJson(res, 200, { plugins: await listExternalAgentPlugins() });
    }
    if (req.method === 'GET' && pathname === '/agent-plugins/quota') {
      const id = String(url.searchParams.get('id') || 'codex');
      const live = url.searchParams.get('live') !== '0';
      return sendJson(res, 200, await getExternalAgentQuota(id, live));
    }
    if (req.method === 'GET' && pathname === '/agent-plugins/sessions') {
      const id = String(url.searchParams.get('id') || '');
      return sendJson(res, 200, await listExternalAgentSessions(id));
    }
    if (req.method === 'GET' && pathname === '/agent-plugins/session') {
      const id = String(url.searchParams.get('id') || '');
      const sessionId = String(url.searchParams.get('sessionId') || '');
      return sendJson(res, 200, await readExternalAgentSession(id, sessionId));
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/config') {
      const body = await readJsonBody(req);
      const updated = await saveExternalAgentPluginConfig(body);
      return sendJson(res, 200, { ok: true, plugins: updated });
    }
    /* ---------------------- Local user accounts & profile ---------------------- */
    if (req.method === 'POST' && pathname === '/auth/register') {
      const body = await readJsonBody(req);
      const { type: accountType, account } = normalizeAuthAccount(body.accountType, body.account ?? body.username);
      const password = String(body.password || '');
      const displayName = String(body.displayName || '').trim() || account;
      const validationError = validateAuthAccount(accountType, account);
      if (validationError) {
        return sendJson(res, 400, { error: validationError });
      }
      if (password.length < 6 || password.length > 64) {
        return sendJson(res, 400, { error: '密码长度需在 6-64 位之间。' });
      }
      if (findAuthUserByAccount(account)) {
        const typeLabel = { username: '该用户名', phone: '该手机号', email: '该邮箱', qq: '该 QQ 号', wechat: '该微信号' }[accountType] || '该账号';
        return sendJson(res, 409, { error: `${typeLabel}已被注册，请直接登录或更换账号。` });
      }
      const now = new Date().toISOString();
      const user = {
        id: `u-${randomUUID().slice(0, 12)}`,
        username: account,
        accountType,
        displayName: displayName.slice(0, 30),
        bio: '',
        avatar: '',
        passwordHash: hashUserPassword(password),
        createdAt: now,
        updatedAt: now,
      };
      if (accountType === 'phone') user.phone = account;
      if (accountType === 'email') user.email = account;
      if (accountType === 'qq') user.qq = account;
      if (accountType === 'wechat') user.wechat = account;
      authUsers.push(user);
      const token = createAuthSession(user.id);
      await persistAuthStore();
      return sendJson(res, 200, { ok: true, token, user: publicAuthUser(user) });
    }
    if (req.method === 'POST' && pathname === '/auth/login') {
      const body = await readJsonBody(req);
      const account = String(body.account ?? body.username ?? '').trim();
      const password = String(body.password || '');
      const user = findAuthUserByAccount(account);
      if (!user || !verifyUserPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { error: '账号或密码不正确，请检查用户名、手机号、邮箱、QQ 或微信号。' });
      }
      const token = createAuthSession(user.id);
      await persistAuthStore();
      return sendJson(res, 200, { ok: true, token, user: publicAuthUser(user) });
    }
    if (req.method === 'GET' && pathname === '/auth/me') {
      const auth = getAuthUserFromReq(req);
      if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期。' });
      return sendJson(res, 200, { ok: true, user: publicAuthUser(auth.user) });
    }
    if (req.method === 'POST' && pathname === '/auth/logout') {
      const auth = getAuthUserFromReq(req);
      if (auth?.token) {
        delete authSessions[auth.token];
        await persistAuthStore();
      }
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'PATCH' && pathname === '/auth/profile') {
      const auth = getAuthUserFromReq(req);
      if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期。' });
      const body = await readJsonBody(req);
      const user = auth.user;
      if (body.displayName !== undefined) {
        const dn = String(body.displayName || '').trim().slice(0, 30);
        if (!dn) return sendJson(res, 400, { error: '显示名称不能为空。' });
        user.displayName = dn;
      }
      if (body.bio !== undefined) user.bio = String(body.bio || '').trim().slice(0, 200);
      if (body.avatar !== undefined) {
        const av = normalizeAvatarDataUrl(body.avatar);
        if (av === null) return sendJson(res, 400, { error: '头像需为 PNG/JPG/WebP/GIF 图片，且不超过约 1.8MB。' });
        user.avatar = av;
      }
      user.updatedAt = new Date().toISOString();
      await persistAuthStore();
      return sendJson(res, 200, { ok: true, user: publicAuthUser(user) });
    }
    /* ---------------------- QQ / WeChat direct OAuth login ---------------------- */
    if (req.method === 'GET' && pathname === '/auth/oauth/config') {
      return sendJson(res, 200, { ok: true, providers: publicOAuthProviders() });
    }
    if (req.method === 'POST' && pathname === '/auth/oauth/config') {
      const body = await readJsonBody(req);
      try {
        const providers = await saveOAuthProviderConfig(body);
        return sendJson(res, 200, { ok: true, providers });
      } catch (err) {
        return sendJson(res, 400, { error: String(err?.message || err) });
      }
    }
    if (req.method === 'POST' && pathname === '/auth/oauth/start') {
      const body = await readJsonBody(req);
      const provider = String(body.provider || '').trim().toLowerCase();
      if (!OAUTH_PROVIDERS.includes(provider)) return sendJson(res, 400, { ok: false, error: '不支持的授权平台。' });
      const state = randomBytes(16).toString('hex');
      const built = buildOAuthAuthorizeUrl(provider, state);
      if (!built.ok) return sendJson(res, 200, { ...built, provider });
      oauthPendingStates.set(state, { provider, createdAt: Date.now() });
      // mode=qr 时只返回官方授权地址给前端生成二维码，不自动打开浏览器
      const mode = String(body.mode || '').trim().toLowerCase();
      if (mode !== 'qr') {
        try { openExternalUrl(built.url); } catch {}
      }
      return sendJson(res, 200, { ok: true, provider, state, url: built.url, redirectUri: built.redirectUri, mode: mode === 'qr' ? 'qr' : 'browser' });
    }
    if (req.method === 'GET' && pathname === '/auth/oauth/status') {
      const state = String(url.searchParams.get('state') || '').trim();
      const result = oauthStateResults.get(state);
      if (result) {
        oauthStateResults.delete(state);
        return sendJson(res, 200, { ok: true, ...result });
      }
      if (oauthPendingStates.has(state)) {
        if (Date.now() - (oauthPendingStates.get(state)?.createdAt || 0) > 15 * 60 * 1000) {
          oauthPendingStates.delete(state);
          return sendJson(res, 200, { ok: true, status: 'expired' });
        }
        return sendJson(res, 200, { ok: true, status: 'pending' });
      }
      return sendJson(res, 200, { ok: true, status: 'expired' });
    }
    if (req.method === 'POST' && pathname === '/auth/oauth/complete') {
      const body = await readJsonBody(req);
      const provider = String(body.provider || '').trim().toLowerCase();
      if (!OAUTH_PROVIDERS.includes(provider)) return sendJson(res, 400, { ok: false, error: '不支持的授权平台。' });
      const code = String(body.code || '').trim() || extractOAuthCode(body.callbackUrl || body.url || '');
      if (!code) return sendJson(res, 400, { ok: false, error: '未找到授权码，请粘贴授权后的完整回调链接或 code。' });
      try {
        const out = await completeOAuthAuthorization(provider, code);
        return sendJson(res, 200, { ok: true, ...out });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    const oauthCallbackMatch = /^\/auth\/oauth\/(qq|wechat)\/callback$/i.exec(pathname);
    if (req.method === 'GET' && oauthCallbackMatch) {
      const provider = oauthCallbackMatch[1].toLowerCase();
      const code = String(url.searchParams.get('code') || '');
      const state = String(url.searchParams.get('state') || '');
      const providerError = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '');
      let ok = false;
      let message = '';
      let payload = null;
      if (providerError) {
        message = `授权被取消或失败：${providerError}`;
      } else if (!code) {
        message = '回调地址中没有授权码 code。';
      } else {
        try {
          payload = await completeOAuthAuthorization(provider, code);
          ok = true;
        } catch (err) {
          message = String(err?.message || err);
        }
      }
      if (state) {
        oauthPendingStates.delete(state);
        oauthStateResults.set(state, ok
          ? { status: 'ok', token: payload.token, user: payload.user }
          : { status: 'error', message });
      }
      const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
      const html = ok
        ? `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>授权成功 · Monster hero</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#040b14;color:#e0f2fe;font-family:system-ui,sans-serif}.box{text-align:center;padding:36px 44px;border:1px solid rgba(56,189,248,.35);border-radius:18px;background:linear-gradient(165deg,#0f172a,#0b1220);box-shadow:0 24px 80px rgba(0,0,0,.6)}h1{font-size:22px;margin:0 0 10px;color:#7df3ff}p{color:#94a3b8;font-size:13px;margin:0}</style></head><body><div class="box"><h1>授权成功</h1><p>欢迎回来，正在返回 Monster hero 遥感智能体工作台…</p></div><script>setTimeout(function(){window.close()},1600)</script></body></html>`
        : `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>授权失败 · Monster hero</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#040b14;color:#e0f2fe;font-family:system-ui,sans-serif}.box{max-width:460px;text-align:center;padding:36px 44px;border:1px solid rgba(248,113,113,.35);border-radius:18px;background:linear-gradient(165deg,#0f172a,#0b1220);box-shadow:0 24px 80px rgba(0,0,0,.6)}h1{font-size:22px;margin:0 0 10px;color:#fca5a5}p{color:#94a3b8;font-size:13px;line-height:1.6;margin:0}</style></head><body><div class="box"><h1>授权失败</h1><p>${esc(message)}</p><p style="margin-top:12px">请返回 Monster hero 工作台重新尝试授权。</p></div></body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'POST' && pathname === '/agent-plugins/login') {
      const body = await readJsonBody(req);
      const loginId = String(body.id || '');
      const result = await triggerExternalAgentLogin(loginId, body.proxy ? String(body.proxy) : undefined);
      // 所有智能体统一开启后台登录态监听：登录成功后广播事件，前端无需手动刷新
      if (result?.ok) {
        try {
          const snapshot = await listExternalAgentPlugins();
          startExternalLoginWatch(loginId, snapshot);
        } catch {
          startExternalLoginWatch(loginId);
        }
      }
      return sendJson(res, 200, result);
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/login-code') {
      const body = await readJsonBody(req);
      const id = String(body.id || '');
      const code = String(body.code || '').trim();
      const sess = activeCliAuthProcs.get(id);
      if (!sess || sess.exited || !sess.child?.stdin?.writable) {
        return sendJson(res, 200, { ok: false, message: '当前没有等待授权的登录会话，请重新点击登录按钮。' });
      }
      if (!code) return sendJson(res, 200, { ok: false, message: '请粘贴浏览器授权页给出的授权码或回调链接。' });
      try {
        sess.child.stdin.write(`${code}\n`);
        return sendJson(res, 200, { ok: true, message: '已提交授权码，正在验证并同步账号，请稍候…' });
      } catch (err) {
        return sendJson(res, 200, { ok: false, message: `授权码提交失败：${String(err?.message || err)}` });
      }
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/login-cancel') {
      const body = await readJsonBody(req);
      const id = String(body.id || '');
      stopActiveCliAuthProc(id);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/open-app') {
      const body = await readJsonBody(req);
      const result = await openExternalDesktopApp(String(body.id || ''));
      return sendJson(res, 200, result);
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/test') {
      const body = await readJsonBody(req);
      const result = await testExternalAgentPlugin(body);
      return sendJson(res, 200, result);
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/fetch-models') {
      const body = await readJsonBody(req);
      const result = await fetchExternalPluginModels(body);
      return sendJson(res, 200, result);
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/run-stream') {
      const body = await readJsonBody(req);
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': res.gisOrigin || 'http://wails.localhost',
        'X-Accel-Buffering': 'no',
      });
      let clientClosed = false;
      res.on('close', () => { clientClosed = true; });
      const emit = (evt) => {
        if (clientClosed) return;
        try { res.write(`${JSON.stringify(evt)}\n`); } catch {}
      };
      try {
        const result = await runExternalAgentPrompt(
          String(body.id || ''),
          String(body.prompt || ''),
          body.modelId ? String(body.modelId) : undefined,
          Array.isArray(body.history) ? body.history : [],
          body.reasoningEffort ? String(body.reasoningEffort) : undefined,
          body.sessionId ? String(body.sessionId) : undefined,
          body.permissionMode ? String(body.permissionMode) : 'assist',
          emit
        );
        emit({ type: 'done', result });
      } catch (err) {
        emit({ type: 'error', message: String(err?.message || err) });
      }
      try { res.end(); } catch {}
      return;
    }
    if (req.method === 'POST' && pathname === '/agent-plugins/run') {
      const { id, prompt, modelId, history, reasoningEffort, sessionId, permissionMode } = await readJsonBody(req);
      const result = await runExternalAgentPrompt(
        String(id || ''),
        String(prompt || ''),
        modelId ? String(modelId) : undefined,
        Array.isArray(history) ? history : [],
        reasoningEffort ? String(reasoningEffort) : undefined,
        sessionId ? String(sessionId) : undefined,
        permissionMode ? String(permissionMode) : 'assist'
      );
      return sendJson(res, 200, result);
    }

    // 11. Built-in Native GIS / RS / 3D MCP Auto-Detection & 1-Click Toggle
    if (req.method === 'GET' && pathname === '/mcp/native-status') {
      return sendJson(res, 200, { servers: await getNativeMcpStatus() });
    }
    if (req.method === 'POST' && pathname === '/mcp/native-toggle') {
      const { id, enabled } = await readJsonBody(req);
      const servers = await toggleNativeMcpServer(String(id || ''), Boolean(enabled));
      return sendJson(res, 200, { ok: true, servers });
    }

    if(req.method==='POST' && pathname==='/mcp/dispatch'){
      try{return sendJson(res,200,await nativeHub.dispatch(await readJsonBody(req)))}
      catch(e){return sendJson(res,400,{error:e.message})}
    }
    // 11.1 Built-in Skill Marketplace: local GitHub skill library (skills/skills) catalog & 1-click install into kernel
    if (req.method === 'GET' && pathname === '/skills/library-catalog') {
      return sendJson(res, 200, { packs: await getSkillLibraryCatalog() });
    }
    if (req.method === 'POST' && pathname === '/skills/library-install') {
      if (!kernel.ready || !kernel.initialized) {
        if (!kernel.proc) await kernel.start();
        else await kernel.waitReady(30000);
      }
      const body = await readJsonBody(req);
      const result = await installSkillLibraryPack(String(body.packId || ''), Array.isArray(body.skillNames) ? body.skillNames : null);
      return sendJson(res, 200, result);
    }

    // 11.2 Generative 3D Learning Studio: knowledge projects + agent-generated declarative Three.js scenes
    if (req.method === 'POST' && pathname === '/learning/generate') {
      const body = await readJsonBody(req);
      try {
        const result = await generateLearningSceneWithModel(body);
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: String(err?.message || err) });
      }
    }
    if (req.method === 'GET' && pathname === '/learning/projects') {
      const projects = await listLearningProjects();
      return sendJson(res, 200, { ok: true, projects });
    }
    if (req.method === 'POST' && pathname === '/learning/projects') {
      const body = await readJsonBody(req);
      try {
        const project = await createLearningProjectRecord({ name: body.name, description: body.description });
        const summary = summarizeLearningProject(project);
        broadcastEvent({ type: 'event', event: 'host_learning_projects_updated', projectId: project.id, project: summary });
        return sendJson(res, 200, { ok: true, project: summary });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    const learningProjectMatch = /^\/learning\/projects\/([a-zA-Z0-9_-]{1,64})(?:\/(generate|scenes)(?:\/([a-zA-Z0-9_-]{1,64}))?)?$/.exec(pathname);
    if (learningProjectMatch) {
      const projectId = learningProjectMatch[1];
      const sub = learningProjectMatch[2] || '';
      const sceneId = learningProjectMatch[3] || '';
      try {
        if (!sub && req.method === 'GET') {
          const project = await readLearningProject(projectId);
          return sendJson(res, 200, { ok: true, project, summary: summarizeLearningProject(project) });
        }
        if (!sub && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const project = await readLearningProject(projectId);
          if (typeof body.name === 'string' && body.name.trim()) project.name = body.name.trim().slice(0, 80);
          if (typeof body.description === 'string') project.description = body.description.trim().slice(0, 600);
          if (typeof body.activeSceneId === 'string' && project.scenes.some((s) => s.id === body.activeSceneId)) {
            project.activeSceneId = body.activeSceneId;
          }
          const saved = await saveLearningProject(project);
          const summary = summarizeLearningProject(saved);
          broadcastEvent({ type: 'event', event: 'host_learning_projects_updated', projectId: saved.id, project: summary });
          return sendJson(res, 200, { ok: true, project: saved, summary });
        }
        if (!sub && req.method === 'DELETE') {
          await deleteLearningProjectRecord(projectId);
          broadcastEvent({ type: 'event', event: 'host_learning_projects_updated', projectId, deleted: true });
          return sendJson(res, 200, { ok: true, id: projectId });
        }
        if (sub === 'generate' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await generateSceneIntoProject({
            projectId,
            prompt: body.prompt,
            mode: body.mode,
            sceneId: body.sceneId || body.currentSceneId,
            locale: body.locale,
          });
          return sendJson(res, 200, { ok: true, projectId: result.project.id, scene: result.sceneEntry.scene, sceneId: result.sceneEntry.id, project: result.summary, model: result.model });
        }
        if (sub === 'scenes' && !sceneId && req.method === 'POST') {
          const body = await readJsonBody(req);
          const project = await readLearningProject(projectId);
          const now = new Date().toISOString();
          const incoming = body && typeof body.scene === 'object' && body.scene ? body.scene : {};
          const scene = {
            title: String(incoming.title || body.title || '未命名 3D 场景').slice(0, 120),
            subtitle: String(incoming.subtitle || '').slice(0, 300),
            subject: String(incoming.subject || 'other').slice(0, 40),
            summary: String(incoming.summary || '').slice(0, 2000),
            background: incoming.background || '#0b1220',
            camera: incoming.camera && typeof incoming.camera === 'object' ? incoming.camera : { position: [12, 9, 16], target: [0, 2, 0], fov: 45 },
            lights: Array.isArray(incoming.lights) ? incoming.lights.slice(0, 6) : undefined,
            variables: Array.isArray(incoming.variables) ? incoming.variables.slice(0, 40) : [],
            objects: Array.isArray(incoming.objects) ? incoming.objects.slice(0, 400) : [],
            steps: Array.isArray(incoming.steps) ? incoming.steps.slice(0, 40) : [],
            formulaCards: Array.isArray(incoming.formulaCards) ? incoming.formulaCards.slice(0, 30) : [],
            quiz: incoming.quiz || null,
          };
          const sceneId = `ls-${randomUUID().slice(0, 8)}`;
          project.scenes.push({ id: sceneId, title: scene.title, prompt: String(body.prompt || '手动创建 / Manual modeling'), model: 'manual', createdAt: now, updatedAt: now, scene });
          if (project.scenes.length > 30) project.scenes = project.scenes.slice(-30);
          project.activeSceneId = sceneId;
          const saved = await saveLearningProject(project);
          const summary = summarizeLearningProject(saved);
          broadcastEvent({ type: 'event', event: 'host_learning_scene_updated', projectId: saved.id, sceneId, project: summary, source: 'manual-edit' });
          return sendJson(res, 200, { ok: true, sceneId, scene, project: saved, summary });
        }
        if (sub === 'scenes' && sceneId && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const project = await readLearningProject(projectId);
          const entry = project.scenes.find((s) => s.id === sceneId);
          if (!entry) throw new Error('可视化不存在或已被删除');
          const incoming = body && typeof body.scene === 'object' ? body.scene : null;
          if (!incoming || !Array.isArray(incoming.objects)) throw new Error('场景数据不合法：缺少 objects 数组');
          const merged = {
            ...entry.scene,
            ...incoming,
            title: String(incoming.title || entry.scene?.title || entry.title || '未命名 3D 场景').slice(0, 120),
            subtitle: String(incoming.subtitle ?? entry.scene?.subtitle ?? '').slice(0, 300),
            summary: String(incoming.summary ?? entry.scene?.summary ?? '').slice(0, 2000),
            objects: incoming.objects.slice(0, 400),
            steps: Array.isArray(incoming.steps) ? incoming.steps.slice(0, 40) : entry.scene?.steps || [],
            variables: Array.isArray(incoming.variables) ? incoming.variables.slice(0, 40) : entry.scene?.variables || [],
            formulaCards: Array.isArray(incoming.formulaCards) ? incoming.formulaCards.slice(0, 30) : entry.scene?.formulaCards || [],
          };
          entry.scene = merged;
          entry.title = merged.title;
          entry.updatedAt = new Date().toISOString();
          const saved = await saveLearningProject(project);
          const summary = summarizeLearningProject(saved);
          broadcastEvent({ type: 'event', event: 'host_learning_scene_updated', projectId: saved.id, sceneId, project: summary, source: 'manual-edit' });
          return sendJson(res, 200, { ok: true, scene: entry.scene, project: saved, summary });
        }
        if (sub === 'scenes' && sceneId && req.method === 'DELETE') {
          const project = await readLearningProject(projectId);
          const before = project.scenes.length;
          project.scenes = project.scenes.filter((s) => s.id !== sceneId);
          if (project.activeSceneId === sceneId) {
            const last = project.scenes[project.scenes.length - 1];
            project.activeSceneId = last ? last.id : null;
          }
          const saved = await saveLearningProject(project);
          const summary = summarizeLearningProject(saved);
          broadcastEvent({ type: 'event', event: 'host_learning_projects_updated', projectId: saved.id, project: summary });
          return sendJson(res, 200, { ok: true, removed: before - project.scenes.length, project: saved, summary });
        }
        return sendJson(res, 404, { ok: false, error: 'Unknown learning project endpoint' });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }

    // 12. Production Blender 3D Mechanism Script & Live Render Endpoints
    if (req.method === 'POST' && pathname === '/blender/script') {
      const body = await readJsonBody(req);
      const { buildRsMechanismScript, buildGisToBlenderScript } = await import('../mcp-servers/blender-mcp.mjs');
      const code = body.layerPath
        ? buildGisToBlenderScript(body.layerPath, body.layerName || 'GIS_3D', body.outputPng || '')
        : buildRsMechanismScript(body.sceneType || 'radiative_transfer', body.outputPng || '', body.params || {});
      return sendJson(res, 200, { ok: true, code, blenderPath: detectLocalToolPath('blender-mcp') });
    }
    if (req.method === 'POST' && pathname === '/blender/render') {
      const body = await readJsonBody(req);
      const blenderExe = detectLocalToolPath('blender-mcp');
      const { buildRsMechanismScript } = await import('../mcp-servers/blender-mcp.mjs');
      const outPng = join(DATA_DIR, `blender_${body.sceneType || 'rs'}_${Date.now()}.png`);
      const code = body.customCode ? String(body.customCode) : buildRsMechanismScript(body.sceneType || 'radiative_transfer', outPng, body.params || {});
      if (!blenderExe) {
        return sendJson(200, { ok: false, error: '本机未检测到 Blender 4.x，已生成完整 bpy 脚本供复制或导出运行。', code });
      }
      const scriptFile = join(DATA_DIR, `blender_run_${Date.now()}.py`);
      await writeFile(scriptFile, code, 'utf8');
      const renderRes = await new Promise((resolveR, rejectR) => {
        const child = spawn(blenderExe, ['--background', '--python', scriptFile], { windowsHide: true });
        let out = '';
        let err = '';
        const timer = setTimeout(() => { child.kill(); rejectR(new Error('Blender 渲染超时 (120s)')); }, 120000);
        child.stdout.on('data', (d) => (out += d.toString('utf8')));
        child.stderr.on('data', (d) => (err += d.toString('utf8')));
        child.on('error', (e) => { clearTimeout(timer); rejectR(e); });
        child.on('close', (c) => { clearTimeout(timer); if (c !== 0 && !existsSync(outPng)) rejectR(new Error(err.slice(0, 800) || `Blender exit ${c}`)); else resolveR({ out, err }); });
      });
      let imageDataUrl = '';
      if (existsSync(outPng)) {
        const buf = await readFile(outPng);
        imageDataUrl = `data:image/png;base64,${buf.toString('base64')}`;
        // Auto-archive Blender render + full bpy script into Results Vault!
        try {
          await fetchEngine('/vault/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: `Blender 3D 渲染 · ${body.sceneType || 'RS_Mechanism'}`,
              category: 'blender',
              summary: `Blender EEVEE/Cycles 1600×900 · ${body.sceneType || 'radiative_transfer'}`,
              filePath: outPng,
              previewDataUrl: imageDataUrl,
              sourceCode: code,
              language: 'python',
              tags: ['Blender', '3D', body.sceneType || 'rs'],
            }),
          });
        } catch {}
      }
      return sendJson(res, 200, { ok: true, imageDataUrl, outputPath: outPng, code, stdout: renderRes.out.slice(-1200) });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: String(err?.message || err) });
  }
});

/* -------------------------------------------------------------------------- */
/*  External VS Code–Style Agent Plugin Host & Native MCP Auto-Detection      */
/* -------------------------------------------------------------------------- */

const AGENT_PLUGINS_PATH = join(DATA_DIR, 'agent-plugins.json');

const AGENT_PLUGIN_DEFS = [
  {
    id: 'deepseek-harness',
    name: 'DeepSeek Harness',
    vendor: 'DeepSeek',
    color: '#4D6BFE',
    mode: 'cli_or_api',
    descZh: 'DeepSeek Harness 官方智能体插件，支持弹出官方登录界面登录个人 DeepSeek 账号，自动同步账户余额与原生模型（亦支持配置中转站 / 第三方 API）。',
    descEn: 'Official DeepSeek Harness agent with browser OAuth sign-in, live wallet & native models (plus relay/3rd-party API support).',
    loginUrl: 'https://chat.deepseek.com/',
    loginButtonLabel: '使用 DeepSeek 账号登录',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    cliNames: ['dsh.exe', 'dsh.cmd', 'dsh'],
    installHint: '',
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    color: '#10A37F',
    mode: 'cli_or_api',
    descZh: 'OpenAI Codex 原生编程与空间分析智能体，直连本机 ChatGPT 账号、原生模型与实时额度。',
    descEn: 'OpenAI Codex native agent synced with your local ChatGPT account, models, and live quota.',
    loginUrl: 'https://chatgpt.com/',
    loginButtonLabel: '使用 ChatGPT 账号登录',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['codex.exe', 'codex.cmd', 'codex'],
    installHint: 'npm i -g @openai/codex',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    color: '#D97757',
    mode: 'cli_or_api',
    descZh: 'Anthropic Claude Code 原生智能体，直连本机 claude CLI、本地配置与会话记录。',
    descEn: 'Anthropic Claude Code native agent running your signed-in local claude CLI.',
    loginUrl: 'https://claude.ai/login',
    loginButtonLabel: '使用 Claude 账号登录',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['claude.cmd', 'claude.ps1', 'claude.exe', 'claude'],
    installHint: 'npm i -g @anthropic-ai/claude-code',
  },
  {
    id: 'antigravity',
    name: '反重力 (Antigravity)',
    vendor: 'Google',
    color: '#4285F4',
    mode: 'cli_or_api',
    descZh: 'Google Antigravity 原生智能体（Antigravity CLI / agy），使用你自己的 Google 账号登录，直接复用 Antigravity 内的模型与配额。',
    descEn: 'Google Antigravity native agent (Antigravity CLI / agy) signed in with your own Google account and its available models.',
    loginUrl: 'https://antigravity.google/',
    loginButtonLabel: '使用 Google 账号登录',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['agy.exe', 'agy.cmd', 'agy', 'gemini.cmd', 'gemini.ps1', 'gemini'],
    installHint: '安装 Antigravity CLI（agy）并使用 Google 账号登录',
  },
  {
    id: 'kimi',
    name: 'Kimi Code',
    vendor: 'Moonshot AI',
    color: '#0EA5E9',
    mode: 'cli_or_api',
    descZh: '月之暗面 Kimi Code 原生智能体，支持 Kimi 账号 OAuth 设备授权与本机 kimi CLI。',
    descEn: 'Moonshot Kimi Code native agent with Kimi device-code OAuth and local kimi CLI.',
    loginUrl: 'https://www.kimi.com/code',
    loginButtonLabel: '使用 Kimi 账号登录',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['kimi.exe', 'kimi.cmd', 'kimi'],
    installHint: '安装 Kimi Code CLI',
  },
  {
    id: 'trae',
    name: 'Trae（国内版 CLI）',
    vendor: 'ByteDance',
    color: '#22C55E',
    mode: 'cli_or_api',
    descZh: '字节跳动 TRAE CLI 国内版（traecli）原生智能体：使用你自己的 Trae 国内账号登录，不拉起 IDE，自动读取账号真实模型 ID 并流式展示思考与执行过程。',
    descEn: 'ByteDance TRAE CLI (China, traecli) native agent — sign in with your own Trae CN account, live model IDs & streaming reasoning.',
    loginUrl: 'https://www.trae.cn/',
    loginButtonLabel: '使用 Trae 国内版账号登录 (traecli)',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['traecli.exe', 'traecli.cmd', 'traex.exe', 'trae-cli.exe', 'trae-cli.cmd'],
    installHint: '安装 TRAE CLI 国内版：irm https://trae.cn/trae-cli/install_v2.ps1 | iex，然后点击登录',
  },
  {
    id: 'qoder',
    name: 'Qoder',
    vendor: 'Alibaba',
    color: '#6366F1',
    mode: 'cli_or_api',
    descZh: '阿里 Qoder 原生智能体，使用 qodercli 官方登录并动态拉取你 Qoder 账号的真实模型。',
    descEn: 'Alibaba Qoder native agent using qodercli OAuth login and live account models.',
    loginUrl: 'https://qoder.com.cn/',
    loginButtonLabel: '使用 Qoder 账号登录',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['qodercli-cn.exe', 'qodercli-cn.cmd', 'qodercli-cn', 'qodercli.exe', 'qodercli.cmd', 'qodercli-wake.exe', 'qodercli'],
    installHint: '安装 Qoder 国内版 CLI（qodercli-cn）或使用第三方 API',
  },
  {
    id: 'doubao',
    name: '豆包（官方 CLI）',
    vendor: '火山引擎 / 豆包',
    color: '#3B82F6',
    mode: 'cli_or_api',
    descZh: '豆包官方 CLI（doubao）原生智能体：支持豆包账号终端扫码登录，自动读取账号真实模型 ID 并流式展示思考与执行过程。',
    descEn: 'Official Doubao CLI (doubao) native agent — QR login, live model IDs & streaming reasoning.',
    loginUrl: 'https://www.doubao.com/',
    loginButtonLabel: '使用豆包账号扫码登录 (doubao CLI)',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['doubao.exe', 'doubao.cmd'],
    installHint: '安装豆包官方 CLI：npm install -g @bytedance/doubao-cli，然后点击登录扫码',
  },
  {
    id: 'zcode',
    name: 'ZCode',
    vendor: '智谱 Z.ai',
    color: '#8B5CF6',
    mode: 'cli_or_api',
    descZh: '智谱 ZCode 原生编程智能体，直连本机 ~/.zcode 配置与 GLM-5.3 等原生模型。',
    descEn: 'Zhipu ZCode native agent synced with your local ~/.zcode config and GLM-5.3 models.',
    loginUrl: 'https://chat.z.ai/',
    loginButtonLabel: '使用智谱 ZCode 账号登录',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: '',
    defaultModels: [],
    cliNames: ['zcode.exe', 'zcode.cmd', 'zcode'],
    installHint: '安装 ZCode 客户端',
  },
];

let winInstalledAppsCache = null;

function scanWindowsInstalledApps() {
  if (winInstalledAppsCache !== null) return winInstalledAppsCache;
  if (process.platform !== 'win32') {
    winInstalledAppsCache = [];
    return winInstalledAppsCache;
  }
  try {
    const ps = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$paths = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
      "$items = Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.InstallLocation -or $_.DisplayIcon) } | Select-Object DisplayName, InstallLocation, DisplayIcon",
      "ConvertTo-Json -InputObject @($items) -Compress -Depth 2",
    ].join('; ');
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    const r = spawnSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = String(r.stdout || '').trim();
    const s = out.indexOf('[');
    const e = out.lastIndexOf(']');
    if (s >= 0 && e > s) {
      const parsed = JSON.parse(out.slice(s, e + 1));
      winInstalledAppsCache = Array.isArray(parsed) ? parsed : [];
      return winInstalledAppsCache;
    }
  } catch {}
  winInstalledAppsCache = [];
  return winInstalledAppsCache;
}

function resolveExeFromRegistry(nameRegex, exeNames) {
  const apps = scanWindowsInstalledApps();
  for (const app of apps) {
    const dn = String(app?.DisplayName || '');
    if (!nameRegex.test(dn)) continue;
    const dirs = [];
    const loc = String(app?.InstallLocation || '').trim().replace(/^"|"$/g, '');
    if (loc) dirs.push(loc);
    const iconRaw = String(app?.DisplayIcon || '').trim().replace(/^"|"$/g, '').split(',')[0].trim();
    if (iconRaw) {
      if (iconRaw.toLowerCase().endsWith('.exe') && existsSync(iconRaw)) {
        const bn = basename(iconRaw).toLowerCase();
        if (exeNames.some((e) => e.toLowerCase() === bn)) return iconRaw;
      }
      dirs.push(dirname(iconRaw));
    }
    for (const dir of dirs) {
      if (!dir || !existsSync(dir)) continue;
      for (const ex of exeNames) {
        for (const cand of [join(dir, ex), join(dir, 'app', ex), join(dir, 'bin', ex)]) {
          if (existsSync(cand)) return cand;
        }
      }
    }
  }
  return '';
}

function findDesktopAppOnWindows(id) {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const rules = {
    antigravity: {
      re: /antigravity/i,
      exes: ['Antigravity.exe', 'Antigravity IDE.exe'],
      fallbacks: [
        join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
        join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
        '/Applications/Antigravity.app',
      ],
    },
    trae: {
      re: /\btrae\b/i,
      exes: ['Trae CN.exe', 'Trae.exe', 'TRAE SOLO.exe'],
      fallbacks: [
        join(localAppData, 'Programs', 'Trae CN', 'Trae CN.exe'),
        join(localAppData, 'Programs', 'Trae', 'Trae.exe'),
        '/Applications/Trae.app',
      ],
    },
    qoder: {
      re: /^qoder\b/i,
      exes: ['Qoder.exe', 'Qoder CN.exe'],
      fallbacks: [
        join(localAppData, 'Programs', 'Qoder', 'Qoder.exe'),
        join(progFiles, 'Qoder', 'Qoder.exe'),
        '/Applications/Qoder.app',
      ],
    },
    zcode: {
      re: /\bzcode\b/i,
      exes: ['ZCode.exe'],
      fallbacks: [
        join(localAppData, 'Programs', 'ZCode', 'ZCode.exe'),
        join(progFiles, 'ZCode', 'ZCode.exe'),
        '/Applications/ZCode.app',
      ],
    },
    doubao: {
      re: /doubao|豆包/i,
      exes: ['Doubao.exe'],
      fallbacks: [
        join(localAppData, 'Doubao', 'Application', 'Doubao.exe'),
        join(localAppData, 'Doubao', 'Doubao.exe'),
        '/Applications/Doubao.app',
      ],
    },
    kimi: {
      re: /\bkimi\b/i,
      exes: ['Kimi.exe'],
      fallbacks: [
        join(localAppData, 'Programs', 'kimi-desktop', 'Kimi.exe'),
        '/Applications/Kimi.app',
      ],
    },
  };
  const rule = rules[id];
  if (!rule) return '';
  if (process.platform === 'win32') {
    const fromReg = resolveExeFromRegistry(rule.re, rule.exes);
    if (fromReg) return fromReg;
  }
  return rule.fallbacks.find((p) => existsSync(p)) || '';
}

function findCliOnWindows(id, cliNames) {
  const home = homedir();
  const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
  if (id === 'codex') {
    const found = discoverCodexCli();
    if (found) return found;
  }
  if (id === 'claude') {
    // Prefer the real native claude.exe binary (npm's claude.cmd shim breaks after auto-updates)
    const realClaudeCandidates = [
      join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'node_modules', '@anthropic-ai', 'claude-code-win32-x64', 'claude.exe'),
      join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      join(home, '.local', 'bin', 'claude.exe'),
    ];
    const hit = realClaudeCandidates.find((p) => existsSync(p));
    if (hit) return hit;
  }
  const extraDirs = [
    join(home, '.kimi-code', 'bin'),
    join(home, '.qoderwake', 'bin', 'qodercli'),
    join(home, '.qoder-cn', 'bin'),
    join(home, '.gemini', 'bin'),
    join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'agy', 'bin'),
    join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'TraeCLI', 'bin'),
    join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'doubao_cli', 'app', 'current'),
    join(STUDIO_ROOT, 'agent-runtime', 'node'),
    join(home, '.local', 'bin'),
    join(appData, 'npm'),
    join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'antigravity', 'bin'),
    join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'Antigravity', 'bin'),
    ...(process.env.PATH || '').split(';').filter(Boolean),
  ];
  for (const dir of extraDirs) {
    for (const nm of cliNames) {
      const cand = join(dir, nm);
      try {
        if (existsSync(cand) && statSync(cand).isFile()) return cand;
      } catch {}
    }
  }
  return null;
}

function isAgyCliPath(cliPath) {
  if (!cliPath) return false;
  const b = basename(String(cliPath)).toLowerCase();
  return b === 'agy' || b === 'agy.exe' || b === 'agy.cmd';
}

function resolveAntigravityCli(savedCli) {
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === 'antigravity');
  const detected = def ? findCliOnWindows('antigravity', def.cliNames) : null;
  // 优先使用用户本机已安装的 Antigravity CLI（agy）；没有时再回退到手工配置路径或旧 Gemini CLI
  if (detected && isAgyCliPath(detected)) return detected;
  return savedCli || detected;
}

async function readExternalPluginStore() {
  try {
    return decodeStore(await readFile(AGENT_PLUGINS_PATH, 'utf8'));
  } catch (e) {
    if(e.code!=='ENOENT')throw e;
    return {};
  }
}

function decodeJwtPayloadSafe(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function readZCodeNativeState() {
  const home = homedir();
  const res = { signedIn: false, accountLabel: '', activeProvider: null, models: [], defaultModel: '' };
  try {
    const cfgPath = join(home, '.zcode', 'v2', 'config.json');
    if (!existsSync(cfgPath)) return res;
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    const providers = cfg?.provider && typeof cfg.provider === 'object' ? Object.entries(cfg.provider) : [];
    const allModels = [];
    let chosen = null;
    for (const [pid, prov] of providers) {
      if (!prov || typeof prov !== 'object') continue;
      const hasKey = Boolean(prov?.options?.apiKey);
      const isEnabled = prov.enabled !== false;
      const mList = prov.models && typeof prov.models === 'object' ? Object.keys(prov.models) : [];
      if (hasKey && (isEnabled || !chosen)) {
        if (!chosen || (isEnabled && !chosen.enabled)) {
          chosen = {
            id: pid,
            name: prov.name || pid,
            kind: prov.kind || 'openai',
            baseURL: prov.options?.baseURL || '',
            apiKey: prov.options?.apiKey || '',
            enabled: isEnabled,
            models: mList,
          };
        }
      }
      if (hasKey || pid.includes('zai') || pid.includes('bigmodel')) {
        for (const mn of mList) allModels.push(mn);
      }
    }
    res.models = Array.from(new Set(allModels));
    if (chosen) {
      res.signedIn = true;
      res.activeProvider = chosen;
      res.defaultModel = chosen.models[0] || res.models[0] || 'GLM-5.3';
      res.accountLabel = `ZCode 已登录 (${chosen.name})`;
    }
  } catch {}
  return res;
}

function readClaudeNativeState() {
  const home = homedir();
  let model = '';
  let envModel = '';
  let permMode = '';
  let effort = 'high';
  let hasEnvAuth = false;
  let envBaseUrl = '';
  let envModels = [];
  try {
    const p = join(home, '.claude', 'settings.json');
    if (existsSync(p)) {
      const cfg = JSON.parse(readFileSync(p, 'utf8'));
      if (typeof cfg.model === 'string') model = cfg.model.trim();
      if (typeof cfg.permissions?.defaultMode === 'string') permMode = cfg.permissions.defaultMode.trim();
      if (cfg.env && typeof cfg.env === 'object') {
        if (cfg.env.ANTHROPIC_AUTH_TOKEN || cfg.env.ANTHROPIC_API_KEY) hasEnvAuth = true;
        if (typeof cfg.env.ANTHROPIC_BASE_URL === 'string') envBaseUrl = cfg.env.ANTHROPIC_BASE_URL.trim();
        for (const k of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL']) {
          if (typeof cfg.env[k] === 'string' && cfg.env[k].trim()) {
            if (!envModel) envModel = cfg.env[k].trim();
            envModels.push(cfg.env[k].trim());
          }
        }
      }
      if (cfg.modelSettings && typeof cfg.modelSettings === 'object') {
        for (const [mk, mv] of Object.entries(cfg.modelSettings)) {
          if (mk) envModels.push(mk);
          if (mv && typeof mv.effortLevel === 'string') effort = mv.effortLevel.trim().toLowerCase();
        }
      }
    }
  } catch {}
  return {
    model: envModel || model,
    permMode,
    effort,
    hasEnvAuth,
    envBaseUrl,
    models: Array.from(new Set(envModels)),
  };
}

let kimiProviderCache = { ts: 0, hasOAuth: false, models: [], defaultModel: '', refreshing: false };

function refreshKimiProviderAsync(cliPath) {
  if (kimiProviderCache.refreshing || !cliPath) return;
  kimiProviderCache.refreshing = true;
  const child = spawn(cliPath, ['provider', 'list', '--json'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const timer = setTimeout(() => { try { child.kill(); } catch {}; kimiProviderCache.refreshing = false; }, 10000);
  child.stdout.on('data', (d) => { out += d.toString('utf8'); });
  child.on('error', () => { clearTimeout(timer); kimiProviderCache.refreshing = false; });
  child.on('close', () => {
    clearTimeout(timer);
    kimiProviderCache.refreshing = false;
    try {
      const startIdx = out.indexOf('{');
      const endIdx = out.lastIndexOf('}');
      if (startIdx >= 0 && endIdx > startIdx) {
        const parsed = JSON.parse(out.slice(startIdx, endIdx + 1));
        const provs = parsed?.providers && typeof parsed.providers === 'object' ? Object.values(parsed.providers) : [];
        const hasOAuth = provs.some((p) => Boolean(p?.oauth || p?.apiKey));
        const models = parsed?.models && typeof parsed.models === 'object' ? Object.keys(parsed.models) : [];
        kimiProviderCache = {
          ts: Date.now(),
          hasOAuth,
          models,
          defaultModel: models[0] || '',
          refreshing: false,
        };
      }
    } catch {}
  });
}

function readKimiNativeState(cliPath) {
  const home = homedir();
  let model = kimiProviderCache.defaultModel || '';
  let models = [...kimiProviderCache.models];
  let hasCred = kimiProviderCache.hasOAuth;
  for (const p of [join(home, '.kimi-code', 'config.toml'), join(home, '.kimi', 'config.toml')]) {
    try {
      if (!existsSync(p)) continue;
      const txt = readFileSync(p, 'utf8');
      const m = txt.match(/^\s*default_model\s*=\s*["']([^"']+)["']/m);
      if (m) model = m[1].trim();
      for (const hit of txt.matchAll(/^\s*model\s*=\s*["']([^"']+)["']/gm)) {
        if (hit[1]) models.push(hit[1].trim());
      }
      if (/api_key\s*=\s*["'][^"']+["']|oauth|access_token|refresh_token/i.test(txt)) hasCred = true;
    } catch {}
  }
  for (const cp of [
    join(home, '.kimi-code', 'credentials.json'),
    join(home, '.kimi-code', 'auth.json'),
    join(home, '.kimi', 'credentials.json'),
  ]) {
    if (existsSync(cp)) hasCred = true;
  }
  // Synchronously populate once if cache is completely cold (fast ~300ms for kimi.exe!)
  if (cliPath && kimiProviderCache.ts === 0) {
    try {
      const r = spawnSync(cliPath, ['provider', 'list', '--json'], {
        encoding: 'utf8',
        timeout: 4500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const out = String(r.stdout || '');
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s >= 0 && e > s) {
        const parsed = JSON.parse(out.slice(s, e + 1));
        const provs = parsed?.providers && typeof parsed.providers === 'object' ? Object.values(parsed.providers) : [];
        const hasOAuth = provs.some((p) => Boolean(p?.oauth || p?.apiKey));
        const mIds = parsed?.models && typeof parsed.models === 'object' ? Object.keys(parsed.models) : [];
        kimiProviderCache = { ts: Date.now(), hasOAuth, models: mIds, defaultModel: mIds[0] || '', refreshing: false };
        hasCred = hasCred || hasOAuth;
        models = mIds.length ? mIds : models;
        if (!model && mIds[0]) model = mIds[0];
      }
    } catch {}
  } else if (cliPath && Date.now() - kimiProviderCache.ts > 300000) {
    refreshKimiProviderAsync(cliPath);
  }
  const finalModels = kimiProviderCache.models.length ? kimiProviderCache.models : models;
  return { model: model || finalModels[0] || '', models: Array.from(new Set(finalModels)), hasCred };
}

let qoderStatusCache = { ts: 0, signedIn: false, username: '', email: '', models: [], refreshingModels: false };

function refreshQoderModelsAsync(cliPath) {
  if (qoderStatusCache.refreshingModels || !cliPath) return;
  qoderStatusCache.refreshingModels = true;
  const child = spawn(cliPath, ['--list-models'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const timer = setTimeout(() => { try { child.kill(); } catch {}; qoderStatusCache.refreshingModels = false; }, 28000);
  child.stdout.on('data', (d) => { out += d.toString('utf8'); });
  child.on('error', () => { clearTimeout(timer); qoderStatusCache.refreshingModels = false; });
  child.on('close', () => {
    clearTimeout(timer);
    qoderStatusCache.refreshingModels = false;
    const models = parseQoderModelsOutput(out);
    if (models.length > 0) {
      qoderStatusCache.models = models;
    }
  });
}

function readQoderNativeState(cliPath) {
  if (!cliPath) return { signedIn: false, username: '', email: '', models: [], defaultModel: '' };
  const authUserFile = join(homedir(), '.qoder', '.auth', 'user');
  const hasAuthFile = existsSync(authUserFile);

  // Instant unauthenticated detection (never cache signedIn=false for 3 minutes!)
  if (!hasAuthFile) {
    qoderStatusCache = { ts: Date.now(), signedIn: false, username: '', email: '', models: [], refreshingModels: false };
    return { signedIn: false, username: '', email: '', models: [], defaultModel: '' };
  }

  // Authenticated! Refresh username/email via fast `qodercli status` (~1s) if not yet cached
  if (!qoderStatusCache.signedIn || Date.now() - qoderStatusCache.ts > 180000) {
    let username = qoderStatusCache.username;
    let email = qoderStatusCache.email;
    try {
      const r = spawnSync(cliPath, ['status'], {
        encoding: 'utf8',
        timeout: 4500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const txt = stripAnsiCodes(`${r.stdout || ''}\n${r.stderr || ''}`);
      const uM = txt.match(/Username:\s*(.+)/i);
      const eM = txt.match(/Email:\s*(.+)/i);
      if (uM) username = uM[1].trim();
      if (eM) email = eM[1].trim();
    } catch {}
    qoderStatusCache = {
      ...qoderStatusCache,
      ts: Date.now(),
      signedIn: true,
      username,
      email,
    };
    refreshQoderModelsAsync(cliPath);
  }

  const effectiveModels = qoderStatusCache.models.length > 0 ? qoderStatusCache.models : ['auto'];
  return {
    signedIn: true,
    username: qoderStatusCache.username,
    email: qoderStatusCache.email,
    models: effectiveModels,
    defaultModel: effectiveModels[0] || 'auto',
  };
}

let agyModelsCache = { ts: 0, models: [], refreshing: false };

function refreshAntigravityModelsAsync(cliPath) {
  if (agyModelsCache.refreshing || !cliPath) return;
  const isAgy = isAgyCliPath(cliPath);
  if (!isAgy && !/gemini/i.test(basename(cliPath))) return;
  agyModelsCache.refreshing = true;
  const child = spawn(cliPath, isAgy ? ['models'] : ['models', '-o', 'json'], {
    windowsHide: true,
    shell: cliPath.toLowerCase().endsWith('.cmd'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const timer = setTimeout(() => { try { child.kill(); } catch {}; agyModelsCache.refreshing = false; }, isAgy ? 20000 : 15000);
  child.stdout.on('data', (d) => { out += d.toString('utf8'); });
  child.on('error', () => { clearTimeout(timer); agyModelsCache.refreshing = false; });
  child.on('close', () => {
    clearTimeout(timer);
    agyModelsCache.refreshing = false;
    try {
      if (isAgy) {
        // agy models 每行 "model-id<TAB>可读名称"（首行是 Fetching available models... 提示）
        const models = out
          .split(/\r?\n/)
          .map((l) => l.split('\t')[0].trim())
          .filter((s) => /^[a-z0-9][a-z0-9._-]+$/i.test(s));
        if (models.length > 0) agyModelsCache = { ts: Date.now(), models, refreshing: false };
        return;
      }
      const startIdx = out.indexOf('[');
      const endIdx = out.lastIndexOf(']');
      if (startIdx >= 0 && endIdx > startIdx) {
        const parsed = JSON.parse(out.slice(startIdx, endIdx + 1));
        if (Array.isArray(parsed)) {
          const models = parsed.map((m) => String(m?.modelId || m?.id || m?.name || '').trim()).filter(Boolean);
          if (models.length > 0) agyModelsCache = { ts: Date.now(), models, refreshing: false };
        }
      }
    } catch {}
  });
}

let agyStatusCache = { ts: 0, cliPath: '', signedIn: false, email: '' };
let agyGisMcpEnsured = false;

function ensureAgyGisMcp(agyCli) {
  if (agyGisMcpEnsured) return true;
  try {
    const nodeCli = bundledNodePath() || process.execPath;
    const mcpScript = join(STUDIO_ROOT, 'mcp-servers', 'gis-studio-mcp.mjs');
    const cfgPath = join(homedir(), '.gemini', 'config', 'mcp_config.json');
    let has = false;
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const entry = cfg?.mcpServers?.['gis-studio'];
      has = Boolean(
        entry &&
          String(entry.command || '').toLowerCase() === nodeCli.toLowerCase() &&
          Array.isArray(entry.args) &&
          String(entry.args[0] || '').toLowerCase() === mcpScript.toLowerCase()
      );
    } catch {}
    if (!has) {
      const r = spawnSync(agyCli, ['mcp', 'add', 'gis-studio', nodeCli, mcpScript], {
        windowsHide: true,
        timeout: 20000,
        encoding: 'utf8',
      });
      has = r.status === 0;
    }
    if (has) agyGisMcpEnsured = true;
    return has;
  } catch {
    return false;
  }
}

function readAntigravityNativeState(cliPath) {
  const home = homedir();
  const isAgy = isAgyCliPath(cliPath);
  let googleEmail = '';
  let signedIn = false;
  let models = agyModelsCache.models.length > 0 ? agyModelsCache.models : [];
  let defaultModel = '';

  if (isAgy && cliPath) {
    // Antigravity CLI：`agy login --status` 读取 Windows 凭据管理器里的用户 Google 账号会话（缓存 30s）
    if (Date.now() - agyStatusCache.ts > 30000 || agyStatusCache.cliPath !== cliPath) {
      try {
        const r = spawnSync(cliPath, ['login', '--status'], { windowsHide: true, timeout: 8000, encoding: 'utf8' });
        const txt = `${r.stdout || ''}\n${r.stderr || ''}`;
        const m = txt.match(/Signed in as\s+(.+?)\s+\(/i);
        agyStatusCache = { ts: Date.now(), cliPath, signedIn: r.status === 0, email: m ? m[1].trim() : '' };
      } catch {
        agyStatusCache = { ts: Date.now(), cliPath, signedIn: false, email: '' };
      }
    }
    signedIn = agyStatusCache.signedIn;
    googleEmail = agyStatusCache.email;
  } else {
    try {
      const acctPath = join(home, '.gemini', 'google_accounts.json');
      if (existsSync(acctPath)) {
        const acct = JSON.parse(readFileSync(acctPath, 'utf8'));
        if (typeof acct?.active === 'string' && acct.active.trim()) {
          googleEmail = acct.active.trim();
          signedIn = true;
        }
      }
    } catch {}
  }

  try {
    const cliSettingsPath = join(home, '.gemini', 'antigravity-cli', 'settings.json');
    if (existsSync(cliSettingsPath)) {
      const s = JSON.parse(readFileSync(cliSettingsPath, 'utf8'));
      if (typeof s?.model === 'string' && s.model.trim()) defaultModel = s.model.trim();
      else if (typeof s?.defaultModel === 'string' && s.defaultModel.trim()) defaultModel = s.defaultModel.trim();
    }
  } catch {}

  if (signedIn && cliPath && (agyModelsCache.models.length === 0 || Date.now() - agyModelsCache.ts > 300000)) {
    refreshAntigravityModelsAsync(cliPath);
  }

  return {
    signedIn,
    googleEmail,
    models,
    defaultModel: defaultModel || models[0] || '',
  };
}

function readCodexNativeState() {
  const home = homedir();
  let configModel = '';
  let configEffort = '';
  let cachedModels = [];
  let accountEmail = '';
  let planType = '';
  try {
    const authFile = join(home, '.codex', 'auth.json');
    if (existsSync(authFile)) {
      const raw = JSON.parse(readFileSync(authFile, 'utf8'));
      const idPayload = decodeJwtPayloadSafe(raw?.tokens?.id_token) || decodeJwtPayloadSafe(raw?.tokens?.access_token);
      if (idPayload) {
        accountEmail = String(idPayload.email || idPayload['https://api.openai.com/profile']?.email || '');
        planType = String(idPayload['https://api.openai.com/auth']?.chatgpt_plan_type || '');
      }
    }
  } catch {}
  try {
    const cfgPath = join(home, '.codex', 'config.toml');
    if (existsSync(cfgPath)) {
      const txt = readFileSync(cfgPath, 'utf8');
      const m = txt.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
      if (m) configModel = m[1].trim();
      const e = txt.match(/^\s*model_reasoning_effort\s*=\s*["']([^"']+)["']/m);
      if (e) configEffort = e[1].trim().toLowerCase();
    }
  } catch {}
  try {
    const cachePath = join(home, '.codex', 'models_cache.json');
    if (existsSync(cachePath)) {
      const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.models) ? parsed.models : [];
      cachedModels = arr
        .map((m) => String(m?.slug || m?.id || m?.name || '').trim())
        .filter((s) => s && s !== 'codex-auto-review');
    }
  } catch {}
  return { configModel, configEffort, cachedModels, accountEmail, planType };
}

function readCodexQuotaFromSessions(codexNative) {
  const home = homedir();
  const codexDir = join(home, '.codex', 'sessions');
  const empty = {
    available: false,
    source: 'none',
    planType: codexNative?.planType || null,
    accountEmail: codexNative?.accountEmail || null,
    primary: null,
    secondary: null,
    credits: null,
    contextWindow: null,
    totalTokens: null,
    updatedAt: null,
  };
  if (!existsSync(codexDir)) return empty;
  try {
    const files = walkFilesByExt(codexDir, '.jsonl', 20);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of files.slice(0, 12)) {
      const raw = readFileSync(f.path, 'utf8');
      if (!raw.includes('"rate_limits"')) continue;
      const lines = raw.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const ln = lines[i];
        if (!ln || !ln.includes('"rate_limits"')) continue;
        try {
          const rec = JSON.parse(ln);
          const rl = rec?.payload?.rate_limits;
          if (rl && (rl.primary || rl.secondary)) {
            const toWin = (w) =>
              w && typeof w.used_percent === 'number'
                ? {
                    usedPercent: Math.max(0, Math.min(100, Math.round(w.used_percent))),
                    remainingPercent: Math.max(0, Math.min(100, Math.round(100 - w.used_percent))),
                    windowMinutes: Number(w.window_minutes || 0),
                    resetsAt: typeof w.resets_at === 'number' ? w.resets_at : null,
                  }
                : null;
            return {
              available: true,
              source: 'session_cache',
              planType: rl.plan_type || codexNative?.planType || null,
              accountEmail: codexNative?.accountEmail || null,
              primary: toWin(rl.primary),
              secondary: toWin(rl.secondary),
              credits: rl.credits
                ? {
                    hasCredits: Boolean(rl.credits.has_credits),
                    unlimited: Boolean(rl.credits.unlimited),
                    balance: String(rl.credits.balance ?? '0'),
                  }
                : null,
              contextWindow: rec?.payload?.info?.model_context_window || null,
              totalTokens: rec?.payload?.info?.total_token_usage?.total_tokens || null,
              updatedAt: rec.timestamp || new Date(f.mtimeMs).toISOString(),
            };
          }
        } catch {}
      }
    }
  } catch {}
  return empty;
}

let codexQuotaCache = { ts: 0, data: null };

async function getExternalAgentQuota(id, live = true) {
  if (id !== 'codex') {
    return { available: false, source: 'none' };
  }
  const codexNative = readCodexNativeState();
  const cachedSession = readCodexQuotaFromSessions(codexNative);

  if (!live) {
    return codexQuotaCache.data && Date.now() - codexQuotaCache.ts < 60000 ? codexQuotaCache.data : cachedSession;
  }

  // Try live OpenAI Codex wham/usage endpoint using ~/.codex/auth.json access_token (non-blocking 3s timeout)
  try {
    const authFile = join(homedir(), '.codex', 'auth.json');
    if (existsSync(authFile)) {
      const raw = JSON.parse(readFileSync(authFile, 'utf8'));
      const token = raw?.tokens?.access_token;
      const acctId = raw?.tokens?.account_id;
      if (token) {
        const headers = {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': 'codex-cli/1.0',
        };
        if (acctId) headers['ChatGPT-Account-Id'] = acctId;
        const resp = await fetch('https://chatgpt.com/backend-api/wham/usage', {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(3000),
        });
        if (resp.ok) {
          const data = await resp.json();
          const rl = data?.rate_limit || data?.rate_limits;
          const toLiveWin = (w, fallbackMins) =>
            w && typeof w.used_percent === 'number'
              ? {
                  usedPercent: Math.max(0, Math.min(100, Math.round(w.used_percent))),
                  remainingPercent: Math.max(0, Math.min(100, Math.round(100 - w.used_percent))),
                  windowMinutes: Math.round(Number(w.limit_window_seconds || fallbackMins * 60) / 60),
                  resetsAt: typeof w.reset_at === 'number' ? w.reset_at : null,
                }
              : null;
          if (rl) {
            const liveQuota = {
              available: true,
              source: 'live_api',
              planType: data.plan_type || cachedSession.planType || codexNative.planType || null,
              accountEmail: data.email || codexNative.accountEmail || null,
              primary: toLiveWin(rl.primary_window, 300) || cachedSession.primary,
              secondary: toLiveWin(rl.secondary_window, 10080) || cachedSession.secondary,
              credits: data.credits
                ? {
                    hasCredits: Boolean(data.credits.has_credits),
                    unlimited: Boolean(data.credits.unlimited),
                    balance: String(data.credits.balance ?? '0'),
                  }
                : cachedSession.credits,
              contextWindow: cachedSession.contextWindow,
              totalTokens: cachedSession.totalTokens,
              updatedAt: new Date().toISOString(),
            };
            codexQuotaCache = { ts: Date.now(), data: liveQuota };
            return liveQuota;
          }
        }
      }
    }
  } catch {}

  codexQuotaCache = { ts: Date.now(), data: cachedSession };
  return cachedSession;
}

function detectPluginLocalAuth(id, cliPath, desktopAppPath, saved, ctx = {}) {
  const home = homedir();
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
  let cliSignedIn = false;
  let desktopSignedIn = false;
  let cliAccountLabel = '';

  try {
    if (id === 'codex') {
      const authFile = join(home, '.codex', 'auth.json');
      if (existsSync(authFile)) {
        const raw = JSON.parse(readFileSync(authFile, 'utf8'));
        const hasTokens = Boolean(raw?.tokens?.access_token || raw?.tokens?.id_token || raw?.OPENAI_API_KEY);
        if (hasTokens) {
          cliSignedIn = true;
          const planTag = ctx.codexNative?.planType ? ` · ${ctx.codexNative.planType.toUpperCase()}` : '';
          const emailTag = ctx.codexNative?.accountEmail ? `${ctx.codexNative.accountEmail}${planTag}` : `ChatGPT 账号${planTag}`;
          cliAccountLabel = raw?.auth_mode === 'chatgpt' || raw?.tokens?.access_token ? emailTag : 'OpenAI Key (CLI)';
        }
      }
    } else if (id === 'claude') {
      const cred1 = join(home, '.claude', '.credentials.json');
      const cred2 = join(home, '.claude.json');
      if (existsSync(cred1)) {
        cliSignedIn = true;
        cliAccountLabel = 'Claude 账号已登录 (CLI)';
      } else if (existsSync(cred2)) {
        try {
          const raw = JSON.parse(readFileSync(cred2, 'utf8'));
          if (raw?.oauthAccount?.emailAddress || raw?.oauthAccount?.accountUuid) {
            cliSignedIn = true;
            cliAccountLabel = raw.oauthAccount.emailAddress ? `Claude (${raw.oauthAccount.emailAddress})` : 'Claude 账号已登录';
          }
        } catch {}
      }
      // Also recognize Claude Code's real ~/.claude/settings.json env credentials!
      if (!cliSignedIn && ctx.claudeNative?.hasEnvAuth) {
        cliSignedIn = true;
        cliAccountLabel = `Claude Code 已登录 (${ctx.claudeNative.model || 'configured'})`;
      }
    } else if (id === 'kimi') {
      if (ctx.kimiNative?.hasCred) {
        cliSignedIn = true;
        cliAccountLabel = 'Kimi Code 账号已登录 (CLI)';
      } else if (existsSync(join(appData, 'kimi-desktop')) && existsSync(join(home, '.kimi-code', 'device_id'))) {
        // Kimi CLI installed with device_id — check if authenticated via kimi-desktop or needs device login
        cliSignedIn = false;
        cliAccountLabel = '已检测到本机 Kimi CLI（点击官方登录授权）';
      }
    } else if (id === 'antigravity') {
      if (ctx.agyNative?.signedIn) {
        cliSignedIn = true;
        cliAccountLabel = ctx.agyNative.googleEmail
          ? `Google 账号 (${ctx.agyNative.googleEmail})`
          : 'Google Antigravity 已登录';
      }
    } else if (id === 'qoder') {
      if (ctx.qoderNative?.signedIn) {
        cliSignedIn = true;
        const who = [ctx.qoderNative.username, ctx.qoderNative.email].filter(Boolean).join(' · ');
        cliAccountLabel = who ? `Qoder (${who})` : 'Qoder 账号已登录 (CLI)';
      } else {
        // Do NOT fake signedIn when qodercli itself isn't authenticated yet — let user click native Qoder OAuth login!
        cliSignedIn = false;
        desktopSignedIn = false;
        cliAccountLabel = cliPath ? '请点击「使用 Qoder 账号登录」完成 CLI 授权' : '未登录';
      }
    } else if (id === 'trae') {
      if (ctx.traeNative?.signedIn) {
        // 只认国内版 TRAE CLI（traecli）的官方登录态
        cliSignedIn = true;
        cliAccountLabel = ctx.traeNative.accountLabel || 'Trae 国内版 CLI 已登录';
      } else {
        cliSignedIn = false;
        desktopSignedIn = false;
        cliAccountLabel = cliPath
          ? 'TRAE 国内版 CLI 已安装（点击登录，在终端/浏览器完成 Trae 账号授权）'
          : '未安装 TRAE 国内版 CLI（traecli）';
      }
    } else if (id === 'zcode') {
      if (ctx.zcodeNative?.signedIn) {
        cliSignedIn = true;
        cliAccountLabel = ctx.zcodeNative.accountLabel;
      }
    } else if (id === 'deepseek-harness') {
      if (ctx.deepseekNative?.signedIn) {
        cliSignedIn = true;
        cliAccountLabel = ctx.deepseekNative.accountLabel;
      } else {
        cliSignedIn = false;
        cliAccountLabel = '未登录（点击「使用 DeepSeek 账号登录」弹出官方登录界面）';
      }
    } else if (id === 'doubao') {
      if (ctx.doubaoNative?.signedIn) {
        // 只认豆包官方 CLI（doubao）的登录态
        cliSignedIn = true;
        cliAccountLabel = ctx.doubaoNative.accountLabel || '豆包 CLI 已登录';
      } else {
        cliSignedIn = false;
        desktopSignedIn = false;
        cliAccountLabel = cliPath
          ? '豆包官方 CLI 已安装（点击登录，用豆包手机端扫码授权）'
          : '未安装豆包官方 CLI（doubao）';
      }
    }
  } catch {}

  const hasApiKey = Boolean(saved?.apiKey);
  const signedIn = hasApiKey || cliSignedIn || desktopSignedIn;
  const authMethod = cliSignedIn ? 'cli_oauth' : desktopSignedIn ? 'desktop_session' : hasApiKey ? 'api_key' : 'none';
  const accountLabel =
    saved?.accountLabel ||
    cliAccountLabel ||
    (hasApiKey ? `已登录 (${saved.modelId || 'custom'})` : cliPath || desktopAppPath ? '本机已安装（点击登录）' : '未登录');

  return { signedIn, cliSignedIn: cliSignedIn || desktopSignedIn, authMethod, accountLabel };
}

function getNativeModesForPlugin(id) {
  switch (id) {
    case 'deepseek-harness':
      return [
        { id: 'auto', label: '智能推理', sub: 'Auto · 自动平衡对话与推理深度' },
        { id: 'thinking', label: '深度思考', sub: 'DeepSeek-R1 · 长链条科研逻辑推演' },
        { id: 'fast', label: '极速响应', sub: 'Fast · 快速代码与空间分析响应' },
      ];
    case 'codex':
      return [
        { id: 'low', label: '低', sub: 'Low · 快速轻量响应' },
        { id: 'medium', label: '中', sub: 'Medium · 平衡速度与深度' },
        { id: 'high', label: '高', sub: 'High · 深度复杂推理' },
        { id: 'xhigh', label: '超高', sub: 'Extra High · 最强思考深度' },
      ];
    case 'claude':
      return [
        { id: 'low', label: '快速', sub: 'Low Effort · 轻量快速回复' },
        { id: 'medium', label: '均衡', sub: 'Medium Effort · 日常开发平衡' },
        { id: 'high', label: '深度', sub: 'High Effort · 深度思考与重构' },
      ];
    case 'antigravity':
      return [
        { id: 'planning', label: 'Planning', sub: '深度规划与多步骤执行' },
        { id: 'fast', label: 'Fast', sub: '快速直达响应' },
      ];
    case 'trae':
      return [];
    case 'qoder':
      return [
        { id: 'agent', label: 'Agent', sub: '自主工具调用与代码修改' },
        { id: 'quest', label: 'Quest', sub: '长周期任务拆解与规格驱动' },
        { id: 'ask', label: 'Ask', sub: '代码库问答分析' },
      ];
    case 'kimi':
      return [
        { id: 'agent', label: 'Agent', sub: '自主编程与终端执行' },
        { id: 'thinking', label: 'Thinking', sub: '深度推理链模式' },
      ];
    case 'doubao':
      return [
        { id: 'low', label: 'Low 快速', sub: '--effort low · 轻量快速响应' },
        { id: 'medium', label: 'Medium 均衡', sub: '--effort medium · 默认均衡推理强度' },
        { id: 'high', label: 'High 深度', sub: '--effort high · 深度思考与分析' },
      ];
    case 'zcode':
      return [
        { id: 'high', label: 'High', sub: 'GLM 深度推理模式' },
        { id: 'max', label: 'Max', sub: 'GLM 最强思考预算' },
        { id: 'low', label: 'Low', sub: '快速响应模式' },
      ];
    default:
      return [];
  }
}

function getNativePermissionsForPlugin(id) {
  if (id === 'deepseek-harness') {
    return [
      { id: 'workspace-write', label: '默认协作', sub: '允许读取地图图层上下文并生成可执行分析代码', color: '#4D6BFE' },
      { id: 'full-access', label: '自动执行', sub: '允许全自动编写并运行工作区分析脚本', color: '#F59E0B' },
      { id: 'read-only', label: '只读分析', sub: '仅解答问题与提供代码建议，不改文件', color: '#94A3B8' },
    ];
  }
  if (id === 'codex') {
    return [
      { id: 'workspace-write', label: '默认权限', sub: 'workspace-write · 当前工作区可读写，高风险需审批', color: '#38BDF8' },
      { id: 'full-access', label: '完全访问', sub: 'danger-full-access · 完全免审批自动执行', color: '#F59E0B' },
      { id: 'read-only', label: '只读模式', sub: 'read-only · 仅读取分析，不修改文件', color: '#94A3B8' },
    ];
  }
  if (id === 'claude') {
    return [
      { id: 'acceptEdits', label: 'Accept Edits', sub: '--permission-mode acceptEdits · 自动接受文件编辑', color: '#38BDF8' },
      { id: 'default', label: 'Ask Before Edits', sub: '--permission-mode default · 每次修改前询问确认', color: '#94A3B8' },
      { id: 'plan', label: 'Plan Mode', sub: '--permission-mode plan · 仅规划分析不改文件', color: '#A78BFA' },
      { id: 'bypassPermissions', label: 'Bypass Permissions', sub: '--dangerously-skip-permissions · 完全免审批', color: '#F59E0B' },
    ];
  }
  if (id === 'kimi') {
    return [
      { id: 'auto', label: 'Auto 自动', sub: '--auto · 全自主模式自动审批常规操作', color: '#38BDF8' },
      { id: 'yolo', label: 'YOLO 放行', sub: '--yolo · 自动放行工具调用', color: '#F59E0B' },
      { id: 'plan', label: 'Plan 规划', sub: '--plan · 只读规划分析不执行写入', color: '#A78BFA' },
    ];
  }
  if (id === 'antigravity') {
    return [
      { id: 'auto_review', label: 'Agent 自动审核', sub: 'Agent-driven · 自动执行安全命令，高风险暂停审核', color: '#4285F4' },
      { id: 'always_proceed', label: 'Always Proceed', sub: '完全自主执行所有工具与终端命令', color: '#F59E0B' },
      { id: 'planning_only', label: '仅规划模式', sub: '仅生成方案与代码，不直接修改文件', color: '#A78BFA' },
    ];
  }
  if (id === 'trae') {
    return [
      { id: 'auto', label: 'Auto 自动', sub: '--permission-mode auto · TRAE CLI 自动审批常规操作', color: '#22C55E' },
      { id: 'default', label: '逐步确认', sub: '--permission-mode default · 联网/越界操作前需确认', color: '#38BDF8' },
      { id: 'bypass_permissions', label: 'Bypass 放行', sub: '--dangerously-bypass-approvals-and-sandbox · 完全免审批', color: '#F59E0B' },
      { id: 'read-only', label: '只读分析', sub: '--sandbox read-only · 仅分析不写文件', color: '#94A3B8' },
    ];
  }
  if (id === 'qoder') {
    return [
      { id: 'auto', label: 'Auto 自动', sub: '--permission-mode auto · Qoder 原生自动模式', color: '#6366F1' },
      { id: 'accept_edits', label: 'Accept Edits', sub: '--permission-mode accept_edits · 自动接受文件编辑', color: '#38BDF8' },
      { id: 'default', label: 'Default 询问', sub: '--permission-mode default · 修改前询问确认', color: '#94A3B8' },
      { id: 'dont_ask', label: 'Don’t Ask', sub: '--permission-mode dont_ask · 静默跳过询问', color: '#A78BFA' },
      { id: 'bypass_permissions', label: 'Bypass 放行', sub: '--permission-mode bypass_permissions · 完全免审批', color: '#F59E0B' },
    ];
  }
  if (id === 'doubao') {
    return [
      { id: 'ask_risky', label: '按需询问', sub: '--permission-mode ask_risky · 风险操作前确认（默认）', color: '#3B82F6' },
      { id: 'ask_always', label: '始终询问', sub: '--permission-mode ask_always · 所有写操作前确认', color: '#38BDF8' },
      { id: 'always_allow', label: '全部允许', sub: '--permission-mode always_allow · 自动执行写操作与命令', color: '#F59E0B' },
    ];
  }
  if (id === 'zcode') {
    return [
      { id: 'agent_auto', label: 'Auto 自动编辑', sub: '允许自动修改工作区文件并运行分析', color: '#8B5CF6' },
      { id: 'confirm_each', label: '逐步确认', sub: '执行写操作前提示确认', color: '#38BDF8' },
      { id: 'plan_readonly', label: 'Plan 只读', sub: '仅规划分析，不修改工作区文件', color: '#94A3B8' },
    ];
  }
  return [
    { id: 'workspace-write', label: '默认权限', sub: '允许在当前工作区读写文件与分析', color: '#38BDF8' },
    { id: 'full-access', label: '完全访问', sub: '允许自动执行命令与脚本', color: '#F59E0B' },
    { id: 'read-only', label: '只读模式', sub: '仅读取分析，不修改文件', color: '#94A3B8' },
  ];
}

function readDeepSeekHarnessNativeState() {
  try {
    if (!existsSync(DEEPSEEK_AUTH_PATH)) {
      return { signedIn: false, token: '', accountLabel: '', models: [], defaultModel: 'deepseek-chat' };
    }
    const raw = JSON.parse(readFileSync(DEEPSEEK_AUTH_PATH, 'utf8'));
    const token = String(raw?.token || '').trim();
    if (!token) {
      return { signedIn: false, token: '', accountLabel: '', models: [], defaultModel: 'deepseek-chat' };
    }
    const who = raw?.account?.contact || raw?.account?.email || raw?.account?.name || 'DeepSeek 账号已登录';
    const walletStr = Array.isArray(raw?.wallets) && raw.wallets.length > 0
      ? ` · ${raw.wallets.map((w) => `${w.currency} ${w.balance}`).join(' / ')}`
      : '';
    const models = Array.isArray(raw?.models) && raw.models.length > 0
      ? raw.models
      : ['deepseek-chat', 'deepseek-reasoner'];
    return {
      signedIn: true,
      token,
      accountLabel: `${who}${walletStr}`,
      models,
      defaultModel: models[0] || 'deepseek-chat',
    };
  } catch {
    return { signedIn: false, token: '', accountLabel: '', models: [], defaultModel: 'deepseek-chat' };
  }
}

/** 运行 CLI 短命令并捕获输出（用于登录状态 / 模型列表探测） */
function runCliCapture(cliPath, args, opts = {}) {
  if (!cliPath || !existsSync(cliPath)) {
    return { code: -1, stdout: '', stderr: '', error: 'CLI not found' };
  }
  try {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cliPath);
    const r = spawnSync(cliPath, args, {
      encoding: 'utf8',
      timeout: opts.timeout || 8000,
      windowsHide: true,
      shell,
      cwd: opts.cwd || undefined,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return {
      code: typeof r.status === 'number' ? r.status : -1,
      stdout: stripAnsiCodes(String(r.stdout || '')),
      stderr: stripAnsiCodes(String(r.stderr || '')),
      error: r.error ? String(r.error.message || r.error) : '',
    };
  } catch (e) {
    return { code: -1, stdout: '', stderr: '', error: String(e?.message || e) };
  }
}

/** 从 CLI `--json` 模型列表输出中稳健提取模型 ID（兼容数组/对象/嵌套 result/models） */
function collectCliModelIds(data) {
  const out = [];
  const push = (v) => {
    const s = String(v ?? '').trim();
    if (s && s.length <= 120 && !out.includes(s)) out.push(s);
  };
  const ID_KEYS = ['id', 'model', 'modelId', 'model_id', 'modelKey', 'model_key', 'slug', 'value', 'code'];
  const NAME_KEYS = ['name', 'displayName', 'display_name', 'label', 'title'];
  const walk = (node, depth = 0) => {
    if (depth > 6 || node == null) return;
    if (Array.isArray(node)) {
      node.forEach((x) => walk(x, depth + 1));
      return;
    }
    if (typeof node === 'string') {
      const s = node.trim();
      if (s && /^[\w.\-/:]+$/.test(s) && s.length <= 80) push(s);
      return;
    }
    if (typeof node !== 'object') return;
    let hitId = '';
    for (const k of ID_KEYS) {
      if (typeof node[k] === 'string' && node[k].trim()) { hitId = node[k].trim(); break; }
      if (typeof node[k] === 'number') { hitId = String(node[k]); break; }
    }
    if (hitId) { push(hitId); return; }
    for (const k of NAME_KEYS) {
      if (typeof node[k] === 'string' && /^[\w.\-/:]+$/.test(node[k].trim())) { hitId = node[k].trim(); break; }
    }
    if (hitId) { push(hitId); return; }
    for (const k of Object.keys(node)) walk(node[k], depth + 1);
  };
  walk(data, 0);
  return out;
}

const cliAuthProbeCache = new Map();
function cachedCliProbe(key, ttlMs, fn) {
  const now = Date.now();
  const hit = cliAuthProbeCache.get(key);
  if (hit && now - hit.ts < ttlMs) return hit.value;
  const value = fn();
  cliAuthProbeCache.set(key, { ts: now, value });
  return value;
}

let traeCliModelsCache = { key: '', ts: 0, models: [] };
let doubaoCliModelsCache = { key: '', ts: 0, models: [] };

/**
 * Trae 国内版官方 CLI（traecli）登录态 + 真实模型 ID。
 * 数据来源仅限国内版 traecli（trae.cn），不读取 IDE / 国际版本地 token，也不拉起 IDE。
 */
function readTraeCliState(cliPath) {
  const empty = { signedIn: false, accountLabel: '', models: [], defaultModel: '', cliPath: cliPath || '' };
  if (!cliPath || !existsSync(cliPath)) return empty;
  return cachedCliProbe(`trae|${cliPath}`, 1500, () => {
    const st = runCliCapture(cliPath, ['login', 'status'], { timeout: 7000 });
    const out = `${st.stdout}\n${st.stderr}`.trim();
    const loggedOut = st.code !== 0 || !out || /没有本地|未登录|not logged in|no local|logged out|login required/i.test(out);
    if (loggedOut) {
      traeCliModelsCache = { key: '', ts: 0, models: [] };
      return { ...empty };
    }
    const email = out.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    const detailLine = out.split(/\r?\n/).map((s) => s.trim()).find((l) => l && l.length <= 140);
    const accountLabel = email
      ? `Trae 国内版 CLI (${email[0]})`
      : detailLine && /已登录|logged in|account|账号|user|phone|手机|uid/i.test(detailLine)
      ? `Trae 国内版 CLI · ${detailLine.replace(/^[^:：]*[:：]\s*/, '')}`
      : 'Trae 国内版 CLI 已登录';

    let models = [];
    const cacheKey = `${cliPath}|loggedin`;
    if (traeCliModelsCache.key === cacheKey && Date.now() - traeCliModelsCache.ts < 60000) {
      models = traeCliModelsCache.models;
    } else {
      const mres = runCliCapture(cliPath, ['models', '--json'], { timeout: 12000 });
      const raw = (mres.stdout || '').trim();
      try {
        const s = raw.indexOf('[');
        const e = raw.lastIndexOf(']');
        const j = raw.startsWith('{') ? JSON.parse(raw) : s >= 0 && e > s ? JSON.parse(raw.slice(s, e + 1)) : null;
        if (j != null) models = collectCliModelIds(j);
      } catch {}
      if (!models.length) {
        // 兜底：解析表格/文本输出中的模型 ID 行
        const plain = runCliCapture(cliPath, ['models'], { timeout: 12000 });
        for (const line of (plain.stdout || '').split(/\r?\n/)) {
          const m = line.trim().match(/^[-*•\s]*([A-Za-z0-9][\w.\-/:]{2,60})(?:\s{2,}.*)?$/);
          if (m && !/^(name|model|models|id|available|usage|options)$/i.test(m[1])) models.push(m[1]);
        }
        models = Array.from(new Set(models));
      }
      traeCliModelsCache = { key: cacheKey, ts: Date.now(), models };
    }
    return {
      signedIn: true,
      accountLabel,
      models,
      defaultModel: models[0] || '',
      cliPath,
    };
  });
}

/**
 * 豆包官方 CLI（@bytedance/doubao-cli → doubao）登录态 + 真实模型 ID。
 * 不再读取豆包桌面客户端 Preferences，也不拉起桌面客户端。
 */
function readDoubaoCliState(cliPath) {
  const empty = { signedIn: false, accountLabel: '', models: [], defaultModel: '', cliPath: cliPath || '' };
  if (!cliPath || !existsSync(cliPath)) return empty;
  return cachedCliProbe(`doubao|${cliPath}`, 1500, () => {
    const st = runCliCapture(cliPath, ['auth', 'status'], { timeout: 7000 });
    const out = `${st.stdout}\n${st.stderr}`.trim();
    const loggedOut = st.code !== 0 || !out || /login_required|未登录|not logged|请运行\s*`?doubao login/i.test(out);
    if (loggedOut) {
      doubaoCliModelsCache = { key: '', ts: 0, models: [] };
      return { ...empty };
    }
    const email = out.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    const phone = out.match(/(?:1\d{10}|用户\d+)/);
    const accountLabel = email
      ? `豆包 CLI (${email[0]})`
      : phone
      ? `豆包 CLI (${phone[0]})`
      : '豆包 CLI 已登录';

    let models = [];
    const cacheKey = `${cliPath}|loggedin`;
    if (doubaoCliModelsCache.key === cacheKey && Date.now() - doubaoCliModelsCache.ts < 60000) {
      models = doubaoCliModelsCache.models;
    } else {
      const mres = runCliCapture(cliPath, ['model', 'list', '--json'], { timeout: 15000 });
      const raw = (mres.stdout || '').trim();
      try {
        const s = raw.indexOf('{');
        const e = raw.lastIndexOf('}');
        const a = raw.indexOf('[');
        const b = raw.lastIndexOf(']');
        let j = null;
        if (s >= 0 && e > s) j = JSON.parse(raw.slice(s, e + 1));
        else if (a >= 0 && b > a) j = JSON.parse(raw.slice(a, b + 1));
        if (j != null) models = collectCliModelIds(j);
      } catch {}
      if (!models.length && mres.stdout) {
        for (const line of mres.stdout.split(/\r?\n/)) {
          const m = line.trim().match(/^[-*•\s]*([A-Za-z0-9][\w.\-/:]{2,60})(?:\s{2,}.*)?$/);
          if (m && !/^(name|model|models|id|available|usage|options|effort)$/i.test(m[1])) models.push(m[1]);
        }
        models = Array.from(new Set(models));
      }
      doubaoCliModelsCache = { key: cacheKey, ts: Date.now(), models };
    }
    return {
      signedIn: true,
      accountLabel,
      models,
      defaultModel: models[0] || '',
      cliPath,
    };
  });
}

function resetCliAuthProbe(id) {
  for (const k of Array.from(cliAuthProbeCache.keys())) {
    if (k.startsWith(`${id}|`)) cliAuthProbeCache.delete(k);
  }
  if (id === 'trae') traeCliModelsCache = { key: '', ts: 0, models: [] };
  if (id === 'doubao') doubaoCliModelsCache = { key: '', ts: 0, models: [] };
}

async function listExternalAgentPlugins() {
  const store = await readExternalPluginStore();
  const deepseekNative = readDeepSeekHarnessNativeState();
  const traeDef = AGENT_PLUGIN_DEFS.find((d) => d.id === 'trae');
  const traeCli = store.trae?.cliPath && existsSync(store.trae.cliPath)
    ? store.trae.cliPath
    : (traeDef ? findCliOnWindows('trae', traeDef.cliNames) : null);
  const traeNative = readTraeCliState(traeCli);
  const doubaoDef = AGENT_PLUGIN_DEFS.find((d) => d.id === 'doubao');
  const doubaoCli = store.doubao?.cliPath && existsSync(store.doubao.cliPath)
    ? store.doubao.cliPath
    : (doubaoDef ? findCliOnWindows('doubao', doubaoDef.cliNames) : null);
  const doubaoNative = readDoubaoCliState(doubaoCli);
  const codexNative = readCodexNativeState();
  const claudeNative = readClaudeNativeState();
  const kimiDef = AGENT_PLUGIN_DEFS.find((d) => d.id === 'kimi');
  const kimiCli = store.kimi?.cliPath || (kimiDef ? findCliOnWindows('kimi', kimiDef.cliNames) : null);
  const kimiNative = readKimiNativeState(kimiCli);
  const zcodeNative = readZCodeNativeState();
  const agyDef = AGENT_PLUGIN_DEFS.find((d) => d.id === 'antigravity');
  const agyCli = resolveAntigravityCli(store.antigravity?.cliPath);
  const agyNative = readAntigravityNativeState(agyCli);
  const qoderDef = AGENT_PLUGIN_DEFS.find((d) => d.id === 'qoder');
  const qoderCli = store.qoder?.cliPath || (qoderDef ? findCliOnWindows('qoder', qoderDef.cliNames) : null);
  const qoderNative = readQoderNativeState(qoderCli);
  const codexQuota = await getExternalAgentQuota('codex', false);

  return AGENT_PLUGIN_DEFS.map((def) => {
    const saved = store[def.id] || {};
    const detectedCli = def.cliNames.length ? findCliOnWindows(def.id, def.cliNames) : null;
    const desktopAppPath = findDesktopAppOnWindows(def.id);
    const cliPath = def.id === 'antigravity'
      ? resolveAntigravityCli(saved.cliPath)
      : def.id === 'trae'
      ? traeCli || saved.cliPath || detectedCli
      : def.id === 'doubao'
      ? doubaoCli || saved.cliPath || detectedCli
      : saved.cliPath || detectedCli;
    const auth = detectPluginLocalAuth(def.id, cliPath, desktopAppPath, saved, {
      deepseekNative,
      codexNative,
      claudeNative,
      kimiNative,
      zcodeNative,
      agyNative,
      qoderNative,
      traeNative,
      doubaoNative,
    });
    const nativeModels =
      def.id === 'deepseek-harness'
        ? deepseekNative.models
        : def.id === 'codex'
        ? codexNative.cachedModels
        : def.id === 'claude'
        ? claudeNative.models
        : def.id === 'kimi'
        ? kimiNative.models
        : def.id === 'zcode'
        ? zcodeNative.models
        : def.id === 'antigravity'
        ? agyNative.models
        : def.id === 'qoder'
        ? qoderNative.models
        : def.id === 'trae'
        ? traeNative.models
        : def.id === 'doubao'
        ? doubaoNative.models
        : [];
    const fetchedApiModels = saved.apiKey && Array.isArray(saved.fetchedModels) ? saved.fetchedModels : [];
    const effectiveDefaultModel =
      (fetchedApiModels.length ? fetchedApiModels[0] : '') ||
      (def.id === 'deepseek-harness' && deepseekNative.defaultModel) ||
      (def.id === 'codex' && codexNative.configModel) ||
      (def.id === 'claude' && claudeNative.model) ||
      (def.id === 'kimi' && kimiNative.model) ||
      (def.id === 'zcode' && zcodeNative.defaultModel) ||
      (def.id === 'antigravity' && agyNative.defaultModel) ||
      (def.id === 'qoder' && qoderNative.defaultModel) ||
      (def.id === 'trae' && traeNative.defaultModel) ||
      (def.id === 'doubao' && doubaoNative.defaultModel) ||
      def.defaultModel;
    const realPool = fetchedApiModels.length ? fetchedApiModels : nativeModels;
    // 官方账号登录后只认官方 /models 的原生模型 ID，历史遗留的中转站/默认模型名不再沿用
    const useNativeAccount = def.id === 'deepseek-harness' && deepseekNative.signedIn && !saved.apiKey;
    const activeModel = useNativeAccount
      ? saved.modelId && realPool.includes(saved.modelId)
        ? saved.modelId
        : effectiveDefaultModel
      : saved.modelId && (realPool.length ? realPool.includes(saved.modelId) || saved.hasCustomModel : true)
      ? saved.modelId
      : effectiveDefaultModel;
    // STRICTLY show exact real models when available (from 3rd-party /models OR local native CLI cache) — NEVER inflate model count with stale defaults!
    const mergedModels = Array.from(
      new Set([
        ...(activeModel ? [activeModel] : []),
        ...(realPool.length ? realPool : Array.isArray(def.defaultModels) ? def.defaultModels : [def.defaultModel]),
      ])
    ).filter(Boolean);
    const nativePermissions = getNativePermissionsForPlugin(def.id);
    const nativeModes = getNativeModesForPlugin(def.id);
    const defaultPerm =
      (def.id === 'claude' && claudeNative.permMode && nativePermissions.some((p) => p.id === claudeNative.permMode) && claudeNative.permMode) ||
      nativePermissions[0].id;
    const activePerm = saved.permissionMode && nativePermissions.some((p) => p.id === saved.permissionMode) ? saved.permissionMode : defaultPerm;
    const defaultMode =
      (def.id === 'codex' && (codexNative.configEffort || 'high')) ||
      (def.id === 'claude' && (claudeNative.effort || 'high')) ||
      nativeModes[0]?.id ||
      'high';
    const activeMode = saved.agentMode || saved.reasoningEffort || defaultMode;

    return {
      ...def,
      enabled: Boolean(saved.enabled),
      cliDetected: Boolean(cliPath || desktopAppPath),
      cliPath: cliPath || '',
      desktopAppPath: desktopAppPath || '',
      baseUrl: useNativeAccount
        ? 'https://api.deepseek.com'
        : saved.baseUrl || (def.id === 'claude' && claudeNative.envBaseUrl) || (def.id === 'zcode' && zcodeNative.activeProvider?.baseURL) || def.defaultBaseUrl,
      modelId: activeModel,
      availableModels: mergedModels,
      reasoningEffort: activeMode,
      agentMode: activeMode,
      nativeModes,
      permissionMode: activePerm,
      nativePermissions,
      quota: def.id === 'codex' ? codexQuota : null,
      proxy: saved.proxy || '',
      hasApiKey: Boolean(saved.apiKey),
      signedIn: auth.signedIn,
      cliSignedIn: auth.cliSignedIn,
      authMethod: auth.authMethod,
      accountLabel: auth.accountLabel,
    };
  });
}

async function saveExternalAgentPluginConfig(patch) {
  const store = await readExternalPluginStore();
  const id = String(patch.id || '');
  if (!AGENT_PLUGIN_DEFS.some((d) => d.id === id)) throw new Error(`Unknown plugin: ${id}`);
  const prev = store[id] || {};
  store[id] = {
    ...prev,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.cliPath !== undefined ? { cliPath: String(patch.cliPath) } : {}),
    ...(patch.baseUrl !== undefined ? { baseUrl: String(patch.baseUrl) } : {}),
    ...(patch.modelId !== undefined ? { modelId: String(patch.modelId), hasCustomModel: true } : {}),
    ...(patch.reasoningEffort !== undefined ? { reasoningEffort: String(patch.reasoningEffort) } : {}),
    ...(patch.agentMode !== undefined ? { agentMode: String(patch.agentMode), reasoningEffort: String(patch.agentMode) } : {}),
    ...(patch.permissionMode !== undefined ? { permissionMode: String(patch.permissionMode) } : {}),
    ...(patch.proxy !== undefined ? { proxy: String(patch.proxy) } : {}),
    ...(patch.apiKey !== undefined ? { apiKey: String(patch.apiKey), ...(String(patch.apiKey) === '' ? { fetchedModels: [], hasCustomModel: false } : {}) } : {}),
    ...(patch.accountLabel !== undefined ? { accountLabel: String(patch.accountLabel) } : {}),
  };
  await atomicJson(AGENT_PLUGINS_PATH,store);
  return await listExternalAgentPlugins();
}

/** 插件/账号状态变更广播：前端据此自动刷新工作台，无需重启应用或手动点刷新。 */
async function broadcastAgentPluginsUpdated() {
  try {
    const plugins = await listExternalAgentPlugins();
    broadcastEvent({ type: 'event', event: 'agent_plugins_updated', plugins });
    return plugins;
  } catch {
    return null;
  }
}

/**
 * 通用登录态监听（覆盖全部外部智能体）：
 * 登录入口打开后每 2.5s 复查该插件本地凭据，一旦从未登录变为已登录（或账号信息变化），
 * 立即广播 agent_plugins_updated / agent_login_completed，工作台自动刷新卡片、模型与账号信息。
 */
const externalLoginWatchers = new Map();
function startExternalLoginWatch(id, initialPlugins = null) {
  if (!id) return;
  const old = externalLoginWatchers.get(id);
  if (old?.timer) clearInterval(old.timer);
  externalLoginWatchers.delete(id);

  const seed = Array.isArray(initialPlugins) ? initialPlugins.find((p) => p.id === id) : null;
  let prev = {
    signedIn: Boolean(seed?.signedIn),
    accountLabel: String(seed?.accountLabel || ''),
    hasApiKey: Boolean(seed?.hasApiKey),
  };
  let ticks = 0;
  let busy = false;

  const finish = () => {
    const cur = externalLoginWatchers.get(id);
    if (cur?.timer) clearInterval(cur.timer);
    externalLoginWatchers.delete(id);
  };

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const plugins = await listExternalAgentPlugins();
      const cur = plugins.find((p) => p.id === id);
      if (!cur) return;
      const now = {
        signedIn: Boolean(cur.signedIn),
        accountLabel: String(cur.accountLabel || ''),
        hasApiKey: Boolean(cur.hasApiKey),
      };
      const changed =
        now.signedIn !== prev.signedIn ||
        now.accountLabel !== prev.accountLabel ||
        now.hasApiKey !== prev.hasApiKey;
      if (changed) {
        prev = now;
        broadcastEvent({ type: 'event', event: 'agent_plugins_updated', plugins });
        if (now.signedIn) {
          broadcastEvent({
            type: 'event',
            event: 'agent_login_completed',
            pluginId: id,
            success: true,
            accountLabel: now.accountLabel,
            authMethod: cur.authMethod || '',
          });
        }
      }
      if (now.signedIn) finish();
    } catch {
      // 单次探测失败忽略，继续轮询
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => {
    ticks += 1;
    if (ticks > 240) {
      finish();
      return;
    }
    void tick();
  }, 2500);
  externalLoginWatchers.set(id, { timer });
  // 立即补一次探测：用户可能早已在本机客户端登录，只差工作台识别
  setTimeout(() => { void tick(); }, 600);
}

/**
 * 官方账号令牌只通过请求头下发给内核，绝不写入 settings.json，避免前端与磁盘泄露凭据。
 * 用户仍以 API / 中转站配置为主，这里仅保证历史遗留的官方账号档案不会把令牌发给错误端点。
 */
function withDeepSeekAccountHeaders(model, auth) {
  if (!model || model.profileId !== 'deepseek_official_account') return model;
  const token = String(auth?.token || '').trim();
  if (!token) return model;
  return {
    ...model,
    baseUrl: 'https://api.deepseek.com',
    headers: { ...(model.headers || {}), 'x-dsh-auth-token': token },
  };
}

/** 插件侧模型 ID 与官方 /models 对齐，避免把过期模型名发给官方端点；传空表示退回官方默认值。 */
async function syncDeepSeekPluginModel(modelId) {
  const store = await readExternalPluginStore();
  const prev = store['deepseek-harness'] || {};
  const next = { ...prev, hasCustomModel: false };
  if (modelId) {
    next.modelId = modelId;
    next.baseUrl = 'https://api.deepseek.com';
  } else {
    delete next.modelId;
    delete next.baseUrl;
  }
  store['deepseek-harness'] = next;
  await atomicJson(AGENT_PLUGINS_PATH,store);
}

const activeOAuthProcs = new Map();

function stripAnsiCodes(str) {
  return String(str || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

function launchPowerShellInteractive(scriptText) {
  const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
  // 直接以独立可见控制台启动 PowerShell，避免被工作台隐藏控制台吞掉窗口
  spawn(
    'powershell.exe',
    ['-NoExit', '-NoProfile', '-EncodedCommand', encoded],
    { detached: true, stdio: 'ignore', windowsHide: false }
  ).unref();
}

// 交互式 CLI 登录会话（Trae 国内版浏览器授权 / 豆包官方二维码）
const activeCliAuthProcs = new Map();

function resolveCmdWrapperExe(cliPath) {
  if (!/\.(cmd|bat)$/i.test(String(cliPath || ''))) return cliPath;
  try {
    const text = readFileSync(cliPath, 'utf8');
    const m = /%~dp0\s*"?([^"\r\n%]+?\.exe)/i.exec(text);
    if (m) {
      const cand = join(dirname(cliPath), m[1].trim());
      if (existsSync(cand)) return cand;
    }
  } catch {}
  return cliPath;
}

function stopActiveCliAuthProc(id) {
  const sess = activeCliAuthProcs.get(id);
  if (!sess) return;
  activeCliAuthProcs.delete(id);
  try { sess.child.stdin?.end?.(); } catch {}
  try { sess.child.kill(); } catch {}
  if (process.platform === 'win32' && sess.child.pid) {
    try { spawnSync('taskkill', ['/pid', String(sess.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 4000 }); } catch {}
  }
}

function spawnCliAuthProcess(id, cliPath, args, env) {
  stopActiveCliAuthProc(id);
  const exe = resolveCmdWrapperExe(cliPath);
  const child = spawn(exe, args, {
    cwd: STUDIO_ROOT,
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const sess = { child, out: '', url: '', exited: false, code: null };
  const push = (chunk) => { sess.out += chunk.toString('utf8'); };
  child.stdout?.on('data', push);
  child.stderr?.on('data', push);
  child.on('close', (code) => {
    sess.exited = true;
    sess.code = code;
    if (activeCliAuthProcs.get(id) === sess) activeCliAuthProcs.delete(id);
  });
  child.on('error', (err) => {
    sess.exited = true;
    sess.out += `\n[spawn error] ${String(err?.message || err)}`;
  });
  activeCliAuthProcs.set(id, sess);
  return sess;
}

function startTraeCliLogin(cliPath, env, proxy) {
  const sess = spawnCliAuthProcess('trae', cliPath, ['login', '--personal'], env);
  return new Promise((resolve) => {
    let replied = false;
    const finish = (res) => {
      if (replied) return;
      replied = true;
      clearTimeout(timer);
      resolve(res);
    };
    const inspect = () => {
      const m = /https?:\/\/[^\s"'<>]+/i.exec(sess.out);
      if (m && !sess.url) {
        sess.url = m[0].replace(/[)\].,;]+$/u, '');
        // 由网关主动通过系统默认浏览器打开授权页，确保官方登录页一定能弹出来
        openExternalUrl(sess.url);
        finish({
          ok: true,
          polling: true,
          cliLogin: true,
          url: sess.url,
          needsCodeInput: true,
          message: '已弹出 Trae 国内版官方登录页面。请在浏览器中完成账号授权；如果页面给出授权码，请粘贴到下方输入框并点击「提交授权码」。登录成功后工作台会自动刷新账号与模型 ID。',
        });
        return;
      }
      if (/Successfully logged in/i.test(sess.out)) {
        finish({ ok: true, polling: true, cliLogin: true, message: 'Trae 国内版账号已登录，工作台正在自动同步账号与模型 ID。' });
      }
    };
    sess.child.stdout?.on('data', inspect);
    sess.child.stderr?.on('data', inspect);
    sess.child.on('close', () => {
      if (!replied) {
        if (/Successfully logged in/i.test(sess.out)) {
          finish({ ok: true, polling: true, cliLogin: true, message: 'Trae 国内版账号已登录，工作台正在自动同步账号与模型 ID。' });
        } else {
          finish({
            ok: false,
            polling: false,
            message: `Trae 国内版 CLI 登录未成功启动：${(sess.out || '无输出').trim().slice(-320)}`,
          });
        }
      }
    });
    const timer = setTimeout(() => {
      if (replied) return;
      if (sess.url) {
        finish({
          ok: true,
          polling: true,
          cliLogin: true,
          url: sess.url,
          needsCodeInput: true,
          message: '已弹出 Trae 国内版官方登录页面。完成授权后，如页面给出授权码，请粘贴到下方输入框提交。',
        });
      } else if (!sess.exited) {
        inspect();
      }
    }, 6000);
  });
}

function startDoubaoQrLogin(cliPath, env) {
  const sess = spawnCliAuthProcess('doubao', cliPath, ['login', '--qr=png'], env);
  return new Promise((resolve) => {
    let replied = false;
    const finish = (res) => {
      if (replied) return;
      replied = true;
      clearTimeout(timer);
      resolve(res);
    };
    let qrHandled = false;
    const inspect = () => {
      if (qrHandled) return;
      const m = /QR_IMAGE=(.+)/.exec(sess.out);
      if (!m) return;
      qrHandled = true;
      const qrPath = m[1].trim();
      const tryRead = (attempt = 0) => {
        try {
          const buf = readFileSync(qrPath);
          if (!buf.length) throw new Error('empty');
          const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
          finish({
            ok: true,
            polling: true,
            cliLogin: true,
            qrDataUrl: dataUrl,
            qrPath,
            message: '已弹出豆包官方扫码登录界面。请打开手机豆包 App 扫一扫并确认登录；扫码成功后工作台会自动刷新账号与模型 ID。',
          });
        } catch (err) {
          if (attempt < 8) setTimeout(() => tryRead(attempt + 1), 250);
          else finish({ ok: false, polling: false, message: `豆包登录二维码读取失败：${String(err?.message || err)}` });
        }
      };
      setTimeout(() => tryRead(0), 200);
    };
    sess.child.stdout?.on('data', inspect);
    sess.child.stderr?.on('data', inspect);
    sess.child.on('close', () => {
      if (!qrHandled && !replied) {
        finish({
          ok: false,
          polling: false,
          message: `豆包官方 CLI 登录未成功启动：${(sess.out || '无输出').trim().slice(-320)}`,
        });
      }
    });
    const timer = setTimeout(() => {
      if (!replied && !qrHandled) {
        finish({
          ok: false,
          polling: false,
          message: `豆包登录二维码生成超时：${(sess.out || '无输出').trim().slice(-320)}`,
        });
      }
    }, 12000);
  });
}

function launchDesktopAppForeground(exePath, args = []) {
  if (args.length === 0) {
    // explorer.exe ShellExecute always launches/activates the app visibly in the foreground
    spawn('explorer.exe', [String(exePath)], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  const safeExe = String(exePath).replace(/'/g, "''");
  const argPart = ` -ArgumentList @(${args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(',')})`;
  const psScript = `Start-Process -FilePath '${safeExe}'${argPart} -WindowStyle Normal`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  spawn(
    'powershell.exe',
    ['-NoProfile', '-EncodedCommand', encoded],
    { detached: true, stdio: 'ignore', windowsHide: true }
  ).unref();
}

function parseQoderModelsOutput(raw) {
  const clean = stripAnsiCodes(String(raw || ''));
  const models = [];
  for (const ln of clean.split(/\r?\n/)) {
    const t = ln.trim();
    if (!t || /^(-|=|available|model|name|default|usage|not logged|warning:)/i.test(t)) continue;
    const tok = t.replace(/^[*•\-]\s*/, '').split(/\s{2,}|\t|\s+-\s+/)[0]?.trim();
    if (tok && tok.length >= 2 && tok.length <= 64 && !/\s/.test(tok)) {
      models.push(tok);
    }
  }
  return Array.from(new Set(models));
}

function spawnOAuthAndCaptureUrl(id, exe, args, env, fallbackUrl, waitMs = 7000, autoOpenBrowser = true) {
  // Kill any previous stale login process for the same agent
  const prev = activeOAuthProcs.get(id);
  if (prev) {
    try { prev.kill(); } catch {}
    activeOAuthProcs.delete(id);
  }
  return new Promise((resolveLogin) => {
    let settled = false;
    let combined = '';
    const child = spawn(exe, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    activeOAuthProcs.set(id, child);
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolveLogin(payload);
    };
    const inspect = (chunk) => {
      combined += stripAnsiCodes(chunk.toString('utf8'));
      const urlMatch = combined.match(/https?:\/\/[^\s"'<>)\]]+/i);
      const codeMatch = combined.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
      if (urlMatch) {
        const oauthUrl = urlMatch[0].replace(/[),.;]+$/, '');
        // Only open browser ourselves if the CLI doesn't already auto-open the system browser (prevents duplicate tabs!)
        if (autoOpenBrowser) openExternalUrl(oauthUrl);
        finish({
          ok: true,
          url: oauthUrl,
          deviceCode: codeMatch ? codeMatch[1] : undefined,
          polling: true,
          message: codeMatch
            ? `已弹出官方 OAuth 授权页面，验证码：${codeMatch[1]}，完成浏览器授权后工作台将自动识别登录。`
            : '已弹出官方 OAuth 登录页面，请在浏览器完成账号授权，完成后工作台将自动切入对话。',
        });
      }
    };
    child.stdout.on('data', inspect);
    child.stderr.on('data', inspect);
    child.on('error', (err) => {
      activeOAuthProcs.delete(id);
      if (fallbackUrl && autoOpenBrowser) openExternalUrl(fallbackUrl);
      finish({ ok: false, url: fallbackUrl, message: `无法启动登录进程：${err.message}` });
    });
    child.on('close', () => {
      activeOAuthProcs.delete(id);
      if (id === 'qoder') qoderStatusCache.ts = 0;
      if (id === 'kimi') kimiProviderCache.ts = 0;
      if (!settled) {
        if (/logged in/i.test(combined)) {
          finish({ ok: true, polling: true, message: `检测到本机已完成登录：${combined.trim().slice(0, 140)}` });
        } else {
          if (fallbackUrl && autoOpenBrowser) openExternalUrl(fallbackUrl);
          finish({ ok: true, url: fallbackUrl, polling: true, message: '已打开官方登录页面，请完成授权后点击刷新状态。' });
        }
      }
    });
    setTimeout(() => {
      if (!settled) {
        if (fallbackUrl && autoOpenBrowser) openExternalUrl(fallbackUrl);
        finish({
          ok: true,
          url: fallbackUrl,
          polling: true,
          message: '已启动官方登录流程，完成登录后工作台会自动识别。',
        });
      }
    }, waitMs);
  });
}

async function openExternalDesktopApp(id) {
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown plugin: ${id}`);
  // Trae 国内版与豆包仅通过官方 CLI 接入，不再拉起 IDE / 桌面客户端
  if (id === 'trae' || id === 'doubao') {
    return {
      ok: false,
      cliOnly: true,
      message: `${def.name} 通过官方 CLI 接入，不拉起 IDE/桌面客户端；请点击「登录」按钮完成 CLI 授权。`,
    };
  }
  const desktopApp = findDesktopAppOnWindows(id);
  const settings = await readSettings();
  const cwd = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
  if (desktopApp && existsSync(desktopApp)) {
    const passWorkspace = ['qoder', 'antigravity'].includes(id);
    launchDesktopAppForeground(desktopApp, passWorkspace ? [cwd] : []);
    return { ok: true, path: desktopApp, message: `已拉起本机 ${def.name} 客户端${passWorkspace ? `并打开当前工作区（${basename(cwd)}）` : ''}。` };
  }
  if (def.loginUrl) {
    openExternalUrl(def.loginUrl);
    return { ok: true, url: def.loginUrl, message: `已在浏览器打开 ${def.name} 官方页面。` };
  }
  return { ok: false, message: `本机未检测到 ${def.name} 客户端。` };
}

async function triggerExternalAgentLogin(id, proxyOverride) {
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown plugin: ${id}`);
  const store = await readExternalPluginStore();
  const saved = store[id] || {};
  const proxy = (proxyOverride ?? saved.proxy ?? detectWindowsProxy() ?? '').trim();
  const cli = id === 'antigravity' ? resolveAntigravityCli(saved.cliPath) : saved.cliPath || findCliOnWindows(id, def.cliNames);
  const desktopApp = findDesktopAppOnWindows(id);

  const childEnv = { ...process.env };
  if (proxy) {
    childEnv.HTTP_PROXY = proxy;
    childEnv.HTTPS_PROXY = proxy;
  }

  // 0. DeepSeek Harness: invoke native kernel OAuth login which pops up the official DeepSeek sign-in page!
  if (id === 'deepseek-harness') {
    // 内核未就绪时登录命令无处执行，过去会静默退化为「打开官网」，用户看似登录成功却拿不到凭据
    try {
      if (!kernel.proc) await kernel.start();
      else await kernel.waitReady(30000);
    } catch (err) {
      return {
        ok: false,
        polling: false,
        message: `智能体内核启动失败，无法发起 DeepSeek 官方账号登录：${String(err?.message || err)}`,
      };
    }
    try {
      // 重复点击登录会留下多个授权页，旧页面的 authorize_id 已被平台作废（浏览器报 400）。
      // 这里先作废旧尝试，保证每次点击只存在一个有效授权页。
      await kernel.request('deepseek_login_cancel', {}, 8000).catch(() => {});
      const reply = await kernel.request('deepseek_login', {}, 60000);
      const authUrl = reply?.result?.url;
      if (!authUrl) throw new Error('DeepSeek 官方登录未返回授权地址');
      openExternalUrl(authUrl);
      return {
        ok: true,
        url: authUrl,
        polling: true,
        message: '已弹出 DeepSeek 官方账号登录界面。请在刚打开的浏览器标签里完成登录授权，不要重复点击登录按钮。',
      };
    } catch (err) {
      return {
        ok: false,
        polling: false,
        message: `无法发起 DeepSeek 官方登录：${String(err?.message || err)}。请检查网络或代理后重试。`,
      };
    }
  }

  // 1. Codex: `codex login` opens system browser itself -> autoOpenBrowser=false avoids duplicate tab!
  if (id === 'codex' && cli) {
    return await spawnOAuthAndCaptureUrl('codex', cli, ['login'], childEnv, 'https://chatgpt.com/', 7000, false);
  }

  // 2. Kimi Code: device-code flow prints URL without opening browser -> autoOpenBrowser=true pops browser once!
  if (id === 'kimi' && cli) {
    kimiProviderCache.ts = 0;
    if (kimiProviderCache.hasOAuth) {
      try {
        spawnSync(cli, ['provider', 'remove', 'managed:kimi-code'], { encoding: 'utf8', timeout: 4000, windowsHide: true, stdio: 'ignore' });
      } catch {}
    }
    return await spawnOAuthAndCaptureUrl('kimi', cli, ['login', '--region', 'mainland-cn'], childEnv, 'https://www.kimi.com/code', 7000, true);
  }

  // 3. Claude Code: `claude auth login` opens browser itself -> autoOpenBrowser=false avoids duplicate tab!
  if (id === 'claude' && cli) {
    return await spawnOAuthAndCaptureUrl('claude', cli, ['auth', 'login'], childEnv, 'https://claude.ai/login', 7000, false);
  }

  // 3.5. Qoder: `qodercli login` opens browser itself -> autoOpenBrowser=false avoids opening 2 browser tabs!
  if (id === 'qoder' && cli) {
    qoderStatusCache.ts = 0;
    return await spawnOAuthAndCaptureUrl('qoder', cli, ['login'], childEnv, 'https://qoder.com.cn/', 7000, false);
  }

  // 4. Antigravity / Google Account: Antigravity CLI (agy) runs official Google OAuth login; legacy Gemini CLI falls back to interactive `/auth`
  if (id === 'antigravity') {
    if (cli && isAgyCliPath(cli)) {
      const safeCli = cli.replace(/'/g, "''");
      const proxyLines = proxy
        ? `$env:HTTP_PROXY='${proxy.replace(/'/g, "''")}'\n$env:HTTPS_PROXY='${proxy.replace(/'/g, "''")}'\n`
        : '';
      agyStatusCache.ts = 0;
      launchPowerShellInteractive(
        `${proxyLines}Write-Host '=== Google 账号登录 (Antigravity CLI) ===' -ForegroundColor Cyan\nWrite-Host '请在浏览器中完成 Google 账号授权，完成后关闭窗口并回到工作台刷新状态。' -ForegroundColor Yellow\n& '${safeCli}' login`
      );
      return {
        ok: true,
        polling: true,
        message: '已弹出 Antigravity 登录窗口，请在浏览器用你自己的 Google 账号完成授权（直接复用 Antigravity 内的模型与配额），完成后工作台会自动同步账号与模型。',
      };
    }
    if (cli && /gemini/i.test(basename(cli))) {
      const safeCli = cli.replace(/'/g, "''");
      const proxyLines = proxy
        ? `$env:HTTP_PROXY='${proxy.replace(/'/g, "''")}'\n$env:HTTPS_PROXY='${proxy.replace(/'/g, "''")}'\n`
        : '';
      launchPowerShellInteractive(
        `${proxyLines}Write-Host '=== Google 账号登录 (Antigravity / Gemini) ===' -ForegroundColor Cyan\nWrite-Host '提示：界面启动后输入 /auth 即可拉起浏览器 Google OAuth 登录或切换账号。' -ForegroundColor Yellow\n& '${safeCli}'`
      );
      return {
        ok: true,
        polling: true,
        message: '已弹出 Google 账号登录窗口，输入 /auth 即可通过浏览器 Google OAuth 登录或切换账号，完成后工作台会自动同步。',
      };
    }
    if (desktopApp && existsSync(desktopApp)) {
      launchDesktopAppForeground(desktopApp);
      return {
        ok: true,
        launchedApp: true,
        polling: true,
        message: '已拉起本机 Antigravity 客户端登录界面，请使用 Google 账号登录后点击刷新状态。',
      };
    }
  }

  // 5. Trae 国内版（traecli）与豆包官方 CLI（doubao）：工作台内/浏览器直接完成官方 CLI 登录（不拉起 IDE）
  if (id === 'trae' || id === 'doubao') {
    resetCliAuthProbe(id);
    const effectiveCli = id === 'trae'
      ? (saved.cliPath && existsSync(saved.cliPath) ? saved.cliPath : findCliOnWindows('trae', def.cliNames))
      : (saved.cliPath && existsSync(saved.cliPath) ? saved.cliPath : findCliOnWindows('doubao', def.cliNames));
    if (effectiveCli) {
      if (id === 'trae') return await startTraeCliLogin(effectiveCli, childEnv, proxy);
      return await startDoubaoQrLogin(effectiveCli, childEnv);
    }
    if (def.loginUrl) openExternalUrl(def.loginUrl);
    return {
      ok: false,
      polling: false,
      message: `${def.name} 未检测到官方 CLI。${def.installHint || ''}`,
    };
  }

  // 6. Other desktop-backed native agents (e.g. ZCode): bring native desktop app to foreground
  if (desktopApp && existsSync(desktopApp)) {
    const settings = await readSettings();
    const cwd = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
    const passWorkspace = ['qoder'].includes(id);
    launchDesktopAppForeground(desktopApp, passWorkspace ? [cwd] : []);
    return {
      ok: true,
      launchedApp: true,
      url: def.loginUrl || undefined,
      polling: true,
      message: `已拉起本机原生 ${def.name} 客户端，完成登录后点击「刷新状态」即可同步。`,
    };
  }

  if (def.loginUrl) {
    openExternalUrl(def.loginUrl);
    return {
      ok: true,
      url: def.loginUrl,
      polling: true,
      message: `已弹出 ${def.name} 官方登录页面，完成账号授权后点击「刷新状态」即可同步。`,
    };
  }
  return { ok: false, message: `未检测到 ${def.name} 本机客户端或登录入口。` };
}

async function fetchExternalPluginModels(body) {
  const id = String(body.id || '');
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === id);
  const store = await readExternalPluginStore();
  const saved = store[id] || {};
  const baseUrl = String(body.baseUrl || saved.baseUrl || def?.defaultBaseUrl || '').replace(/\/+$/, '');
  const apiKey = String(body.apiKey || saved.apiKey || '').trim();
  if (!baseUrl) throw new Error('请先填写 API Base URL');
  if (!apiKey) throw new Error('请先填写 API Key');

  const isAnthropic = id === 'claude' && baseUrl.includes('anthropic.com');
  const url = `${baseUrl}/models`;
  const headers = isAnthropic
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { Authorization: `Bearer ${apiKey}` };
  const resp = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || data?.message || `HTTP ${resp.status}（请检查 Base URL、API Key 或本地代理）`);
  }
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  const ids = Array.from(new Set(list.map((m) => String(m.id || m.name || '').trim()).filter(Boolean)));
  if (ids.length && AGENT_PLUGIN_DEFS.some((d) => d.id === id)) {
    store[id] = { ...(store[id] || {}), fetchedModels: ids };
    await atomicJson(AGENT_PLUGINS_PATH,store);
  }
  return { ok: true, models: ids };
}

async function testExternalAgentPlugin(body) {
  const id = String(body.id || '');
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown plugin: ${id}`);
  const store = await readExternalPluginStore();
  const saved = store[id] || {};
  const apiKey = String(body.apiKey || saved.apiKey || '').trim();
  const baseUrl = String(body.baseUrl || saved.baseUrl || def.defaultBaseUrl).replace(/\/+$/, '');
  const modelId = String(body.modelId || saved.modelId || def.defaultModel).trim();
  const cli = id === 'antigravity' ? resolveAntigravityCli(String(body.cliPath || saved.cliPath || '')) : String(body.cliPath || saved.cliPath || '') || findCliOnWindows(id, def.cliNames);
  const t0 = Date.now();

  // Mode 1: Verify API Key login
  if (apiKey) {
    const isAnthropic = id === 'claude' && baseUrl.includes('anthropic.com');
    const url = isAnthropic ? `${baseUrl}/messages` : `${baseUrl}/chat/completions`;
    const headers = isAnthropic
      ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
      : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
    const payload = isAnthropic
      ? { model: modelId, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }
      : { model: modelId, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] };
    try {
      const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(20000) });
      const data = await resp.json().catch(() => ({}));
      const latencyMs = Date.now() - t0;
      if (!resp.ok) {
        return {
          ok: false,
          signedIn: false,
          mode: 'api',
          message: `API 认证失败 (HTTP ${resp.status})：${data?.error?.message || data?.message || '请检查 API Key / 模型 ID / Base URL'}`,
        };
      }
      return {
        ok: true,
        signedIn: true,
        mode: 'api',
        latencyMs,
        message: `${def.name} API 登录验证成功（模型 ${modelId}，延迟 ${latencyMs} ms）`,
      };
    } catch (err) {
      return {
        ok: false,
        signedIn: false,
        mode: 'api',
        message: `无法连接到 ${baseUrl}：${err instanceof Error ? err.message : String(err)}（如访问海外接口请确认网络代理已开启）`,
      };
    }
  }

  // Mode 2: Verify local CLI / desktop client native auth status
  const desktopAppPath = findDesktopAppOnWindows(id);
  const auth = detectPluginLocalAuth(id, cli, desktopAppPath, saved, {
    deepseekNative: id === 'deepseek-harness' ? readDeepSeekHarnessNativeState() : undefined,
    codexNative: id === 'codex' ? readCodexNativeState() : undefined,
    claudeNative: id === 'claude' ? readClaudeNativeState() : undefined,
    kimiNative: id === 'kimi' ? readKimiNativeState(cli) : undefined,
    zcodeNative: id === 'zcode' ? readZCodeNativeState() : undefined,
    agyNative: id === 'antigravity' ? readAntigravityNativeState(cli) : undefined,
  });
  if (id === 'codex' && cli) {
    const r = spawnSync(cli, ['login', 'status'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    const txt = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
    if (/logged in/i.test(txt)) {
      return { ok: true, signedIn: true, mode: 'cli', message: `Codex 本机账号已登录：${txt.split('\n')[0]}` };
    }
    return { ok: false, signedIn: false, mode: 'cli', message: `Codex 尚未登录（${txt || '无凭据'}），请点击「使用 ChatGPT 账号登录」。` };
  }
  if (auth.cliSignedIn) {
    return { ok: true, signedIn: true, mode: 'cli', message: `${def.name} 本机登录有效：${auth.accountLabel}` };
  }
  if (cli || desktopAppPath) {
    return {
      ok: false,
      signedIn: false,
      mode: 'cli',
      message: `已检测到本机 ${def.name}，但尚未完成账号登录。请点击官方登录按钮完成授权。`,
    };
  }
  return {
    ok: false,
    signedIn: false,
    mode: 'none',
    message: `未检测到 ${def.name} 本机客户端或登录凭据，请先完成官方登录。`,
  };
}

async function ensureExternalMcpConfigFile() {
  const cfgPath = join(DATA_DIR, 'gis-studio-mcp-config.json');
  const {mcpServers}=await readSettings();
  const cfg={mcpServers:Object.fromEntries(mcpServers.filter(s=>s.studioNative&&s.enabled!==false).map(s=>{
    const {command,args}=nativeHub.config(s.name);
    return [s.name,{command,args,env:{GIS_STUDIO_AGENT_PORT:String(BRIDGE_PORT)}}];
  }))};
  await writeFile(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  return cfgPath;
}

const PLUGIN_SESSIONS_DIR = join(DATA_DIR, 'plugin-sessions');

function walkFilesByExt(dir, ext, maxFiles = 60, out = []) {
  if (!existsSync(dir) || out.length >= maxFiles) return out;
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    // Sort descending so newest year/month/day folders are scanned first
    entries.sort((a, b) => b.name.localeCompare(a.name));
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walkFilesByExt(full, ext, maxFiles, out);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(ext)) {
        try {
          const st = statSync(full);
          out.push({ path: full, mtimeMs: st.mtimeMs });
        } catch {}
      }
    }
  } catch {}
  return out;
}

function extractCodexSessionSummary(filePath) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const lines = raw.split('\n').slice(0, 80);
    let title = '';
    for (const ln of lines) {
      if (!ln.trim()) continue;
      try {
        const rec = JSON.parse(ln);
        if (rec.type === 'response_item' && rec.payload?.type === 'message' && rec.payload?.role === 'user') {
          const parts = Array.isArray(rec.payload.content) ? rec.payload.content : [];
          const txt = parts.map((p) => p?.text || '').join(' ').trim();
          if (txt && !txt.startsWith('<')) {
            title = txt.replace(/\s+/g, ' ').slice(0, 64);
            break;
          }
        }
      } catch {}
    }
    return title || basename(filePath, '.jsonl').slice(0, 32);
  } catch {
    return basename(filePath, '.jsonl').slice(0, 32);
  }
}

function parseCodexSessionMessages(filePath) {
  const messages = [];
  try {
    const raw = readFileSync(filePath, 'utf8');
    for (const ln of raw.split('\n')) {
      if (!ln.trim()) continue;
      try {
        const rec = JSON.parse(ln);
        if (rec.type === 'response_item' && rec.payload?.type === 'message') {
          const role = rec.payload.role;
          if (role !== 'user' && role !== 'assistant') continue;
          const parts = Array.isArray(rec.payload.content) ? rec.payload.content : [];
          const txt = parts
            .map((p) => (p?.type === 'input_text' || p?.type === 'output_text' || typeof p?.text === 'string' ? p.text : ''))
            .filter(Boolean)
            .join('\n')
            .trim();
          if (!txt || (role === 'user' && txt.startsWith('<environment_context'))) continue;
          const ts = rec.timestamp ? new Date(rec.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
          messages.push({ id: rec.payload.id || `m_${messages.length}`, role, text: txt, timestamp: ts });
        }
      } catch {}
    }
  } catch {}
  return messages.slice(-60);
}

async function listExternalAgentSessions(id) {
  const sessions = [];
  const home = homedir();

  // 1. Local saved GIS Studio sessions for this plugin
  const localDir = join(PLUGIN_SESSIONS_DIR, id.replace(/[^a-z0-9_-]/gi, ''));
  if (existsSync(localDir)) {
    try {
      for (const f of readdirSync(localDir).filter((n) => n.endsWith('.json'))) {
        const full = join(localDir, f);
        try {
          const data = JSON.parse(await readFile(full, 'utf8'));
          const st = statSync(full);
          sessions.push({
            id: `studio:${f}`,
            title: data.title || '未命名会话',
            updatedAt: data.updatedAt || new Date(st.mtimeMs).toISOString(),
            mtimeMs: st.mtimeMs,
            source: 'studio',
          });
        } catch {}
      }
    } catch {}
  }

  // 2. Native local Codex sessions (~/.codex/sessions/**/*.jsonl)
  if (id === 'codex') {
    const codexDir = join(home, '.codex', 'sessions');
    const files = walkFilesByExt(codexDir, '.jsonl', 50);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of files.slice(0, 40)) {
      const rel = f.path.slice(codexDir.length).replace(/^[\\/]+/, '');
      sessions.push({
        id: `codex:${rel}`,
        title: extractCodexSessionSummary(f.path),
        updatedAt: new Date(f.mtimeMs).toISOString(),
        mtimeMs: f.mtimeMs,
        source: 'codex_local',
      });
    }
  }

  // 3. Native local Claude Code sessions (~/.claude/projects/**/*.jsonl)
  if (id === 'claude') {
    const claudeDir = join(home, '.claude', 'projects');
    const files = walkFilesByExt(claudeDir, '.jsonl', 40);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of files.slice(0, 30)) {
      let title = basename(f.path, '.jsonl').slice(0, 28);
      try {
        const raw = readFileSync(f.path, 'utf8').split('\n').slice(0, 40);
        for (const ln of raw) {
          if (!ln.trim()) continue;
          const rec = JSON.parse(ln);
          if (rec.type === 'user' && typeof rec.message?.content === 'string') {
            title = rec.message.content.replace(/\s+/g, ' ').slice(0, 64);
            break;
          }
        }
      } catch {}
      const rel = f.path.slice(claudeDir.length).replace(/^[\\/]+/, '');
      sessions.push({
        id: `claude:${rel}`,
        title,
        updatedAt: new Date(f.mtimeMs).toISOString(),
        mtimeMs: f.mtimeMs,
        source: 'claude_local',
      });
    }
  }

  // 4. Native local Antigravity conversations (~/.gemini/antigravity/brain/*)
  if (id === 'antigravity') {
    const brainDir = join(home, '.gemini', 'antigravity', 'brain');
    if (existsSync(brainDir)) {
      try {
        const dirs = readdirSync(brainDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => {
            const p = join(brainDir, d.name);
            return { name: d.name, path: p, mtimeMs: statSync(p).mtimeMs };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 20);
        for (const d of dirs) {
          const logPath = join(d.path, '.system_generated', 'logs', 'transcript.jsonl');
          if (!existsSync(logPath)) continue;
          let title = `会话 ${d.name.slice(0, 8)}`;
          try {
            const head = readFileSync(logPath, 'utf8').split('\n').slice(0, 15);
            for (const ln of head) {
              if (!ln.trim()) continue;
              const rec = JSON.parse(ln);
              const txt = typeof rec.text === 'string' ? rec.text : typeof rec.content === 'string' ? rec.content : '';
              if (rec.role === 'user' && txt.trim()) {
                title = txt.replace(/\s+/g, ' ').slice(0, 60);
                break;
              }
            }
          } catch {}
          sessions.push({
            id: `antigravity:${d.name}`,
            title,
            updatedAt: new Date(d.mtimeMs).toISOString(),
            mtimeMs: d.mtimeMs,
            source: 'antigravity_local',
          });
        }
      } catch {}
    }
  }

  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { ok: true, total: sessions.length, sessions };
}

async function readExternalAgentSession(id, sessionId) {
  const home = homedir();
  if (sessionId.startsWith('studio:')) {
    const fname = basename(sessionId.slice('studio:'.length));
    const full = join(PLUGIN_SESSIONS_DIR, id.replace(/[^a-z0-9_-]/gi, ''), fname);
    if (!existsSync(full)) return { ok: false, messages: [] };
    const data = JSON.parse(await readFile(full, 'utf8'));
    return { ok: true, title: data.title, messages: Array.isArray(data.messages) ? data.messages : [] };
  }
  if (sessionId.startsWith('codex:')) {
    const rel = sessionId.slice('codex:'.length).replace(/\.\./g, '');
    const full = join(home, '.codex', 'sessions', rel);
    if (!existsSync(full)) return { ok: false, messages: [] };
    return { ok: true, title: extractCodexSessionSummary(full), messages: parseCodexSessionMessages(full) };
  }
  if (sessionId.startsWith('claude:')) {
    const rel = sessionId.slice('claude:'.length).replace(/\.\./g, '');
    const full = join(home, '.claude', 'projects', rel);
    if (!existsSync(full)) return { ok: false, messages: [] };
    const messages = [];
    try {
      const raw = readFileSync(full, 'utf8');
      for (const ln of raw.split('\n')) {
        if (!ln.trim()) continue;
        try {
          const rec = JSON.parse(ln);
          if ((rec.type === 'user' || rec.type === 'assistant') && rec.message) {
            const c = rec.message.content;
            const txt = typeof c === 'string'
              ? c
              : Array.isArray(c)
              ? c.map((p) => p?.text || '').filter(Boolean).join('\n')
              : '';
            if (txt.trim()) {
              messages.push({
                id: rec.uuid || `cm_${messages.length}`,
                role: rec.type,
                text: txt.trim(),
                timestamp: rec.timestamp ? new Date(rec.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
              });
            }
          }
        } catch {}
      }
    } catch {}
    return { ok: true, title: basename(full, '.jsonl'), messages: messages.slice(-60) };
  }
  return { ok: false, messages: [] };
}

async function persistPluginSessionTurn(id, sessionId, userPrompt, assistantText, extras = null) {
  try {
    const dir = join(PLUGIN_SESSIONS_DIR, id.replace(/[^a-z0-9_-]/gi, ''));
    await mkdir(dir, { recursive: true });
    const fname = sessionId && sessionId.startsWith('studio:') ? basename(sessionId.slice('studio:'.length)) : `${Date.now()}.json`;
    const full = join(dir, fname);
    let doc = { title: userPrompt.replace(/\s+/g, ' ').slice(0, 48), updatedAt: new Date().toISOString(), messages: [] };
    if (existsSync(full)) {
      try { doc = JSON.parse(await readFile(full, 'utf8')); } catch {}
    }
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    doc.messages = [
      ...(Array.isArray(doc.messages) ? doc.messages : []),
      { id: `u_${Date.now()}`, role: 'user', text: userPrompt, timestamp: now },
      {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: assistantText,
        timestamp: now,
        ...(extras && extras.thinking ? { thinking: extras.thinking } : {}),
        ...(extras && Array.isArray(extras.tools) && extras.tools.length ? { tools: extras.tools } : {}),
      },
    ].slice(-80);
    doc.updatedAt = new Date().toISOString();
    await writeFile(full, JSON.stringify(doc, null, 2), 'utf8');
    return `studio:${fname}`;
  } catch {
    return sessionId || '';
  }
}

const WORKBENCH_GUIDE = `[GIS Studio Workbench Capability Map]
You are a remote-sensing GIS agent operating the GIS Studio desktop workbench. You can complete tasks in ALL navigation interfaces by calling workbench tools (native function tools or the CLI fallback below):
- 资源管理器 Explorer: workspace files, scripts (.py/.R/.ipynb). Tools: gis_list_scripts, gis_read_script, gis_write_script, gis_write_notebook.
- 搜索 Search: gis_search_workspace.
- 图层 Layers / 地图 Map: gis_list_layers, gis_inspect_layer, gis_load_file, gis_remove_layer, gis_reorder_layers, gis_run_python, gis_render_3d.
- 分析工具箱 Toolbox (91 tools across geoai_cv/vector/rs/terrain_3d/analytics): gis_list_toolbox, gis_run_toolbox_tool, gis_create_toolbox_tool, gis_update_toolbox_tool.
- 三维地形/GeoAI: gis_render_3d, gis_fishnet_extract, gis_ml_shap.
- 远程资源管理器 Remote: gis_list_remote_hosts, gis_remote_exec (ssh/wsl).
- 生成式 3D 学习台 Generative Learning Studio（知识项目工作区）: 左侧是用户的知识项目（无内置演示作品），每个项目收集多个 3D 可视化场景。工具：learning_list_projects, learning_get_project, learning_create_project, learning_generate_scene（核心）。当用户在右侧智能体对话框提出任何想弄懂的遥感/数学/物理/城市气候原理、机制、公式或结构（或者要求修改当前画面），只要当前在学习台或用户谈到可视化，就必须调用 learning_generate_scene：传入详尽的可视化需求 prompt（要画哪些结构/光线/向量/区域、哪些可调参数、要讲哪些公式与步骤），它与当前 activeLearningProjectId 关联并会把场景直接显示到画布、保存进项目。mode="replace" 可基于当前场景改进重绘；mode="new" 新建一张可视化。可先调用 learning_list_projects / learning_get_project 了解当前项目，必要时 learning_create_project 新建；也可结合插件商城已安装的 Skills / MCP 帮助拆解问题，但最终 3D 画面由 learning_generate_scene 落盘。gis_ui_navigate activity="mechanism" 可切到学习台，mechanismTopic 传知识项目 id（lp-...）。
- 资料库 Library: gis_search_library / gis_list_library, gis_read_library_item.
- R 控制台 R Panel: gis_run_r.
- 数据目录/成果库/符号系统 (right dock): gis_workspace_catalog, gis_list_vault, gis_load_vault_item, gis_export_vault, gis_ui_navigate rightTab.
- GEE 交互式地图: gee_search_datasets, gee_run_code, gee_export_geotiff.
- 界面导航 UI: gis_ui_navigate can switch activity (explorer/search/layers/toolbox/remote/mechanism/library/plugins/r_panel), layoutMode (split/code/map), rightTab (agent/catalog/vault/symbology), mechanismTopic, theme, locale, or openSettings; gis_get_ui_state reads the current interface.
Always execute real workbench tools to complete the task (loading data, running analysis, producing map layers/figures, writing scripts, navigating UI). Do not only return code unless the user explicitly asks for code.`;

function createExternalAgentStreamTracker(emit) {
  const state = { thinking: '', tools: [], text: '' };
  const safeEmit = (evt) => {
    try {
      if (typeof emit === 'function') emit(evt);
    } catch {}
  };
  const clip = (v, max = 8000) => {
    let s = '';
    if (typeof v === 'string') s = v;
    else {
      try { s = JSON.stringify(v ?? '', null, 2); } catch { s = String(v ?? ''); }
    }
    return s.length > max ? `${s.slice(0, max)}\n…（已截断）` : s;
  };
  return {
    state,
    emit: safeEmit,
    thinking(text) {
      const s = String(text ?? '');
      if (!s) return;
      state.thinking += s;
      safeEmit({ type: 'thinking', text: s });
    },
    text(text) {
      const s = String(text ?? '');
      if (!s) return;
      state.text += s;
      safeEmit({ type: 'text', text: s });
    },
    toolStart(callId, name, args) {
      const id = String(callId || `tool_${Date.now()}_${state.tools.length}`);
      const entry = { callId: id, name: String(name || 'tool'), arguments: args ?? {}, status: 'running' };
      const idx = state.tools.findIndex((t) => t.callId === id);
      if (idx >= 0) state.tools[idx] = { ...state.tools[idx], ...entry };
      else state.tools.push(entry);
      safeEmit({ type: 'tool_start', callId: id, name: entry.name, arguments: entry.arguments });
      return id;
    },
    toolEnd(callId, result, isError = false) {
      const id = String(callId || '');
      const text = clip(result);
      const idx = state.tools.findIndex((t) => t.callId === id);
      if (idx >= 0) {
        state.tools[idx] = {
          ...state.tools[idx],
          result: text,
          isError: Boolean(isError),
          status: isError ? 'error' : 'done',
        };
      }
      safeEmit({ type: 'tool_end', callId: id, result: text, isError: Boolean(isError) });
    },
  };
}

function findAgyTranscriptFullPath(convId) {
  const home = homedir();
  for (const b of ['antigravity-cli', 'antigravity']) {
    const p = join(home, '.gemini', b, 'brain', convId, '.system_generated', 'logs', 'transcript_full.jsonl');
    if (existsSync(p)) return p;
  }
  return join(home, '.gemini', 'antigravity-cli', 'brain', convId, '.system_generated', 'logs', 'transcript_full.jsonl');
}

/** 实时跟随 Antigravity 会话转录：每次 PLANNER_RESPONSE 的 thinking 字段即模型思考过程 */
function startAgyThinkingWatch(convId, tracker) {
  const file = findAgyTranscriptFullPath(convId);
  let offset = 0;
  let pending = '';
  const seen = new Set();
  const scan = () => {
    try {
      if (!existsSync(file)) return;
      const st = statSync(file);
      if (st.size <= offset) return;
      const len = st.size - offset;
      const buf = Buffer.alloc(len);
      const fd = openSync(file, 'r');
      try { readSync(fd, buf, 0, len, offset); } finally { closeSync(fd); }
      offset = st.size;
      pending += buf.toString('utf8');
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (!line) continue;
        try {
          const rec = JSON.parse(line);
          if (rec.type === 'PLANNER_RESPONSE' && typeof rec.thinking === 'string' && rec.thinking.trim()) {
            const key = String(rec.step_index ?? seen.size);
            if (seen.has(key)) continue;
            seen.add(key);
            tracker.thinking(`${rec.thinking.trim()}\n\n`);
          }
        } catch {}
      }
    } catch {}
  };
  const timer = setInterval(scan, 300);
  return {
    scan,
    stop() { clearInterval(timer); scan(); },
  };
}

/** 解析各外部 CLI 的 JSONL 流式输出 → 统一 thinking / text / tool_start / tool_end 事件 */
function createCliEventParser(kind, tracker, opts = {}) {
  let buffer = '';
  let finalText = '';
  let failure = '';
  let sawStructured = false;
  let resultObj = null;
  let toolSeq = 0;
  let fallbackTextSeen = false;
  const startedTools = new Set();

  const codexToolMeta = (it) => {
    const t = String(it?.type || '');
    if (t === 'command_execution') {
      const cmd = String(it.command || '').replace(/\s+/g, ' ').trim();
      return { name: `shell${cmd ? ' · ' + cmd.slice(0, 72) : ''}`, args: { command: it.command } };
    }
    if (t === 'mcp_tool_call') return { name: `${it.server || 'mcp'} / ${it.tool || it.name || 'tool'}`, args: it.arguments ?? {} };
    if (t === 'file_change') return { name: 'file_change', args: { changes: it.changes } };
    if (t === 'web_search') return { name: 'web_search', args: { query: it.query } };
    if (t === 'local_shell_call') return { name: 'shell', args: it.action ?? {} };
    return { name: t || 'tool', args: {} };
  };
  const codexToolResult = (it) => {
    if (!it) return '';
    if (typeof it.aggregated_output === 'string' && it.aggregated_output) return it.aggregated_output;
    if (it.result != null) return typeof it.result === 'string' ? it.result : JSON.stringify(it.result);
    if (it.error) return typeof it.error === 'string' ? it.error : JSON.stringify(it.error);
    if (it.changes != null) return JSON.stringify(it.changes);
    if (it.exit_code != null) return `exit_code=${it.exit_code}`;
    return '';
  };
  const codexToolFailed = (it) => {
    if (!it) return false;
    if (it.status === 'failed' || it.status === 'error') return true;
    if (it.error) return true;
    if (typeof it.exit_code === 'number' && it.exit_code !== 0) return true;
    return false;
  };

  const handleRecord = (rec) => {
    if (!rec || typeof rec !== 'object') return;

    if (kind === 'agy') {
      if (rec.event === 'init') {
        const cid = rec.conversation_id || rec.init?.conversation_id || '';
        if (cid && typeof opts.onAgyConversation === 'function') opts.onAgyConversation(String(cid));
        return;
      }
      if (rec.event === 'step_update' && rec.step_update) {
        const s = rec.step_update;
        sawStructured = true;
        if (s.step_type === 'tool') {
          const ti = s.tool_info || {};
          const params = ti.parameters || {};
          const callId = `agy_${s.step_index ?? ++toolSeq}`;
          if (s.state === 'ACTIVE') {
            let label = String(ti.name || s.tool_name || 'tool');
            if (params.ToolName) label = `${params.ServerName ? params.ServerName + ' / ' : ''}${params.ToolName}`;
            tracker.toolStart(callId, label, params);
          } else if (s.state === 'DONE') {
            const out = ti.output ?? ti.error ?? '';
            const failed = Boolean(ti.error) || /^(Error|error):/.test(String(out || ''));
            tracker.toolEnd(callId, typeof out === 'string' ? out : JSON.stringify(out), failed);
          }
        } else if (s.step_type === 'agent_response') {
          if (s.state === 'ACTIVE' && typeof s.text_delta === 'string' && s.text_delta) {
            tracker.text(s.text_delta);
          }
        }
        return;
      }
      if (rec.event === 'result' && rec.result) {
        sawStructured = true;
        resultObj = rec.result;
        if (typeof rec.result.response === 'string' && rec.result.response.trim()) finalText = rec.result.response.trim();
        if (rec.result.error) failure = String(rec.result.error);
        else if (rec.result.status && rec.result.status !== 'SUCCESS') failure = `Antigravity 执行未成功（${rec.result.status}）`;
        return;
      }
      return;
    }

    if (kind === 'codex') {
      const t = String(rec.type || '');
      if (t === 'thread.started' || t === 'turn.started') return;
      if (t === 'item.started' || t === 'item.updated' || t === 'item.completed') {
        const it = rec.item || {};
        sawStructured = true;
        const itType = String(it.type || '');
        const isTool = ['command_execution', 'mcp_tool_call', 'file_change', 'web_search', 'local_shell_call'].includes(itType);
        if (t === 'item.completed') {
          if (itType === 'reasoning' && it.text) tracker.thinking(`${String(it.text).trim()}\n\n`);
          else if (itType === 'agent_message' && it.text) {
            tracker.text(String(it.text));
            finalText += String(it.text);
          } else if (isTool) {
            const id = String(it.id || `cx_${++toolSeq}`);
            if (!startedTools.has(id)) {
              const meta = codexToolMeta(it);
              tracker.toolStart(id, meta.name, meta.args);
              startedTools.add(id);
            }
            tracker.toolEnd(id, codexToolResult(it), codexToolFailed(it));
          } else if (itType === 'error') {
            failure = String(it.message || 'Codex error');
          }
        } else if (t === 'item.started' && isTool) {
          const id = String(it.id || `cx_${++toolSeq}`);
          if (!startedTools.has(id)) {
            const meta = codexToolMeta(it);
            tracker.toolStart(id, meta.name, meta.args);
            startedTools.add(id);
          }
        }
        return;
      }
      if (t === 'turn.failed') {
        failure = String(rec.error?.message || JSON.stringify(rec.error || rec));
        return;
      }
      if (t === 'error') {
        failure = String(rec.message || rec.error?.message || 'Codex error');
        return;
      }
      return;
    }

    if (kind === 'claudeLike') {
      // Claude Code / Kimi Code / Qoder CLI 的 stream-json 事件（同源 SDK 格式）
      const t = String(rec.type || '');
      if (t === 'assistant' && rec.message) {
        sawStructured = true;
        const content = Array.isArray(rec.message.content) ? rec.message.content : [];
        for (const b of content) {
          if (!b || typeof b !== 'object') continue;
          if (b.type === 'thinking' && b.thinking) tracker.thinking(`${String(b.thinking).trim()}\n\n`);
          else if (b.type === 'text' && b.text) tracker.text(String(b.text));
          else if (b.type === 'tool_use') {
            const id = String(b.id || `tu_${++toolSeq}`);
            tracker.toolStart(id, b.name || 'tool', b.input ?? {});
            startedTools.add(id);
          }
        }
        return;
      }
      if (t === 'user' && rec.message) {
        const content = Array.isArray(rec.message.content)
          ? rec.message.content
          : typeof rec.message.content === 'string'
          ? [{ type: 'text', text: rec.message.content }]
          : [];
        for (const b of content) {
          if (b && b.type === 'tool_result') {
            sawStructured = true;
            let res = b.content;
            if (Array.isArray(res)) res = res.map((x) => (typeof x === 'string' ? x : x?.text || '')).filter(Boolean).join('\n');
            tracker.toolEnd(String(b.tool_use_id || ''), typeof res === 'string' ? res : JSON.stringify(res ?? ''), Boolean(b.is_error));
          }
        }
        return;
      }
      if (t === 'result') {
        sawStructured = true;
        if (typeof rec.result === 'string') finalText = rec.result;
        if (rec.is_error || (rec.subtype && rec.subtype !== 'success')) {
          failure = (typeof rec.result === 'string' && rec.result) || String(rec.subtype || 'CLI 执行失败');
        }
        return;
      }
      // 容错：部分 CLI 输出的 message/role 风格或 Gemini 风格事件
      if (t === 'message' && rec.role === 'assistant' && typeof rec.content === 'string') {
        sawStructured = true;
        if (rec.delta) tracker.text(rec.content);
        else if (!fallbackTextSeen) {
          tracker.text(rec.content);
          fallbackTextSeen = true;
        }
        return;
      }
      if (t === 'tool_use') {
        sawStructured = true;
        const id = String(rec.tool_id || `tu_${++toolSeq}`);
        tracker.toolStart(id, rec.tool_name || rec.name || 'tool', rec.parameters ?? rec.input ?? {});
        startedTools.add(id);
        return;
      }
      if (t === 'tool_result') {
        sawStructured = true;
        let out = rec.output ?? rec.result ?? '';
        if (out && typeof out === 'object') out = JSON.stringify(out);
        tracker.toolEnd(String(rec.tool_id || ''), out, rec.status === 'error' || Boolean(rec.is_error));
        return;
      }
      if (t === 'error') {
        failure = String(rec.message || rec.error?.message || rec.error || 'CLI error');
        return;
      }
      if (rec.role === 'assistant' && typeof rec.content === 'string' && !rec.type) {
        sawStructured = true;
        tracker.text(rec.content);
        return;
      }
      return;
    }

    // Trae 国内版 CLI（traecli exec --json，Codex 风格事件）与豆包官方 CLI（doubao --output-format stream-json）
    // 统一解析：item.* / assistant content blocks / stream_event / 扁平 delta 事件，全部映射为思考、正文与工具执行过程。
    if (kind === 'trae' || kind === 'doubao') {
      const t = String(rec.type || '');
      const emitBlocks = (blocks) => {
        if (!Array.isArray(blocks)) return false;
        let any = false;
        for (const b of blocks) {
          if (!b || typeof b !== 'object') continue;
          const bt = String(b.type || '');
          if ((bt === 'thinking' || bt === 'reasoning') && (b.thinking || b.text || b.summary)) {
            const v = b.thinking || b.text || (typeof b.summary === 'string' ? b.summary : '');
            if (v) { tracker.thinking(`${String(v).trim()}\n\n`); any = true; }
          } else if (bt === 'text' && typeof b.text === 'string' && b.text) {
            tracker.text(b.text);
            finalText += b.text;
            any = true;
          } else if (bt === 'tool_use' || bt === 'tool_call') {
            const id = String(b.id || b.call_id || `tr_${++toolSeq}`);
            const name = b.name || b.function?.name || 'tool';
            const input = b.input ?? b.arguments ?? b.function?.arguments ?? {};
            tracker.toolStart(id, name, input);
            startedTools.add(id);
            any = true;
          } else if (bt === 'tool_result') {
            let res = b.content ?? b.result ?? b.output ?? '';
            if (Array.isArray(res)) res = res.map((x) => (typeof x === 'string' ? x : x?.text || '')).filter(Boolean).join('\n');
            const id = String(b.tool_use_id || b.tool_call_id || b.id || '');
            if (id) tracker.toolEnd(id, typeof res === 'string' ? res : JSON.stringify(res), Boolean(b.is_error));
            any = true;
          }
        }
        return any;
      };

      // 1) Codex / TRAE JSONL：item.started / item.updated / item.completed
      if (t === 'item.started' || t === 'item.updated' || t === 'item.completed') {
        const it = rec.item || {};
        sawStructured = true;
        const itType = String(it.type || '');
        const isTool = ['command_execution', 'mcp_tool_call', 'file_change', 'web_search', 'local_shell_call', 'todo_list', 'plan_update'].includes(itType);
        if (itType === 'reasoning' || itType === 'thinking') {
          if (t !== 'item.started') {
            let txt = it.text || it.thinking || '';
            if (!txt && Array.isArray(it.summary)) txt = it.summary.map((s) => (typeof s === 'string' ? s : s?.text || '')).filter(Boolean).join('\n');
            if (txt) tracker.thinking(`${String(txt).trim()}\n\n`);
          }
        } else if (itType === 'agent_message' || itType === 'assistant_message' || itType === 'message') {
          if (t === 'item.completed' && typeof it.text === 'string' && it.text) {
            tracker.text(it.text);
            finalText += it.text;
          } else if (typeof it.delta === 'string' && it.delta) {
            tracker.text(it.delta);
          }
        } else if (isTool) {
          const id = String(it.id || `tr_${++toolSeq}`);
          if (t === 'item.started' || !startedTools.has(id)) {
            if (!startedTools.has(id)) {
              const meta = codexToolMeta(it);
              tracker.toolStart(id, meta.name, meta.args);
              startedTools.add(id);
            }
          }
          if (t === 'item.completed') tracker.toolEnd(id, codexToolResult(it), codexToolFailed(it));
        } else if (itType === 'error') {
          failure = String(it.message || it.error || 'CLI error');
        }
        return;
      }
      if (t === 'turn.failed') {
        failure = String(rec.error?.message || JSON.stringify(rec.error || rec));
        return;
      }
      if (t === 'error' || t === 'stream_error') {
        failure = String(rec.message || rec.error?.message || rec.error || 'CLI error');
        return;
      }

      // 2) stream_event 包装（Claude/豆包 stream-json 风格）
      if (t === 'stream_event' && rec.event && typeof rec.event === 'object') {
        const ev = rec.event;
        handleRecord({ ...ev, __nested: true });
        return;
      }
      if (t === 'content_block_start' && rec.content_block) {
        sawStructured = true;
        emitBlocks([rec.content_block]);
        return;
      }
      if (t === 'content_block_delta' && rec.delta) {
        sawStructured = true;
        const d = rec.delta;
        if (d.type === 'thinking_delta' || d.type === 'reasoning_delta') {
          if (typeof d.thinking === 'string' && d.thinking) tracker.thinking(d.thinking);
          else if (typeof d.text === 'string' && d.text) tracker.thinking(d.text);
        } else if (d.type === 'text_delta') {
          if (typeof d.text === 'string' && d.text) tracker.text(d.text);
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          // 工具入参增量：保留在 buffer，等 tool_use 完整块再展示；此处忽略
        }
        return;
      }

      // 3) Claude 风格完整消息块（assistant / user / result）
      if (t === 'assistant' && rec.message) {
        sawStructured = true;
        emitBlocks(rec.message.content);
        return;
      }
      if (t === 'user' && rec.message) {
        const blocks = Array.isArray(rec.message.content)
          ? rec.message.content
          : typeof rec.message.content === 'string'
          ? [{ type: 'text', text: rec.message.content }]
          : [];
        if (emitBlocks(blocks)) sawStructured = true;
        return;
      }
      if (t === 'result') {
        sawStructured = true;
        if (typeof rec.result === 'string' && rec.result.trim()) finalText = rec.result;
        else if (typeof rec.response === 'string' && rec.response.trim()) finalText = rec.response;
        if (rec.is_error || (rec.subtype && rec.subtype !== 'success' && rec.subtype !== 'error_max_turns')) {
          failure = String(rec.result || rec.error || rec.subtype || 'CLI 执行失败');
        }
        return;
      }

      // 4) 扁平 delta / event 格式
      if (rec.delta && typeof rec.delta === 'object') {
        const d = rec.delta;
        if ((d.type === 'thinking_delta' || d.type === 'reasoning_delta') && typeof (d.thinking || d.text) === 'string') {
          tracker.thinking(String(d.thinking || d.text));
          return;
        }
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          tracker.text(d.text);
          return;
        }
      }
      const typeL = t.toLowerCase();
      if (typeL && (typeL.includes('thinking') || typeL.includes('reasoning')) && !typeL.includes('request')) {
        const chunk = rec.delta ?? rec.thinking ?? rec.text ?? rec.content ?? rec.summary;
        if (typeof chunk === 'string' && chunk) {
          tracker.thinking(chunk);
          return;
        }
      }
      if (typeL && typeL.includes('tool')) {
        const name = String(rec.name || rec.tool_name || rec.tool || rec.item?.name || 'tool');
        const id = String(rec.id || rec.call_id || rec.tool_call_id || rec.item?.id || `tr_${++toolSeq}`);
        const isEnd = /(end|complete|result|finish|output)/i.test(typeL);
        if (isEnd) {
          let out = rec.output ?? rec.result ?? rec.content ?? rec.item?.output ?? '';
          if (out && typeof out === 'object') out = JSON.stringify(out);
          tracker.toolEnd(id, String(out || ''), Boolean(rec.is_error || rec.error));
        } else if (/(start|call|begin)/i.test(typeL) || rec.name || rec.tool_name) {
          if (!startedTools.has(id)) {
            tracker.toolStart(id, name, rec.input ?? rec.arguments ?? rec.parameters ?? {});
            startedTools.add(id);
          }
        }
        return;
      }
      if (typeL && (typeL.includes('text_delta') || typeL.endsWith('.delta') || typeL === 'text' || typeL === 'message.delta')) {
        const chunk = rec.delta ?? rec.text ?? rec.content ?? '';
        if (typeof chunk === 'string' && chunk) {
          tracker.text(chunk);
          return;
        }
      }
      if (rec.message && rec.message.content) {
        sawStructured = true;
        emitBlocks(rec.message.content);
        return;
      }
      if (rec.role === 'assistant' && typeof rec.content === 'string' && rec.content) {
        sawStructured = true;
        tracker.text(rec.content);
        finalText += rec.content;
        return;
      }
      // 5) 嵌套 data / payload 事件
      if (rec.data && typeof rec.data === 'object') {
        handleRecord(rec.data);
        return;
      }
      if (rec.payload && typeof rec.payload === 'object' && !rec.__nested) {
        handleRecord(rec.payload);
        return;
      }
      return;
    }
  };

  const handleLine = (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let rec = null;
    try { rec = JSON.parse(trimmed); } catch { return; }
    try { handleRecord(rec); } catch {}
  };

  return {
    feed(chunk) {
      buffer += String(chunk || '');
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        handleLine(line);
      }
    },
    flush() {
      const rest = buffer;
      buffer = '';
      handleLine(rest);
    },
    get finalText() { return finalText; },
    get failure() { return failure; },
    get resultObj() { return resultObj; },
    get sawStructured() { return sawStructured; },
  };
}

async function runExternalAgentPrompt(id, prompt, modelOverride, history = [], reasoningEffort, sessionId, permissionMode = 'assist', emit = null) {
  const def = AGENT_PLUGIN_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown plugin: ${id}`);
  if (!prompt.trim()) throw new Error('请输入分析指令');

  // 所有外部智能体统一通过 tracker 发出：思考过程 / 回复增量 / 工具执行开始与结束
  const tracker = createExternalAgentStreamTracker(emit);

  const store = await readExternalPluginStore();
  const saved = store[id] || {};
  const settings = await readSettings();
  const cwd = settings.researchRoot && existsSync(settings.researchRoot) ? settings.researchRoot : USER_ROOT;
  const cli = id === 'antigravity' ? resolveAntigravityCli(saved.cliPath) : saved.cliPath || findCliOnWindows(id, def.cliNames);

  // Pull live GIS Studio layers so external agents know exact workspace & map state
  let layerSummary = '当前地图尚无加载图层。';
  try {
    const ldata = await fetchEngine('/layers');
    const lyrs = ldata?.layers || [];
    if (lyrs.length > 0) {
      layerSummary = '当前地图已加载图层：\n' + lyrs.map((l) => `- ${l.name} (${l.layerType}/${l.geomType}, ${l.featureCount} 要素/像元, 字段: ${(l.columns || []).slice(0, 8).join(',')})`).join('\n');
    }
  } catch {}

  const nodeCli = bundledNodePath() || process.execPath;
  const agentCliPath = join(STUDIO_ROOT, 'mcp-servers', 'gis-agent-cli.mjs');
  const cliHint = `[Workbench CLI fallback] If native workbench tool calls are unavailable to you, run this command through your shell tool: "${nodeCli}" "${agentCliPath}" call <toolName> '<JSON args>'  (or "list" to see all tool names, "ui activity=toolbox" for UI navigation).`;
  const uiSummary = `[Current UI State] ${JSON.stringify(workbenchUiState)}`;
  // Expose installed Skill library to external agents too: they can read each SKILL.md directly and follow its workflow.
  let installedSkillsHint = '';
  try {
    if (kernel.ready && kernel.initialized) {
      const skRes = await kernel.request('list_skills', {}, 8000).catch(() => ({ result: { skills: [] } }));
      const enabledSkills = (skRes?.result?.skills || []).filter((s) => s && s.enabled !== false);
      if (enabledSkills.length) {
        installedSkillsHint = `\n[已安装可用 Skills（来自插件商城，共 ${enabledSkills.length} 个）] 当任务匹配某个 Skill 时，先用文件读取工具打开对应目录下的 SKILL.md 并严格按其中流程执行；需要脚本/资源时路径在对应目录内：\n` +
          enabledSkills.slice(0, 80).map((s) => `- ${s.name}: ${String(s.description || '').replace(/\s+/g, ' ').slice(0, 140)} | ${s.path || ''}`).join('\n') +
          (enabledSkills.length > 80 ? `\n- ...另有 ${enabledSkills.length - 80} 个（可用 CLI 查看）` : '');
      }
    }
  } catch {}
  const sysPrompt = `You are ${def.name} running inside GIS Studio (workspace: ${cwd}).\n${layerSummary}\n${uiSummary}\n${WORKBENCH_GUIDE}\n${cliHint}${installedSkillsHint}`;

  // 1. Prefer saved API key OR DeepSeek Harness native OAuth token OR ZCode native active provider credentials
  const dsNative = id === 'deepseek-harness' && !saved.apiKey ? readDeepSeekHarnessNativeState() : null;
  const zcodeProv = id === 'zcode' && !saved.apiKey ? readZCodeNativeState().activeProvider : null;
  const effectiveApiKey = saved.apiKey || dsNative?.token || zcodeProv?.apiKey || '';
  if (effectiveApiKey) {
    // 官方账号令牌只能走官方端点 + x-dsh-auth-token 请求头，写成 Bearer 会被官方接口判为未授权
    const useDeepSeekAccount = Boolean(dsNative?.token);
    const base = String(
      useDeepSeekAccount
        ? 'https://api.deepseek.com'
        : saved.baseUrl || zcodeProv?.baseURL || def.defaultBaseUrl
    ).replace(/\/+$/, '');
    const nativePool = useDeepSeekAccount ? dsNative.models || [] : [];
    const requestedModel = modelOverride || saved.modelId || '';
    const model =
      (useDeepSeekAccount && requestedModel && !nativePool.includes(requestedModel) ? '' : requestedModel) ||
      (useDeepSeekAccount ? dsNative.defaultModel : '') ||
      zcodeProv?.models?.[0] ||
      def.defaultModel;
    const isAnthropic =
      (id === 'claude' && base.includes('anthropic')) ||
      (!saved.apiKey && zcodeProv?.kind === 'anthropic') ||
      /\/anthropic$/i.test(base);
    const url = isAnthropic
      ? base.endsWith('/v1')
        ? `${base}/messages`
        : `${base}/v1/messages`
      : `${base}/chat/completions`;
    const headers = useDeepSeekAccount
      ? {
          'Content-Type': 'application/json',
          'x-dsh-auth-token': effectiveApiKey,
          'User-Agent': 'deepseek-harness/1.0.0 (+https://github.com/deepseek-ai/deepseek-harness)',
        }
      : isAnthropic
      ? { 'Content-Type': 'application/json', 'x-api-key': effectiveApiKey, 'anthropic-version': '2023-06-01' }
      : { 'Content-Type': 'application/json', Authorization: `Bearer ${effectiveApiKey}` };
    const cleanHist = history
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));
    const oaTools = HOST_TOOLS.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description || t.name, parameters: t.parameters || { type: 'object', properties: {} } },
    }));
    const anthTools = HOST_TOOLS.map((t) => ({ name: t.name, description: t.description || t.name, input_schema: t.parameters || { type: 'object', properties: {} } }));
    const usedTools = [];
    let text = '';
    const callModel = async (payloadObj) => {
      const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payloadObj), signal: AbortSignal.timeout(90000) });
      const data = await resp.json().catch(() => ({}));
      return { resp, data };
    };
    if (isAnthropic) {
      const messages = [...cleanHist, { role: 'user', content: prompt }];
      for (let iter = 0; iter < 6; iter++) {
        let payloadObj = { model, max_tokens: 4096, system: sysPrompt, messages, tools: anthTools };
        let { resp, data } = await callModel(payloadObj);
        if (!resp.ok && iter === 0 && usedTools.length === 0 && /tool|function|unsupported|invalid/i.test(JSON.stringify(data))) {
          delete payloadObj.tools;
          ({ resp, data } = await callModel(payloadObj));
        }
        if (!resp.ok) throw new Error(data?.error?.message || data?.message || `HTTP ${resp.status}`);
        const blocks = Array.isArray(data.content) ? data.content : [];
        for (const b of blocks) {
          if (b && b.type === 'thinking' && b.thinking) tracker.thinking(`${String(b.thinking).trim()}\n\n`);
        }
        const streamedText = blocks.filter((c) => c && c.type === 'text' && c.text).map((c) => c.text).join('\n');
        if (streamedText) tracker.text(streamedText);
        const toolUses = blocks.filter((b) => b.type === 'tool_use');
        if (toolUses.length) {
          messages.push({ role: 'assistant', content: blocks });
          const results = [];
          for (const tu of toolUses) {
            const callId = String(tu.id || `tu_${iter}_${usedTools.length}`);
            tracker.toolStart(callId, tu.name || 'tool', tu.input || {});
            let r;
            let failed = false;
            try {
              r = await executeHostTool(tu.name, tu.input || {});
              if (r && typeof r === 'object' && r.error && Object.keys(r).length === 1) failed = true;
            } catch (e) {
              r = { error: String(e?.message || e) };
              failed = true;
            }
            tracker.toolEnd(callId, JSON.stringify(r), failed);
            usedTools.push(tu.name);
            results.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(r).slice(0, 20000) });
          }
          messages.push({ role: 'user', content: results });
          continue;
        }
        text = streamedText || blocks.map((c) => c.thinking || '').filter(Boolean).join('\n');
        break;
      }
    } else {
      const messages = [{ role: 'system', content: sysPrompt }, ...cleanHist, { role: 'user', content: prompt }];
      for (let iter = 0; iter < 6; iter++) {
        const payloadObj = { model, messages, tools: oaTools };
        let { resp, data } = await callModel(payloadObj);
        if (!resp.ok && iter === 0 && usedTools.length === 0 && /tool|function|unsupported|invalid/i.test(JSON.stringify(data))) {
          delete payloadObj.tools;
          ({ resp, data } = await callModel(payloadObj));
        }
        if (!resp.ok) {
          if (resp.status === 401 && useDeepSeekAccount) throw new Error('DeepSeek 登录已失效，请重新登录 DeepSeek 官方账号。');
          throw new Error(data?.error?.message || data?.message || `HTTP ${resp.status}`);
        }
        const msg = data.choices?.[0]?.message || {};
        if (msg.reasoning_content) tracker.thinking(`${String(msg.reasoning_content).trim()}\n\n`);
        if (msg.content && Array.isArray(msg.tool_calls) && msg.tool_calls.length) tracker.text(String(msg.content));
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
          messages.push(msg);
          for (const tc of msg.tool_calls) {
            let targs = {};
            try { targs = JSON.parse(tc.function?.arguments || '{}'); } catch {}
            const callId = String(tc.id || `tc_${iter}_${usedTools.length}`);
            tracker.toolStart(callId, tc.function?.name || 'tool', targs);
            let r;
            let failed = false;
            try {
              r = await executeHostTool(tc.function?.name, targs);
              if (r && typeof r === 'object' && r.error && Object.keys(r).length === 1) failed = true;
            } catch (e) {
              r = { error: String(e?.message || e) };
              failed = true;
            }
            tracker.toolEnd(callId, JSON.stringify(r), failed);
            usedTools.push(tc.function?.name);
            messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 20000) });
          }
          continue;
        }
        text = msg.content || msg.reasoning_content || '';
        if (msg.content) tracker.text(String(msg.content));
        break;
      }
    }
    const savedSid = await persistPluginSessionTurn(id, sessionId, prompt, text, { thinking: tracker.state.thinking, tools: tracker.state.tools });
    const mode = useDeepSeekAccount ? 'deepseek_account' : saved.apiKey ? 'api' : 'zcode_native';
    return { ok: true, mode, model, text: text || '(empty)', mcpAttached: false, sessionId: savedSid, toolsUsed: usedTools };
  }

  // 2. Otherwise invoke the detected local CLI in the active GIS Studio workspace with GIS Studio MCP attached!
  if (cli) {
    let streamKind = 'plain';
    const mcpCfgPath = await ensureExternalMcpConfigFile();
    const recentCtx = history.length
      ? `\n[Recent Conversation]\n${history.slice(-4).map((m) => `${m.role}: ${String(m.content).slice(0, 300)}`).join('\n')}\n`
      : '';
    const enrichedPrompt = `[GIS Studio Live Context]\n${layerSummary}\n[Current UI State] ${JSON.stringify(workbenchUiState)}\n${WORKBENCH_GUIDE}\n${cliHint}${recentCtx}\n[User Request]\n${prompt}`;
    return await new Promise((resolveRun, rejectRun) => {
      let args = [];
      let exe = cli;
      let mcpAttached = false;
      let stdinPayload = null;
      const chosenModel = modelOverride || saved.modelId || def.defaultModel;
      const pMode = String(permissionMode || saved.permissionMode || '');
      let useShell = false;
      if (id === 'claude') {
        exe = cli;
        args = [];
        if (pMode === 'bypassPermissions' || pMode === 'full') args.push('--dangerously-skip-permissions');
        else if (pMode === 'plan' || pMode === 'ask') args.push('--permission-mode', 'plan');
        else if (pMode === 'default') args.push('--permission-mode', 'default');
        else args.push('--permission-mode', 'acceptEdits');
        if (chosenModel && chosenModel !== 'deepseek-chat') args.push('--model', chosenModel);
        args.push('--mcp-config', mcpCfgPath, '--output-format', 'stream-json', '--verbose', '-p', enrichedPrompt);
        streamKind = 'claudeLike';
        mcpAttached = true;
      } else if (id === 'codex') {
        args = ['exec', '--skip-git-repo-check', '--json'];
        streamKind = 'codex';
        if (pMode === 'full-access' || pMode === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
        else if (pMode === 'read-only' || pMode === 'ask') args.push('--sandbox', 'read-only');
        else args.push('--sandbox', 'workspace-write');
        if (chosenModel) args.push('-m', chosenModel);
        const eff = reasoningEffort || saved.reasoningEffort;
        if (eff) args.push('-c', `model_reasoning_effort="${eff}"`);
        // 通过 stdin 传 prompt（`-`）：避免 Windows 命令行长度上限，也不会触发 "Reading additional input from stdin" 提示
        args.push('-');
        stdinPayload = enrichedPrompt;
      } else if (id === 'kimi') {
        // Kimi CLI 的 -p 非交互模式与 --auto / --yolo / --plan 互斥（会直接报 Cannot combine --prompt with ...），prompt 模式下工具自动执行
        args = [];
        if (chosenModel) args.push('-m', chosenModel);
        args.push('-p', enrichedPrompt, '--output-format', 'stream-json');
        streamKind = 'claudeLike';
      } else if (id === 'qoder') {
        exe = cli;
        args = ['-p', '--mcp-config', mcpCfgPath, '-o', 'stream-json'];
        streamKind = 'claudeLike';
        if (['default', 'accept_edits', 'bypass_permissions', 'dont_ask', 'auto'].includes(pMode)) {
          args.push('--permission-mode', pMode);
        } else {
          args.push('--permission-mode', 'auto');
        }
        if (chosenModel) args.push('-m', chosenModel);
        args.push(enrichedPrompt);
        mcpAttached = true;
      } else if (id === 'trae') {
        // TRAE CLI 国内版（traecli / traex）非交互流式执行，不拉起 IDE；prompt 走 stdin 避免 Windows 命令行长度限制
        exe = cli;
        useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli);
        args = ['exec', '--skip-git-repo-check', '--json', '-C', cwd];
        if (chosenModel) args.push('-m', chosenModel);
        if (['bypass_permissions', 'full-access', 'full', 'yolo'].includes(pMode)) {
          args.push('--dangerously-bypass-approvals-and-sandbox');
        } else if (['read-only', 'readonly', 'chat_readonly', 'ask_only'].includes(pMode)) {
          args.push('-s', 'read-only');
        } else if (pMode === 'default') {
          args.push('--permission-mode', 'default');
        } else {
          args.push('--permission-mode', 'auto');
        }
        args.push('-');
        stdinPayload = enrichedPrompt;
        streamKind = 'trae';
      } else if (id === 'doubao') {
        // 豆包官方 CLI（doubao）非交互 stream-json 流式执行，prompt 走 stdin（-p -）避免命令行长度限制
        exe = cli;
        useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli);
        args = ['-C', cwd, '--output-format', 'stream-json'];
        const dPerm = ['ask_risky', 'ask_always', 'always_allow'].includes(pMode) ? pMode : 'ask_risky';
        args.push('--permission-mode', dPerm);
        if (chosenModel) args.push('--model', chosenModel);
        const dEff = String(reasoningEffort || saved.reasoningEffort || '').toLowerCase();
        if (['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(dEff)) args.push('--effort', dEff);
        args.push('-p', '-');
        stdinPayload = enrichedPrompt;
        streamKind = 'doubao';
      } else if (id === 'antigravity' && isAgyCliPath(cli)) {
        // Antigravity CLI（agy）无头模式：复用用户自己的 Google 账号 + Antigravity 模型配额，并挂载 gis-studio 工作台 MCP
        exe = cli;
        useShell = cli.toLowerCase().endsWith('.cmd');
        args = [];
        if (chosenModel && chosenModel !== 'auto') args.push('--model', chosenModel);
        const eff = reasoningEffort || saved.reasoningEffort;
        if (['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(eff || '').toLowerCase())) {
          args.push('--effort', String(eff).toLowerCase());
        }
        if (['always_proceed', 'full-access', 'yolo', 'full'].includes(pMode)) args.push('--dangerously-skip-permissions');
        else if (['planning_only', 'plan'].includes(pMode)) args.push('--mode', 'plan');
        else args.push('--mode', 'auto');
        args.push('-p', enrichedPrompt, '--output-format', 'stream-json');
        streamKind = 'agy';
        mcpAttached = ensureAgyGisMcp(cli);
      } else if (id === 'antigravity' && /gemini/i.test(basename(cli))) {
        const geminiJs = join(dirname(cli), 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
        if (existsSync(geminiJs)) {
          exe = bundledNodePath() || process.execPath;
          args = [geminiJs];
        } else {
          exe = cli;
          useShell = cli.toLowerCase().endsWith('.cmd');
          args = [];
        }
        if (chosenModel && chosenModel !== 'auto') args.push('-m', chosenModel);
        if (pMode === 'always_proceed') args.push('-y');
        else if (pMode === 'planning_only') args.push('-s');
        args.push('--skip-trust', '-p', enrichedPrompt);
      } else {
        exe = cli;
        useShell = cli.toLowerCase().endsWith('.cmd');
        args = [enrichedPrompt];
      }
      const childEnv = { ...process.env };
      if (saved.proxy) {
        childEnv.HTTP_PROXY = saved.proxy;
        childEnv.HTTPS_PROXY = saved.proxy;
      }
      const child = spawn(exe, args, { cwd, env: childEnv, windowsHide: true, shell: useShell, stdio: ['pipe', 'pipe', 'pipe'] });
      // 立即关闭 stdin（或写入需要 stdin 的 prompt），避免 CLI 在非 TTY 管道下阻塞等待 EOF
      try { child.stdin.end(stdinPayload != null ? stdinPayload : undefined); } catch {}
      let out = '';
      let err = '';
      let agyThinkingWatch = null;
      const parser = streamKind !== 'plain'
        ? createCliEventParser(streamKind, tracker, {
            onAgyConversation: (cid) => {
              if (!agyThinkingWatch) agyThinkingWatch = startAgyThinkingWatch(cid, tracker);
            },
          })
        : null;
      const cliTimeoutMs = (id === 'antigravity' && isAgyCliPath(cli)) || id === 'trae' || id === 'doubao' ? 600000 : 120000;
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        if (agyThinkingWatch) agyThinkingWatch.stop();
        rejectRun(new Error(`${def.name} CLI 执行超时（${Math.round(cliTimeoutMs / 1000)}s）`));
      }, cliTimeoutMs);
      child.stdout.on('data', (d) => {
        const chunk = d.toString('utf8');
        out += chunk;
        if (parser) parser.feed(chunk);
      });
      child.stderr.on('data', (d) => { err += d.toString('utf8'); });
      child.on('error', (e) => { clearTimeout(timer); if (agyThinkingWatch) agyThinkingWatch.stop(); rejectRun(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (parser) parser.flush();
        if (agyThinkingWatch) agyThinkingWatch.stop();
        const cleanOut = stripAnsiCodes(out).trim();
        const cleanErr = stripAnsiCodes(err).trim();
        let finalTxt = cleanOut || cleanErr;
        let agyFailure = '';
        if (streamKind === 'agy') {
          // agy --output-format stream-json：最后一条 result 事件携带 { status, response, error, conversation_id }
          const j = parser?.resultObj || null;
          const streamed = tracker.state.text.trim();
          if (j?.status === 'SUCCESS' && typeof j.response === 'string' && j.response.trim()) finalTxt = streamed || j.response.trim();
          else if (j?.error) agyFailure = String(j.error);
          else if (streamed) finalTxt = streamed;
          else if (j?.status && j.status !== 'SUCCESS') agyFailure = `Antigravity 执行未成功（${j.status}）`;
        } else if (parser) {
          finalTxt = (parser.finalText || '').trim() || tracker.state.text.trim() || cleanErr;
          if (!finalTxt && code !== 0) finalTxt = cleanOut || cleanErr;
        }
        if (agyFailure) {
          rejectRun(new Error(agyFailure.slice(0, 1200)));
        } else if (parser?.failure && (code !== 0 || !finalTxt)) {
          rejectRun(new Error(String(parser.failure).slice(0, 1200)));
        } else if (code !== 0 && !finalTxt) {
          rejectRun(new Error((cleanErr || `${def.name} CLI 退出码 ${code}`).slice(0, 1200)));
        } else {
          void persistPluginSessionTurn(id, sessionId, prompt, finalTxt, { thinking: tracker.state.thinking, tools: tracker.state.tools }).then((savedSid) => {
            resolveRun({ ok: true, mode: 'cli', cliPath: cli, text: finalTxt, mcpAttached, sessionId: savedSid });
          });
        }
      });
    });
  }

  throw new Error(
    `${def.name} 是桌面客户端型智能体（未提供无头命令行接口）。请在右上角「⚙ 账号与原生设置」中绑定你的 ${def.vendor} 官方 API Key 即可直接在工作台内执行任务，或点击「在原生客户端打开工作区」。`
  );
}

function detectLocalToolPath(kind) {
  if (kind === 'gis-studio-mcp') return join(STUDIO_ROOT, 'mcp-servers', 'gis-studio-mcp.mjs');
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  if (kind === 'arcgis-pro-mcp') {
    if (process.env.ARCGIS_PRO_PYTHON && existsSync(process.env.ARCGIS_PRO_PYTHON)) return process.env.ARCGIS_PRO_PYTHON;
    const apps = scanWindowsInstalledApps();
    for (const app of apps) {
      if (/arcgis pro/i.test(String(app?.DisplayName || '')) && app?.InstallLocation) {
        const cand = join(String(app.InstallLocation).trim(), 'bin', 'Python', 'envs', 'arcgispro-py3', 'python.exe');
        if (existsSync(cand)) return cand;
      }
    }
    for (const p of [
      join(progFiles, 'ArcGIS', 'Pro', 'bin', 'Python', 'envs', 'arcgispro-py3', 'python.exe'),
      'D:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\envs\\arcgispro-py3\\python.exe',
    ]) {
      if (existsSync(p)) return p;
    }
    return null;
  }
  if (kind === 'blender-mcp') {
    if(process.env.BLENDER_EXE&&existsSync(process.env.BLENDER_EXE))return process.env.BLENDER_EXE;
    if (process.env.BLENDER_PATH && existsSync(process.env.BLENDER_PATH)) return process.env.BLENDER_PATH;
    const regHit = resolveExeFromRegistry(/^blender/i, ['blender.exe']);
    if (regHit) return regHit;
    for (const b of [join(progFiles, 'Blender Foundation'), 'D:\\Program Files\\Blender Foundation', '/Applications/Blender.app/Contents/MacOS']) {
      if (!existsSync(b)) continue;
      if (existsSync(join(b, 'blender.exe'))) return join(b, 'blender.exe');
      if (existsSync(join(b, 'Blender'))) return join(b, 'Blender');
      try {
        for (const d of readdirSync(b).sort().reverse()) {
          const p = join(b, d, 'blender.exe');
          if (existsSync(p)) return p;
        }
      } catch {}
    }
    return null;
  }
  return 'python';
}

const SKILLS_LIBRARY_DIR = join(STUDIO_ROOT, 'skills', 'skills');
const MCP_LIBRARY_DIR = join(STUDIO_ROOT, 'skills', 'mcp');

// Curated metadata for the local GitHub skill packs downloaded into skills/skills.
// The actual skills are parsed from each SKILL.md, so the catalog always reflects disk content.
const SKILL_PACK_META = [
  { id: 'teardown', titleZh: 'Teardown · 机构拆解 3D 模拟', titleEn: 'Teardown — Exploded 3D Mechanisms', tags: ['3D 拆解', 'Three.js', '机构原理'], color: '#F97316', repo: 'https://github.com/elvarofficial/teardown', descZh: '把真实机器或机构（发动机、起落架、泵、齿轮箱、遥感传感器）做成可交互、可逐层拆解的 3D 模拟器，适合讲解复杂装置结构与工作原理。', descEn: 'Turns a real machine or mechanism into an interactive, explorable exploded 3D simulator.' },
  { id: 'machine-skill', titleZh: 'Machine Skill · 机器物理仿真', titleEn: 'Machine Skill — Physics Machine Simulation', tags: ['3D 机器', '物理仿真', '交互'], color: '#06B6D4', repo: 'https://github.com/AirsupHQ/machine-skill', descZh: '一句话生成照片级、物理驱动的交互式 3D 机器模拟，适合把传感器、卫星平台、雷达伺服等讲成可运转的三维细节图。', descEn: 'One line to a photoreal, physics-based interactive 3D machine simulation.' },
  { id: 'factory-skill', titleZh: 'Factory Skill · 工厂产线 3D 动画', titleEn: 'Factory Skill — 3D Production Line', tags: ['3D 动画', '流程机理', '工业'], color: '#EAB308', repo: 'https://github.com/AirsupHQ/factory-skill', descZh: '把一句产线描述变成完整 3D 工厂动画，用物流、工序和空间布局讲解遥感卫星总装、数据处理流水线等流程型知识。', descEn: 'Turns one line about a factory into a full animated 3D production line.' },
  { id: 'img2threejs', titleZh: 'Img2Three.js · 图片转 3D 模型', titleEn: 'Img2Three.js — Image to Procedural 3D', tags: ['图生 3D', 'Three.js', 'GLB'], color: '#8B5CF6', repo: 'https://github.com/img2threejs/img2threejs', descZh: '从单张图片重建可编辑的程序化 Three.js 模型，并可用 Blender 清理、贴图导出 GLB，适合把教科书插图/遥感示意图转成可旋转的三维模型。', descEn: 'Reconstructs an editable procedural Three.js model from a single image, with Blender GLB cleanup.' },
  { id: 'anatomy', titleZh: 'Anatomy · 等距结构剖视图', titleEn: 'Anatomy — Isometric Technical Cutaway', tags: ['等距 SVG', '结构图', '教学'], color: '#EC4899', repo: 'https://github.com/wheresryan22/anatomy', descZh: '把抽象技术思想画成真实装置（试验台、仪表、机柜、载荷）的精细等距 SVG 剖视图，带有可交互标注，适合做三维细节图解。', descEn: 'Builds crafted, interactive isometric SVG cutaways that explain a technical idea as a real object.' },
  { id: 'anima', titleZh: 'Anima · 生物与分子可视化', titleEn: 'Anima — Biology & Molecular Visualization', tags: ['生物', '分子', '可视化'], color: '#10B981', repo: 'https://github.com/garinmckayl/anima', descZh: '生成解剖、神经、药理、细胞与分子生物学的准确可视化，适合植被生理、叶绿素分子、生态与城市气候生物机理的三维讲解。', descEn: 'Crafted visualizations of anatomy, neurobiology, cells and molecular biology.' },
  { id: 'seecode', titleZh: 'SeeCode · 动态图解与流程图', titleEn: 'SeeCode — Animated Explorable Diagrams', tags: ['算法图解', '流程图', '45 种图型'], color: '#3B82F6', repo: 'https://github.com/Aryanutkarsh/SeeCode', descZh: '生成 45 种可探索的动态图解（架构、流程图、时序、状态机、ER、时间线、甘特图等），适合讲解数学推导步骤、算法流程与遥感处理链路。', descEn: 'Animated, explorable diagrams across 45 diagram types for algorithms and workflows.' },
  { id: 'dream-loop', titleZh: 'Dream Loop · 截图对照迭代生成', titleEn: 'Dream Loop — Screenshot-in-the-Loop Builder', tags: ['迭代生成', '视觉对照', '应用'], color: '#6366F1', repo: 'https://github.com/achimala/dream-loop', descZh: '通过“描述 → 生成 → 实时截图 → 对照修正”的闭环把想法做成可视化应用，适合反复打磨教学 3D 场景与交互细节。', descEn: 'Builds apps/visualizations from a description with a live screenshot-in-the-loop.' },
  { id: 'openscad-skill', titleZh: 'OpenSCAD Skill · 参数化 CAD', titleEn: 'OpenSCAD Skill — Parametric CAD', tags: ['CAD', 'OpenSCAD', 'BOSL2'], color: '#F43F5E', repo: 'https://github.com/ModelRift/openscad-skill', descZh: '编写、渲染、检查与迭代 OpenSCAD 参数化模型（BOSL2），适合讲解遥感器光学镜筒、传感器支架等可调尺寸的工程结构。', descEn: 'Designs, renders, inspects and exports parametric OpenSCAD models.' },
  { id: 'cesium-skills', titleZh: 'Cesium Skills · 三维地球与地形', titleEn: 'Cesium Skills — 3D Globe & Terrain', tags: ['CesiumJS', '三维地球', '3D Tiles'], color: '#0EA5E9', repo: 'https://github.com/OpenCesium/Cesium-Skills', descZh: '面向原生 CesiumJS 1.142 的 Agent Skill，生成 Viewer、影像、地形、3D Tiles 与相机飞行示例，适合讲解地理坐标、投影与全球尺度机理。', descEn: 'Agent skill for native CesiumJS examples: viewer, imagery, terrain, 3D Tiles and camera flights.' },
  { id: 'blender-threejs-product-skills', titleZh: 'Blender → Three.js 资产管线', titleEn: 'Blender → Three.js Product Pipeline', tags: ['Blender', '减面', '烘焙'], color: '#FB923C', repo: 'https://github.com/doofly/blender-threejs-product-skills', descZh: '4 个配套技能：Blender 产品资产减面、重建 UV、烘焙基础色与光照、以及匹配的 Three.js 布光，适合把精细模型做成网页可流畅旋转的教学场景。', descEn: 'Four skills covering low-poly optimization, UV/basecolor baking, light baking and Three.js lighting.' },
  { id: 'scan-to-freecad', titleZh: 'Scan to FreeCAD · 点云逆向参数化', titleEn: 'Scan to FreeCAD — Scan Reverse Engineering', tags: ['点云', 'FreeCAD', '逆向建模'], color: '#22C55E', repo: 'https://github.com/mujido/scan-to-freecad', descZh: '把三维扫描点云/网格（PLY/STL/ASC/PCD）逆向重建为参数化 FreeCAD 模型，适合讲解点云、表面重建与参数化建模之间的转换。', descEn: 'Reverse-engineers a 3D scan (point cloud/mesh) into a parametric FreeCAD model.' },
  { id: 'threejs-claude-skill-package', titleZh: 'Three.js Skill Package · 24 项核心技能', titleEn: 'Three.js Skill Package — 24 Core Skills', tags: ['Three.js', '24 技能', '场景搭建'], color: '#14B8A6', repo: 'https://github.com/FreekHeijting/Three.js-Claude-Skill-Package', descZh: 'Three.js 核心与智能体技能合集：数学、射线拾取、材质、着色器、场景搭建与模型优化等 24 项，是学习台 3D 渲染的底层能力库。', descEn: '24 Three.js skills for math, raycasting, shaders, scene building and model optimization.' },
  { id: 'threejs-game-skills', titleZh: 'Three.js Game Skills · 视觉与特效', titleEn: 'Three.js Game Skills — Graphics & VFX', tags: ['Three.js', '特效', 'UI'], color: '#A855F7', repo: 'https://github.com/majidmanzarpour/threejs-game-skills', descZh: '10 个 Three.js 视觉强化技能：3D 资产生成、AAA 画面、实时特效、UI、调试与发布，适合把教学场景从能看懂升级到有质感。', descEn: 'Ten Three.js skills for 3D generation, AAA graphics, VFX, UI, debugging and release.' },
  { id: 'cloudai-threejs-skills', titleZh: 'CloudAI Three.js Skills · 18 项通用技能', titleEn: 'CloudAI Three.js Skills — 18 General Skills', tags: ['Three.js', '动画', '导出'], color: '#22D3EE', repo: 'https://github.com/CloudAI-X/threejs-skills', descZh: '18 个 Three.js 通用技能，覆盖动画、资产管线、音频、导出器、后处理等，适合扩展学习台交互与视觉表现。', descEn: 'Eighteen Three.js skills covering animation, asset pipeline, audio, exporters and more.' },
  { id: 'el4cteo-blender-skills', titleZh: 'EL4CTEO Blender Skills · 28 项专项技能', titleEn: 'EL4CTEO Blender Skills — 28 Specialized Skills', tags: ['Blender', '建模', '镜头'], color: '#F59E0B', repo: 'https://github.com/EL4CTEO/blender-skills', descZh: '28 个 Blender 专项技能：建模、动画、材质、镜头构图、资产 QA 等，可用于把学习场景送入 Blender 做精渲染与三维细节图。', descEn: 'Twenty-eight Blender skills for modeling, animation, materials, camera framing and asset QA.' },
  { id: 'arjun-blender-skills', titleZh: 'Arjun Blender Skills · 95 项创作合集', titleEn: 'Arjun Blender Skills — 95 Creative Skills', tags: ['Blender', '合集', '风格'], color: '#EF4444', repo: 'https://github.com/arjun988/blender-skills', descZh: '95 个 Blender 创作技能的大型合集，涵盖动画、风格化场景、视觉表现等，可按需挑选安装到工作台智能体。', descEn: 'A large collection of 95 Blender creative skills.' },
  { id: 'scenario-skills', titleZh: 'Scenario Skills · 207 项通用工作流', titleEn: 'Scenario Skills — 207 Workflow Skills', tags: ['Agent 工作流', '技能创作', '协作'], color: '#64748B', repo: 'https://github.com/scenario-labs/skills', descZh: '207 个通用 Agent 工作流技能（技能创作、PR 协作、项目规范等），其中 206 个可直接安装，适合扩展智能体的工程协作能力。', descEn: '207 general agent workflow skills (206 directly installable) for skill authoring and collaboration.' },
  { id: 'pascal-editor', titleZh: 'Pascal Editor · 建筑与空间设计', titleEn: 'Pascal Editor — Building & Spatial Design', tags: ['建筑', '平面图', '3D 场景'], color: '#84CC16', repo: 'https://github.com/pascalorg/editor', descZh: '面向建筑、平面图与 3D 建筑场景设计的技能（Architect / Pascal 3D 等），适合讲解城市形态、建筑几何与街谷空间。', descEn: 'Skills for generating buildings, floor plans and editable 3D architectural scenes.' },
];

function parseSkillFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(String(text || '').replace(/^\uFEFF/, ''));
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  let name = '';
  let description = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const rawVal = kv[2].trim();
    const folded = /^[>|][+-]?$/.test(rawVal);
    if (key === 'description' || (key === 'name' && !name)) {
      let val = folded ? '' : rawVal;
      if (folded) {
        const buf = [];
        for (let j = i + 1; j < lines.length; j++) {
          if (/^[A-Za-z0-9_-]+:/.test(lines[j])) break;
          if (/^\s+/.test(lines[j])) buf.push(lines[j].trim());
          else if (!lines[j].trim()) buf.push('');
          else break;
        }
        val = buf.join(' ');
        i += buf.length;
      }
      val = String(val).trim().replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();
      if (key === 'name') name = val;
      if (key === 'description' && !description) description = val;
    }
  }
  return { name, description };
}

function inspectSkillDirForInstall(dir) {
  let count = 0;
  let bytes = 0;
  let bad = '';
  const walk = (p) => {
    if (bad) return;
    let entries;
    try { entries = readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name === '.git') continue;
      if (bad) return;
      const full = join(p, ent.name);
      let st;
      try { st = lstatSync(full); } catch { continue; }
      count += 1;
      if (st.isSymbolicLink()) { bad = '包含符号链接（内核拒绝安装）'; return; }
      if (!st.isFile() && !st.isDirectory()) { bad = '包含链接或特殊文件'; return; }
      if (st.isFile()) {
        bytes += st.size;
        if (count > 2000 || bytes > 32 * 1024 * 1024) { bad = '超过内核 2000 项 / 32 MiB 安装限制'; return; }
      } else {
        walk(full);
      }
      if (count > 2000) { bad = '超过内核 2000 项安装限制'; return; }
    }
  };
  walk(dir);
  return { valid: !bad, reason: bad, sizeMB: Math.round((bytes / (1024 * 1024)) * 10) / 10 };
}

let skillLibraryCache = { at: 0, data: null };
function invalidateSkillLibraryCache() { skillLibraryCache = { at: 0, data: null }; }

function scanSkillLibraryOnDisk() {
  const packs = [];
  const extras = existsSync(SKILLS_LIBRARY_DIR) ? readdirSync(SKILLS_LIBRARY_DIR,{withFileTypes:true})
    .filter(e=>e.isDirectory() && !e.name.startsWith('.') && !SKILL_PACK_META.some(m=>m.id===e.name))
    .map(({name})=>({id:name,titleZh:name,titleEn:name,descZh:'本地技能包',descEn:'Local skills',tags:[],repo:'',color:'#0EA5E9'})) : [];
  for (const meta of [...SKILL_PACK_META,...extras]) {
    const root = join(SKILLS_LIBRARY_DIR, meta.id);
    if (!existsSync(root)) continue;
    const skillFiles = [];
    const findSkillFiles = (dir, depth) => {
      if (depth > 6) return;
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      if (entries.some((e) => e.isFile() && e.name === 'SKILL.md')) skillFiles.push(join(dir, 'SKILL.md'));
      for (const ent of entries) {
        if (!ent.isDirectory() || ent.name === '.git' || ent.name === 'node_modules') continue;
        findSkillFiles(join(dir, ent.name), depth + 1);
      }
    };
    findSkillFiles(root, 0);
    const skills = [];
    const seenNames = new Set();
    let invalidCount = 0;
    for (const file of skillFiles.sort()) {
      const dir = dirname(file);
      let text = '';
      try { text = readFileSync(file, 'utf8'); } catch { invalidCount += 1; continue; }
      const fm = parseSkillFrontmatter(text);
      const name = String(fm?.name || '').trim();
      const description = String(fm?.description || '').replace(/\s+/g, ' ').trim();
      if (!fm || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name) || name.length > 64 || !description) {
        invalidCount += 1;
        continue;
      }
      if (seenNames.has(name)) { invalidCount += 1; continue; }
      const inspect = inspectSkillDirForInstall(dir);
      if (!inspect.valid) { invalidCount += 1; continue; }
      seenNames.add(name);
      const rel = dir === root ? '.' : dir.slice(root.length + 1).replace(/\\/g, '/');
      skills.push({ name, description, relPath: rel, sourcePath: dir, sizeMB: inspect.sizeMB, valid: true });
    }
    // Put single root skill first; collections sorted by name for stable UI.
    packs.push({
      id: meta.id, titleZh: meta.titleZh, titleEn: meta.titleEn, descZh: meta.descZh, descEn: meta.descEn,
      tags: meta.tags || [], color: meta.color || '#06B6D4', repoUrl: meta.repo || '',
      totalSkills: skills.length, invalidCount, skills,
    });
  }
  return packs;
}

async function getSkillLibraryCatalog(force = false) {
  const now = Date.now();
  let base;
  if (!force && skillLibraryCache.data && now - skillLibraryCache.at < 15000) {
    base = skillLibraryCache.data;
  } else {
    base = scanSkillLibraryOnDisk();
    skillLibraryCache = { at: now, data: base };
  }
  let installedMap = new Map();
  if (kernel.ready && kernel.initialized) {
    try {
      const res = await kernel.request('list_skills', {}, 8000);
      for (const sk of (res?.result?.skills || [])) installedMap.set(String(sk.name || '').toLowerCase(), sk);
    } catch {}
  }
  return base.map((pack) => {
    const skills = pack.skills.map((sk) => {
      const inst = installedMap.get(sk.name.toLowerCase());
      return { name: sk.name, description: sk.description, relPath: sk.relPath, sizeMB: sk.sizeMB, installed: Boolean(inst), enabled: Boolean(inst?.enabled) };
    });
    return {
      id: pack.id, titleZh: pack.titleZh, titleEn: pack.titleEn, descZh: pack.descZh, descEn: pack.descEn,
      tags: pack.tags, color: pack.color, repoUrl: pack.repoUrl, totalSkills: pack.totalSkills, invalidCount: pack.invalidCount,
      installedCount: skills.filter((s) => s.installed).length,
      skills,
    };
  });
}

async function installSkillLibraryPack(packId, requestedNames) {
  const packs = scanSkillLibraryOnDisk();
  const pack = packs.find((p) => p.id === packId);
  if (!pack) throw new Error(`未找到技能包: ${packId}`);
  const existingRes = await kernel.request('list_skills', {}, 15000).catch(() => ({ result: { skills: [] } }));
  const existing = new Map((existingRes?.result?.skills || []).map((s) => [String(s.name || '').toLowerCase(), s]));
  const wanted = requestedNames && requestedNames.length
    ? pack.skills.filter((s) => requestedNames.includes(s.name))
    : pack.skills;
  if (!wanted.length) throw new Error('没有匹配的可安装技能');
  const installed = [];
  const skipped = [];
  const failed = [];
  for (const sk of wanted) {
    if (existing.has(sk.name.toLowerCase())) { skipped.push(sk.name); continue; }
    try {
      await kernel.request('install_skill', { skill: { source: sk.sourcePath, enabled: true } }, 180000);
      installed.push(sk.name);
      existing.set(sk.name.toLowerCase(), { name: sk.name, enabled: true });
    } catch (err) {
      failed.push({ name: sk.name, error: String(err?.message || err) });
    }
  }
  invalidateSkillLibraryCache();
  return { ok: failed.length === 0, packId, installed, skipped, failed, total: wanted.length };
}

function detectUvxPath() {
  if (process.env.UVX_PATH && existsSync(process.env.UVX_PATH)) return process.env.UVX_PATH;
  const home = homedir();
  const cands = [
    join(home, '.local', 'bin', process.platform === 'win32' ? 'uvx.exe' : 'uvx'),
    join(home, '.cargo', 'bin', process.platform === 'win32' ? 'uvx.exe' : 'uvx'),
    '/usr/local/bin/uvx', '/opt/homebrew/bin/uvx',
  ];
  for (const c of cands) if (existsSync(c)) return c;
  try {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['uvx'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const hit = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (hit && existsSync(hit)) return hit;
  } catch {}
  return null;
}

async function getNativeMcpStatus(){return nativeHub.status()}
let toggleQueue=Promise.resolve();
function toggleNativeMcpServer(id,enabled){
  const work=toggleQueue.then(async()=>{
    const config=nativeHub.config(id,enabled);
    if(enabled)await nativeHub.connect(id);
    const previous=(await readSettings()).mcpServers||[];
    const old=previous.find(s=>s.name===id);
    if(old&&!old.studioNative&&!(old.args||[]).some(a=>String(a).endsWith(id+'.mjs')||a===id)){
      throw new Error('已有同名自定义连接，请先将它更名，原配置已保留。');
    }
    const others=previous.filter(s=>s.name!==id);
    await saveSettings({mcpServers:[...others,config]});
    try{
      if(kernel.ready&&kernel.initialized)await kernel.request('configure_mcp',{server:config},90000);
    }catch(error){
      await saveSettings({mcpServers:previous});
      await kernel.request('configure_mcp',{server:old||nativeHub.config(id,false)},30000).catch(()=>{});
      if(!old?.enabled)nativeHub.stop(id);
      throw error;
    }
    if(!enabled)nativeHub.stop(id);
    return nativeHub.status();
  });
  toggleQueue=work.catch(()=>{});
  return work;
}

const LEARNING_SCENE_SCHEMA_DOC = `输出一个 JSON 对象（不要 Markdown、不要解释文字），结构如下：
{
  "title": "标题",
  "subtitle": "一句话副标题",
  "subject": "remote-sensing | urban-climate | math | physics | other",
  "summary": "2-3 句学习目标说明",
  "tags": ["标签1","标签2"],
  "background": "#0b1220",
  "camera": { "position": [x,y,z], "target": [0,0,0], "fov": 45 },
  "lights": [ { "position": [x,y,z], "intensity": 1.2, "color": "#ffffff" } ],
  "variables": [ { "key": "theta", "label": "参数中文名", "unit": "°", "min": 0, "max": 360, "step": 1, "value": 45 } ],
  "objects": [
    { "id": "sun", "type": "sphere", "position": ["-14*sin(rad(theta))", "14*cos(rad(theta))", 0], "radius": 1.3, "color": "#FDB813", "emissive": "#FDB813", "emissiveIntensity": 1.4 },
    { "id": "ground", "type": "plane", "position": [0,0,0], "rotation": [-90,0,0], "width": 30, "height": 20, "color": "#1f2937" },
    { "id": "ray", "type": "arrow", "from": [0,10,0], "to": [0,0,0], "color": "#FACC15" },
    { "id": "label-sun", "type": "label", "position": [0,14,0], "text": "太阳", "color": "#FDE68A", "fontSize": 0.9 }
  ],
  "steps": [
    { "title": "步骤标题", "explanation": "2-4 句循序渐进的讲解，说清物理/数学意义。", "formula": "I = S * cos(theta)", "focus": ["sun","ray"], "variables": { "theta": 30 }, "takeaway": "一句话要点" }
  ],
  "formulaCards": [ { "title": "核心公式名", "formula": "公式文本", "note": "符号与适用条件说明" } ],
  "quiz": { "question": "一道检验理解的选择题", "options": ["A","B","C","D"], "answer": 0, "explanation": "答案解析" }
}

对象类型(type)与字段（坐标单位任意但保持统一，采用 Y 轴向上右手坐标系）：
- box: width, height, depth, position:[x,y,z], rotation:[rx,ry,rz]（角度制）, color, opacity(0-1), metalness, roughness, wireframe, visibleIf
- sphere: radius, position, color, emissive, emissiveIntensity, opacity, wireframe
- cylinder: radiusTop, radiusBottom, height, radialSegments, position, rotation, color, opacity, wireframe
- cone: radius, height, position, rotation, color, opacity
- torus: radius, tube, position, rotation（默认在 XY 平面）, color, opacity
- plane: width, height, position, rotation（水平地面用 [-90,0,0]）, color, opacity, wireframe
- line: points:[[x,y,z],...], color, opacity
- arrow: from:[x,y,z], to:[x,y,z], color, opacity
- label: position, text, color, fontSize（约 0.6-1.2 合适）
- pointcloud: points:[[x,y,z],...], size, color, opacity

动态绑定规则（非常重要）：
1. 所有数值字段和坐标/向量的每个分量都可以写成字符串数学表达式，使用 variables 中的 key，例如 "4*cos(rad(theta))"、"H/2"、"W/2+2"。
2. 可用运算：+ - * / ^ ()，比较 > < >= <= == !=，逻辑 && || !，三元如 "A > B ? 1 : 0"；函数：sin cos tan asin acos atan atan2 sqrt abs exp log ln min max pow floor ceil round rad(deg转弧度) deg(弧度转角度)；常量 pi, e。
3. 想让某个对象在条件满足时才出现（如叠掩/阴影标记），使用 "visibleIf": "表达式"。
4. 至少 3 个可调变量（variables），每个变量必须有 min < max，step 取合理值，value 为初始值。
5. objects 至少 12 个且不超过 80 个：必须有主结构、至少 3 个带中文标签 label、至少 2 个箭头 arrow 表示光线/力/向量、适当使用半透明平面/盒子表示大气层、剖面或区域；使用颜色区分物理量，整体配色清晰美观，适合深色背景。
6. steps 提供 4-6 步由浅入深的讲解；focus 引用 objects 的 id；可在 variables 给出该步骤推荐的参数值（键名必须存在于 variables）。
7. 公式用纯文本/常见数学符号书写（如 F = S0·cosθ·e^(-AOD/cosθ)），不要放 LaTeX 反斜杠命令。
8. 所有 id 用英文小写字母/数字/连字符且唯一；label 的 text 用用户语言（中文请求用中文）。
9. 只输出严格合法的 JSON；字符串内不要出现未转义换行。`;

function normalizeLearningScene(raw, prompt) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('模型未返回场景对象');
  const allowedTypes = new Set(['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'line', 'arrow', 'label', 'pointcloud']);
  const objects = [];
  const usedIds = new Set();
  for (const [idx, obj] of (Array.isArray(raw.objects) ? raw.objects : []).entries()) {
    if (!obj || typeof obj !== 'object') continue;
    let type = String(obj.type || '').toLowerCase();
    if (!allowedTypes.has(type)) continue;
    let id = String(obj.id || `${type}-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-');
    if (usedIds.has(id)) id = `${id}-${idx + 1}`;
    usedIds.add(id);
    const clean = { ...obj, id, type };
    if (type === 'label') clean.text = String(clean.text || clean.label || '').slice(0, 120);
    objects.push(clean);
    if (objects.length >= 90) break;
  }
  if (objects.length < 3) throw new Error('模型生成的 3D 对象过少，无法构建教学场景');
  const variables = [];
  const varKeys = new Set();
  for (const [idx, v] of (Array.isArray(raw.variables) ? raw.variables : []).entries()) {
    if (!v || typeof v !== 'object') continue;
    const key = String(v.key || `v${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '');
    if (!key || varKeys.has(key)) continue;
    const min = Number(v.min), max = Number(v.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) continue;
    const value = Number(v.value);
    const step = Number.isFinite(Number(v.step)) && Number(v.step) > 0 ? Number(v.step) : (max - min) / 100;
    variables.push({
      key, label: String(v.label || key).slice(0, 60), unit: String(v.unit || '').slice(0, 12),
      min, max, step, value: Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : (min + max) / 2,
    });
    varKeys.add(key);
    if (variables.length >= 8) break;
  }
  const steps = [];
  for (const [idx, s] of (Array.isArray(raw.steps) ? raw.steps : []).entries()) {
    if (!s || typeof s !== 'object') continue;
    const stepVars = {};
    if (s.variables && typeof s.variables === 'object') {
      for (const [k, val] of Object.entries(s.variables)) {
        if (varKeys.has(k) && Number.isFinite(Number(val))) stepVars[k] = Number(val);
      }
    }
    steps.push({
      title: String(s.title || `第 ${idx + 1} 步`).slice(0, 100),
      explanation: String(s.explanation || '').slice(0, 1400),
      formula: s.formula ? String(s.formula).slice(0, 300) : '',
      focus: Array.isArray(s.focus) ? s.focus.map(String).filter((x) => usedIds.has(x)).slice(0, 12) : [],
      variables: stepVars,
      takeaway: s.takeaway ? String(s.takeaway).slice(0, 300) : '',
      camera: s.camera && typeof s.camera === 'object' ? { position: Array.isArray(s.camera.position) ? s.camera.position.slice(0, 3) : undefined, target: Array.isArray(s.camera.target) ? s.camera.target.slice(0, 3) : undefined } : undefined,
    });
    if (steps.length >= 10) break;
  }
  if (!steps.length) steps.push({ title: '整体概览', explanation: String(raw.summary || '拖动旋转查看三维结构，并调节右侧参数观察变化。'), formula: '', focus: [], variables: {}, takeaway: '' });
  const camera = raw.camera && typeof raw.camera === 'object' ? raw.camera : {};
  const lights = Array.isArray(raw.lights) ? raw.lights.filter((l) => l && typeof l === 'object').slice(0, 6) : [];
  const formulaCards = Array.isArray(raw.formulaCards) ? raw.formulaCards.filter((f) => f && typeof f === 'object').slice(0, 8).map((f) => ({
    title: String(f.title || '').slice(0, 80), formula: String(f.formula || '').slice(0, 300), note: String(f.note || '').slice(0, 400),
  })).filter((f) => f.formula) : [];
  const quiz = raw.quiz && typeof raw.quiz === 'object' && Array.isArray(raw.quiz.options) && raw.quiz.options.length >= 2 ? {
    question: String(raw.quiz.question || '').slice(0, 500),
    options: raw.quiz.options.map((o) => String(o).slice(0, 200)).slice(0, 6),
    answer: Number.isInteger(raw.quiz.answer) ? Math.min(raw.quiz.options.length - 1, Math.max(0, raw.quiz.answer)) : 0,
    explanation: String(raw.quiz.explanation || '').slice(0, 600),
  } : null;
  return {
    schemaVersion: 1,
    title: String(raw.title || prompt || '3D 学习场景').slice(0, 120),
    subtitle: String(raw.subtitle || '').slice(0, 160),
    subject: String(raw.subject || 'other').slice(0, 40),
    summary: String(raw.summary || '').slice(0, 1200),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).slice(0, 24)).slice(0, 8) : [],
    background: typeof raw.background === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.background) ? raw.background : '#0b1220',
    camera: {
      position: Array.isArray(camera.position) && camera.position.length === 3 ? camera.position : [12, 9, 16],
      target: Array.isArray(camera.target) && camera.target.length === 3 ? camera.target : [0, 2, 0],
      fov: Number.isFinite(Number(camera.fov)) ? Math.min(90, Math.max(20, Number(camera.fov))) : 45,
    },
    lights,
    variables,
    objects,
    steps,
    formulaCards,
    quiz,
  };
}

function extractJsonObject(text) {
  let s = String(text || '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return JSON.parse(s);
}

async function generateLearningSceneWithModel(body = {}) {
  const prompt = String(body.prompt || '').trim();
  if (!prompt) throw new Error('请输入想学习的主题或原理');
  if (prompt.length > 4000) throw new Error('描述过长，请精简到 4000 字以内');
  const locale = body.locale === 'en' ? 'en' : 'zh';
  const settings = await readSettings();
  const profile = (settings.profiles || []).find((p) => p.profileId === settings.activeProfileId) || (settings.profiles || [])[0];
  let baseUrl = String(profile?.baseUrl || '').replace(/\/+$/, '');
  let apiKey = String(profile?.apiKey || '');
  let model = String(profile?.modelId || '');
  let useAccount = false;
  if (!apiKey) {
    const native = readDeepSeekHarnessNativeState();
    if (native?.token) {
      useAccount = true;
      apiKey = native.token;
      baseUrl = 'https://api.deepseek.com';
      model = model || native.defaultModel || '';
    }
  }
  if (!baseUrl || !apiKey || !model) {
    throw new Error('尚未配置可用的大模型。请先在右侧「智能体 → 模型」中填写 API Key 或登录 DeepSeek 官方账号。');
  }
  const context = body.currentScene && typeof body.currentScene === 'object'
    ? `\n\n【参考/改造现有场景】请基于以下现有场景的主题与结构进行改进或扩展（保持或升级其教学深度）：\n${JSON.stringify({ title: body.currentScene.title, summary: body.currentScene.summary, steps: body.currentScene.steps }).slice(0, 1800)}`
    : '';
  const sysPrompt = `你是 GIS Studio「生成式 3D 学习台」的首席教学设计师，擅长把难懂的遥感原理、数学原理、城市气候机理、物理过程拆解成可交互 Three.js 三维教学场景。\n你只输出一个严格合法的 JSON 对象。讲解语言：${locale === 'en' ? 'English' : '简体中文'}。难度默认大学本科到研究生，既准确又直观。\n\n【教学场景 JSON 规范】\n${LEARNING_SCENE_SCHEMA_DOC}\n\n质量要求：几何位置与比例正确、物理/数学关系在表达式和步骤中严格一致、变量变化能直观看到关键结构随之改变、颜色对比清晰、箭头和标签不至于重叠。`;
  const userPrompt = `请为以下学习需求生成一个完整的三维教学场景：\n${prompt}${context}`;
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = useAccount
    ? { 'Content-Type': 'application/json', 'x-dsh-auth-token': apiKey, 'User-Agent': 'deepseek-harness/1.0.0 (+https://github.com/deepseek-ai/deepseek-harness)' }
    : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages = [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: attempt === 0 ? userPrompt : `${userPrompt}\n\n注意：上一次输出无法解析为合法 JSON。请重新输出，只输出一个 JSON 对象，不要任何解释或代码块标记。` },
    ];
    const payload = { model, messages, temperature: 0.55, max_tokens: 32768, stream: false, response_format: { type: 'json_object' } };
    let resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(180000) });
    let data = await resp.json().catch(() => ({}));
    if (!resp.ok && /response_format|json_object/i.test(JSON.stringify(data))) {
      delete payload.response_format;
      resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(180000) });
      data = await resp.json().catch(() => ({}));
    }
    if (!resp.ok) {
      throw new Error(data?.error?.message || data?.message || `模型接口 HTTP ${resp.status}`);
    }
    const choice = data?.choices?.[0] || {};
    const text = choice?.message?.content || '';
    if (!text.trim()) {
      lastErr = `模型返回空内容（finish_reason=${choice?.finish_reason || '?'}，reasoning=${String(choice?.message?.reasoning_content || '').length} 字符）`;
      console.warn('[learning/generate] empty content:', lastErr);
      continue;
    }
    try {
      const raw = extractJsonObject(text);
      const scene = normalizeLearningScene(raw, prompt);
      return { scene, model, usage: data?.usage || null };
    } catch (err) {
      lastErr = String(err?.message || err);
      console.warn('[learning/generate] parse failed:', lastErr, 'text head:', text.slice(0, 300));
    }
  }
  throw new Error(`模型输出场景解析失败：${lastErr || '未知格式错误'}`);
}

server.listen(BRIDGE_PORT, '127.0.0.1', () => {
  console.log(`[agent-bridge] Monster Hero Agent Bridge listening on http://127.0.0.1:${BRIDGE_PORT}`);
});
