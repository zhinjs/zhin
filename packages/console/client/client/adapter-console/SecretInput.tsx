import { useState } from 'react';
import { Input, type InputProps } from '@zhin.js/console-ui';
import { cn } from '../console-utils/cn.js';

export interface SecretInputProps extends Omit<InputProps, 'type'> {
  /** Accessible label for the toggle button when the secret is hidden (default: "显示密钥"). */
  readonly showLabel?: string;
  /** Accessible label for the toggle button when the secret is visible (default: "隐藏密钥"). */
  readonly hideLabel?: string;
  /** Optional className for the wrapper element. */
  readonly wrapperClassName?: string;
}

/**
 * Returns true when `value` looks like a server-masked secret placeholder
 * (e.g. `••••••`, `••••••••`, `***`, `sk-***123`), so the reveal button stays
 * disabled instead of misleading the user into expecting it to unmask.
 */
export function isMaskedSecretValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return trimmed.includes('••••') || trimmed.includes('***') || /^[•*]{4,}$/u.test(trimmed);
}

function EyeIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </svg>
  );
}

/**
 * Revealable password / secret input shared across adapter account forms.
 * Defaults to hidden (`type="password"`) and disables reveal when the input
 * is disabled or holds a masked placeholder value.
 */
export function SecretInput({
  className,
  style,
  wrapperClassName,
  disabled,
  value,
  defaultValue,
  showLabel = '显示密钥',
  hideLabel = '隐藏密钥',
  ...props
}: SecretInputProps) {
  const [revealed, setRevealed] = useState(false);
  const masked = isMaskedSecretValue(value ?? defaultValue);
  const toggleDisabled = Boolean(disabled) || masked;
  const effectiveRevealed = revealed && !toggleDisabled;

  return (
    <div
      data-slot="secret-input"
      className={cn('relative flex w-full items-center', wrapperClassName)}
      style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%' }}
    >
      <Input
        {...props}
        type={effectiveRevealed ? 'text' : 'password'}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        className={cn('pr-9', className)}
        style={{ ...style, width: '100%', paddingRight: 36 }}
      />
      <button
        type="button"
        data-slot="secret-input-toggle"
        aria-label={effectiveRevealed ? hideLabel : showLabel}
        aria-pressed={effectiveRevealed}
        disabled={toggleDisabled}
        tabIndex={toggleDisabled ? -1 : 0}
        onClick={() => {
          if (!toggleDisabled) {
            setRevealed((prev) => !prev);
          }
        }}
        className={cn(
          'absolute right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors',
          toggleDisabled
            ? 'cursor-not-allowed opacity-40'
            : 'hover:bg-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        )}
        style={{
          position: 'absolute',
          right: 6,
          top: '50%',
          transform: 'translateY(-50%)',
          width: 28,
          height: 28,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 6,
        }}
      >
        {effectiveRevealed ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  );
}
