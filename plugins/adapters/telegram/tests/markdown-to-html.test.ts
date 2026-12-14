import { describe, expect, it } from 'vitest';
import { markdownToTelegramHtml, projectTelegramMarkdown } from '../src/markdown-to-html.js';

describe('markdownToTelegramHtml', () => {
  it('protects fenced code with a linear delimiter scan', () => {
    const code = '_'.repeat(20_000);
    expect(markdownToTelegramHtml(`\`\`\`ts\n${code}\n\`\`\``)).toBe(
      `<pre><code class="language-ts">${code}</code></pre>`,
    );
  });

  it('emits links only for Telegram-safe schemes', () => {
    expect(markdownToTelegramHtml('[docs](https://zhin.dev)')).toBe(
      '<a href="https://zhin.dev">docs</a>',
    );
    expect(markdownToTelegramHtml('[run](javascript:alert)')).toBe('run');
  });
});
it('preserves literal JavaScript replacement tokens inside code', () => {
  expect(markdownToTelegramHtml('`$&`')).toBe('<code>$&amp;</code>');
  expect(markdownToTelegramHtml('```js\nconst replacement = "$&";\n```'))
    .toBe('<pre><code class="language-js">const replacement = &quot;$&amp;&quot;;</code></pre>');
});

it('does not corrupt URLs containing emphasis delimiters inside anchor tags', () => {
  expect(markdownToTelegramHtml('[doc](https://example.com/foo_bar_baz)'))
    .toBe('<a href="https://example.com/foo_bar_baz">doc</a>');
  expect(markdownToTelegramHtml('[doc](https://example.com/a__b__c/d~~e~~f/g*h*i)'))
    .toBe('<a href="https://example.com/a__b__c/d~~e~~f/g*h*i">doc</a>');
  expect(markdownToTelegramHtml('[**bold** _italic_](https://example.com/foo_bar_baz) and _outside_'))
    .toBe('<a href="https://example.com/foo_bar_baz"><b>bold</b> <i>italic</i></a> and <i>outside</i>');
  expect(markdownToTelegramHtml('[`code_x`](https://example.com/foo_bar_baz)'))
    .toBe('<a href="https://example.com/foo_bar_baz"><code>code_x</code></a>');

  const projected = projectTelegramMarkdown('[**bold**](https://example.com/foo_bar_baz)');
  expect(projected.html).toBe('<a href="https://example.com/foo_bar_baz"><b>bold</b></a>');
  expect(projected.source).toHaveLength(projected.html.length);
});
