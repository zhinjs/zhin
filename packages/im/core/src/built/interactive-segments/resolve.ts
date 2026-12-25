import type { MessageElement, SendContent } from '../../types.js';
import { segment } from '../../utils.js';
import { KeyboardSegment } from './keyboard-segment.js';
import {
  KEYBOARD_SEGMENT_TYPE,
  type ButtonData,
  type InteractivePolicy,
  type KeyboardSegmentData,
  isKeyboardSegment,
} from './types.js';

function asKeyboardData(item: unknown): KeyboardSegmentData | null {
  if (item instanceof KeyboardSegment) return item.data;
  if (isKeyboardSegment(item)) return item.data as KeyboardSegmentData;
  return null;
}

function toKeyboardElement(data: KeyboardSegmentData): MessageElement {
  return { type: KEYBOARD_SEGMENT_TYPE, data };
}

function asArray(content: SendContent): SendContent[] {
  return Array.isArray(content) ? content.flatMap(item => asArray(item)) : [content];
}

function packSegments(out: SendContent[]): SendContent {
  if (out.length === 0) return { type: 'text', data: { text: '' } };
  if (out.length === 1) return out[0]!;
  return out;
}

/**
 * keyboard 的有效 fallback 映射：显式 `fallback.map` 优先；否则按按钮顺序
 * 自动编号（与 {@link renderKeyboardAsText} 一致）；disabled 不产生可执行映射。
 */
export function effectiveKeyboardFallbackMap(data: KeyboardSegmentData): Record<string, string> {
  const buttons = data.rows.flat();
  const enabled = new Set(buttons.filter(button => !button.disabled).map(button => button.payload));
  // Disabling one presentation does not disable another explicitly enabled button for the same action.
  const disabledOnly = new Set(buttons.filter(button => button.disabled && !enabled.has(button.payload)).map(button => button.payload));
  const map = data.fallback?.map ?? {};
  if (Object.keys(map).length > 0 || data.fallback?.numbering === 'own') return Object.fromEntries(Object.entries(map).filter(([, payload]) => !disabledOnly.has(payload)));
  const out: Record<string, string> = {};
  buttons.forEach((btn, idx) => {
    if (!btn.disabled) out[String(idx + 1)] = btn.payload;
  });
  return out;
}

/** Publishes a keyboard's numbers when it goes out as text and returns the numbers to print. */
export type RememberKeyboardNumbers = (
  map: Record<string, string>,
  /**
   * The plugin resolves these numbers itself (`fallback.numbering: 'own'`): they are never reassigned.
   * The value names what the card belongs to (`prefix:session` of its payloads).
   */
  own?: string,
) => Record<string, string> | void;

/** The numbers to print for a keyboard: its own ones as written, otherwise what `remember` allocates. */
export function publishKeyboardNumbers(data: KeyboardSegmentData, remember?: RememberKeyboardNumbers): Record<string, string> | undefined {
  const map = effectiveKeyboardFallbackMap(data);
  if (data.fallback?.numbering === 'own') {
    // One game keeps one card: some payloads carry the turn as `<session>@<revision>`.
    const rawCard = (data.rows.flat()[0]?.payload ?? '').split(':', 2).join(':');
    const atIdx = rawCard.lastIndexOf('@');
    const ownCard = atIdx > rawCard.indexOf(':') ? rawCard.slice(0, atIdx) : rawCard;
    remember?.(map, ownCard);
    return map;
  }
  const remembered = remember?.(map);
  return remembered && typeof remembered === 'object' && !Array.isArray(remembered) ? remembered : undefined;
}

/** Enabled buttons an own-numbered keyboard offers by label alone. */
export function unnumberedButtons(data: KeyboardSegmentData, map: Readonly<Record<string, string>>): ButtonData[] {
  if (data.fallback?.numbering !== 'own') return [];
  const numbered = new Set(Object.values(map));
  return data.rows.flat().filter(button => !button.disabled && !numbered.has(button.payload));
}

/** 收集 content 中所有 keyboard 段的有效 fallback 映射（文本降级前调用）。 */
export function collectKeyboardFallbackMaps(
  content: SendContent | undefined,
): Record<string, string>[] {
  if (content == null) return [];
  const maps: Record<string, string>[] = [];
  for (const item of asArray(content)) {
    if (typeof item === 'string') continue;
    const data = asKeyboardData(item);
    if (data) maps.push(effectiveKeyboardFallbackMap(data));
  }
  return maps;
}

/** A disabled button on an endpoint that cannot draw it as one. */
export function disabledButtonText(button: ButtonData): string {
  return `— ${button.label} (不可用)`;
}

/** keyboard 段 → 编号文本（'text' 策略端点的中央降级渲染）。 */
export function renderKeyboardAsText(data: KeyboardSegmentData, allocatedMap?: Readonly<Record<string, string>>): string {
  const lines: string[] = [];
  const flat = data.rows.flat();
  const entries = Object.entries(allocatedMap ?? effectiveKeyboardFallbackMap(data)).sort(([a], [b]) => Number(a) - Number(b));
  if (data.fallback?.text) lines.push(data.fallback.text);
  const unnumbered = unnumberedButtons(data, Object.fromEntries(entries));
  if (data.fallback?.layout === 'none') {
    if (data.fallback.hint) lines.push(data.fallback.hint);
    return lines.join('\n');
  }
  if (data.fallback?.layout === 'inline' && (entries.length || unnumbered.length)) {
    if (data.fallback.hint) lines.push(data.fallback.hint);
    lines.push([...entries.map(([key, payload]) => {
      const label = flat.find((b) => !b.disabled && b.payload === payload)?.label.trim() ?? '·';
      return `${key}. ${label}`;
    }), ...unnumbered.map(button => button.label.trim())].join('  '));
    for (const button of flat) if (button.disabled) lines.push(disabledButtonText(button));
    return lines.join('\n');
  }
  if (!entries.length && !unnumbered.length) {
    lines.push('当前无可用操作。');
  } else if (data.fallback?.hint) {
    lines.push(data.fallback.hint);
  } else if (entries.length) {
    lines.push('请选择（回复数字）：');
  }
  for (const [key, payload] of entries) {
    const btn = flat.find((b) => !b.disabled && b.payload === payload);
    const label = btn?.label ?? '·';
    lines.push(`${key}. ${label}`);
  }
  for (const button of unnumbered) lines.push(button.label);
  for (const button of flat) if (button.disabled) lines.push(disabledButtonText(button));
  return lines.join('\n');
}

export function hasKeyboardSegment(content: SendContent | undefined): boolean {
  if (content == null) return false;
  return asArray(content).some((item) => {
    if (typeof item === 'string') return false;
    return item instanceof KeyboardSegment || isKeyboardSegment(item);
  });
}

/** 按 Adapter interactivePolicy 将 keyboard 段转为 native 保留或文本降级 */
export function resolveKeyboardSegments(
  content: SendContent,
  policy: InteractivePolicy,
): SendContent {
  if (!hasKeyboardSegment(content)) return content;

  const items = asArray(content);
  const out: SendContent[] = [];

  for (const item of items) {
    if (typeof item === 'string') {
      out.push(item);
      continue;
    }
    const data = item instanceof KeyboardSegment
      ? item.data
      : isKeyboardSegment(item)
        ? (item.data as KeyboardSegmentData)
        : null;
    if (!data) {
      out.push(item);
      continue;
    }
    if (policy === 'native') {
      out.push(toKeyboardElement(data));
      continue;
    }
    out.push(segment.text(renderKeyboardAsText(data)));
  }

  return packSegments(out);
}
