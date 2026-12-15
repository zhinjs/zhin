import { buildCall, parseFault, parsePost } from './cnblogs.mjs';

describe('cnblogs MetaWeblog channel', () => {
  it('escapes text and encodes structs, arrays and booleans', () => {
    const xml = buildCall('metaWeblog.newPost', ['a&b', { title: '<x>', categories: ['[Markdown]'] }, false]);
    expect(xml).toContain('<methodName>metaWeblog.newPost</methodName>');
    expect(xml).toContain('<string>a&amp;b</string>');
    expect(xml).toContain('<member><name>title</name><value><string>&lt;x&gt;</string></value></member>');
    expect(xml).toContain('<array><data><value><string>[Markdown]</string></value></data></array>');
    expect(xml).toContain('<boolean>0</boolean>');
    expect(buildCall('m', ['a\u0000b'])).toContain('<string>ab</string>');
  });

  it('reads the fault string of a failed call', () => {
    const fault =
      '<methodResponse><fault><value><struct><member><name>faultCode</name><value><int>1</int></value></member>' +
      '<member><name>faultString</name><value><string>bad token</string></value></member></struct></value></fault></methodResponse>';
    expect(parseFault(fault)).toBe('bad token');
    expect(parseFault('<methodResponse><params/></methodResponse>')).toBeUndefined();
  });

  it('splits the title from the post body', () => {
    expect(parsePost('---\ntitle: "Hello"\n---\n\n# Body\n')).toEqual({ title: 'Hello', body: '# Body' });
    expect(parsePost('\uFEFF---\r\ntitle: "Zhin" 发布\r\n---\r\nbody').title).toBe('"Zhin" 发布');
    expect(() => parsePost('# no front matter')).toThrow(/front matter/);
  });
});
