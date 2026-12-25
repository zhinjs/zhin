import type { Locale } from '@zhin.js/kernel';
import { commandMessages } from './messages.js';

export interface CommandMenuEntry {
  readonly name: string;
  readonly description?: string;
}

/** One plugin of the menu. `name` is its instance path; people read `label` and send one of `phrases`. */
export interface CommandMenuPluginEntry extends CommandMenuEntry {
  readonly label: string;
  /** Localized category heading; entries of one category are adjacent. */
  readonly category: string;
  /** Messages that work as they are, or with `…` replaced by the sender's own text. */
  readonly phrases: readonly string[];
  /** Commands of the plugin the reader may use, including those not in `phrases`. */
  readonly commandTotal: number;
}

export interface CommandMenuAppearance {
  readonly title?: string;
  readonly subtitle?: string;
  readonly accentColor?: string;
  readonly backgroundImage?: string;
  readonly signature?: string;
}

export interface CommandMenuSegment {
  readonly type: 'html';
  readonly data: {
    readonly html: string;
    readonly text: string;
    readonly width: number;
    readonly fileName: string;
  };
}

export const MENU_PAGE_SIZE = 50;
/** Chat apps scale the image to a phone's width: a wider card makes the text too small to read there. */
const MENU_IMAGE_WIDTH = 560;
/** Up to this many commands are listed directly instead of by plugin. */
export const MENU_FLAT_SIZE = 8;
/** Example phrases shown per plugin. */
export const MENU_PHRASES = 4;

