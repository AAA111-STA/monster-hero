import React from 'react';

interface AgentBrandIconProps {
  id: string;
  size?: number;
  monochrome?: boolean;
}

const OFFICIAL_ICON_MAP: Record<string, string> = {
  // 全部图标均为官方原版资源：
  // - deepseek-harness：DeepSeek Harness 桌面端 resources/icon.png（黑色大鲸鱼）
  // - kimi：Kimi 桌面端 Kimi.exe 内嵌官方应用图标（黑底白 K 蓝点）
  // - doubao：豆包客户端 D:\Doubao\icon.ico 官方应用图标
  // - antigravity：Antigravity IDE.exe 官方应用图标
  // - qoder：Qoder.exe 官方应用图标
  // - trae：Trae 官方绿色像素 LOGO（国内版 trae.cn 品牌）
  // - zcode：ZCode resources/icon.png 官方图标
  // - claude / codex：官方品牌矢量图标
  'deepseek-harness': '/agent-icons/deepseek-harness.png',
  codex: '/agent-icons/codex.svg',
  claude: '/agent-icons/claude.svg',
  antigravity: '/agent-icons/antigravity.png',
  trae: '/agent-icons/trae.png',
  qoder: '/agent-icons/qoder.png',
  kimi: '/agent-icons/kimi.png',
  doubao: '/agent-icons/doubao.png',
  zcode: '/agent-icons/zcode.png',
};

/**
 * Official brand icons extracted from the installed official desktop clients
 * (Codex, Claude Code, Antigravity, Trae CN, Qoder, Kimi, Doubao, ZCode, DeepSeek Harness).
 */
export const AgentBrandIcon: React.FC<AgentBrandIconProps> = ({ id, size = 16, monochrome = false }) => {
  const src = OFFICIAL_ICON_MAP[id];
  if (src) {
    const isRoundRaster = id === 'trae' || id === 'doubao' || id === 'zcode' || id === 'deepseek-harness' || id === 'antigravity' || id === 'kimi' || id === 'qoder';
    return (
      <img
        src={src}
        alt={id}
        width={size}
        height={size}
        draggable={false}
        style={{
          width: size,
          height: size,
          objectFit: 'contain',
          display: 'block',
          flexShrink: 0,
          borderRadius: isRoundRaster ? Math.max(3, Math.round(size * 0.22)) : 0,
          // 官方品牌图标保留原厂配色：不做灰度化，避免被渲染成黑色 / 灰块
          filter: monochrome ? 'opacity(0.45)' : undefined,
        }}
      />
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="8" stroke={monochrome ? 'currentColor' : '#94A3B8'} strokeWidth="1.8" />
      <path d="M9 12h6M12 9v6" stroke={monochrome ? 'currentColor' : '#94A3B8'} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
};
