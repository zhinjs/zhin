import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';
import { EndpointDeliveryError } from '@zhin.js/im';
import { larkMentionTarget, literalLarkText, withoutLarkBroadcast } from './mention-text.js';
import type { LarkSendBody, LarkWireSegment } from './protocol.js';

/** Feishu JSON card v1: ordered native rich text, link and button components. */
export function formatLarkCard(items: Array<string | LarkWireSegment>, locale?: Locale): LarkSendBody {
  const elements: unknown[] = [];
  const hasActions = items.some(item => typeof item !== 'string' && ['share', 'keyboard'].includes(item.type));
  let replyTo: string | undefined;
  for (const item of items) {
    if (typeof item === 'string') { elements.push({ tag: 'div', text: { tag: 'plain_text', content: item } }); continue; }
    const data = item.data ?? {};
    switch (item.type) {
      case 'reply': replyTo = String(data.message_id ?? '') || undefined; break;
      case 'text': elements.push({ tag: 'div', text: { tag: 'plain_text', content: String(data.text ?? data.content ?? '') } }); break;
      case 'markdown': elements.push({ tag: 'div', text: { tag: 'lark_md', content: withoutLarkBroadcast(hasActions ? boldHeadings(String(data.content ?? data.text ?? '')) : String(data.content ?? data.text ?? '')) } }); break;
      case 'at':
      case 'mention': {
        const target = larkMentionTarget(data.target ?? data.id);
        if (!target) throw unsupported();
        elements.push({ tag: 'div', text: { tag: 'lark_md', content: `<at id=${target}></at>` } });
        break;
      }
      case 'image': {
        const media = data.media as { kind?: string; value?: string } | undefined;
        if (media?.kind !== 'file' || !media.value) throw unsupported();
        elements.push({ tag: 'img', img_key: media.value, alt: { tag: 'plain_text', content: 'Image' } }); break;
      }
      case 'share': {
        const url = String(data.url ?? '');
        if (!/^https?:\/\//.test(url)) throw unsupported();
        elements.push({ tag: 'div', text: { tag: 'plain_text', content: String(data.title ?? url) } });
        if (data.description) elements.push({ tag: 'div', text: { tag: 'plain_text', content: String(data.description) } });
        elements.push({ tag: 'action', actions: [{ tag: 'button', text: { tag: 'plain_text', content: t(locale)('openLink') }, url }] }); break;
      }
      case 'keyboard': {
        const rows = data.rows as Array<Array<{ id?: string; label?: string; payload?: string; url?: string; disabled?: boolean }>> | undefined;
        if (!Array.isArray(rows) || rows.length === 0) throw unsupported();
        for (const row of rows) {
          if (!Array.isArray(row) || !row.length) throw unsupported();
          const actions = row.map(button => {
            if (!button.label || (!button.payload && !button.url)) throw unsupported();
            return { tag: 'button', text: { tag: 'plain_text', content: button.label },
              ...(button.disabled ? { disabled: true } : {}),
              ...(button.url ? { url: button.url } : { value: { zhin_payload: button.payload, zhin_button_id: button.id } }) };
          });
          for (let start = 0; start < actions.length; start += 5) elements.push({ tag: 'action', actions: actions.slice(start, start + 5) });
        }
        break;
      }
      default: throw unsupported();
    }
  }
  // JSON 1.0 lark_md does not render inline code. Use the SDK's JSON 2.0
  // markdown component for Markdown cards; keep validated v1 action cards, where Markdown
  // stays lark_md (headings become bold lines).
  const hasMarkdown = items.some(item => typeof item !== 'string' && item.type === 'markdown');
  if (hasMarkdown && !hasActions) {
    const bodyElements = elements.map(element => {
      const row = element as { tag: string; text?: { tag: string; content: string } };
      if (row.tag !== 'div') return element;
      const text = row.text!;
      return { tag: 'markdown', content: text.tag === 'lark_md' ? text.content : literalLarkText(text.content).replace(/[\\`*_{}[\]()#+.!|>~-]/g, '\\$&') };
    });
    return { msg_type: 'interactive', content: JSON.stringify({ schema: '2.0', body: { elements: bodyElements } }), ...(replyTo ? { replyTo } : {}) };
  }
  return { msg_type: 'interactive', content: JSON.stringify({ config: { wide_screen_mode: true }, elements }), ...(replyTo ? { replyTo } : {}) };
}
/** lark_md has no headings; outside code fences a heading line reads as a bold line instead. */
function boldHeadings(markdown: string): string {
  let fenced = false;
  return markdown.split('\n').map(line => {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const heading = fenced ? undefined : /^#{1,6}[ \t]+(\S.*)$/.exec(line)?.[1];
    return heading ? `**${heading.replaceAll('**', '')}**` : line;
  }).join('\n');
}
function unsupported() { return new EndpointDeliveryError('unsupported_operation', 'Unsupported or malformed Lark card segment', 'not_sent'); }

export interface LarkCardAction {
  readonly token?: string;
  readonly context?: { readonly open_message_id?: string; readonly open_chat_id?: string };
  readonly open_message_id?: string;
  readonly open_chat_id?: string;
  readonly operator?: { readonly open_id?: string; readonly user_id?: string };
  readonly action?: { readonly tag?: string; readonly value?: { readonly zhin_payload?: unknown; readonly zhin_button_id?: unknown } };
}
