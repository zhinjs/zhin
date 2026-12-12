import type { ReactElement } from 'react';

export interface DingtalkIconProps {
  readonly className?: string;
  readonly strokeWidth?: number | string;
}

function Svg({
  className,
  strokeWidth = '1.75',
  children,
}: DingtalkIconProps & { readonly children: ReactElement | readonly ReactElement[] }) {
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

/** DingTalk enterprise emblem icon. */
export function IconDingtalk({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M5 6.5c3.5 1.8 9.2 3.2 14.5 3.8-1.4 3.4-4 6.2-7.1 8l1.6-3.7H9.6l1.7-3.4C8.4 10.4 6.2 8.7 5 6.5Z" />
      <path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z" />
    </Svg>
  );
}

export function IconPlus({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Svg>
  );
}

export function IconRefresh({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M8 16H3v5" />
    </Svg>
  );
}

export function IconPlay({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <polygon points="6 3 20 12 6 21 6 3" />
    </Svg>
  );
}

export function IconSquare({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="14" height="14" x="5" y="5" rx="2" />
    </Svg>
  );
}

export function IconActivity({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />
    </Svg>
  );
}

export function IconShield({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function IconWebhook({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2" />
      <path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06" />
      <path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8" />
    </Svg>
  );
}

export function IconRadio({ className, strokeWidth }: DingtalkIconProps) {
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

export function IconMessage({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </Svg>
  );
}

export function IconCopy({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Svg>
  );
}

export function IconCheck({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function IconPencil({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </Svg>
  );
}

export function IconTrash({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </Svg>
  );
}

export function IconExternalLink({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </Svg>
  );
}

export function IconCloud({ className, strokeWidth }: DingtalkIconProps) {
  return (
    <Svg className={className} strokeWidth={strokeWidth}>
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </Svg>
  );
}
