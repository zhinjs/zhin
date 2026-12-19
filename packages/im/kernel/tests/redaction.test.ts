import { describe, expect, it } from 'vitest';
import { containsChatOwnerClaimCode, createChatOwnerClaimCodeScanner, isChatIdentityBindText, isSecretLikeKey, matchChatOwnerClaimText, redactChatIdentityBindText, redactChatOwnerClaimText, registerChatOwnerClaimCode, redactApprovalDisplay, redactDecisionPayload, redactSecretText } from '../src/index.js';
import { isClaimInertCharForTest } from '../src/redaction.js';

describe('redaction (moved from @zhin.js/agent, ADR 0061 P1)', () => {
  it('masks secret keys, omits prompts and hides token-shaped text', () => {
    expect(redactDecisionPayload({ apiKey: 'x', prompt: 'full prompt', note: 'Bearer abcdefghijklmnop' })).toEqual({
      apiKey: '[redacted]', prompt: '[omitted]', note: 'Bearer [redacted]',
    });
    expect(redactDecisionPayload(null)).toEqual({});
    expect(redactSecretText('token=sk-abcdefghijkl')).not.toContain('sk-abcdefghijkl');
    expect(isSecretLikeKey('openaiApiKey')).toBe(true);
    expect(isSecretLikeKey('name')).toBe(false);
  });

  it('masks JSON, YAML-style, query-string and Telegram bot-path secrets (#1250 batch 26)', () => {
    expect(redactSecretText('{"token":"abc123secret","name":"x"}')).toBe('{"token":"[redacted]","name":"x"}');
    expect(redactSecretText('{"api_key": "k-9 9", "ok": true}')).toBe('{"api_key": "[redacted]", "ok": true}');
    expect(redactSecretText('api_key: abcdef123456, next')).toBe('api_key: [redacted], next');
    expect(redactSecretText("password: 'hunter2'")).toBe("password: '[redacted]'");
    expect(redactSecretText('GET https://maps.example.com/v1?q=a&key=AbCdEf123&lang=zh')).toBe('GET https://maps.example.com/v1?q=a&key=[redacted]&lang=zh');
    expect(redactSecretText('POST https://api.telegram.org/bot123456:AAH-abcdefghijklmnopqrstuvwxyz012/sendMessage failed'))
      .toBe('POST https://api.telegram.org/bot123456:[redacted]/sendMessage failed');
  });

  it('masks PEM blocks, on one line or many, and a private key cut before its END (#1250 b111)', () => {
    const multi = 'failed: -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nabcdEFGH1234\n-----END PRIVATE KEY-----\nafter';
    expect(redactSecretText(multi)).toBe('failed: -----BEGIN PRIVATE KEY----- [redacted] -----END PRIVATE KEY-----\nafter');
    const single = 'key -----BEGIN RSA PRIVATE KEY----- MIIEabcdef== -----END RSA PRIVATE KEY----- end';
    expect(redactSecretText(single)).toBe('key -----BEGIN RSA PRIVATE KEY----- [redacted] -----END RSA PRIVATE KEY----- end');
    expect(redactSecretText('-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgI\n-----END CERTIFICATE-----')).not.toContain('MIIBszCCAVmgAwIBAgI');
    expect(redactSecretText('pem: -----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIOab')).toBe('pem: [redacted]');
    expect(redactDecisionPayload({ note: single }).note).not.toContain('MIIEabcdef');
  });

  it('leaves numbers and ordinary prose alone', () => {
    expect(redactSecretText('max_tokens: 100, tokens: 32000')).toBe('max_tokens: 100, tokens: 32000');
    expect(redactSecretText('{"tokens": 4096}')).toBe('{"tokens": 4096}');
    expect(redactSecretText('the keyboard is fine; monkey=1')).toBe('the keyboard is fine; monkey=1');
  });
});

