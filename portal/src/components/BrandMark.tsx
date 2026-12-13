export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* Dec 13 sculpted Winged-H arms with modular air gaps */}
      <path
        d="M8 15L22 23V41L8 49V15Z"
        fill="var(--accent)"
        opacity="0.92"
      />
      <path
        d="M56 15L42 23V41L56 49V15Z"
        fill="var(--ink)"
        opacity="0.9"
      />
      {/* Central 3D-segmented spherical globe */}
      <circle
        cx="32"
        cy="32"
        r="11.5"
        fill="var(--accent-wash)"
        stroke="var(--accent)"
        strokeWidth="2.2"
      />
      <ellipse
        cx="32"
        cy="32"
        rx="5.6"
        ry="11.5"
        stroke="var(--accent)"
        strokeWidth="1.5"
      />
      <line x1="20.8" y1="32" x2="43.2" y2="32" stroke="var(--accent)" strokeWidth="1.5" />
      <line x1="22.8" y1="26.5" x2="41.2" y2="26.5" stroke="var(--accent)" strokeWidth="1.2" />
      <line x1="22.8" y1="37.5" x2="41.2" y2="37.5" stroke="var(--accent)" strokeWidth="1.2" />
    </svg>
  );
}
