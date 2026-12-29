import React from 'react';

interface MonsterHeroIconProps {
  size?: number;
}

/** Authentic Monster Hero GIS Agent emblem (deep navy chip frame + glowing cyan M monogram). */
export const MonsterHeroIcon: React.FC<MonsterHeroIconProps> = ({ size = 36 }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="mh_bg" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D2238" />
          <stop offset="100%" stopColor="#050D18" />
        </linearGradient>
        <linearGradient id="mh_frame" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id="mh_m" x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4DFBFF" />
          <stop offset="100%" stopColor="#00D4FF" />
        </linearGradient>
        <filter id="mh_glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {/* Outer cyan-steel rounded tile matching Monster Hero agent.png */}
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#mh_bg)" stroke="url(#mh_frame)" strokeWidth="3.5" />
      <rect x="7" y="7" width="50" height="50" rx="10" fill="none" stroke="rgba(56,189,248,0.22)" strokeWidth="1.2" />
      {/* Bold glowing geometric cyan M */}
      <path
        d="M16 46V19.5C16 18.1 17.6 17.3 18.8 18.1L32 29.4L45.2 18.1C46.4 17.3 48 18.1 48 19.5V46H41.2V29.6L33.3 36.4C32.5 37.1 31.5 37.1 30.7 36.4L22.8 29.6V46H16Z"
        fill="url(#mh_m)"
        filter="url(#mh_glow)"
      />
    </svg>
  );
};