describe('chat-owner claim text (ADR 0060 §3.3, zhinjs/zhin#1250)', () => {
  it('matches the keyword first, whitespace, then exactly one token, with or without the prefix', () => {
    expect(matchChatOwnerClaimText('认领 ABCD2345')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('  claim   abcd-2345 \n')).toEqual({ keyword: 'claim', code: 'abcd-2345' });
    expect(matchChatOwnerClaimText('CLAIM ABCD2345')).toEqual({ keyword: 'CLAIM', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('认领　ABCD2345')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('#认领 ABCD2345', '#')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('# 认领 ABCD2345', '#')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    // The bare form works where a prefix is configured.
    expect(matchChatOwnerClaimText('认领 ABCD2345', '#')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    // Another (or a mistyped) punctuation prefix, and brackets copied from the hint, are tolerated.
    expect(matchChatOwnerClaimText('/认领 ABCD2345', '#')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('「认领 ABCD2345」')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    expect(matchChatOwnerClaimText('认领 <ABCD2345>')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    // A word prefix is stripped when it is the configured one.
    expect(matchChatOwnerClaimText('bot 认领 ABCD2345', 'bot')).toEqual({ keyword: '认领', code: 'ABCD2345' });
    // A wrong code has the same shape.
    expect(matchChatOwnerClaimText('认领 不对的码')).toEqual({ keyword: '认领', code: '不对的码' });
  });

  it('leaves ordinary chat that mentions the word alone', () => {
    for (const text of ['我想认领这个任务', '认领', '认领了', '认领了吗 ABCD2345', '谁来认领 这个', 'claim this task',
      'I want to claim ABCD2345', 'claimABCD2345', '认领 ABCD 2345', '请认领 ABCD2345', '']) {
      expect(matchChatOwnerClaimText(text), text).toBeUndefined();
      expect(matchChatOwnerClaimText(text, '#'), text).toBeUndefined();
    }
    expect(matchChatOwnerClaimText('bot 认领 ABCD2345')).toBeUndefined();
  });

  it('finds the current code however it is written', () => {
    for (const text of ['认领 ABCD2345', '认领:ABCD2345', '認領 ABCD2345', 'ｃｌａｉｍ ａｂｃｄ２３４５', '认领码ABCD2345',
      '认领 ABCD2345 谢谢', '认领 ABCD 2345', '认领 abcd-2345!!!!', '认领 AB\u200BCD2345', '@bot 认领 ABCD2345']) {
      expect(containsChatOwnerClaimCode(text, 'ABCD2345'), text).toBe(true);
    }
    for (const text of ['认领 ABCD2346', 'claim it', '我想认领这个任务', '']) expect(containsChatOwnerClaimCode(text, 'ABCD2345'), text).toBe(false);
  });

  it('redacts only a currently open code, and nothing without one', () => {
    expect(redactChatOwnerClaimText('认领 ABCD2345')).toBe('认领 ABCD2345');
    expect(redactChatOwnerClaimText('claim it')).toBe('claim it');
    const unregister = registerChatOwnerClaimCode('ABCD2345');
    try {
      expect(redactChatOwnerClaimText('认领 ABCD2345')).toBe('认领 ***');
      expect(redactChatOwnerClaimText('#claim abcd-2345!!!')).toBe('#claim ***!!!');
      expect(redactChatOwnerClaimText('hello\n认领 ABCD 2345\nbye')).toBe('hello\n认领 ***\nbye');
      expect(redactChatOwnerClaimText('ｃｌａｉｍ ＡＢＣＤ２３４５')).toBe('ｃｌａｉｍ ***');
      // Ordinary chat, and a wrong code, are kept as written.
      for (const text of ['claim it', '认领 任务', '认领 ZZZZ9999']) expect(redactChatOwnerClaimText(text)).toBe(text);
    } finally { unregister(); }
    expect(redactChatOwnerClaimText('认领 ABCD2345')).toBe('认领 ABCD2345');
  });

  it('replaces only the hit when just the NFKC form shows the code (#1289 review)', () => {
    const unregister = registerChatOwnerClaimCode('QWERTY23');
    try {
      expect(redactChatOwnerClaimText('你好，世界！① ＱＷＥＲＴＹ２３')).toBe('你好，世界！① ***');
      expect(redactChatOwnerClaimText('你好，世界！① ＱＷ\u200BＥＲ\u2062ＴＹ２３！')).toBe('你好，世界！① ***！');
      // Two hits, one written in ASCII and one full-width; the characters between are kept.
      expect(redactChatOwnerClaimText('ａ qwerty23 ｂ ＱＷＥＲＴＹ２３ ｃ')).toBe('ａ *** ｂ *** ｃ');
      // Gap characters around a hit are kept; inside it they go with it.
      expect(redactChatOwnerClaimText('「\u200BＱＷＥ-ＲＴＹ２３\u200B」')).toBe('「\u200B***\u200B」');
      expect(redactChatOwnerClaimText('①②③ ＱＷＥＲＴＹ２４')).toBe('①②③ ＱＷＥＲＴＹ２４');
    } finally { unregister(); }
  });

  it('ignores format characters and combining marks inside a code (#1289 review)', () => {
    for (const gap of ['\u2061', '\u2062', '\u2063', '\u2064', '\u200E', '\u200F', '\u180E', '\u034F', '\uFE0F', '\u0301', '\u00AD', '\u2060', '\uFEFF']) {
      const text = `认领 AB${gap}CD${gap}2345`;
      expect(containsChatOwnerClaimCode(text, 'ABCD2345'), JSON.stringify(gap)).toBe(true);
      const unregister = registerChatOwnerClaimCode('ABCD2345');
      try { expect(redactChatOwnerClaimText(text), JSON.stringify(gap)).toBe('认领 ***'); } finally { unregister(); }
    }
    // Visible punctuation still separates symbols.
    expect(containsChatOwnerClaimCode('认领 ABCD.2345', 'ABCD2345')).toBe(false);
  });

  it('shares the open codes across copies of the module (#1289 review)', () => {
    // Another copy of @zhin.js/kernel registers through the same process-wide set.
    const shared = (globalThis as Record<symbol, Set<{ readonly code: string }> | undefined>)[Symbol.for('zhin.kernel.chat-owner-claim-codes')];
    expect(shared).toBeInstanceOf(Set);
    const entry = Object.freeze({ code: 'ZXCV7788' });
    shared!.add(entry);
    try {
      expect(redactChatOwnerClaimText('认领 ZXCV7788')).toBe('认领 ***');
    } finally { shared!.delete(entry); }
    expect(redactChatOwnerClaimText('认领 ZXCV7788')).toBe('认领 ZXCV7788');
    // And a code registered here is visible to the other copy.
    const unregister = registerChatOwnerClaimCode('ZXCV7788');
    try { expect([...shared!].some(item => item.code === 'ZXCV7788')).toBe(true); } finally { unregister(); }
    expect(shared!.size).toBe(0);
  });

  it('scans many strings as one text, without a size limit', () => {
    const scan = (code: string, parts: readonly string[]) => {
      const scanner = createChatOwnerClaimCodeScanner(code);
      return parts.map(part => scanner.feed(part)).includes(true);
    };
    expect(scan('ABCD2345', ['hello', 'claim ab', 'ｃｄ２3', '45'])).toBe(true);
    expect(scan('ABCD2345', ['x'.repeat(100_000), `认领 AB\u200BCD2345`])).toBe(true);
    expect(scan('ABCD2345', [...Array.from({ length: 5000 }, (_, index) => `item ${index}`), 'ABCD2345'])).toBe(true);
    expect(scan('ABCD2345', ['ABCD', '2346', 'claim it'])).toBe(false);
    expect(scan('ABCD2345', [])).toBe(false);
    // Once found, it stays found.
    const scanner = createChatOwnerClaimCodeScanner('ABCD2345');
    expect(scanner.feed('ABCD2345')).toBe(true);
    expect(scanner.feed('nothing')).toBe(true);
  });
});

describe('chat-owner claim code fast path (optimization queue 13)', () => {
  const symbol = /[A-Za-z0-9]/;
  /** The full fold the fast path may skip: as written and after NFKC, upper case, gaps dropped. */
  const reference = (text: string, code: string) => {
    const fold = (value: string) => value.toUpperCase().replace(/[\s\-\p{Cf}\p{M}]+/gu, '');
    const target = fold(code.normalize('NFKC'));
    return fold(text).includes(target) || fold(text.normalize('NFKC')).includes(target);
  };

  it('treats as inert only characters that never fold into a code symbol (every code point)', () => {
    const wrong: string[] = [];
    for (let codePoint = 0x80; codePoint <= 0x10FFFF; codePoint += 1) {
      if (codePoint >= 0xD800 && codePoint <= 0xDFFF) continue;
      const char = String.fromCodePoint(codePoint);
      if (!isClaimInertCharForTest(char)) continue;
      const forms = [char, char.normalize('NFKC'), char.normalize('NFKD')];
      if (forms.some(form => symbol.test(form) || symbol.test(form.toUpperCase()))) wrong.push(codePoint.toString(16));
    }
    expect(wrong).toEqual([]);
    // Unassigned code points may gain a decomposition in a later Unicode version.
    // (Which ones are unassigned depends on the Node running the test: look them up.)
    for (const [from, to] of [[0x300, 0x1CFF], [0x1F191, 0x1FAFF], [0x20000, 0x3FFFF]] as const) {
      let unassigned = 0;
      for (let codePoint = from; codePoint <= to; codePoint += 1) {
        const char = String.fromCodePoint(codePoint);
        if (!/^\p{Cn}$/u.test(char)) continue;
        unassigned += 1;
        // Twice: the first sight settles a lazily checked code unit.
        expect(isClaimInertCharForTest(char), codePoint.toString(16)).toBe(false);
        expect(isClaimInertCharForTest(char), codePoint.toString(16)).toBe(false);
      }
      expect(unassigned, from.toString(16)).toBeGreaterThan(0);
    }
    // The characters the scan skips without a lookup are all assigned.
    expect(/\p{Cn}/u.test(Array.from({ length: 0x9FFF - 0x4E00 + 1 }, (_, index) => String.fromCharCode(0x4E00 + index)).join(''))).toBe(false);
    expect(/\p{Cn}/u.test(Array.from({ length: 0x40 }, (_, index) => String.fromCharCode(0x3000 + index)).join('') + '！＂＃＄％＆＇（）＊＋，－．／：；＜＝＞？＠')).toBe(false);
    // A lone surrogate folds to itself.
    expect(isClaimInertCharForTest('\uD83D')).toBe(true);
    expect(isClaimInertCharForTest('\uDE00')).toBe(true);
    // What the fast path must hand to the full fold.
    for (const char of ['Ａ', '２', '①', '㉑', 'Ⅻ', '℡', '㎏', 'ﬀ', 'ı', 'ſ', 'ß', 'Å', 'é', 'ª', '²', '🄰', '𝐀', 'ｋ']) {
      expect(isClaimInertCharForTest(char), char).toBe(false);
    }
    for (const char of ['你', '，', '！', '（', '\u3000', '😀', '👍', '\uFE0F', '\u200D', '\u0301', 'я', 'α', '한', 'あ', '𠀀', '…']) {
      expect(isClaimInertCharForTest(char), char).toBe(true);
    }
  });

  it('cannot compose a code symbol out of inert characters', () => {
    // NFKC may compose an ASCII letter with a mark (`j` + U+030C → `ǰ`, upper case `J` + U+030C); a
    // composite whose upper case shows a code symbol always decomposes to one, so it needs one as written.
    const wrong: string[] = [];
    for (let codePoint = 0x80; codePoint <= 0x10FFFF; codePoint += 1) {
      if (codePoint >= 0xD800 && codePoint <= 0xDFFF) continue;
      const char = String.fromCodePoint(codePoint);
      const decomposed = char.normalize('NFD');
      if (decomposed !== char && symbol.test(char.toUpperCase()) && !symbol.test(decomposed)) wrong.push(codePoint.toString(16));
    }
    expect(wrong).toEqual([]);
  });

  it('agrees with the full fold on random text', () => {
    let seed = 0x2545F491;
    const random = (limit: number) => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return (seed >>> 0) % limit;
    };
    const pieces = ['q', 'Q', 'w', 'W', 'e', 'r', 't', 'y', 'Y', '2', '3', '4', ' ', '-', '\n', '.', '你', '，', '！', '\u3000',
      '\u200B', '\u2062', '\u0301', '\u030C', '\uFE0F', '😀', '🌀', '\uD83D', 'Ｑ', 'ｗ', '２', '③', 'ſ', 'ı', 'ﬀ', 'ǰ', 'j', 'é', 'я', 'ＱＷＥＲＴＹ２３', 'qwerty23'];
    for (const code of ['QWERTY23', 'qwer-ty23', 'J2Q3', 'SS2', 'FFQ', 'IQ']) {
      for (let round = 0; round < 4000; round += 1) {
        let text = '';
        const length = random(24);
        for (let index = 0; index < length; index += 1) text += pieces[random(pieces.length)];
        expect(containsChatOwnerClaimCode(text, code), `${code} in ${JSON.stringify(text)}`).toBe(reference(text, code));
      }
    }
  });

  it('still finds codes that only upper case or NFKC shows', () => {
    expect(containsChatOwnerClaimCode('认领 qwertyſ2', 'QWERTYS2')).toBe(true);
    expect(containsChatOwnerClaimCode('认领 ﬀq2', 'FFQ2')).toBe(true);
    expect(containsChatOwnerClaimCode('认领 ıq2Z', 'IQ2Z')).toBe(true);
    expect(containsChatOwnerClaimCode('认领 Ⅻ2Q', 'XII2Q')).toBe(true);
    expect(containsChatOwnerClaimCode('认领 ㉑QQ', '21QQ')).toBe(true);
    expect(containsChatOwnerClaimCode('你好 q\u3000w\uFE0Fe😀r', 'QWER')).toBe(false);
    expect(containsChatOwnerClaimCode('你好 q\u3000w\uFE0Fe\u200Br', 'QWER')).toBe(true);
    const unregister = registerChatOwnerClaimCode('QWERTY23');
    try {
      const long = '你好，这是一段普通的中文对话！😀 English words. '.repeat(500);
      expect(redactChatOwnerClaimText(long)).toBe(long);
      expect(redactChatOwnerClaimText(`${long}认领 qwer\u3000ty23`)).toBe(`${long}认领 ***`);
    } finally { unregister(); }
  });
});

describe('chat-identity bind text (ADR 0060 §2.4, #1250 sandbox-transcript-shared-bind-code)', () => {
  it('hides the code of a bind message by its shape alone, with or without a command prefix', () => {
    // Nothing registers bind codes: whether one is open (or expired) never decides.
    expect(redactChatIdentityBindText('绑定 ABCD2345')).toBe('绑定 ***');
    expect(redactChatIdentityBindText('  /绑定 ABCD2345 ')).toBe('/绑定 ***');
    expect(redactChatIdentityBindText('#bind abcd-2345')).toBe('#bind ***');
    expect(redactChatIdentityBindText('BIND <ABCD2345>')).toBe('BIND ***');
    expect(redactChatIdentityBindText('绑定码：ABCD 2345')).toBe('绑定码 ***');
    expect(redactChatIdentityBindText('綁定 ＡＢＣＤ２３４５')).toBe('綁定 ***');
    expect(redactChatIdentityBindText('绑定 AB\u200BCD2345')).toBe('绑定 ***');
    expect(redactChatIdentityBindText('zhin 绑定 ABCD2345', 'zhin')).toBe('zhin 绑定 ***');
    expect(isChatIdentityBindText('绑定 ZZZZ9999')).toBe(true);
    expect(redactChatIdentityBindText('bind zzzz-9999')).toBe('bind ***');
    expect(redactChatIdentityBindText('bind abcd-2345')).toBe('bind ***');
    expect(redactChatIdentityBindText('绑定 abcd 2345')).toBe('绑定 ***');
    expect(redactChatIdentityBindText('bind abcdefg2')).toBe('bind ***');
    expect(redactChatIdentityBindText('绑定 ABCD EFG2')).toBe('绑定 ***');
    expect(redactChatIdentityBindText('绑定 A\u0336BCD2345')).toBe('绑定 ***');
  });

  it('hides an argument with the shape of a code: it cannot be told from one (known trade-off, README)', () => {
    // All 8 symbols are in the alphabet (no 0 / 1 / O / I): a QQ number like this is hidden too.
    expect(redactChatIdentityBindText('绑定 23456789')).toBe('绑定 ***');
    expect(isChatIdentityBindText('#绑定 23456789')).toBe(true);
  });

  it('keeps words without a digit: every bind code holds one (#1250 review)', () => {
    for (const text of ['绑定 ABCDEFGH', 'bind abcdefgh', '绑定 ABCD EFGH', 'bind abcd-efgh', 'BIND <ABCDEFGH>', '綁定 ＡＢＣＤＥＦＧＨ']) {
      expect(redactChatIdentityBindText(text)).toBe(text);
      expect(isChatIdentityBindText(text)).toBe(false);
    }
  });

  it('keeps names, several words and codes split into more than two parts (#1250 review)', () => {
    for (const text of ['bind username', 'BIND ME PLEASE', 'Bind Mysterys', 'bind a-b-c-d-e-f-g-h', '绑定 AB CD 2345', '绑定 ABCD EFGH',
      '绑定 ABCD--2345', '绑定 ABCD_2345', 'bind ABCD2345 now']) {
      expect(redactChatIdentityBindText(text)).toBe(text);
      expect(isChatIdentityBindText(text)).toBe(false);
    }
  });

  it('stays linear on long near-misses (no polynomial backtracking)', () => {
    const started = performance.now();
    for (const filler of [' ', '-', 'A', '!']) {
      const text = `绑定 A${filler.repeat(50_000)}B!`;
      expect(redactChatIdentityBindText(text)).toBe(text);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('leaves other text as written', () => {
    for (const text of ['绑定 ***', '我想绑定 ABCD2345', '绑定 ABCD2345 谢谢', '绑定 12345678', '绑定 ABCD234', '认领 ABCD2345', 'binding ABCD2345', '']) {
      expect(redactChatIdentityBindText(text)).toBe(text);
      expect(isChatIdentityBindText(text)).toBe(false);
    }
  });
});

describe('redactApprovalDisplay depth bound (#1250 b113)', () => {
  it('shows [max depth] past 8 levels instead of the raw value, like redactDecisionPayload', () => {
    let nested: Record<string, unknown> = { api_key: 'sk-deep-secret-0123456789', note: 'Bearer abcdefgh12345678' };
    for (let index = 0; index < 12; index++) nested = { child: nested };
    const shown = JSON.stringify(redactApprovalDisplay({ outer: nested }));
    expect(shown).toContain('[max depth]');
    expect(shown).not.toContain('sk-deep-secret-0123456789');
    expect(shown).not.toContain('abcdefgh12345678');
    // Within the bound the structure is kept and secrets are masked.
    const shallow = redactApprovalDisplay({ a: { b: { password: 'hunter2', n: 1 } } });
    expect(shallow).toEqual({ a: { b: { password: '[redacted]', n: 1 } } });
    // Primitives at any depth are unchanged values, not the marker.
    expect(redactApprovalDisplay(5, 20)).toBe(5);
  });
});
