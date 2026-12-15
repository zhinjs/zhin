/**
 * 推广稿用到的 Markdown 子集：标题、段落、引用、无序/有序列表、代码块、图片、行内代码、加粗、链接。
 * 给富文本编辑器（知乎、B 站、开源中国、公众号）生成可粘贴的 HTML，也提供各平台适配器共用的 Markdown 改写。
 * 所有文本都先转义，生成的 HTML 里不会混进原稿的 HTML。
 */

export function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text) {
  return escapeHtml(text)
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s（(：:，,])(https?:\/\/[^\s<)）]+)/g, '$1<a href="$2">$2</a>');
}

/** 公众号的代码块：pre 要能横向滚动，否则「内容结构检测」会拦；换行用 <br>，否则会被并成一行。 */
function weixinCode(code) {
  const lines = code.split('\n').map((line) => escapeHtml(line).replace(/^ +/, (m) => '&nbsp;'.repeat(m.length)));
  return (
    '<pre style="overflow-x:auto;background:#f6f8fa;padding:12px 14px;border-radius:6px;font-size:13px;line-height:1.6;">' +
    `<code style="white-space:pre;font-family:Menlo,Consolas,monospace;">${lines.join('<br>')}</code></pre>`
  );
}

/**
 * @param {string} md
 * @param {{ codeBlock?: 'default' | 'weixin' }} [options]
 */
export function markdownToHtml(md, options = {}) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```([\w-]*)/.exec(line);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      if (options.codeBlock === 'weixin') out.push(weixinCode(code.join('\n')));
      else {
        const lang = fence[1] ? ` class="language-${fence[1]}"` : '';
        out.push(`<pre><code${lang}>${escapeHtml(code.join('\n'))}</code></pre>`);
      }
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''))}</li>`);
        i++;
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote><p>${inline(quote.join(' '))}</p></blockquote>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('');
}

/** 按行处理 Markdown，代码块里的内容原样保留。 */
function mapOutsideCode(md, fn) {
  let inCode = false;
  return String(md)
    .split('\n')
    .map((line) => {
      if (/^```/.test(line)) {
        inCode = !inCode;
        return line;
      }
      return inCode ? line : fn(line);
    })
    .join('\n');
}

/** README 常见的原始 HTML（居中 logo、徽章段落、details）去掉；各平台的编辑器多半不认，还会被当成可疑内容。 */
export function stripRawHtml(md) {
  let inCode = false;
  const out = [];
  let skipping = 0;
  for (const line of String(md).split('\n')) {
    if (/^```/.test(line)) inCode = !inCode;
    if (inCode || /^```/.test(line)) {
      out.push(line);
      continue;
    }
    const opens = (line.match(/<(p|div|details|picture|table)\b[^>]*>/gi) ?? []).length;
    const closes = (line.match(/<\/(p|div|details|picture|table)>/gi) ?? []).length;
    if (skipping > 0 || opens > 0 || /^\s*<\/?[a-z][^>]*>\s*$/i.test(line) || /^\s*<!--.*-->\s*$/.test(line)) {
      skipping = Math.max(0, skipping + opens - closes);
      continue;
    }
    out.push(line.replace(/<\/?(?:br|img|sup|sub|kbd|span)[^>]*>/gi, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** 去掉 shields.io 这类徽章图片（单独成行或连成一行的那种）。 */
export function stripBadges(md) {
  const badge = /\[?!\[[^\]]*\]\((https?:\/\/(?:img\.shields\.io|badge\.fury\.io|github\.com\/[^)]+\/badge\.svg|codecov\.io|badgen\.net)[^)]*)\)(?:\]\([^)]*\))?/g;
  return mapOutsideCode(md, (line) => {
    const stripped = line.replace(badge, '').trim();
    return line.trim() && !stripped ? '\u0000' : line.replace(badge, '');
  })
    .split('\n')
    .filter((line) => line !== '\u0000')
    .join('\n');
}

/** 相对链接、相对图片改成绝对地址（README 里常见 ./docs/xx.md、./assets/logo.png）。 */
export function absolutizeLinks(md, base) {
  if (!base) return md;
  const fix = (url) => {
    if (/^(https?:|mailto:|#)/i.test(url)) return url;
    try {
      return new URL(url, base).href;
    } catch {
      return url;
    }
  };
  return mapOutsideCode(md, (line) => line.replace(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, (_, a, url, c) => a + fix(url) + c));
}

/** 不允许站外链接的平台：链接改成「文字（地址）」或裸地址改成不带协议的文本。 */
export function linksToText(md) {
  return mapOutsideCode(md, (line) =>
    line
      .replace(/(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, text, url) => {
        const bare = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
        return text.replace(/^https?:\/\//, '').replace(/\/$/, '') === bare ? bare : `${text}（${bare}）`;
      })
      .replace(/(^|[\s（(：:，,])https?:\/\/([^\s<)）]+)/g, (_, pre, rest) => pre + rest.replace(/\/$/, '')),
  );
}

/** 去掉图片（不支持外链图片的平台），返回改写后的文本和去掉的张数。 */
export function stripImages(md) {
  let count = 0;
  const text = mapOutsideCode(md, (line) =>
    line.replace(/!\[[^\]]*\]\([^)]*\)/g, () => {
      count++;
      return '';
    }),
  );
  return { text: text.replace(/\n{3,}/g, '\n\n'), count };
}

/** 文本里的链接、图片数量，给合规提示用。 */
export function countLinks(md) {
  let links = 0;
  let images = 0;
  mapOutsideCode(md, (line) => {
    images += (line.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []).length;
    links += (line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').match(/https?:\/\//g) ?? []).length;
    return line;
  });
  return { links, images };
}

/** Markdown 转纯文本（摘要、字数、填写后校验用）。 */
export function plainText(md) {
  return mapOutsideCode(md, (line) =>
    line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^\s*(?:[-*]|\d+\.)\s+/, '')
      .replace(/[*`]/g, ''),
  )
    .replace(/^```.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}
