import type { ReactElement } from 'react';

export interface SatoriIconProps {
  readonly className?: string;
  readonly strokeWidth?: number | string;
}

function Svg({
  className,
  strokeWidth = '1.75',
  children,
}: SatoriIconProps & { readonly children: ReactElement | readonly ReactElement[] }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Satori multi-platform protocol emblem icon. */
export function IconSatori({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v4" />
      <path d="M12 18v4" />
      <path d="m4.93 4.93 2.83 2.83" />
      <path d="m16.24 16.24 2.83 2.83" />
      <path d="M2 12h4" />
      <path d="M18 12h4" />
      <path d="m4.93 19.07 2.83-2.83" />
      <path d="m16.24 7.76 2.83-2.83" />
    </Svg>
  );
}

export function IconPlus({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Svg>
  );
}

export function IconRefresh({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M8 16H3v5" />
    </Svg>
  );
}

export function IconPlay({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <polygon points="6 3 20 12 6 21 6 3" />
    </Svg>
  );
}

export function IconSquare({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="14" height="14" x="5" y="5" rx="2" />
    </Svg>
  );
}

export function IconActivity({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />
    </Svg>
  );
}

export function IconLock({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </Svg>
  );
}

export function IconWebhook({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2" />
      <path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06" />
      <path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8" />
    </Svg>
  );
}

export function IconRadio({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
      <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
      <circle cx="12" cy="12" r="2" />
      <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
      <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
    </Svg>
  );
}

export function IconMessage({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </Svg>
  );
}

export function IconServer({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="20" height="8" x="2" y="2" rx="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" />
      <line x1="6" x2="6.01" y1="6" y2="6" />
      <line x1="6" x2="6.01" y1="18" y2="18" />
    </Svg>
  );
}

export function IconCopy({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Svg>
  );
}

export function IconCheck({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function IconPencil({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </Svg>
  );
}

export function IconKeyRound({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
      <circle cx="16.5" cy="7.5" r=".5" />
    </Svg>
  );
}

export function IconTrash({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </Svg>
  );
}

export function IconExternalLink({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </Svg>
  );
}

export function IconEye({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconEyeOff({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </Svg>
  );
}

export function IconDownload({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </Svg>
  );
}

export function IconUpload({ className, strokeWidth }: SatoriIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" x2="12" y1="3" y2="15" />
    </Svg>
  );
}
