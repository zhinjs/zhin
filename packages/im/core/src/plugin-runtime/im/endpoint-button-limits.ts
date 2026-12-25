import type { EndpointInteractiveLimits } from '@zhin.js/adapter';
import { isInteractivePayload } from '../../built/interactive-segments/action.js';
import { disabledButtonText, effectiveKeyboardFallbackMap, publishKeyboardNumbers, renderKeyboardAsText, unnumberedButtons, type RememberKeyboardNumbers } from '../../built/interactive-segments/resolve.js';
import { isKeyboardSegment, type ButtonData, type KeyboardSegmentData } from '../../built/interactive-segments/types.js';
import { MORE_OPTIONS_HINT } from './outbound-segments.js';

type Remember = RememberKeyboardNumbers;

/**
 * Applies what one Endpoint reports it can carry (`EndpointInteractiveLimits`): buttons it can show
 * stay buttons, the rest become numbered text whose numbers are remembered like a text keyboard's.
 * `maxButtons` counts the whole message, so its keyboards are joined and numbered together.
 */
export function applyEndpointInteractiveLimits(
  payload: unknown,
  limits: EndpointInteractiveLimits | undefined,
  remember?: Remember,
): unknown {
  if (!limits || !Array.isArray(payload) || !payload.some(isKeyboardSegment)) return payload;
  const max = limits.native === false ? 0 : limits.maxButtons ?? Number.POSITIVE_INFINITY;
  const items: unknown[] = Number.isFinite(max) && max > 0 ? joinKeyboards(payload) : payload;
  let changed = items !== payload;
  const result = items.flatMap((item, index) => {
    if (!isKeyboardSegment(item)) return [item];
    const original = item.data as KeyboardSegmentData;
    const data = { ...original, rows: original.rows.map(row => row.map(button => asCallback(button, limits))) };
    const flat = data.rows.flat();
    const kept = new Set(flat.filter(button => canShow(button, limits)).slice(0, max));
    const untouched = original.rows.every((row, r) => row.length > 0 && row.every((button, b) => button === data.rows[r]![b] && kept.has(button)));
    if (flat.length > 0 && untouched) return [item];
    changed = true;
    const text = kept.size === flat.length ? '' : leftoverText(data, kept, remember);
    const next = items[index + 1];
    const rows = data.rows.map(row => row.filter(button => kept.has(button))).filter(row => row.length > 0);
    return [
      // Endpoints concatenate neighbouring text, so the generated block brings its own line breaks.
      ...(text ? [{ type: 'text', data: { text: `${index > 0 ? '\n\n' : ''}${text}${next && !isKeyboardSegment(next) ? '\n\n' : ''}` } }] : []),
      ...(rows.length > 0 ? [{ ...item, data: { ...data, rows } }] : []),
    ];
  });
  return changed ? result : payload;
}

/** An interactive payload (`prefix:session:id`) reaches its handler from a click too, so it needs no prefilled input. */
function asCallback(button: ButtonData, limits: EndpointInteractiveLimits): ButtonData {
  if (button.mode !== 'command' || limits.commandButtons !== false || !isInteractivePayload(button.payload)) return button;
  const { command: _command, ...rest } = button;
  return { ...rest, mode: 'callback' };
}

function canShow(button: ButtonData, limits: EndpointInteractiveLimits): boolean {
  return !(button.disabled && limits.disabledButtons === false) && !(button.mode === 'command' && limits.commandButtons === false);
}

/** Several keyboards become one at the first one's place; explicit numbers would collide, so it is renumbered. */
function joinKeyboards(payload: readonly unknown[]): unknown[] {
  const keyboards = payload.filter(isKeyboardSegment);
  if (keyboards.length < 2) return payload as unknown[];
  const joined = { type: 'keyboard', data: { rows: keyboards.flatMap(item => (item.data as KeyboardSegmentData).rows) } };
  return payload.flatMap(item => !isKeyboardSegment(item) ? [item] : item === keyboards[0] ? [joined] : []);
}

/** The buttons that are not kept, as text. Every option is remembered so 「1」 stays the first one (#1250). */
function leftoverText(data: KeyboardSegmentData, kept: ReadonlySet<ButtonData>, remember?: Remember): string {
  const flat = data.rows.flat();
  const keptPayloads = new Set([...kept].map(button => button.payload));
  const full = effectiveKeyboardFallbackMap(data);
  const disabled = flat.filter(button => button.disabled && !kept.has(button)).map(disabledButtonText);
  const unnumbered = unnumberedButtons(data, full).filter(button => !keptPayloads.has(button.payload));
  if (!unnumbered.length && !Object.values(full).some(payload => !keptPayloads.has(payload))) return disabled.join('\n');
  const map = publishKeyboardNumbers(data, remember) ?? full;
  if (kept.size === 0) return renderKeyboardAsText({ ...data, fallback: { ...data.fallback, hint: data.fallback?.hint ?? '', map } }, map);
  const options = Object.entries(map).filter(([, payload]) => !keptPayloads.has(payload))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([key, payload]) => `${key}. ${flat.find(button => !button.disabled && button.payload === payload)?.label ?? '·'}`);
  return [MORE_OPTIONS_HINT, ...options, ...unnumbered.map(button => button.label), ...disabled].join('\n');
}
