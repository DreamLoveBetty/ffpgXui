interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Flat solid G2 · f monogram brand mark (no gradients).
 */
export function BrandMark({ size = 32, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      data-brand-mark="g2"
      className={className}
    >
      <rect
        x="29.5"
        y="29.5"
        width="453"
        height="453"
        rx="106.5"
        ry="106.5"
        fill="#FFFFFF"
        stroke="#E5E7EB"
        strokeWidth="3"
      />
      <path
        d="M 240 376 V 196 A 60 60 0 0 1 300 136 H 324"
        fill="none"
        stroke="#111827"
        strokeWidth="64"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="176"
        y1="254"
        x2="328"
        y2="254"
        stroke="#EA580C"
        strokeWidth="64"
        strokeLinecap="round"
      />
    </svg>
  );
}
