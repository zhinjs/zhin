import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatTableCsv, formatTableJson } from '../client/declarative/DataTable.js';
import { createTranslator } from '../client/ui/intl.js';
import { KIT_MESSAGES } from '../client/ui/kit-messages.js';
import { allNodes, isComponent, renderChild, textOf } from './hook-harness.js';

const TABLE = fileURLToPath(new URL('../client/declarative/DataTable.tsx', import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('formatTableCsv', () => {
  it('prepends UTF-8 BOM and formats basic columns and rows', () => {
    const csv = formatTableCsv(
      [
        { key: 'id', label: 'ID' },
        { key: 'name', label: '名称' },
        { key: 'count', label: '数量' },
      ],
      [
        { id: 1, name: 'Alpha', count: 42 },
        { id: 2, name: 'Beta', count: 0 },
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe('\uFEFFID,名称,数量\r\n1,Alpha,42\r\n2,Beta,0');
  });

  it('escapes commas, double quotes, and newlines per RFC 4180', () => {
    const csv = formatTableCsv(
      [
        { key: 'title', label: 'Title, "Main"' },
        { key: 'note', label: 'Note' },
      ],
      [
        { title: 'Hello, "World"', note: 'line1\nline2' },
        { title: 'CRLF', note: 'a\r\nb' },
      ],
    );
    expect(csv).toBe(
      '\uFEFF"Title, ""Main""",Note\r\n'
      + '"Hello, ""World""","line1\nline2"\r\n'
      + 'CRLF,"a\r\nb"',
    );
  });

  it('handles null, undefined, objects, arrays, booleans, Date, and nested paths', () => {
    const date = new Date('2026-12-09T12:00:00.000Z');
    const csv = formatTableCsv(
      [
        { key: 'user.name', label: { zh: '用户名', en: 'Username' } },
        { key: 'tags', label: 'Tags' },
        { key: 'meta', label: 'Meta' },
        { key: 'active', label: 'Active' },
        { key: 'createdAt', label: 'Created' },
        { key: 'missing' },
      ],
      [
        {
          user: { name: 'Alice' },
          tags: ['admin', 'ops'],
          meta: { level: 3, role: 'lead' },
          active: true,
          createdAt: date,
          missing: null,
        },
        {
          user: { name: 'Bob' },
          tags: undefined,
          meta: null,
          active: false,
          createdAt: undefined,
        },
      ],
    );

    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('用户名,Tags,Meta,Active,Created,missing');
    expect(lines[1]).toBe(
      'Alice,"[""admin"",""ops""]","{""level"":3,""role"":""lead""}",true,2026-12-09T12:00:00.000Z,',
    );
    expect(lines[2]).toBe('Bob,,,false,,');
  });

  it('supports custom label resolver and empty rows', () => {
    const csv = formatTableCsv(
      [
        { key: 'a', label: { zh: '甲', en: 'A' } },
        { key: 'b', label: { zh: '乙', en: 'B' } },
      ],
      [],
      column => (typeof column.label === 'object' && column.label?.en ? column.label.en : column.key),
    );
    expect(csv).toBe('\uFEFFA,B');
  });

  it('neutralizes CSV formula injection payloads starting with =, +, -, @, tab, or CR', () => {
    const csv = formatTableCsv(
      [
        { key: 'eq', label: '=HEADER()' },
        { key: 'plus', label: 'Plus' },
        { key: 'minus', label: 'Minus' },
        { key: 'at', label: 'At' },
        { key: 'tab', label: 'Tab' },
        { key: 'cr', label: 'CR' },
      ],
      [
        {
          eq: '=CMD("calc")',
          plus: '+1+2,3',
          minus: '-2+3',
          at: '@SUM(A1:A2)',
          tab: '\t=1+1',
          cr: '\r=1+1',
        },
        {
          eq: 'safe = value',
          plus: 'a+b',
          minus: 'a-b',
          at: 'user@example.com',
          tab: 'mid\ttab',
          cr: 'mid\rcr',
        },
      ],
    );
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe("'=HEADER(),Plus,Minus,At,Tab,CR");
    expect(lines[1]).toBe(
      `"'=CMD(""calc"")","'+1+2,3",'-2+3,'@SUM(A1:A2),'\t=1+1,"'\r=1+1"`,
    );
    expect(lines[2]).toBe('safe = value,a+b,a-b,user@example.com,mid\ttab,"mid\rcr"');
  });
});

describe('formatTableJson', () => {
  it('formats rows as 2-space pretty JSON', () => {
    const rows = [
      { id: 1, name: 'Alpha', nested: { ok: true } },
      { id: 2, name: 'Beta', tags: ['a', 'b'] },
    ];
    expect(formatTableJson(rows)).toBe(JSON.stringify(rows, null, 2));
  });

  it('formats empty array cleanly', () => {
    expect(formatTableJson([])).toBe('[]');
  });
});

describe('DataTable export UI & download behavior', () => {
  it('renders CSV and JSON export buttons by default when rows exist, and hides when exportable=false or empty', () => {
    vi.stubGlobal('navigator', { languages: ['zh-CN'] });
    const rows = [{ id: '1', name: 'Alpha' }];
    const table = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: '名称' }],
      rows,
    });
    const buttons = allNodes(table.tree()).filter(node => isComponent(node, 'Button'));
    expect(buttons.some(node => node.props?.['data-export-csv'] !== undefined && textOf(node) === '导出 CSV')).toBe(true);
    expect(buttons.some(node => node.props?.['data-export-json'] !== undefined && textOf(node) === '导出 JSON')).toBe(true);

    // exportable={false} hides export buttons
    const disabled = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: '名称' }],
      rows,
      exportable: false,
    });
    expect(allNodes(disabled.tree()).some(node => node.props?.['data-export-csv'] !== undefined)).toBe(false);
    expect(allNodes(disabled.tree()).some(node => node.props?.['data-export-json'] !== undefined)).toBe(false);

    // empty rows hides export buttons
    const empty = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: '名称' }],
      rows: [],
    });
    expect(allNodes(empty.tree()).some(node => node.props?.['data-export-csv'] !== undefined)).toBe(false);
    expect(allNodes(empty.tree()).some(node => node.props?.['data-export-json'] !== undefined)).toBe(false);
  });

  it('renders English export button labels when locale is en', () => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    const table = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ id: '1', name: 'Alpha' }],
    });
    const buttons = allNodes(table.tree()).filter(node => isComponent(node, 'Button'));
    expect(buttons.some(node => node.props?.['data-export-csv'] !== undefined && textOf(node) === 'Export CSV')).toBe(true);
    expect(buttons.some(node => node.props?.['data-export-json'] !== undefined && textOf(node) === 'Export JSON')).toBe(true);
  });

  it('does not throw when clicking export in Node environment without DOM', () => {
    const table = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: '名称' }],
      rows: [{ id: '1', name: 'Alpha' }],
    });
    const csvBtn = allNodes(table.tree()).find(node => node.props?.['data-export-csv'] !== undefined)!;
    const jsonBtn = allNodes(table.tree()).find(node => node.props?.['data-export-json'] !== undefined)!;
    expect(() => (csvBtn.props!.onClick as () => void)()).not.toThrow();
    expect(() => (jsonBtn.props!.onClick as () => void)()).not.toThrow();
  });

  it('downloads filtered view rows with custom exportFilename and revokes object URL', async () => {
    const blobs: Blob[] = [];
    const createdLinks: { href: string; download: string; style: Record<string, string>; click: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:test/${blobs.length}`;
    });
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('document', {
      documentElement: { lang: 'zh-CN' },
      body: { appendChild: vi.fn() },
      createElement: vi.fn(() => {
        const link = { href: '', download: '', style: {}, click: vi.fn(), remove: vi.fn() };
        createdLinks.push(link);
        return link;
      }),
    });

    const rows = [
      { id: '1', name: 'Alpha' },
      { id: '2', name: 'Beta' },
      { id: '3', name: 'Gamma' },
    ];
    const table = renderChild(TABLE, 'DataTable', {
      columns: [{ key: 'name', label: '名称' }],
      rows,
      exportFilename: 'members',
    });

    // Filter down to "Beta"
    const search = allNodes(table.tree()).find(node => isComponent(node, 'Input') && node.props?.type === 'search')!;
    (search.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'Beta' } });
    table.rerender();

    const csvBtn = allNodes(table.tree()).find(node => node.props?.['data-export-csv'] !== undefined)!;
    const jsonBtn = allNodes(table.tree()).find(node => node.props?.['data-export-json'] !== undefined)!;
    (csvBtn.props!.onClick as () => void)();
    (jsonBtn.props!.onClick as () => void)();

    expect(createdLinks).toHaveLength(2);
    expect(createdLinks[0].download).toBe('members.csv');
    expect(createdLinks[0].click).toHaveBeenCalledTimes(1);
    expect(createdLinks[0].remove).toHaveBeenCalledTimes(1);
    expect(createdLinks[1].download).toBe('members.json');
    expect(createdLinks[1].click).toHaveBeenCalledTimes(1);
    expect(createdLinks[1].remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);

    // Blob.text() strips UTF-8 BOM per WHATWG Encoding spec; verify raw BOM bytes + content
    const csvBytes = new Uint8Array(await blobs[0].arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes)).toBe('\uFEFF名称\r\nBeta');
    const jsonText = await blobs[1].text();
    expect(JSON.parse(jsonText)).toEqual([{ id: '2', name: 'Beta' }]);
  });

  it('provides English translations for export labels in built-in locale dictionary', () => {
    const t = createTranslator(KIT_MESSAGES);
    expect(t('en')('导出 CSV')).toBe('Export CSV');
    expect(t('en')('导出 JSON')).toBe('Export JSON');
    expect(t('zh-CN')('导出 CSV')).toBe('导出 CSV');
    expect(t('zh-CN')('导出 JSON')).toBe('导出 JSON');
  });
});
