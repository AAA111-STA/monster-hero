import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { createPortal } from 'react-dom';
import { AgentCoreScene } from './AgentCoreScene';
import {
  ArrowRight,
  Box,
  Brain,
  Camera,
  CheckCircle2,
  Code2,
  Database,
  ExternalLink,
  Globe2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  MessagesSquare,
  Phone,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import {
  AGENT_BRIDGE_DIRECT_URL,
  completeOAuthLoginApi,
  getOAuthLoginStatusApi,
  loginUserApi,
  logoutUserApi,
  registerUserApi,
  saveOAuthConfigApi,
  startOAuthLoginApi,
  updateUserProfileApi,
  type AuthAccountType,
  type OAuthProviderKey,
  type UserProfile,
} from '../api';
import { WelcomeHero3D } from './WelcomeHero3D';

interface AuthPanelProps {
  open: boolean;
  locale: string;
  token: string | null;
  user: UserProfile | null;
  onClose: () => void;
  onAuth: (token: string, user: UserProfile) => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  /** 启动登录闸门：打开客户端时全屏弹出登录/注册，动画结束后直接进入工作台 */
  gateMode?: boolean;
  onEnterWorkbench?: () => void;
}

function initialsOf(user: UserProfile | null): string {
  const name = String(user?.displayName || user?.username || '?').trim();
  if (!name) return '?';
  return Array.from(name)[0].toUpperCase();
}

async function fileToAvatarDataUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });
  // 压缩/裁切为 256x256 头像，避免本地账号文件过大
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('图片解析失败'));
    im.src = dataUrl;
  });
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  const s = Math.min(img.width, img.height);
  const sx = (img.width - s) / 2;
  const sy = (img.height - s) / 2;
  ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export const AuthPanel: React.FC<AuthPanelProps> = ({
  open,
  locale,
  token,
  user,
  onClose,
  onAuth,
  onUserUpdated,
  onLogout,
  gateMode = false,
  onEnterWorkbench,
}) => {
  const isZh = locale === 'zh';
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [accountType, setAccountType] = useState<AuthAccountType>('username');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  const accountTypeMeta: Record<AuthAccountType, { label: string; labelEn: string; placeholder: string; placeholderEn: string; inputMode: 'text' | 'tel' | 'email' | 'numeric'; maxLength?: number }> = {
    username: { label: '用户名', labelEn: 'Username', placeholder: '2-24 位中文 / 字母 / 数字 / _ -', placeholderEn: '2-24 chars: letters, digits, _ or -', inputMode: 'text', maxLength: 24 },
    phone: { label: '手机号', labelEn: 'Phone', placeholder: '请输入 11 位手机号', placeholderEn: '11-digit mobile number', inputMode: 'tel', maxLength: 11 },
    email: { label: '邮箱', labelEn: 'Email', placeholder: 'name@example.com', placeholderEn: 'name@example.com', inputMode: 'email', maxLength: 80 },
    qq: { label: 'QQ 号', labelEn: 'QQ', placeholder: '请输入 5-12 位 QQ 号', placeholderEn: '5-12 digit QQ number', inputMode: 'numeric', maxLength: 12 },
    wechat: { label: '微信号', labelEn: 'WeChat ID', placeholder: '6-20 位微信号，字母开头', placeholderEn: '6-20 chars, starts with a letter', inputMode: 'text', maxLength: 20 },
  };
  const accountTypeOptions: Array<{ key: AuthAccountType; label: string; labelEn: string; Icon: React.ComponentType<{ size?: number | string }> }> = [
    { key: 'username', label: '用户名', labelEn: 'Username', Icon: UserRound },
    { key: 'phone', label: '手机号', labelEn: 'Phone', Icon: Phone },
    { key: 'email', label: '邮箱', labelEn: 'Email', Icon: Mail },
  ];
  const currentAccountMeta = accountTypeMeta[accountType];
  const accountTypeLabel = accountTypeMeta[user?.accountType || 'username']?.label || (user?.accountType === 'qq' ? 'QQ 授权' : user?.accountType === 'wechat' ? '微信授权' : '用户名');

  // QQ / WeChat 第三方授权登录状态
  const [oauthBusy, setOauthBusy] = useState<OAuthProviderKey | null>(null);
  const [oauthModal, setOauthModal] = useState<{
    provider: OAuthProviderKey;
    stage: 'config' | 'qr';
    state?: string;
    url?: string;
    redirectUri?: string;
    error?: string;
    callbackInput?: string;
  } | null>(null);
  const [oauthManualOpen, setOauthManualOpen] = useState(false);
  const [oauthCfg, setOauthCfg] = useState({ appId: '', appSecret: '', redirectUri: '' });
  const [oauthSaving, setOauthSaving] = useState(false);
  const [oauthCompleting, setOauthCompleting] = useState(false);
  const oauthPollRef = useRef<number | null>(null);
  const oauthProviderName = oauthModal?.provider === 'wechat' ? '微信' : 'QQ';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // personal homepage editable profile fields
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [profileMsg, setProfileMsg] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [welcomeUser, setWelcomeUser] = useState<UserProfile | null>(null);
  const [welcomeLeaving, setWelcomeLeaving] = useState(false);
  const [welcomeReady, setWelcomeReady] = useState(false);
  const welcomeLeavingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const welcomeTimers = useRef<number[]>([]);

  const clearWelcomeTimers = () => {
    for (const t of welcomeTimers.current) window.clearTimeout(t);
    welcomeTimers.current = [];
  };

  const startWelcomeForUser = (u: UserProfile, successMsg?: string) => {
    clearWelcomeTimers();
    welcomeLeavingRef.current = false;
    setWelcomeUser(u);
    setWelcomeLeaving(false);
    setWelcomeReady(false);
    if (successMsg) setProfileMsg(successMsg);
    // 动画播完拼成 Monster hero 后停在此刻，只有用户点击「进入工作台」才继续
  };

  /** 欢迎动画已定格在 Monster hero：等待用户主动点击进入工作台 */
  const enterWorkbenchFromWelcome = () => {
    if (welcomeLeavingRef.current) return;
    welcomeLeavingRef.current = true;
    clearWelcomeTimers();
    setWelcomeLeaving(true);
    welcomeTimers.current.push(
      window.setTimeout(() => {
        setWelcomeUser(null);
        setWelcomeLeaving(false);
        setWelcomeReady(false);
        welcomeLeavingRef.current = false;
      }, 420),
      window.setTimeout(() => {
        if (gateMode) onEnterWorkbench?.();
      }, 440)
    );
  };

  const stopOAuthPolling = () => {
    if (oauthPollRef.current !== null) {
      window.clearTimeout(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  };

  useEffect(() => () => {
    clearWelcomeTimers();
    if (oauthPollRef.current !== null) window.clearTimeout(oauthPollRef.current);
  }, []);

  useEffect(() => {
    if (!open) {
      clearWelcomeTimers();
      stopOAuthPolling();
      setOauthModal(null);
      setWelcomeUser(null);
      setWelcomeLeaving(false);
      setError('');
      setPassword('');
      setProfileMsg('');
      return;
    }
    if (user) {
      setEditDisplayName(user.displayName || user.username);
      setEditBio(user.bio || '');
      setError('');
    }
  }, [open, user?.id]);

  useEffect(() => {
    if (user) {
      setEditDisplayName(user.displayName || user.username);
      setEditBio(user.bio || '');
    }
  }, [user?.displayName, user?.bio]);

  if (!open) return null;

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const u = username.trim();
    if (!u) {
      setError(mode === 'register'
        ? (isZh ? `请输入${currentAccountMeta.label}。` : `Please enter your ${currentAccountMeta.labelEn.toLowerCase()}.`)
        : (isZh ? '请输入用户名、手机号或邮箱。' : 'Please enter your username, phone or email.'));
      return;
    }
    if (!password) {
      setError(isZh ? '请输入密码。' : 'Please enter a password.');
      return;
    }
    setBusy(true);
    try {
      const res = mode === 'register'
        ? await registerUserApi({ accountType, account: u, password, displayName: displayName.trim() || u })
        : await loginUserApi({ account: u, password });
      onAuth(res.token, res.user);
      setPassword('');
      setError('');
      setProfileMsg(isZh ? '登录成功，欢迎回来！' : 'Signed in successfully.');
      // 登录成功欢迎动画：全屏 3D 字母拼合动效，结束后进入工作台（启动闸门）或个人主页
      startWelcomeForUser(res.user, isZh ? '登录成功，欢迎回来！' : 'Signed in successfully.');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const pollOAuthState = (provider: OAuthProviderKey, state: string) => {
    stopOAuthPolling();
    let attempts = 0;
    const tick = async () => {
      attempts += 1;
      try {
        const r = await getOAuthLoginStatusApi(state);
        if (r.status === 'ok' && r.token && r.user) {
          stopOAuthPolling();
          onAuth(r.token, r.user);
          setOauthModal(null);
          startWelcomeForUser(r.user, isZh ? `${provider === 'qq' ? 'QQ' : '微信'}授权登录成功！` : 'Signed in with OAuth.');
          return;
        }
        if (r.status === 'error') {
          stopOAuthPolling();
          setOauthModal((m) => (m ? { ...m, error: r.message || (isZh ? '授权失败，请重试。' : 'Authorization failed.') } : m));
          return;
        }
        if (r.status === 'expired') {
          stopOAuthPolling();
          setOauthModal((m) => (m ? { ...m, error: isZh ? '二维码已失效或超时，请点击“刷新二维码”重新获取。' : 'QR code expired. Please refresh the QR code.' } : m));
          return;
        }
      } catch {}
      if (attempts < 400) oauthPollRef.current = window.setTimeout(() => { void tick(); }, 1500);
    };
    oauthPollRef.current = window.setTimeout(() => { void tick(); }, 1200);
  };

  const handleOAuthStart = async (provider: OAuthProviderKey) => {
    if (oauthBusy) return;
    setError('');
    setOauthBusy(provider);
    stopOAuthPolling();
    try {
      const res = await startOAuthLoginApi(provider);
      if (!res.ok) {
        if (res.needsConfig) {
          const cfg = res.providers?.[provider];
          setOauthCfg({
            appId: cfg?.appId || '',
            appSecret: '',
            redirectUri: cfg?.redirectUri || `${AGENT_BRIDGE_DIRECT_URL}/auth/oauth/${provider}/callback`,
          });
          setOauthModal({ provider, stage: 'config', error: res.message || res.error || '' });
        } else {
          setError(res.message || res.error || (isZh ? '授权登录启动失败。' : 'Failed to start OAuth login.'));
        }
        return;
      }
      setOauthManualOpen(false);
      setOauthModal({ provider, stage: 'qr', state: res.state, url: res.url, redirectUri: res.redirectUri, error: '', callbackInput: '' });
      if (res.state) pollOAuthState(provider, res.state);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setOauthBusy(null);
    }
  };

  const handleOAuthSaveConfig = async () => {
    if (!oauthModal) return;
    setOauthSaving(true);
    try {
      await saveOAuthConfigApi({
        provider: oauthModal.provider,
        appId: oauthCfg.appId.trim(),
        appSecret: oauthCfg.appSecret.trim(),
        redirectUri: oauthCfg.redirectUri.trim(),
      });
      const provider = oauthModal.provider;
      setOauthModal(null);
      await handleOAuthStart(provider);
    } catch (err) {
      setOauthModal((m) => (m ? { ...m, error: String(err instanceof Error ? err.message : err) } : m));
    } finally {
      setOauthSaving(false);
    }
  };

  const handleOAuthCompleteManual = async () => {
    if (!oauthModal) return;
    const input = String(oauthModal.callbackInput || '').trim();
    if (!input) {
      setOauthModal((m) => (m ? { ...m, error: isZh ? '请粘贴授权后跳转的完整回调链接或授权码。' : 'Paste the callback URL or authorization code.' } : m));
      return;
    }
    setOauthCompleting(true);
    try {
      const res = await completeOAuthLoginApi(oauthModal.provider, input);
      stopOAuthPolling();
      onAuth(res.token, res.user);
      setOauthModal(null);
      startWelcomeForUser(res.user, isZh ? `${oauthModal.provider === 'qq' ? 'QQ' : '微信'}授权登录成功！` : 'Signed in with OAuth.');
    } catch (err) {
      setOauthModal((m) => (m ? { ...m, error: String(err instanceof Error ? err.message : err) } : m));
    } finally {
      setOauthCompleting(false);
    }
  };

  const closeOAuthModal = () => {
    stopOAuthPolling();
    setOauthModal(null);
    setOauthManualOpen(false);
  };

  const handlePickAvatar = () => fileRef.current?.click();

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !token || !user) return;
    setAvatarBusy(true);
    setProfileMsg('');
    setError('');
    try {
      const avatar = await fileToAvatarDataUrl(file);
      const res = await updateUserProfileApi(token, { avatar });
      onUserUpdated(res.user);
      setProfileMsg(isZh ? '头像已更新' : 'Avatar updated');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!token || !user) return;
    const dn = editDisplayName.trim();
    if (!dn) {
      setError(isZh ? '显示名称不能为空。' : 'Display name cannot be empty.');
      return;
    }
    setSavingProfile(true);
    setError('');
    setProfileMsg('');
    try {
      const res = await updateUserProfileApi(token, { displayName: dn, bio: editBio.trim() });
      onUserUpdated(res.user);
      setProfileMsg(isZh ? '个人资料已保存' : 'Profile saved');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      try { await logoutUserApi(token); } catch {}
    }
    onLogout();
    clearWelcomeTimers();
    setWelcomeUser(null);
    setWelcomeLeaving(false);
    setMode('login');
    setUsername('');
    setPassword('');
    setDisplayName('');
    setProfileMsg('');
    setError('');
  };

  const joinedText = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString(isZh ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : '';

  const oauthModalEl = oauthModal ? createPortal(
    <div className="oauth-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeOAuthModal(); }}>
      <div className="oauth-modal" role="dialog" aria-modal="true">
        <button type="button" className="oauth-modal-close" onClick={closeOAuthModal} title={isZh ? '关闭' : 'Close'}><X size={15} /></button>
        <div className="oauth-modal-head">
          <span className={`oauth-modal-icon ${oauthModal.provider}`}>
            {oauthModal.provider === 'qq' ? <MessageCircle size={20} /> : <MessagesSquare size={20} />}
          </span>
          <div>
            <div className="oauth-modal-title">{oauthModal.provider === 'qq' ? (isZh ? 'QQ 授权登录' : 'QQ OAuth Login') : (isZh ? '微信授权登录' : 'WeChat OAuth Login')}</div>
            <div className="oauth-modal-sub">
              {oauthModal.stage === 'config'
                ? (isZh ? `首次使用需配置${oauthProviderName}开放平台应用，保存后即可生成登录二维码` : `Configure your ${oauthProviderName} open-platform app once to enable QR login`)
                : (isZh ? `使用手机${oauthProviderName}扫描二维码，确认后自动登录并进入工作台` : `Scan the QR code with ${oauthProviderName} on your phone to sign in automatically`)}
            </div>
          </div>
        </div>

        {oauthModal.stage === 'config' ? (
          <div className="oauth-modal-body">
            <label className="auth-field">
              <span>{oauthModal.provider === 'qq' ? 'APP ID' : 'AppID'}</span>
              <input className="auth-input" style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} value={oauthCfg.appId} onChange={(e) => setOauthCfg((c) => ({ ...c, appId: e.target.value }))} placeholder={oauthModal.provider === 'qq' ? 'QQ 互联应用 APP ID' : '微信开放平台应用 AppID'} />
            </label>
            <label className="auth-field">
              <span>{oauthModal.provider === 'qq' ? 'APP Key' : 'AppSecret'}</span>
              <input className="auth-input" style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} type="password" value={oauthCfg.appSecret} onChange={(e) => setOauthCfg((c) => ({ ...c, appSecret: e.target.value }))} placeholder={oauthModal.provider === 'qq' ? 'QQ 互联应用 APP Key' : '微信开放平台应用 AppSecret'} />
            </label>
            <label className="auth-field">
              <span>{isZh ? '授权回调地址（需在开放平台后台登记）' : 'Redirect URI (register in provider console)'}</span>
              <input className="auth-input" style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} value={oauthCfg.redirectUri} onChange={(e) => setOauthCfg((c) => ({ ...c, redirectUri: e.target.value }))} placeholder={`${AGENT_BRIDGE_DIRECT_URL}/auth/oauth/${oauthModal.provider}/callback`} />
            </label>
            <div className="oauth-modal-tip">
              {isZh
                ? `请先在${oauthProviderName}开放平台创建网站应用并获取凭证、登记回调域名；保存后会自动生成登录二维码，用手机${oauthProviderName}扫码即可授权，无需在本工作台注册。`
                : `Create a web app in ${oauthProviderName} Open Platform to get credentials and register the callback. Saving will generate a QR code for scanning.`}
            </div>
            {oauthModal.error && <div className="auth-error">{oauthModal.error}</div>}
            <div className="oauth-modal-actions">
              <button type="button" className="oauth-btn-primary" onClick={() => void handleOAuthSaveConfig()} disabled={oauthSaving}>
                {oauthSaving ? (isZh ? '保存并生成二维码…' : 'Saving…') : (isZh ? `保存并生成${oauthProviderName}二维码` : `Save & Generate QR`)}
              </button>
              <button type="button" className="oauth-btn-ghost" onClick={closeOAuthModal}>{isZh ? '取消' : 'Cancel'}</button>
            </div>
          </div>
        ) : (
          <div className="oauth-modal-body oauth-qr-body">
            {oauthModal.error ? (
              <div className="oauth-qr-error">
                <div className="auth-error" style={{ marginTop: 0 }}>{oauthModal.error}</div>
                <button
                  type="button"
                  className="oauth-btn-primary"
                  onClick={() => { const provider = oauthModal.provider; setOauthModal(null); void handleOAuthStart(provider); }}
                >
                  <RefreshCw size={14} /> {isZh ? '刷新二维码' : 'Refresh QR code'}
                </button>
              </div>
            ) : oauthModal.url ? (
              <>
                <div className="oauth-qr-frame">
                  <span className="oauth-qr-corner tl" />
                  <span className="oauth-qr-corner tr" />
                  <span className="oauth-qr-corner bl" />
                  <span className="oauth-qr-corner br" />
                  <div className="oauth-qr-code">
                    <QRCodeSVG value={oauthModal.url} size={212} level="H" bgColor="#ffffff" fgColor="#06121f" style={{ display: 'block' }} />
                  </div>
                  <span className="oauth-qr-scan" aria-hidden="true" />
                  <span className={`oauth-qr-badge ${oauthModal.provider}`}>
                    {oauthModal.provider === 'qq' ? <MessageCircle size={20} /> : <MessagesSquare size={20} />}
                  </span>
                </div>
                <div className="oauth-qr-status">
                  <span className="oauth-spinner oauth-qr-spinner" />
                  <span>{isZh ? `请使用手机${oauthProviderName}扫一扫，确认后自动登录` : `Scan with ${oauthProviderName} on your phone and confirm`}</span>
                </div>
                <div className="oauth-qr-tip">
                  {isZh ? '二维码 15 分钟内有效 · 登录成功后自动播放 Monster hero 欢迎动画并进入工作台' : 'QR code valid for 15 minutes · welcome animation plays after sign-in'}
                </div>
                {oauthModal.redirectUri && (
                  <button type="button" className="oauth-link-btn" onClick={() => setOauthManualOpen((v) => !v)}>
                    {oauthManualOpen
                      ? (isZh ? '收起手动完成' : 'Hide manual completion')
                      : (isZh ? '手机已确认但电脑未自动跳转？点这里手动完成' : 'Confirmed on phone but not redirected? Complete manually')}
                  </button>
                )}
                {oauthManualOpen && (
                  <>
                    <div className="oauth-manual-row">
                      <input
                        className="auth-input"
                        style={{ display: 'block', flex: 1, boxSizing: 'border-box' }}
                        value={oauthModal.callbackInput || ''}
                        onChange={(e) => setOauthModal((m) => (m ? { ...m, callbackInput: e.target.value, error: '' } : m))}
                        placeholder={isZh ? '粘贴回调链接或授权 code' : 'Paste callback URL or code'}
                      />
                      <button type="button" className="oauth-btn-primary oauth-btn-small" onClick={() => void handleOAuthCompleteManual()} disabled={oauthCompleting}>
                        {oauthCompleting ? '…' : (isZh ? '完成授权' : 'Complete')}
                      </button>
                    </div>
                    {oauthModal.redirectUri && <div className="oauth-redirect-line">{isZh ? '回调地址：' : 'Redirect URI: '}<code>{oauthModal.redirectUri}</code></div>}
                  </>
                )}
                <div className="oauth-modal-actions oauth-qr-actions">
                  <button
                    type="button"
                    className="oauth-btn-ghost"
                    onClick={() => { if (oauthModal.url) window.open(oauthModal.url, '_blank', 'noopener'); }}
                  >
                    <ExternalLink size={13} /> {isZh ? '在浏览器中打开授权页' : 'Open in browser'}
                  </button>
                  <button
                    type="button"
                    className="oauth-btn-ghost"
                    onClick={() => { const provider = oauthModal.provider; setOauthModal(null); void handleOAuthStart(provider); }}
                  >
                    <RefreshCw size={13} /> {isZh ? '刷新二维码' : 'Refresh QR'}
                  </button>
                </div>
              </>
            ) : (
              <div className="oauth-wait-box"><span className="oauth-spinner" /><span>{isZh ? '正在生成二维码…' : 'Generating QR code…'}</span></div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  ) : null;

  /* ===== 启动闸门：重新设计的全屏分栏登录 / 注册界面 ===== */
  if (gateMode && !user) {
    const ActiveIcon = mode === 'register' ? (accountTypeOptions.find((o) => o.key === accountType)?.Icon || UserRound) : UserRound;
    return (
      <div className="authx-root" role="dialog" aria-modal="true">
        <div className="authx-bg" aria-hidden="true">
          <div className="authx-aurora a1" />
          <div className="authx-aurora a2" />
          <div className="authx-aurora a3" />
          <div className="authx-grid" />
          <AgentCoreScene />
          <div className="authx-beam beam1" />
          <div className="authx-beam beam2" />
          <div className="authx-noise" />
          <div className="authx-vignette" />
          <div className="authx-scan" />
        </div>

        <header className="authx-topbar">
          <div className="authx-topbar-brand">
            <span className="authx-brand-mark"><img src="/monster-hero.png" alt="Monster hero" /></span>
            <div>
              <b>MONSTER HERO</b>
              <small>{isZh ? '遥感智能体工作台' : 'RS AGENT WORKBENCH'}</small>
            </div>
          </div>
          <div className="authx-topbar-right">
            <span className="authx-live"><i /> AGENT KERNEL ONLINE</span>
            <span className="authx-ver">BUILD 2026.12 · LOCAL</span>
          </div>
        </header>

        <div className="authx-shell">
          <section className="authx-hero">
            <div className="authx-hero-eyebrow"><span className="authx-dot" /> MONSTER HERO // AGENTIC RS WORKBENCH</div>
            <h1 className="authx-hero-title">MONSTER<span>HERO</span></h1>
            <div className="authx-hero-cn"><span className="authx-hero-cn-line" /> {isZh ? '遥感智能体工作台' : 'Remote Sensing Agent Workbench'}</div>

            <div className="authx-orbit-tags" aria-hidden="true">
              <span className="ot ot-a"><i /> AGENT</span>
              <span className="ot ot-b"><i /> SKILLS</span>
              <span className="ot ot-c"><i /> MCP</span>
              <span className="ot ot-d"><i /> GIS</span>
              <span className="ot ot-e"><i /> 3D</span>
              <span className="ot ot-f"><i /> RS</span>
            </div>

            <div className="authx-workbench">
              <div className="authx-wb-head">
                <span className="authx-wb-dots"><i /><i /><i /></span>
                <span className="authx-wb-title">MONSTER HERO <em>/</em> WORKBENCH OVERVIEW</span>
                <span className="authx-wb-state"><i /> ENGINE ONLINE</span>
              </div>

              <div className="authx-wb-task">
                <span className="authx-wb-task-label">{isZh ? '示例任务' : 'EXAMPLE'}</span>
                <span className="authx-wb-prompt">
                  <b>❯</b> agent.run(<em>"{isZh ? '读取遥感影像与矢量数据，生成可交互的三维可视化' : 'Load imagery and vector data, build an interactive 3D view'}"</em>)
                  <span className="authx-cursor" />
                </span>
              </div>

              <div className="authx-wb-flow">
                <div className="authx-wb-step"><b>01</b><span>{isZh ? '理解任务' : 'Understand'}</span></div>
                <i className="authx-wb-arrow">→</i>
                <div className="authx-wb-step"><b>02</b><span>{isZh ? '调用 Skills / MCP' : 'Skills / MCP'}</span></div>
                <i className="authx-wb-arrow">→</i>
                <div className="authx-wb-step"><b>03</b><span>{isZh ? 'Python 空间计算' : 'Geo compute'}</span></div>
                <i className="authx-wb-arrow">→</i>
                <div className="authx-wb-step"><b>04</b><span>{isZh ? '地图 · 图表 · 3D' : 'Map · Chart · 3D'}</span></div>
              </div>

              <div className="authx-wb-grid">
                <div className="authx-wb-mod">
                  <span className="authx-wb-ic ic-data"><Database size={16} /></span>
                  <div>
                    <b>{isZh ? '空间数据' : 'Spatial data'}</b>
                    <small>{isZh ? '数据目录 · 图层管理' : 'Catalog · Layers'}</small>
                    <small>{isZh ? '属性表 · 符号系统' : 'Table · Symbology'}</small>
                  </div>
                </div>
                <div className="authx-wb-mod">
                  <span className="authx-wb-ic ic-rs"><Globe2 size={16} /></span>
                  <div>
                    <b>{isZh ? '遥感与 GIS' : 'RS & GIS'}</b>
                    <small>{isZh ? '地图视口 · 影像探索' : 'Map · RS explorer'}</small>
                    <small>{isZh ? '空间分析工具箱' : 'Analysis toolbox'}</small>
                  </div>
                </div>
                <div className="authx-wb-mod">
                  <span className="authx-wb-ic ic-3d"><Box size={16} /></span>
                  <div>
                    <b>{isZh ? '3D 与知识' : '3D & knowledge'}</b>
                    <small>{isZh ? '常驻三维建模视口' : '3D viewport'}</small>
                    <small>{isZh ? '学习场景 · 机理实验' : 'Scenes · Mechanism lab'}</small>
                  </div>
                </div>
                <div className="authx-wb-mod">
                  <span className="authx-wb-ic ic-agent"><Brain size={16} /></span>
                  <div>
                    <b>{isZh ? '智能体与扩展' : 'Agents & ext.'}</b>
                    <small>{isZh ? 'AI / 外部智能体' : 'AI / external agents'}</small>
                    <small>{isZh ? 'Skills · MCP · 插件商城' : 'Skills · MCP · Plugins'}</small>
                  </div>
                </div>
              </div>

              <div className="authx-wb-code">
                <span className="authx-wb-ic ic-code"><Code2 size={16} /></span>
                <div className="authx-wb-code-body">
                  <b>{isZh ? '编码与终端' : 'Code & terminal'}</b>
                  <small>{isZh ? 'Monaco 代码编辑器 · Jupyter Notebook · 终端 · 可切换 Python 解释器' : 'Monaco editor · Jupyter notebook · Terminal · Python interpreter'}</small>
                </div>
                <span className="authx-wb-code-tag">{isZh ? '可运行 Python' : 'RUN PYTHON'}</span>
              </div>

              <div className="authx-wb-foot">
                <span className="authx-wb-foot-dot" />
                <span>Python 3.13</span><i>·</i>
                <span>GeoPandas</span><i>·</i>
                <span>Shapely</span><i>·</i>
                <span>Rasterio</span><i>·</i>
                <span>PyProj</span>
                <em>{isZh ? '空间计算引擎已连接' : 'SPATIAL ENGINE READY'}</em>
              </div>
            </div>
          </section>

          <section className="authx-panel">
            <div className="authx-card">
              <div className="authx-card-glow" aria-hidden="true" />
              <div className="authx-card-head">
                <div>
                  <div className="authx-card-eyebrow">AGENT ACCESS // {mode === 'login' ? 'SIGN IN' : 'REGISTER'}</div>
                  <div className="authx-card-title">{mode === 'login' ? (isZh ? '欢迎回来' : 'Welcome back') : (isZh ? '创建账号' : 'Create account')}</div>
                  <div className="authx-card-sub">{mode === 'login' ? (isZh ? '登录后唤醒你的遥感智能体工作台' : 'Sign in to wake your RS agent workbench') : (isZh ? '只需几秒，注册后即可进入工作台' : 'It only takes a few seconds')}</div>
                </div>
                <div className="authx-chip"><ShieldCheck size={12} /><span>{isZh ? '本机安全存储' : 'Local & secure'}</span></div>
              </div>

              <div className="authx-tabs">
                <button type="button" className={`authx-tab ${mode === 'login' ? 'active' : ''}`} onClick={() => { setMode('login'); setError(''); }}>
                  <LogIn size={14} /><span>{isZh ? '登录' : 'Sign in'}</span>
                </button>
                <button type="button" className={`authx-tab ${mode === 'register' ? 'active' : ''}`} onClick={() => { setMode('register'); setError(''); }}>
                  <UserPlus size={14} /><span>{isZh ? '注册' : 'Register'}</span>
                </button>
              </div>

              <form className="authx-form" onSubmit={(e) => void handleSubmitAuth(e)}>
                {mode === 'register' && (
                  <div className="authx-type-block">
                    <div className="authx-label">{isZh ? '注册方式' : 'Register with'}</div>
                    <div className="authx-types" role="tablist">
                      {accountTypeOptions.map(({ key, label, labelEn, Icon }) => (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={accountType === key}
                          className={`authx-type ${accountType === key ? 'active' : ''}`}
                          onClick={() => { setAccountType(key); setError(''); setUsername(''); }}
                        >
                          <Icon size={13} /><span>{isZh ? label : labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <label className="authx-field">
                  <span className="authx-label">
                    {mode === 'register' ? (isZh ? currentAccountMeta.label : currentAccountMeta.labelEn) : (isZh ? '账号' : 'Account')}
                  </span>
                  <div className="authx-input-wrap">
                    <span className="authx-input-ic"><ActiveIcon size={15} /></span>
                    <input
                      className="authx-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={mode === 'register'
                        ? (isZh ? currentAccountMeta.placeholder : currentAccountMeta.placeholderEn)
                        : (isZh ? '用户名 / 手机号 / 邮箱' : 'Username / phone / email')}
                      inputMode={mode === 'register' ? currentAccountMeta.inputMode : 'text'}
                      maxLength={mode === 'register' ? currentAccountMeta.maxLength : 80}
                      autoFocus
                      autoComplete="username"
                    />
                  </div>
                </label>

                {mode === 'register' && (
                  <label className="authx-field">
                    <span className="authx-label">{isZh ? '显示名称（选填）' : 'Display name (optional)'}</span>
                    <div className="authx-input-wrap">
                      <span className="authx-input-ic"><UserRound size={15} /></span>
                      <input
                        className="authx-input"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={isZh ? '将显示在个人主页与头像旁' : 'Shown on your profile'}
                        maxLength={30}
                      />
                    </div>
                  </label>
                )}

                <label className="authx-field">
                  <span className="authx-label">{isZh ? '密码' : 'Password'}</span>
                  <div className="authx-input-wrap">
                    <span className="authx-input-ic"><Lock size={15} /></span>
                    <input
                      className="authx-input"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isZh ? '至少 6 位密码' : 'At least 6 characters'}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    />
                  </div>
                </label>

                {error && <div className="authx-error">{error}</div>}

                <button type="submit" className="authx-submit" disabled={busy}>
                  <span>{busy ? (isZh ? '请稍候…' : 'Please wait…') : mode === 'register' ? (isZh ? '注册并进入工作台' : 'Register & Continue') : (isZh ? '登录工作台' : 'Sign in to Workbench')}</span>
                  <ArrowRight size={16} />
                </button>

                <div className="authx-legal">
                  {mode === 'register'
                    ? (isZh ? '仅支持用户名 / 手机号 / 邮箱注册登录 · 账号仅保存在本机' : 'Register with username, phone or email · stored locally')
                    : (isZh ? '账号与密码仅保存在本机工作台 · 密码采用加盐哈希加密' : 'Accounts are stored locally with salted password hashing')}
                </div>
              </form>
            </div>
            <div className="authx-panel-foot">© 2026 MONSTER HERO · {isZh ? '遥感智能体工作台' : 'RS AGENT WORKBENCH'}</div>
          </section>
        </div>
        {oauthModalEl}
      </div>
    );
  }

  return (
    <div
      className={`auth-modal-backdrop ${gateMode ? 'auth-gate-backdrop' : ''}`}
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => { if (!gateMode && e.target === e.currentTarget) onClose(); }}
    >
      {gateMode && (
        <div className="auth-gate-fx" aria-hidden="true">
          <div className="auth-gate-aurora a1" />
          <div className="auth-gate-aurora a2" />
          <div className="auth-gate-grid" />
          <div className="auth-gate-ring r1" />
          <div className="auth-gate-ring r2" />
          <div className="auth-gate-scan" />
          <span className="auth-gate-hud tl">MONSTER HERO // SECURE ACCESS</span>
          <span className="auth-gate-hud tr">LOCAL ACCOUNT SYSTEM</span>
          <span className="auth-gate-hud bl">RS AGENT WORKBENCH</span>
          <span className="auth-gate-hud br">AUTH GATE · ONLINE</span>
        </div>
      )}
      {gateMode && (
        <div className="auth-gate-brand">
          <div className="auth-gate-logo-wrap">
            <span className="auth-gate-logo-halo" />
            <img className="auth-gate-logo" src="/monster-hero.png" alt="Monster hero" />
          </div>
          <div className="auth-gate-title">MONSTER HERO</div>
          <div className="auth-gate-sub">{isZh ? '遥感智能体工作台' : 'RS Agent Workbench'}</div>
          <div className="auth-gate-methods">
            <span>{isZh ? '用户名' : 'Username'}</span>
            <i>·</i>
            <span>{isZh ? '手机号' : 'Phone'}</span>
            <i>·</i>
            <span>{isZh ? '邮箱' : 'Email'}</span>
          </div>
        </div>
      )}
      <div className={`auth-modal ${user ? 'profile-view' : ''} ${gateMode ? 'auth-gate-card' : ''}`}>
        {!gateMode && (
          <button type="button" className="auth-modal-close" onClick={onClose} title={isZh ? '关闭' : 'Close'}>
            <X size={15} />
          </button>
        )}

        {welcomeUser && createPortal(
          <div className={`auth-welcome-overlay ${welcomeLeaving ? 'leaving' : ''} ${welcomeReady ? 'ready' : ''}`}>
            <div className="auth-welcome-grid" />
            <div className="auth-welcome-3d-layer">
              <WelcomeHero3D onAssembled={() => setWelcomeReady(true)} />
            </div>
            <div className="auth-welcome-hud-layer">
              <div className="auth-welcome-hud hud-tl">MH // AUTH OK</div>
              <div className="auth-welcome-hud hud-tr">RS AGENT ONLINE</div>
              <div className="auth-welcome-hud hud-bl">KERNEL · LINKED</div>
              <div className="auth-welcome-hud hud-br">SESSION · ACTIVE</div>
            </div>
            <div className="auth-welcome-copy">
              <div className="auth-welcome-wordmark">MONSTER HERO</div>
              <div className="auth-welcome-title">{isZh ? '登录成功 · 欢迎回来' : 'ACCESS GRANTED · WELCOME BACK'}</div>
              <div className="auth-welcome-sub">
                <span className="auth-welcome-avatar-inline">
                  {welcomeUser.avatar ? (
                    <img src={welcomeUser.avatar} alt="avatar" />
                  ) : (
                    <span>{initialsOf(welcomeUser)}</span>
                  )}
                  <i><CheckCircle2 size={10} /></i>
                </span>
                <span>{welcomeUser.displayName || welcomeUser.username}</span>
                <span className="auth-welcome-tag">{isZh ? '遥感智能体工作台' : 'RS Agent Workbench'}</span>
              </div>
              <div className="auth-welcome-meter"><i /></div>
              {welcomeReady && (
                <button type="button" className="auth-welcome-enter" onClick={enterWorkbenchFromWelcome}>
                  <span>{isZh ? '进入工作台' : 'Enter workbench'}</span>
                  <ArrowRight size={16} />
                </button>
              )}
            </div>
          </div>,
          document.body
        )}

        {!user ? (
          <div className="auth-form-shell">
            <div className="auth-brand">
              <div className="auth-brand-badge">
                <UserRound size={24} />
              </div>
              <div>
                <div className="auth-brand-title">{isZh ? 'Monster hero 账号' : 'Monster hero Account'}</div>
                <div className="auth-brand-sub">
                  {isZh ? '支持用户名、手机号、邮箱注册登录' : 'Sign up or sign in with username, phone or email'}
                </div>
              </div>
            </div>

            <div className="auth-tabs">
              <button
                type="button"
                className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
                onClick={() => { setMode('login'); setError(''); }}
              >
                <LogIn size={13} />
                <span>{isZh ? '登录' : 'Sign in'}</span>
              </button>
              <button
                type="button"
                className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
                onClick={() => { setMode('register'); setError(''); }}
              >
                <UserPlus size={13} />
                <span>{isZh ? '注册' : 'Register'}</span>
              </button>
            </div>

            <form className="auth-form" onSubmit={(e) => void handleSubmitAuth(e)}>
              {mode === 'register' && (
                <div className="auth-account-type-block">
                  <div className="auth-field-label">{isZh ? '选择注册方式' : 'Register with'}</div>
                  <div className="auth-account-types" role="tablist">
                    {accountTypeOptions.map(({ key, label, labelEn, Icon }) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={accountType === key}
                        className={`auth-account-type ${accountType === key ? 'active' : ''}`}
                        onClick={() => { setAccountType(key); setError(''); setUsername(''); }}
                      >
                        <Icon size={12} />
                        <span>{isZh ? label : labelEn}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="auth-field">
                <span>{mode === 'register' ? (isZh ? currentAccountMeta.label : currentAccountMeta.labelEn) : (isZh ? '账号' : 'Account')}</span>
                <input
                  className="auth-input"
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box' }}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={mode === 'register'
                    ? (isZh ? currentAccountMeta.placeholder : currentAccountMeta.placeholderEn)
                    : (isZh ? '用户名 / 手机号 / 邮箱' : 'Username / phone / email')}
                  inputMode={mode === 'register' ? currentAccountMeta.inputMode : 'text'}
                  maxLength={mode === 'register' ? currentAccountMeta.maxLength : 80}
                  autoFocus
                  autoComplete="username"
                />
              </label>
              {mode === 'register' && (
                <div className="auth-account-tip">
                  {isZh
                    ? '支持用户名、手机号、邮箱注册，账号仅保存在本机。'
                    : 'Register with username, phone or email; accounts are stored locally.'}
                </div>
              )}
              {mode === 'register' && (
                <label className="auth-field">
                  <span>{isZh ? '显示名称（选填）' : 'Display name (optional)'}</span>
                  <input
                    className="auth-input"
                    style={{ display: 'block', width: '100%', boxSizing: 'border-box' }}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={isZh ? '将显示在个人主页和头像旁' : 'Shown on your profile'}
                    maxLength={30}
                  />
                </label>
              )}
              <label className="auth-field">
                <span>{isZh ? '密码' : 'Password'}</span>
                <input
                  className="auth-input"
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box' }}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isZh ? '至少 6 位' : 'At least 6 characters'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                />
              </label>

              {error && <div className="auth-error">{error}</div>}

              <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
                {busy ? (isZh ? '请稍候…' : 'Please wait…') : mode === 'register' ? (isZh ? '注册并登录' : 'Register & sign in') : (isZh ? '登录' : 'Sign in')}
              </button>
              <div className="auth-footnote">
                {isZh
                  ? '账号仅保存在本机工作台，密码使用加盐哈希加密存储。'
                  : 'Accounts are stored locally on this workstation with salted password hashing.'}
              </div>
            </form>
          </div>
        ) : (
          <div className="profile-home">
            <div className="profile-cover">
              <div className="profile-cover-glow" />
              <div className="profile-avatar-wrap">
                <div className="profile-avatar">
                  {user.avatar ? (
                    <img src={user.avatar} alt="avatar" />
                  ) : (
                    <span>{initialsOf(user)}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="profile-avatar-edit"
                  onClick={handlePickAvatar}
                  disabled={avatarBusy}
                  title={isZh ? '更换头像' : 'Change avatar'}
                >
                  <Camera size={13} />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleAvatarFile(e)}
                />
              </div>
            </div>

            <div className="profile-main">
              <div className="profile-headline">
                <div>
                  <div className="profile-name">{user.displayName || user.username}</div>
                  <div className="profile-handle">@{user.account || user.username} · {isZh ? accountTypeLabel : accountTypeLabel}</div>
                </div>
                <div className="profile-status-pill">
                  <CheckCircle2 size={12} />
                  <span>{isZh ? '已登录' : 'Signed in'}</span>
                </div>
              </div>

              <div className="profile-bio">
                {user.bio ? user.bio : (isZh ? '这个人很低调，还没有填写个人简介。' : 'No bio yet.')}
              </div>

              <div className="profile-meta-grid">
                <div className="profile-meta-card">
                  <span className="profile-meta-label">{isZh ? '账号 ID' : 'Account ID'}</span>
                  <code>{user.id}</code>
                </div>
                <div className="profile-meta-card">
                  <span className="profile-meta-label">{isZh ? '注册时间' : 'Joined'}</span>
                  <span>{joinedText || '—'}</span>
                </div>
                <div className="profile-meta-card">
                  <span className="profile-meta-label">{isZh ? '头像' : 'Avatar'}</span>
                  <span>{user.avatar ? (isZh ? '已自定义' : 'Custom') : (isZh ? '默认首字母' : 'Initials')}</span>
                </div>
              </div>

              <div className="profile-section-title">{isZh ? '编辑个人资料' : 'Edit profile'}</div>
              <div className="profile-form-grid">
                <label className="auth-field">
                  <span>{isZh ? '显示名称' : 'Display name'}</span>
                  <input
                    className="auth-input"
                    style={{ display: 'block', width: '100%', boxSizing: 'border-box' }}
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    maxLength={30}
                  />
                </label>
                <label className="auth-field">
                  <span>{isZh ? '个人简介' : 'Bio'}</span>
                  <textarea
                    className="auth-input auth-textarea"
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder={isZh ? '介绍一下你的研究方向或兴趣（最多 200 字）…' : 'Tell others about your research interests (max 200 chars)…'}
                    maxLength={200}
                    rows={3}
                  />
                </label>
              </div>

              {error && <div className="auth-error">{error}</div>}
              {profileMsg && <div className="auth-success">{profileMsg}</div>}

              <div className="profile-actions">
                <button type="button" className="btn btn-primary" onClick={() => void handleSaveProfile()} disabled={savingProfile}>
                  <Save size={13} />
                  <span>{savingProfile ? (isZh ? '保存中…' : 'Saving…') : (isZh ? '保存资料' : 'Save profile')}</span>
                </button>
                <button type="button" className="btn" onClick={() => void handleLogout()}>
                  <LogOut size={13} />
                  <span>{isZh ? '退出登录' : 'Sign out'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      {oauthModalEl}
    </div>
  );
};