import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight } from 'lucide-react';
import type { UiLocale } from '../i18n';
import { WelcomeHero3D } from './WelcomeHero3D';

interface SplashWebGLBoundaryProps {
  onFallback: () => void;
  children: React.ReactNode;
}

class SplashWebGLBoundary extends React.Component<SplashWebGLBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFallback();
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

interface StartupSplashProps {
  open: boolean;
  locale: UiLocale;
  engineReady: boolean;
  kernelReady: boolean;
  onFinish: () => void;
}

/**
 * 独立开屏 3D 启动动画（还原原定格交互设计）：
 * 启动后全屏播放 Monster Hero Three.js 粒子飞入拼合与电流特效，
 * 拼合完成后保持电弧余韵定格并显示「进入工作台」按钮，仅在用户点击「进入工作台」后淡出进入主界面。
 */
export const StartupSplash: React.FC<StartupSplashProps> = ({
  open,
  locale,
  engineReady,
  kernelReady,
  onFinish,
}) => {
  const isZh = locale === 'zh';
  const [ready, setReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const enterWorkbench = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    window.setTimeout(() => {
      onFinishRef.current();
    }, 400);
  }, []);

  useEffect(() => {
    if (!open) return;
    leavingRef.current = false;
    setReady(false);
    setLeaving(false);

    // 兜底：若无 WebGL 硬件环境导致 onAssembled 未触发，4.5s 后仍显示「进入工作台」按钮（绝不自动关闭）
    const fallbackTimer = window.setTimeout(() => {
      setReady(true);
    }, 4500);
    return () => {
      window.clearTimeout(fallbackTimer);
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className={`auth-welcome-overlay startup-splash-overlay ${leaving ? 'leaving' : ''} ${ready ? 'ready' : ''}`}
      role="dialog"
      aria-label="Monster hero startup animation"
    >
      <div className="auth-welcome-grid" />
      <div className="auth-welcome-3d-layer">
        <SplashWebGLBoundary onFallback={() => setReady(true)}>
          <WelcomeHero3D onAssembled={() => setReady(true)} />
        </SplashWebGLBoundary>
      </div>

      <div className="auth-welcome-hud-layer">
        <div className="auth-welcome-hud hud-tl">MH // BOOT OK</div>
        <div className="auth-welcome-hud hud-tr">{engineReady ? 'RS ENGINE ONLINE' : 'RS ENGINE INIT'}</div>
        <div className="auth-welcome-hud hud-bl">{kernelReady ? 'KERNEL · LINKED' : 'KERNEL · SYNCING'}</div>
        <div className="auth-welcome-hud hud-br">SESSION · READY</div>
      </div>

      <div className="auth-welcome-copy">
        <div className="auth-welcome-wordmark">MONSTER HERO</div>
        <div className="auth-welcome-title">
          {isZh ? 'Monster Hero 遥感智能工作台' : 'Monster hero RS Agent Workbench'}
        </div>
        <div className="auth-welcome-sub">
          <span className="auth-welcome-tag">
            {isZh ? '遥感解译 · 空间计量 · 多智能体协同' : 'Remote Sensing · Spatial Analytics · Multi-Agent'}
          </span>
        </div>
        <div className="auth-welcome-meter"><i /></div>
        {ready && (
          <button type="button" className="auth-welcome-enter" onClick={enterWorkbench}>
            <span>{isZh ? '进入工作台' : 'Enter Workbench'}</span>
            <ArrowRight size={16} />
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};
