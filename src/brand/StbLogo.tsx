import { useId } from 'react';

interface StbMarkProps {
  size?: number;
  className?: string;
  title?: string;
  bare?: boolean;
}

export function StbMark({ size = 38, className = '', title = 'STB', bare = false }: StbMarkProps) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      className={`stb-mark ${className}`}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label={title}
    >
      {!bare && <rect x="1" y="1" width="46" height="46" rx="12" fill="var(--logo-tile, #13191f)" stroke="var(--border-strong, #2d3741)" />}
      <rect
        x="17.2"
        y="9.8"
        width="13.6"
        height="7.2"
        rx="2.4"
        fill="none"
        stroke="var(--accent, #f2a900)"
        strokeWidth="3.1"
      />
      <path
        d="M10.5 15h27a3.5 3.5 0 0 1 3.5 3.5v17a3.5 3.5 0 0 1-3.5 3.5h-27A3.5 3.5 0 0 1 7 35.5v-17a3.5 3.5 0 0 1 3.5-3.5Z"
        fill="var(--accent, #f2a900)"
      />
      <path d="M7.5 23.2h33" stroke="#11161b" strokeOpacity=".34" strokeWidth="1.8" />
      <rect x="20" y="21" width="8" height="5.2" rx="1.3" fill="#11161b" />
      <g fill="#11161b">
        <rect x="16.5" y="29" width="3" height="6" rx="1" />
        <rect x="22.5" y="27" width="3" height="8" rx="1" />
        <rect x="28.5" y="30" width="3" height="5" rx="1" />
      </g>
      <defs>
        <linearGradient id={`sheen-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fff" stopOpacity=".16" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M10.5 16.5h27a2 2 0 0 1 2 2V22h-31v-3.5a2 2 0 0 1 2-2Z" fill={`url(#sheen-${id})`} />
    </svg>
  );
}

export function StbWordmark({ subtitle = 'SKULKS TOOL BOX', size = 38 }: { subtitle?: string; size?: number }) {
  return (
    <span className="brand-lockup">
      <StbMark size={size} />
      <span className="brand-copy">
        <strong>STB</strong>
        <small>{subtitle}</small>
      </span>
    </span>
  );
}
