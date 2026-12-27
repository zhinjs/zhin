import { isUntrustedContent } from 'zhin.js';
import { componentHostToken, type ComponentHost, type RuntimeSnapshot } from '../../../../packages/im/kernel/src/index.js';
import { renderTemplatePaths } from '../../../../packages/im/kernel/src/index.js';
import { OutboundRenderer } from '../../../../packages/im/core/src/plugin-runtime/im/outbound-renderer.js';
import type { SendContent } from '../../../../packages/im/core/src/plugin-runtime/im/contracts.js';

/** The text of a reply or push the plugin sends literal (never template-compiled); other values as given. */
export function literalText(value: unknown): unknown {
  if (Array.isArray(value)) {
    const parts = value.filter(item => isUntrustedContent(item)).map(item => String(literalText(item)));
    if (parts.length > 0) return parts.join('');
    return value;
  }
  if (!isUntrustedContent(value)) return value;
  // A due reminder in a shared conversation: `[@creator, text]`, read as `@creator text`.
  return Array.isArray(value.content) ? value.content.map(segment => segment.type === 'mention' ? `@${segment.data.target}` : segment.data.text).join('') : value.content;
}

/** Renders content as the outbound chain does, with template compilation on (`${process.pid}` → a number). */
export async function renderOutbound(content: unknown): Promise<unknown> {
  const root = 'plugin:root';
  const host: ComponentHost = { compileTemplate: (text, ctx) => renderTemplatePaths(text, { ...ctx }) };
  const snapshot = { root, projections: new Map(), resources: new Map([[root, new Map([[componentHostToken.id, host]])]]) } as unknown as RuntimeSnapshot;
  return new OutboundRenderer().render(content as SendContent, {
    requester: 'plugin:test' as never, snapshot,
    conversation: { endpoint: { id: 'sandbox:main', adapter: 'sandbox' }, kind: 'group', id: 'room' },
    incoming: { sender: { id: 'u1', name: 'Alice' }, content: 'hi', timestamp: 0 },
  });
}

/** Text that the template compiler expands when it is sent as a plain string. */
export const TEMPLATE_PROBE = '${process.pid}|${os.platform}';
