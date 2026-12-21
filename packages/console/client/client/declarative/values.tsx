/**
 * Smart cell / entry values of the declarative renderer, on `@zhin.js/ui` (ADR 0063 P2).
 * Normal states render as muted badges (D15); raw JSON stays collapsed (D18 第 6 条).
 */
import React, { useState } from 'react';
import {
  Badge,
  Button,
  CodeText,
  ContentStack,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  JsonBlock,
  MediaPreview,
  ProgressMeter,
} from '@zhin.js/ui';
import { ConversationLabel } from '../ui/conversation-picker.js';
import { resolveMediaSrc } from '../mediaSrc.js';
import { useTranslations, type IntlTranslator } from '../ui/intl.js';
import { KIT_MESSAGES } from '../ui/kit-messages.js';
import { ToneBadge } from '../renderer/kit.js';
import { CODE_KEY_PATTERN, classifySemanticStatus, type BadgeTone, type DeclarativeColumnType } from './model.js';

export interface SmartValueOptions {
  readonly type?: DeclarativeColumnType;
  readonly kind?: DeclarativeColumnType;
  readonly copyable?: boolean;
  readonly toneMap?: Readonly<Record<string, BadgeTone>>;
  /** Display text per raw value, already in the viewer's language; the tone still follows the raw value. */
  readonly labels?: Readonly<Record<string, string>>;
}

export interface CopyState {
  /** Key of the value copied last (shows 「已复制」 briefly). */
  readonly copiedKey: string;
  readonly onCopy: (key: string, text: string) => void;
}

const EMPTY = <span className="console-kv-value is-muted" data-empty="">—</span>;

export function CopyValueButton({ copyKey, text, copy, t, label }: {
  readonly copyKey: string;
  readonly text: string;
  readonly copy: CopyState;
  readonly t: IntlTranslator;
  readonly label?: string;
}) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => copy.onCopy(copyKey, text)} data-copy-key={copyKey}>
      {copy.copiedKey === copyKey ? t('已复制') : (label ?? t('复制'))}
    </Button>
  );
}

/** Raw JSON behind a collapsed disclosure (D18 第 6 条: JSON is not shown by default). */
export function JsonValue({ value, t }: { readonly value: unknown; readonly t: IntlTranslator }) {
  return (
    <Disclosure summary={t('查看 JSON')}>
      <JsonBlock value={value} />
    </Disclosure>
  );
}

export function isImageDataUri(value: string): boolean {
  return /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*,/iu.test(value.trim());
}

const IMAGE_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  jpeg: 'jpg',
  jpg: 'jpg',
  pjpeg: 'jpg',
  svg: 'svg',
  'svg+xml': 'svg',
  'x-icon': 'ico',
  'vnd.microsoft.icon': 'ico',
  ico: 'ico',
  'x-ms-bmp': 'bmp',
  bmp: 'bmp',
  tiff: 'tiff',
  tif: 'tiff',
  'x-png': 'png',
};

function sanitizeFilenameHint(hint: string): string {
  const normalized = hint.replace(/[^a-z0-9._-]+/giu, '-');
  let start = 0;
  while (start < normalized.length && normalized[start] === '-') start += 1;
  let end = normalized.length;
  while (end > start && normalized[end - 1] === '-') end -= 1;
  return normalized.slice(start, end) || 'image';
}

function extractPathImageExtension(trimmed: string): string | undefined {
  const qIdx = trimmed.indexOf('?');
  const hIdx = trimmed.indexOf('#');
  const cut = qIdx >= 0 && hIdx >= 0 ? Math.min(qIdx, hIdx) : Math.max(qIdx, hIdx);
  const pathPart = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
  const dotIdx = pathPart.lastIndexOf('.');
  if (dotIdx < 0) return undefined;
  const rawExt = pathPart.slice(dotIdx + 1).toLowerCase();
  if (!/^(?:png|jpe?g|webp|gif|svg|avif|bmp|ico|tiff?)$/u.test(rawExt)) return undefined;
  if (rawExt === 'jpeg') return 'jpg';
  if (rawExt === 'tif') return 'tiff';
  return rawExt;
}

