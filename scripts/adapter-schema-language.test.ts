import { adapterSchemaLanguageIssues } from './lib/adapter-schema-language.mjs';

const bilingual = { description: '账号标识', 'x-i18n': { en: { description: 'Account id' } } };

describe('adapter schema language', () => {
  it('accepts Chinese descriptions with an English translation, and fields without a description', () => {
    expect(adapterSchemaLanguageIssues({
      type: 'object',
      properties: { id: { type: 'string', ...bilingual }, port: { type: 'integer' } },
    })).toEqual([]);
  });

  it('reports English-only descriptions in nested account fields and $defs', () => {
    const english = { type: 'string', description: 'Bot token' };
    const issues = adapterSchemaLanguageIssues({
      properties: { endpoints: { type: 'array', items: { properties: { token: english } } } },
      $defs: { media: english },
    });
    expect(issues.filter(issue => issue.includes('must be Chinese'))).toEqual([
      expect.stringContaining('#/properties/endpoints/items/properties/token:'),
      expect.stringContaining('#/$defs/media:'),
    ]);
    expect(issues.filter(issue => issue.includes('missing English'))).toHaveLength(2);
  });

  it.each([undefined, '', '  ', 1])('reports a Chinese description whose English is %j', (english) => {
    const id = { description: '账号标识', 'x-i18n': { en: { description: english } } };
    expect(adapterSchemaLanguageIssues({ properties: { id } }))
      .toEqual([expect.stringContaining('missing English')]);
  });

  it('reports a field that only has an English translation', () => {
    expect(adapterSchemaLanguageIssues({ properties: { id: { 'x-i18n': bilingual['x-i18n'] } } }))
      .toEqual([expect.stringContaining('must be Chinese')]);
  });

  it('treats a field named like a keyword as a field and ignores default values', () => {
    expect(adapterSchemaLanguageIssues({
      properties: { description: { type: 'string', ...bilingual }, default: { description: 'English' } },
      default: { nested: { description: 'English' } },
    })).toEqual([
      expect.stringContaining('#/properties/default:'),
      expect.stringContaining('#/properties/default:'),
    ]);
  });
});
