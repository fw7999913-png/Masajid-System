// Clean linear SVG icon set for the Rafid Sorting Station (0 emojis).
import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function base(size = 18, rest?: SVGProps<SVGSVGElement>): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...rest,
  }
}

export function IconShieldCheck({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M12 3l7 3v5.5c0 4.5-3 8.1-7 9.5-4-1.4-7-5-7-9.5V6l7-3z" />
      <path d="M9 12.2l2.1 2.1 4-4.2" />
    </svg>
  )
}

export function IconPackage({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M12 2.8l8 4.4v9.6l-8 4.4-8-4.4V7.2l8-4.4z" />
      <path d="M12 12l8-4.8" />
      <path d="M12 12v9.2" />
      <path d="M12 12L4 7.2" />
    </svg>
  )
}

export function IconSliders({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M4 7h10" />
      <path d="M18 7h2" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 17h4" />
      <path d="M12 17h8" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  )
}

export function IconLayers({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z" />
      <path d="M3 12l9 4.5 9-4.5" />
      <path d="M3 16.5L12 21l9-4.5" />
    </svg>
  )
}

export function IconFocus({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M4 8V6a2 2 0 0 1 2-2h2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v2" />
      <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
      <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export function IconGrid({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </svg>
  )
}

export function IconStar({ size = 16, filled = false, ...rest }: IconProps & { filled?: boolean }) {
  return (
    <svg
      {...base(size, {
        ...rest,
        fill: filled ? 'currentColor' : 'none',
      })}
    >
      <path d="M12 3.2l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 16.72l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86L12 3.2z" />
    </svg>
  )
}

export function IconEyeOff({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2.5 2.5 0 0 0 3.3 3.3" />
      <path d="M9.9 5.2A9.9 9.9 0 0 1 12 5c5.2 0 9.1 4.2 10 7-.4 1.3-1.4 3-2.9 4.3" />
      <path d="M6.4 6.5C4.2 8 2.7 10.2 2 12c.9 2.8 4.8 7 10 7 1.4 0 2.7-.3 3.9-.8" />
    </svg>
  )
}

export function IconLock({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

export function IconCheck({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, { ...rest, strokeWidth: 2.3 })}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

export function IconCheckCircle({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.2l2.3 2.3 4.8-5" />
    </svg>
  )
}

export function IconAlert({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4.5" />
      <path d="M12 16h.01" />
    </svg>
  )
}

export function IconDownload({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M12 4v11" />
      <path d="M7.5 10.5L12 15l4.5-4.5" />
      <path d="M4 19h16" />
    </svg>
  )
}

export function IconFileText({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </svg>
  )
}

export function IconCopy({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.2A2.2 2.2 0 0 1 7.2 4H15" />
    </svg>
  )
}

export function IconChevronRight({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  )
}

export function IconChevronLeft({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M14.5 6l-6 6 6 6" />
    </svg>
  )
}

export function IconClose({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  )
}

export function IconEdit({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M4 20h4l10.2-10.2a1.8 1.8 0 0 0 0-2.55l-1.45-1.45a1.8 1.8 0 0 0-2.55 0L4 16v4z" />
      <path d="M12.5 7.5l4 4" />
    </svg>
  )
}

export function IconTrash({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M4 7h16" />
      <path d="M9.5 7V4.5A1.5 1.5 0 0 1 11 3h2a1.5 1.5 0 0 1 1.5 1.5V7" />
      <path d="M6.5 7l1 12.2A2 2 0 0 0 9.5 21h5a2 2 0 0 0 2-1.8L17.5 7" />
    </svg>
  )
}

export function IconMessage({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
    </svg>
  )
}

export function IconCompare({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <rect x="3" y="5" width="7.5" height="14" rx="2" />
      <rect x="13.5" y="5" width="7.5" height="14" rx="2" />
      <path d="M12 3v18" />
    </svg>
  )
}

export function IconFolder({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...base(size, rest)}>
      <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  )
}
