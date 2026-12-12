import type { ReactElement } from 'react';

interface IconProps {
  readonly className?: string;
  readonly strokeWidth?: number | string;
}

function Svg({ className, strokeWidth = '1.75', children }: IconProps & { readonly children: ReactElement | readonly ReactElement[] }) {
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

export function IconQqBrand({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M12 3c-3.8 0-6.5 2.7-6.5 6.4 0 1.4.3 2.5.7 3.4-.9 1.2-1.5 2.6-1.5 3.9 0 .9.5 1.4 1.2 1.2.6-.2 1.2-.8 1.7-1.6.9 1.1 2.4 1.8 4.4 1.8s3.5-.7 4.4-1.8c.5.8 1.1 1.4 1.7 1.6.7.2 1.2-.3 1.2-1.2 0-1.3-.6-2.7-1.5-3.9.4-.9.7-2 .7-3.4C18.5 5.7 15.8 3 12 3z" />
      <path d="M9.5 18.2c-.8.7-1.5 1.7-1.5 2.3 0 .4.5.5 1.3.5h5.4c.8 0 1.3-.1 1.3-.5 0-.6-.7-1.6-1.5-2.3" />
      <path d="M9.8 9.2h.01" />
      <path d="M14.2 9.2h.01" />
    </Svg>
  );
}

export function IconCheckCircle({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function IconPlus({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><path d="M5 12h14" /><path d="M12 5v14" /></Svg>;
}

export function IconRefresh({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M8 16H3v5" />
    </Svg>
  );
}

export function IconPlay({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><polygon points="6 3 20 12 6 21 6 3" /></Svg>;
}

export function IconSquare({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><rect width="14" height="14" x="5" y="5" rx="2" /></Svg>;
}

export function IconTrash({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </Svg>
  );
}

export function IconQrCode({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="5" height="5" x="3" y="3" rx="1" />
      <rect width="5" height="5" x="16" y="3" rx="1" />
      <rect width="5" height="5" x="3" y="16" rx="1" />
      <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
      <path d="M21 21v.01" />
      <path d="M12 7v3a2 2 0 0 1-2 2H7" />
      <path d="M3 12h.01" />
      <path d="M12 3h.01" />
      <path d="M12 16v.01" />
      <path d="M16 12h1" />
      <path d="M21 12v.01" />
      <path d="M12 21v-1" />
    </Svg>
  );
}

export function IconShield({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </Svg>
  );
}

export function IconActivity({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" /></Svg>;
}

export function IconServer({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="20" height="8" x="2" y="2" rx="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" />
      <line x1="6" x2="6.01" y1="6" y2="6" />
      <line x1="6" x2="6.01" y1="18" y2="18" />
    </Svg>
  );
}

export function IconUsers({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}

export function IconMessage({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /></Svg>;
}

export function IconCopy({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Svg>
  );
}

export function IconExternalLink({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </Svg>
  );
}

export function IconZap({ className, strokeWidth }: IconProps) {
  return <Svg className={className} strokeWidth={strokeWidth}><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" /></Svg>;
}

export function IconWrench({ className, strokeWidth }: IconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </Svg>
  );
}
