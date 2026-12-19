export function BirdNetLogo({ className = 'h-9 w-9' }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="bn-logo-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#065f46" />
          <stop offset="55%" stopColor="#064e3b" />
          <stop offset="100%" stopColor="#022c22" />
        </linearGradient>
        <linearGradient id="bn-logo-amber" x1="10" y1="36" x2="54" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#fde68a" />
        </linearGradient>
        <linearGradient id="bn-logo-bird" x1="16" y1="14" x2="48" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef3c7" />
          <stop offset="100%" stopColor="#fbbf24" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="15"
        fill="url(#bn-logo-bg)"
        stroke="#10b981"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <circle cx="44" cy="20" r="9" stroke="#34d399" strokeOpacity="0.3" strokeWidth="1.4" />
      <circle cx="44" cy="20" r="14" stroke="#34d399" strokeOpacity="0.18" strokeWidth="1.2" />
      <g fill="url(#bn-logo-amber)" opacity="0.94">
        <rect x="10" y="45" width="3.2" height="7" rx="1.6" />
        <rect x="15.5" y="41" width="3.2" height="11" rx="1.6" />
        <rect x="21" y="38" width="3.2" height="14" rx="1.6" />
        <rect x="26.5" y="42" width="3.2" height="10" rx="1.6" />
        <rect x="32" y="36" width="3.2" height="16" rx="1.6" />
        <rect x="37.5" y="40" width="3.2" height="12" rx="1.6" />
        <rect x="43" y="43" width="3.2" height="9" rx="1.6" />
        <rect x="48.5" y="45.5" width="3.2" height="6.5" rx="1.6" />
      </g>
      <path
        d="M14 35.5C19 34 23 30.5 26.5 26C29.5 22 33 17.5 38 17.5C40.6 17.5 42.5 18.7 43.7 20.3L48.5 19.2L44.8 22.8C44.5 27.6 41.2 32.5 35.4 34.8C30.4 36.8 24.4 37.2 19 38.6L12.5 40.5L16.2 36.8L14 35.5Z"
        fill="url(#bn-logo-bird)"
      />
      <path
        d="M25.5 29.5C29.5 27.2 33.8 26.2 38.2 26.4C35.2 29.8 31.2 31.8 26.5 32.2L25.5 29.5Z"
        fill="#065f46"
        fillOpacity="0.55"
      />
      <circle cx="40.3" cy="20.6" r="1.15" fill="#022c22" />
    </svg>
  );
}
