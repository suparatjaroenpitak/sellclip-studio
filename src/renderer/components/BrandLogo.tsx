import React from 'react';

export const BrandLogo: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="SellClip Studio Logo"
  >
    <defs>
      <linearGradient id="sellclipGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
        <stop stopColor="#0f766e" />
        <stop offset="0.55" stopColor="#0d9488" />
        <stop offset="1" stopColor="#10b981" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="36" height="36" rx="11" fill="url(#sellclipGrad)" />
    <path
      d="M15.5 13.5L27.5 20L15.5 26.5V13.5Z"
      fill="#ffffff"
      stroke="#ffffff"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <circle cx="29.5" cy="11.5" r="3" fill="#fbbf24" />
  </svg>
);
