import { resolvePayloadFromText } from '@zhin.js/core';
import { normalizeChoiceLabel } from './choice-label.js';

/**
 * 从 QQ 指令预填 / 数字 fallback / 按钮文字解析游戏 payload。按钮文字按
 * {@link buildChoiceFallbackMap} 的同一规则归一化（去 emoji / 空白、不区分大小写）。
 */
export function resolveGameTextPayload(
  raw: string,
  map?: Record<string, string>,
): string | undefined {
  const resolved = resolvePayloadFromText(raw, map);
  if (resolved !== undefined || !map) return resolved;
  const key = normalizeChoiceLabel(raw);
  return key && Object.hasOwn(map, key) ? map[key] : undefined;
}

/**
 * 文本能否命中 `map` 里的某个选项（序号或按钮文字）。fallback 映射的键与会话 id 无关，
 * 中间件可用占位 id 建一份「可能用到的全部选项」映射先判：命中不了就放行，不必为每条
 * 普通聊天查一次会话表。
 */
export function matchesGameTextFallback(
  raw: string,
  map: Readonly<Record<string, string>>,
): boolean {
  const payload = resolveGameTextPayload(raw, map as Record<string, string>);
  return payload !== undefined && Object.values(map).includes(payload);
}
