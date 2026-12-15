import { parsePost, resolveSource, splitList } from '../core/post.js';

describe('parsePost', () => {
  it('reads front matter fields and strips leading draft comments', () => {
    const post = parsePost(
      '---\ntitle: "Hi"\nsummary: 一句话\ntags: [TypeScript, 机器人]\nkeywords:\n  - bot\n  - zhin\ncover: https://x/c.png\n---\n<!-- 草稿 -->\n\n正文',
    );
    expect(post).toEqual({
      title: 'Hi',
      summary: '一句话',
      tags: ['TypeScript', '机器人'],
      keywords: ['bot', 'zhin'],
      cover: 'https://x/c.png',
      body: '正文',
      source: 'front-matter',
    });
  });

  it('keeps comments inside the body and code blocks', () => {
    expect(parsePost('---\ntitle: Hi\n---\n正文\n```html\n<!-- keep -->\n```').body).toContain('<!-- keep -->');
  });

  it('parses a README: first H1 is the title, first paragraph the summary, badges and raw HTML dropped', () => {
    const readme = [
      '<p align="center">',
      '  <img src="./logo.svg" width="120">',
      '</p>',
      '',
      '# Zhin.js',
      '',
      '[![npm](https://img.shields.io/npm/v/zhin.js)](https://npm.im/zhin.js) ![ci](https://github.com/zhinjs/zhin/actions/workflows/ci.yml/badge.svg)',
      '',
      'TypeScript 聊天机器人框架，见 [文档](./docs/index.md)。',
      '',
      '```md',
      '# not a title',
      '```',
    ].join('\n');
    const post = parsePost(readme + '\n\n![shot](./docs/shot.png)', {
      baseUrl: 'https://github.com/zhinjs/zhin/blob/HEAD/',
      imageBaseUrl: 'https://raw.githubusercontent.com/zhinjs/zhin/HEAD/',
    });
    expect(post.source).toBe('readme');
    expect(post.title).toBe('Zhin.js');
    expect(post.summary).toBe('TypeScript 聊天机器人框架，见 文档。');
    expect(post.body).not.toContain('shields.io');
    expect(post.body).not.toContain('<p');
    expect(post.body).toContain('(https://github.com/zhinjs/zhin/blob/HEAD/docs/index.md)');
    expect(post.body).toContain('# not a title');
    expect(post.body).toContain('![shot](https://raw.githubusercontent.com/zhinjs/zhin/HEAD/docs/shot.png)');
  });
});

describe('resolveSource', () => {
  it('maps GitHub repo and blob URLs to raw files', () => {
    expect(resolveSource('https://github.com/zhinjs/zhin')).toEqual({
      fetchUrl: 'https://raw.githubusercontent.com/zhinjs/zhin/HEAD/README.md',
      baseUrl: 'https://github.com/zhinjs/zhin/blob/HEAD/',
      imageBaseUrl: 'https://raw.githubusercontent.com/zhinjs/zhin/HEAD/',
    });
    expect(resolveSource('https://github.com/zhinjs/zhin/blob/main/docs/a.md')).toEqual({
      fetchUrl: 'https://raw.githubusercontent.com/zhinjs/zhin/main/docs/a.md',
      baseUrl: 'https://github.com/zhinjs/zhin/blob/main/docs/a.md',
      imageBaseUrl: 'https://raw.githubusercontent.com/zhinjs/zhin/main/docs/a.md',
    });
  });

  it('splits tag lists on commas and whitespace', () => {
    expect(splitList('a, b，c 、d  e')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
