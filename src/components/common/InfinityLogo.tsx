import React from 'react';

interface InfinityLogoProps {
  size?: number;
  animate?: boolean;
  className?: string;
}

export const InfinityLogo: React.FC<InfinityLogoProps> = ({
  size = 32,
  animate = false,
  className = '',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="INFINITY AI Logo"
    >
      {/* Outer monitor bezel */}
      <rect
        x="4"
        y="8"
        width="56"
        height="40"
        rx="5"
        fill="#0B1930"
        stroke="#25344A"
        strokeWidth="2.4"
      />
      {/* Deep near-black screen surface */}
      <rect x="8.5" y="12.5" width="47" height="31" rx="2.5" fill="#080B12" />
      {/* Base infinity path */}
      <path
        d="M22.5 34C18.9101 34 16 31.3137 16 28C16 24.6863 18.9101 22 22.5 22C26.5 22 29.5 26 32 28C34.5 30 37.5 34 41.5 34C45.0899 34 48 31.3137 48 28C48 24.6863 45.0899 22 41.5 22C37.5 22 34.5 26 32 28C29.5 30 26.5 34 22.5 34Z"
        stroke="#25344A"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Electric blue active infinity loop */}
      <path
        d="M22.5 34C18.9101 34 16 31.3137 16 28C16 24.6863 18.9101 22 22.5 22C26.5 22 29.5 26 32 28C34.5 30 37.5 34 41.5 34C45.0899 34 48 31.3137 48 28C48 24.6863 45.0899 22 41.5 22C37.5 22 34.5 26 32 28C29.5 30 26.5 34 22.5 34Z"
        stroke="#397BFF"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={animate ? 'infinity-flow' : undefined}
      />
      {/* Monitor neck & stand */}
      <line x1="32" y1="48" x2="32" y2="54" stroke="#25344A" strokeWidth="3" />
      <path d="M22 54H42" stroke="#A6B2C5" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
};