const escape = (value: string) => value.replace(/[&<>"']/gu, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char] ?? char);

/** Configuration is text/data, never an interpolated CSS or HTML fragment. */
export function readMenuAppearance(value: unknown): CommandMenuAppearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const result: { title?: string; subtitle?: string; accentColor?: string; backgroundImage?: string; signature?: string } = {};
  if (typeof input.title === 'string') result.title = input.title.slice(0, 100);
  if (typeof input.subtitle === 'string') result.subtitle = input.subtitle.slice(0, 160);
  if (typeof input.accentColor === 'string' && /^#[\da-f]{6}$/iu.test(input.accentColor)) result.accentColor = input.accentColor;
  if (typeof input.signature === 'string') result.signature = input.signature.slice(0, 100);
  if (typeof input.backgroundImage === 'string') {
    try {
      const url = new URL(input.backgroundImage);
      if (url.protocol === 'https:' || url.protocol === 'http:'
        || /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(url.href)) result.backgroundImage = url.href;
    } catch { /* Invalid optional artwork falls back to the bundled aurora mesh. */ }
  }
  return result;
}

const ICON_GRADIENTS = [
  ['#06b6d4', '#6366f1'],
  ['#22d3ee', '#a78bfa'],
  ['#6366f1', '#ec4899'],
  ['#0f766e', '#06b6d4'],
  ['#f59e0b', '#ec4899'],
] as const;

const SYMBOLS = [
  '<path d="m12 3 2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5Z"/>',
  '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M9 12h6M12 9v6"/>',
  '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  '<circle cx="12" cy="12" r="8"/><path d="m9 12 2 2 4-4"/>',
] as const;

function icon(name: string, plugin = false, idx = 0): string {
  const hash = [...name].reduce((value, char) => (value + (char.codePointAt(0) ?? 0)) % SYMBOLS.length, 0);
  const [c1, c2] = ICON_GRADIENTS[(hash + idx) % ICON_GRADIENTS.length]!;
  const gid = `zg${plugin ? 'p' : 'c'}${idx}`;
  const path = plugin ? SYMBOLS[2] : SYMBOLS[hash]!;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="url(#${gid})" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="${gid}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>${path}</svg>`;
}

/** Presentation only: the unified outbound pipeline owns image rendering and fallback. */
export function renderCommandMenu(
  title: string,
  commands: readonly CommandMenuEntry[],
  children: readonly CommandMenuPluginEntry[],
  hint: string | undefined,
  text: string,
  options: { readonly page?: number; readonly pages?: number; readonly locale?: Locale; readonly commandTotal?: number; readonly pluginTotal?: number; readonly appearance?: CommandMenuAppearance; readonly commandsLast?: boolean } = {},
): CommandMenuSegment {
  const locale = options.locale ?? 'zh-CN';
  const appearance = options.appearance ?? {};
  // CSS string escaping prevents an artwork URL from closing <style>.
  const customBg = appearance.backgroundImage
    ? `linear-gradient(180deg, rgba(255,255,255,0.20), rgba(255,255,255,0.32)), url(${JSON.stringify(appearance.backgroundImage).replace(/</gu, '\\3c ').replace(/>/gu, '\\3e ')}) center/cover no-repeat`
    : 'radial-gradient(circle at 10% 8%, rgba(34,211,238,0.34), transparent 46%), radial-gradient(circle at 88% 14%, rgba(167,139,250,0.32), transparent 46%), radial-gradient(circle at 84% 88%, rgba(244,114,182,0.30), transparent 48%), radial-gradient(circle at 14% 86%, rgba(251,191,36,0.22), transparent 46%), linear-gradient(155deg, #e0f7fa 0%, #ede9fe 52%, #fce7f3 100%)';

  const messages = commandMessages(locale);
  const section = (label: string, count: string, columns: string, items: readonly string[]) => items.length === 0 ? ''
    : `<section><div class="section-head"><h2>${escape(label)}</h2>${count ? `<span class="count-pill">${escape(count)}</span>` : ''}</div><div class="grid ${columns}">${items.join('')}</div></section>`;
  const commandSection = section(options.commandsLast ? messages('moreCommands') : messages('commandIndex'),
    options.commandsLast ? '' : (options.pages ?? 1) > 1 ? `${commands.length} / ${options.commandTotal ?? commands.length}` : String(commands.length), 'three', commands.map((item, idx) =>
      `<div class="entry"><div class="icon">${icon(item.name, false, idx)}</div><div class="copy"><div class="name">${escape(item.name)}</div>${item.description
        ? `<div class="description">${escape(item.description)}</div>` : ''}</div></div>`));
  const pluginSections = [...new Set(children.map(item => item.category))].map(category => {
    const items = children.filter(item => item.category === category);
    return section(category, String(items.length), items.length === 1 ? 'one' : 'two', items.map(item => {
      const more = item.commandTotal > item.phrases.length ? `<span class="more">${escape(messages('phraseMore', { count: item.commandTotal }))}</span>` : '';
      return `<div class="entry"><div class="icon">${icon(item.name, true, children.indexOf(item))}</div><div class="copy"><div class="name">${escape(item.label)}</div><div class="phrases">${
        item.phrases.map(phrase => `<span class="phrase">${escape(phrase)}</span>`).join('')}${more}</div></div></div>`;
    }));
  }).join('');
  const page = options.page ?? 1;
  const pages = options.pages ?? 1;
  const accent = appearance.accentColor ?? '#6366f1';

  return {
    type: 'html',
    data: {
      width: MENU_IMAGE_WIDTH, fileName: 'command-menu.png', text,
      // A fragment, not a document: the renderer then crops the image to the card instead of a full window.
      html: `<style>
*{box-sizing:border-box}
body{margin:0}
main{color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;font-size:15px;line-height:1.4;-webkit-font-smoothing:antialiased;--accent:${accent}}
main{padding:16px;background:${customBg}}
.shell{background:rgba(255,255,255,0.30);backdrop-filter:blur(22px) saturate(160%);-webkit-backdrop-filter:blur(22px) saturate(160%);border:1px solid rgba(255,255,255,0.58);border-radius:18px;padding:14px;box-shadow:0 24px 56px -14px rgba(99,102,241,0.18),0 12px 28px -10px rgba(236,72,153,0.12),0 4px 12px -2px rgba(15,23,42,0.06),inset 0 1px 0 rgba(255,255,255,0.75);display:flex;flex-direction:column;gap:10px}
header{background:radial-gradient(circle at 10% 18%, rgba(34,211,238,0.18), transparent 50%),radial-gradient(circle at 58% 0%, rgba(167,139,250,0.16), transparent 54%),radial-gradient(circle at 96% 26%, rgba(244,114,182,0.16), transparent 48%),rgba(255,255,255,0.38);backdrop-filter:blur(16px) saturate(150%);-webkit-backdrop-filter:blur(16px) saturate(150%);border:1px solid rgba(255,255,255,0.62);border-radius:12px;box-shadow:0 2px 8px rgba(15,23,42,0.05),inset 0 1px 0 rgba(255,255,255,0.65);overflow:hidden}
.head-inner{padding:12px 16px 10px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.head-rule{height:1px;width:100%;background:linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.42) 18%, rgba(129,140,248,0.42) 50%, rgba(244,114,182,0.38) 82%, transparent 100%)}
h1{margin:0;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#0f172a;line-height:1.2}
.subtitle{margin:2px 0 0;font-size:13px;color:#5b6875;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pills{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;flex-shrink:0}
.pill{font-size:13px;font-weight:700;padding:3px 9px;border-radius:999px;background:rgba(255,255,255,0.68);border:1px solid rgba(255,255,255,0.75);color:#334155;font-variant-numeric:tabular-nums;white-space:nowrap}
.pill.accent{color:var(--accent)}
section{background:rgba(255,255,255,0.36);backdrop-filter:blur(14px) saturate(145%);-webkit-backdrop-filter:blur(14px) saturate(145%);border:1px solid rgba(255,255,255,0.58);border-radius:12px;box-shadow:0 4px 14px -6px rgba(99,102,241,0.10),inset 0 1px 0 rgba(255,255,255,0.65);overflow:hidden}
.section-head{display:flex;justify-content:space-between;align-items:center;padding:8px 14px;background:linear-gradient(90deg, rgba(34,211,238,0.08), rgba(167,139,250,0.07), rgba(244,114,182,0.07));border-bottom:1px solid rgba(15,23,42,0.06)}
h2{margin:0;font-size:14px;font-weight:700;letter-spacing:0.04em;color:#1e293b}
.count-pill{font-size:13px;font-weight:600;color:#5b6875;font-variant-numeric:tabular-nums}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
.grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.grid.one{grid-template-columns:minmax(0,1fr)}
.entry{display:flex;align-items:center;gap:9px;padding:9px 11px;min-width:0;border-bottom:1px solid rgba(15,23,42,0.055);border-right:1px solid rgba(15,23,42,0.055)}
.three .entry:nth-child(3n),.two .entry:nth-child(2n),.one .entry{border-right:0}
.icon{width:26px;height:26px;flex:0 0 26px;border-radius:7px;background:rgba(255,255,255,0.68);border:1px solid rgba(255,255,255,0.78);display:flex;align-items:center;justify-content:center;padding:4px}
.icon svg{display:block;width:100%;height:100%}
.copy{min-width:0;flex:1}
.name{font-size:15.5px;font-weight:700;color:#0f172a;overflow-wrap:break-word;white-space:pre-wrap;line-height:1.25}
.description{margin:2px 0 0;color:#475569;font-size:13px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap}
.phrases{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;margin-top:5px}
.phrase{font-size:14px;line-height:1.35;color:#1e293b;background:rgba(255,255,255,0.74);border:1px solid rgba(15,23,42,0.10);border-radius:6px;padding:1px 7px;overflow-wrap:anywhere}
.more{font-size:13px;color:#475569}
footer{padding:9px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;background:linear-gradient(90deg, rgba(34,211,238,0.07) 0%, rgba(167,139,250,0.06) 50%, rgba(244,114,182,0.07) 100%),rgba(255,255,255,0.34);backdrop-filter:blur(12px) saturate(140%);-webkit-backdrop-filter:blur(12px) saturate(140%);border:1px solid rgba(255,255,255,0.56);border-radius:12px}
.hint{font-size:13.5px;color:#475569;white-space:pre-wrap;overflow-wrap:anywhere}
.page{font-size:13px;font-weight:700;color:var(--accent);background:rgba(255,255,255,0.72);border:1px solid rgba(255,255,255,0.78);padding:2px 9px;border-radius:999px;white-space:nowrap;font-variant-numeric:tabular-nums}
.signature{text-align:center;font-size:12px;letter-spacing:2px;color:#64748b}
.empty{margin:0;padding:20px;background:rgba(255,255,255,0.42);border:1px solid rgba(255,255,255,0.58);border-radius:12px;color:#475569;text-align:center}
@media (max-width:600px){.grid.three{grid-template-columns:repeat(2,minmax(0,1fr))}.three .entry:nth-child(3n){border-right:1px solid rgba(15,23,42,0.055)}.three .entry:nth-child(2n){border-right:0}}
@media (max-width:440px){main{padding:10px}.shell{padding:10px}.head-inner{flex-direction:column;align-items:flex-start}.grid.three,.grid.two{grid-template-columns:minmax(0,1fr)}.grid .entry:nth-child(n){border-right:0}.name{overflow-wrap:break-word}}
</style><main lang="${locale}"><div class="shell"><header><div class="head-inner"><div style="min-width:0;flex:1"><h1>${escape(appearance.title || title)}</h1><div class="subtitle">${escape(appearance.subtitle ?? messages('guideSubtitle'))}</div></div><div class="pills">${commands.length && !options.commandsLast ? `<span class="pill accent">${escape(messages('commandCount', { count: options.commandTotal ?? commands.length }))}</span>` : ''}${children.length ? `<span class="pill">${escape(messages('pluginCount', { count: options.pluginTotal ?? children.length }))}</span>` : ''}</div></div><div class="head-rule"></div></header>
${options.commandsLast ? pluginSections + commandSection : commandSection + pluginSections}${commands.length || children.length ? '' : `<p class="empty">${messages('guideEmpty')}</p>`}
<footer><div class="hint">${escape(hint ?? messages('genericHelpHint'))}</div>${pages > 1 ? `<div class="page">${String(page).padStart(2, '0')} / ${String(pages).padStart(2, '0')}</div>` : ''}</footer>${appearance.signature ? `<div class="signature">${escape(appearance.signature)}</div>` : ''}</div></main>`,
    },
  };
}