export function guessImageFilename(src: string, hint = 'image'): string {
  const trimmed = src.trim();
  const base = sanitizeFilenameHint(hint);
  const match = /^data:image\/([a-z0-9.+-]+)/iu.exec(trimmed);
  let ext = 'png';
  if (match?.[1]) {
    const sub = match[1].toLowerCase();
    if (IMAGE_MIME_EXTENSIONS[sub]) {
      ext = IMAGE_MIME_EXTENSIONS[sub];
    } else if (sub.includes('svg')) {
      ext = 'svg';
    } else {
      const stripped = sub.replace(/^x-/u, '').split('+')[0] ?? '';
      if (/^[a-z0-9]+$/u.test(stripped)) ext = stripped;
    }
  } else {
    ext = extractPathImageExtension(trimmed) ?? 'png';
  }
  return `${base}.${ext}`;
}

function isLocalOrSameOriginDownloadUrl(trimmed: string): boolean {
  if (/^(?:data:|blob:)/iu.test(trimmed)) return true;
  const isProtocolRelative = trimmed.startsWith('//');
  const hasScheme = isProtocolRelative || /^[a-z][a-z0-9+.-]*:/iu.test(trimmed);
  if (!hasScheme) return true;
  if (typeof location !== 'undefined' && location?.origin) {
    try {
      return new URL(trimmed, location.href).origin === location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

export function triggerImageDownload(src: string, filename: string): void {
  try {
    const trimmed = src.trim();
    if (!trimmed) return;
    const isAllowedScheme = /^(?:data:|blob:|https?:\/\/|\/\/)/iu.test(trimmed) || !/^[a-z][a-z0-9+.-]*:/iu.test(trimmed);
    if (!isAllowedScheme) return;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    const link = document.createElement('a');
    link.href = trimmed;
    if (isLocalOrSameOriginDownloadUrl(trimmed)) {
      link.download = filename;
    } else {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    link.style.display = 'none';
    document.body?.appendChild?.(link);
    link.click?.();
    link.remove?.();
  } catch {
    // download unavailable in restricted / test environments
  }
}

export function ImagePreviewValue({
  src,
  alt,
  copyKey,
  copy,
  t: parentT,
}: {
  readonly src: string;
  readonly alt: string;
  readonly copyKey?: string;
  readonly copy?: CopyState;
  readonly t?: IntlTranslator;
}) {
  const localT = useTranslations(undefined, KIT_MESSAGES);
  const locale = localT.locale;
  const t = parentT ?? localT;
  const [open, setOpen] = useState(false);
  const label = (zh: string, en: string) => {
    const translated = t(zh);
    if (translated !== zh) return translated;
    return locale === 'en' ? en : zh;
  };
  const filename = guessImageFilename(src, alt);
  return (
    <ContentStack direction="row" gap="tight" align="center" data-image-preview="">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label('预览图片', 'Preview image')}
        title={label('点击放大预览', 'Click to enlarge')}
        style={{
          padding: 0,
          border: 'none',
          background: 'transparent',
          cursor: 'zoom-in',
          display: 'inline-flex',
          alignItems: 'center',
        }}
      >
        <img
          src={src}
          alt={alt}
          className="console-media-preview"
          style={{ width: '2.75rem', height: '2.75rem', padding: '0.25rem', objectFit: 'contain' }}
        />
      </button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {label('预览', 'Preview')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-download-image=""
        onClick={() => triggerImageDownload(src, filename)}
      >
        {label('下载', 'Download')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent style={{ maxWidth: 'min(26rem, calc(100vw - 2rem))' }}>
          <DialogHeader>
            <DialogTitle>{label('图片预览', 'Image Preview')}</DialogTitle>
          </DialogHeader>
          <div style={{ display: 'flex', justifyContent: 'center', paddingBlock: '0.5rem' }}>
            <MediaPreview src={src} alt={alt} />
          </div>
          <DialogFooter>
            {copy && copyKey ? (
              <CopyValueButton copyKey={copyKey} text={src} copy={copy} t={t} label={label('复制图片数据', 'Copy data URL')} />
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {label('关闭', 'Close')}
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => triggerImageDownload(src, filename)}>
              {label('下载图片', 'Download Image')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ContentStack>
  );
}

export function renderSmartValue(
  raw: unknown,
  fieldKey: string | undefined,
  copyKey: string,
  copy: CopyState,
  t: IntlTranslator,
  spec?: SmartValueOptions,
): React.ReactNode {
  if (raw === null || raw === undefined || raw === '') return EMPTY;
  const type = spec?.type ?? spec?.kind ?? 'auto';
  if (type === 'conversation') return <ConversationLabel value={raw} />;
  if (type === 'progress') {
    const value = Number(raw);
    return Number.isFinite(value) ? <ProgressMeter value={value} showValue /> : EMPTY;
  }
  if (type === 'boolean' || typeof raw === 'boolean') {
    const on = typeof raw === 'boolean' ? raw : String(raw).toLowerCase() === 'true';
    return <ToneBadge tone="neutral">{on ? t('是') : t('否')}</ToneBadge>;
  }
  if (type === 'badge') {
    const text = String(raw);
    return <ToneBadge tone={spec?.toneMap?.[text] ?? classifySemanticStatus(text) ?? 'neutral'}>{(spec?.labels && Object.prototype.hasOwnProperty.call(spec.labels, text) ? spec.labels[text] : undefined) ?? text}</ToneBadge>;
  }
  if (typeof raw === 'string' && spec?.labels && Object.prototype.hasOwnProperty.call(spec.labels, raw)) {
    return spec.labels[raw];
  }
  if (type === 'datetime') {
    const date = typeof raw === 'number' || typeof raw === 'string' ? new Date(raw) : null;
    if (date && !Number.isNaN(date.getTime())) return <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>;
  }
  if (type === 'json') return <JsonValue value={raw} t={t} />;
  if (type === 'tags' || Array.isArray(raw)) {
    const list = (Array.isArray(raw) ? raw : String(raw).split(',').map(item => item.trim()))
      .filter(item => item !== null && item !== undefined && item !== '');
    if (list.length === 0) return EMPTY;
    if (list.some(item => typeof item === 'object')) return <JsonValue value={list} t={t} />;
    return (
      <ContentStack direction="row" gap="tight">
        {list.map((item, index) => <Badge key={index} variant="secondary">{String(item)}</Badge>)}
      </ContentStack>
    );
  }
  const codeLike = type === 'code' || spec?.copyable === true || (type === 'auto' && fieldKey !== undefined && CODE_KEY_PATTERN.test(fieldKey));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text || text === '-' || text === '—') return EMPTY;
    if (type === 'image' || (type === 'auto' && isImageDataUri(text))) {
      const safeImageSrc = resolveMediaSrc(text, 'image');
      if (safeImageSrc) {
        return <ImagePreviewValue src={safeImageSrc} alt={fieldKey ?? 'image'} copyKey={copyKey} copy={copy} t={t} />;
      }
      if (type === 'image') return text;
    }
    if (type === 'link' || /^https?:\/\/\S+$/iu.test(text)) {
      return (
        <ContentStack direction="row" gap="tight">
          <a className="console-touch" href={text} target="_blank" rel="noopener noreferrer">{text}</a>
          <CopyValueButton copyKey={copyKey} text={text} copy={copy} t={t} />
        </ContentStack>
      );
    }
    if (spec?.toneMap && Object.prototype.hasOwnProperty.call(spec.toneMap, text)) {
      return <ToneBadge tone={spec.toneMap[text]}>{text}</ToneBadge>;
    }
    if (type === 'auto') {
      const tone = classifySemanticStatus(text);
      if (tone !== undefined) return <ToneBadge tone={tone}>{text}</ToneBadge>;
    }
    if (codeLike) {
      return (
        <ContentStack direction="row" gap="tight">
          <CodeText>{text}</CodeText>
          <CopyValueButton copyKey={copyKey} text={text} copy={copy} t={t} />
        </ContentStack>
      );
    }
    return text;
  }
  if (typeof raw === 'number') {
    if (codeLike) {
      return (
        <ContentStack direction="row" gap="tight">
          <CodeText>{String(raw)}</CodeText>
          <CopyValueButton copyKey={copyKey} text={String(raw)} copy={copy} t={t} />
        </ContentStack>
      );
    }
    return String(raw);
  }
  if (typeof raw === 'object' && !React.isValidElement(raw)) return <JsonValue value={raw} t={t} />;
  return raw as React.ReactNode;
}

/**
 * Splits a row for an automatic card: shown fields, and the technical ones (ID-like keys, objects)
 * that go behind 「技术详情」 (D18 第 6 条).
 */
export function splitTechnicalFields(row: Readonly<Record<string, unknown>>): { readonly shown: [string, unknown][]; readonly technical: [string, unknown][] } {
  const shown: [string, unknown][] = [];
  const technical: [string, unknown][] = [];
  for (const entry of Object.entries(row)) {
    const [key, value] = entry;
    if (/(?:^id$|Id$|_id$|Key$|^key$)/u.test(key) || (value !== null && typeof value === 'object')) technical.push(entry);
    else shown.push(entry);
  }
  return { shown, technical };
}
