import { describe, expect, it } from 'vitest';
import {
  childPluginId,
  componentHostToken,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type ComponentHost,
  type RuntimeSnapshot,
  renderTemplatePaths,
} from '@zhin.js/kernel';
import { ComponentIndex, componentFeatureId, defineComponent } from '@zhin.js/component';
import { jsx } from '@zhin.js/jsx';
import type { ConversationRef } from '@zhin.js/im';
import { OutboundRenderer } from '../../src/plugin-runtime/im/outbound-renderer.js';
import { component, literalText, type IncomingContext, type SendContent } from '../../src/plugin-runtime/im/contracts.js';

const rootId = 'plugin:root';

function createHost(): ComponentHost {
  return { compileTemplate: (text, ctx) => renderTemplatePaths(text, { ...ctx }) };
}

function snapshotWithHost(): RuntimeSnapshot {
  const hostResources = new Map([[componentHostToken.id, createHost()]]);
  return {
    root: rootId,
    projections: new Map(),
    resources: new Map([[rootId, hostResources]]),
  } as unknown as RuntimeSnapshot;
}

function snapshotWithoutHost(): RuntimeSnapshot {
  return {
    root: rootId,
    projections: new Map(),
    resources: new Map([[rootId, new Map()]]),
  } as unknown as RuntimeSnapshot;
}

const requester = 'plugin:test' as never;

const conversation: ConversationRef = {
  endpoint: { id: 'sandbox:default', adapter: 'sandbox' },
  kind: 'group',
  id: 'test-channel-1',
};

const incoming: IncomingContext = {
  sender: { id: 'user-42', name: 'Alice', roles: ['admin'] },
  content: '你好机器人',
  messageId: 'msg-12345',
  timestamp: 1723370000000,
  endpointId: 'test-bot',
  mentioned: true,
};

describe('definePlugin({ messageTemplates: false })', () => {
  const root = rootPluginId();
  const literal = childPluginId(root, 'literal');
  const compute = '${1+1}';
  function snapshotWith(flags: Readonly<Record<string, boolean>>): RuntimeSnapshot {
    const node = (id: typeof root, children: (typeof root)[] = []) => ({ id, ...(id === root ? {} : { parent: root }), instanceKey: id, packageName: `@test/${id}`,
      packageRoot: '/project', children, ...(flags[id] === false ? { messageTemplates: false as const } : {}) });
    const slot = (owner: typeof root, localName: string) => createCapabilitySlot({ owner, feature: componentFeatureId, localName,
      source: `/components/${localName}/index.tsx`, definition: defineComponent({ render: () => `card ${compute}` }) });
    const slots = [slot(root, 'root-card'), slot(literal, 'own-card')];
    const state = { root, tree: new Map([[root, node(root, [literal])], [literal, node(literal)]]), config: new Map(),
      resources: new Map([[root, new Map([[componentHostToken.id, createHost()]])], [literal, new Map()]]),
      capabilities: new Map(slots.map(item => [item.id, item])), projections: new Map() };
    const view = createSnapshotView(0, state as never);
    return createSnapshotView(0, { ...view, projections: new Map([[componentFeatureId, new ComponentIndex(slots, view)]]) } as never);
  }
  const render = (content: SendContent, owner: typeof root, flags: Readonly<Record<string, boolean>>) =>
    new OutboundRenderer().render(content, { requester: owner, snapshot: snapshotWith(flags), conversation, incoming });

  it('sends strings, text segments and nested parts of that plugin as written', async () => {
    const flags = { [literal]: false };
    expect(await render(`a ${compute}`, literal, flags)).toBe(`a ${compute}`);
    expect(await render({ type: 'text', data: { text: compute } }, literal, flags)).toEqual({ type: 'text', data: { text: compute } });
    expect(JSON.stringify(await render(['a ', [compute]], literal, flags))).toContain(compute);
    expect(await render(component('own-card', {}), literal, flags)).toBe(`card ${compute}`);
    // Other plugins of the same instance are unaffected.
    expect(await render(`a ${compute}`, root, flags)).toBe('a 2');
  });

  it('does not expand the output of a component whose owner declared it, whoever sends it', async () => {
    expect(await render(component('root-card', {}), literal, {})).toBe('card 2');
    expect(await render(component('root-card', {}), literal, { [root]: false })).toBe(`card ${compute}`);
    expect(JSON.stringify(await render(jsx('root-card', {}) as never, literal, { [root]: false }))).toContain(compute);
    // The sender's own text around it is still a template.
    expect(JSON.stringify(await render([`sum ${compute} `, component('root-card', {})], literal, { [root]: false }))).toMatch(/sum 2 .*card \$\{1\+1\}/u);
  });

  it('keeps expanding an operator template sent in the name of a plugin that declared it', async () => {
    const context = { requester: root, snapshot: snapshotWith({ [root]: false }), conversation };
    expect(await new OutboundRenderer().render(compute, { ...context, operatorTemplate: true })).toBe('2');
    expect(await new OutboundRenderer().render(compute, context)).toBe(compute);
  });

  it('literalText() marks only text that carries a placeholder', async () => {
    expect(literalText('plain')).toBe('plain');
    expect(await render(literalText(compute), root, {})).toEqual([compute]);
  });
});

describe('OutboundRenderer template compilation', () => {
  const renderer = new OutboundRenderer();

  it('evaluates safe bounded ${expr} in plain string content', async () => {
    const result = await renderer.render('1+1=${1+1}', {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toBe('1+1=2');
  });

  it('leaves plain strings without ${} unchanged', async () => {
    const result = await renderer.render('hello world', {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toBe('hello world');
  });

  it('evaluates safe expressions in text segment data and substitutes context paths', async () => {
    const seg = { type: 'text', data: { text: '结果=${2*3}' } };
    const result = await renderer.render(seg, {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toEqual({ type: 'text', data: { text: '结果=6' } });
    expect(await renderer.render({ type: 'text', data: { text: '平台=${bot.adapter}' } }, {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    })).toEqual({ type: 'text', data: { text: '平台=sandbox' } });
  });

  it('passes non-text segments through unchanged', async () => {
    const seg = { type: 'image', data: { url: 'https://example.com/a.png' } };
    const result = await renderer.render(seg, {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toBe(seg);
  });

  it('compiles templates inside arrays', async () => {
    const content = [
      { type: 'text', data: { text: '${1+1} ${conversation.kind}' } },
      { type: 'image', data: { url: 'a.png' } },
    ] as const;
    const result = await renderer.render(content as any, {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toEqual([
      { type: 'text', data: { text: '2 group' } },
      { type: 'image', data: { url: 'a.png' } },
    ]);
  });

  it('does not spend component recursion depth on nested plain arrays', async () => {
    let content: SendContent = 'value=${conversation.kind}';
    for (let index = 0; index < 80; index++) content = [content];
    expect(await renderer.render(content, {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: incoming,
    })).toEqual(['value=group']);
  });

  it('rejects direct and indirect array cycles without rejecting shared sibling arrays', async () => {
    const direct: SendContent[] = []; direct.push(direct);
    await expect(renderer.render(direct, { requester: requester, snapshot: snapshotWithoutHost() })).rejects.toThrow('Cyclic SendContent array');
    const first: SendContent[] = [], second: SendContent[] = [first]; first.push(second);
    await expect(renderer.render(first, { requester: requester, snapshot: snapshotWithoutHost() })).rejects.toThrow('Cyclic SendContent array');
    const shared = ['shared'];
    expect(await renderer.render([shared, [shared]], { requester: requester, snapshot: snapshotWithoutHost() })).toEqual(['shared', 'shared']);
  });

  it('limits pathological array nesting independently of component depth', async () => {
    let content: SendContent = 'leaf';
    for (let index = 0; index < 512; index++) content = [content];
    expect(await renderer.render(content, { requester: requester, snapshot: snapshotWithoutHost() })).toEqual(['leaf']);
    await expect(renderer.render([content], { requester: requester, snapshot: snapshotWithoutHost() })).rejects.toThrow('SendContent array depth exceeded 512');
  });

  it('counts component expansions even when every result is wrapped in nested arrays', async () => {
    const owner = rootPluginId();
    const componentCycle: SendContent[] = [];
    const definition = defineComponent<{ remaining: number }, SendContent>({
      render: ({ remaining }) => remaining < 0 ? componentCycle : remaining === 0 ? [['done']] : [[component('recursive', { remaining: remaining - 1 })]],
    });
    const slot = createCapabilitySlot({
      owner, feature: componentFeatureId, localName: 'recursive', source: '/components/recursive/index.ts', definition,
    });
    const view = createSnapshotView(0, {
      root: owner,
      tree: new Map([[owner, { id: owner, instanceKey: 'root', packageName: '@test/components', packageRoot: '/project', children: [] }]]),
      config: new Map([[owner, {}]]), resources: new Map([[owner, new Map()]]), capabilities: new Map([[slot.id, slot]]), projections: new Map(),
    });
    const snapshot = createSnapshotView(0, { ...view, projections: new Map([[componentFeatureId, new ComponentIndex([slot], view)]]) });
    expect(await renderer.render(component('recursive', { remaining: 31 }), {
      requester: owner,
      snapshot: snapshot,
    })).toEqual(['done']);
    await expect(renderer.render(component('recursive', { remaining: 32 }), {
      requester: owner,
      snapshot: snapshot,
    })).rejects.toThrow('Component render depth exceeded 32');
    componentCycle.push(component('recursive', { remaining: -1 }));
    await expect(renderer.render(componentCycle, { requester: owner, snapshot: snapshot })).rejects.toThrow('Cyclic SendContent array');
  });

  it('leaves globals, calls and unknown names exactly as written', async () => {
    for (const text of [
      '${globalThis}', '${process.env.HOME}', "${sender.constructor.constructor('return process')()}",
      'price is ${amount} USD', 'echo ${HOME:-/root} && for (const x of xs) { console.log(`${x + 1}`) }',
    ]) {
      expect(await renderer.render(text, {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      })).toBe(text);
    }
  });

  it('inserts echoed user content verbatim without rescanning it', async () => {
    const result = await renderer.render('你说了: ${message.content}', {
      requester: requester,
      snapshot: snapshotWithHost(),
      conversation: conversation,
      incoming: { ...incoming, content: '${sender.id} ${1+1}' },
    });
    expect(result).toBe('你说了: ${sender.id} ${1+1}');
  });

  it('passes ${} through unchanged when ComponentHost is absent', async () => {
    const result = await renderer.render('${1+1}', {
      requester: requester,
      snapshot: snapshotWithoutHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toBe('${1+1}');
  });

  it('passes text segments through when ComponentHost is absent', async () => {
    const seg = { type: 'text', data: { text: '${2*3}' } };
    const result = await renderer.render(seg, {
      requester: requester,
      snapshot: snapshotWithoutHost(),
      conversation: conversation,
      incoming: incoming,
    });
    expect(result).toBe(seg);
  });

  describe('conversation context', () => {
    it('exposes bot.adapter and bot.endpoint', async () => {
      const result = await renderer.render('平台=${bot.adapter} 账号=${bot.endpoint}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('平台=sandbox 账号=sandbox:default');
    });

    it('exposes conversationId and kind', async () => {
      const result = await renderer.render('会话=${conversation.id} 类型=${conversation.kind}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('会话=test-channel-1 类型=group');
    });
  });

  describe('incoming message context', () => {
    it('exposes sender.name', async () => {
      const result = await renderer.render('你好 ${sender.name}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('你好 Alice');
    });

    it('exposes incoming content', async () => {
      const result = await renderer.render('你说了: ${message.content}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('你说了: 你好机器人');
    });

    it('exposes messageId', async () => {
      const result = await renderer.render('消息ID=${message.id}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('消息ID=msg-12345');
    });

    it('exposes timestamp', async () => {
      const result = await renderer.render('时间=${message.timestamp}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('时间=1723370000000');
    });

    it('exposes endpointId', async () => {
      const result = await renderer.render('机器人=${bot.endpointId}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('机器人=test-bot');
    });

    it('exposes mentioned', async () => {
      const result = await renderer.render('被@=${message.mentioned}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
        incoming: incoming,
      });
      expect(result).toBe('被@=true');
    });

    it('leaves the removed top-level placeholders as written', async () => {
      const text = '${adapter} ${endpoint} ${kind} ${conversationId} ${content} ${segments[0].type} ${messageId} ${timestamp} ${endpointId} ${mentioned} ${prefix} ${menu}';
      expect(await renderer.render(text, { requester, snapshot: snapshotWithHost(), conversation, incoming })).toBe(text);
    });

    it('exposes message segments', async () => {
      const result = await renderer.render('${message.segments[0].type}', {
        requester, snapshot: snapshotWithHost(), conversation,
        incoming: { ...incoming, segments: [{ type: 'image', data: { url: 'a.png' } }] },
      });
      expect(result).toBe('image');
    });

    it('handles missing incoming gracefully', async () => {
      const result = await renderer.render('${sender} ${sender.name} ${message.content}', {
        requester: requester,
        snapshot: snapshotWithHost(),
        conversation: conversation,
      });
      expect(result).toBe('${sender} ${sender.name} ${message.content}');
    });
  });

  describe('top-level host/process context (process/cpu/memory/os/runtime)', () => {
    it('exposes process memory, CPU, OS, and runtime versions lazily without exposing process.env', async () => {
      const result = await renderer.render(
        'node=${runtime.node}|os=${os.platform}/${os.arch}/${os.release}|cpu=${cpu.cores}|rss=${process.rssMB}|heap=${process.heapUsedMB}|ok=${cpu.cores > 0 && process.rss > 0}|env=${process.env.HOME}',
        { requester, snapshot: snapshotWithHost(), conversation },
      );
      expect(result).toContain(`node=${process.version}`);
      expect(result).toContain(`os=${process.platform}/${process.arch}/`);
      expect(result).toContain('ok=true');
      expect(result).toContain('env=${process.env.HOME}');
    });

    it('exposes CPU model, memory totals, OS load/uptime, time snapshot, and bot stats', async () => {
      const model = await renderer.render('${cpu.model}|${cpu.speed}', {
        requester, snapshot: snapshotWithHost(), conversation,
      });
      expect(model).not.toContain('${');

      const mem = await renderer.render(
        '${memory.usedGB}/${memory.totalGB} free=${memory.freeGB} (${memory.usagePercent}%) up=${os.uptimeText} load=${os.load1}/${os.load5}/${os.load15}',
        { requester, snapshot: snapshotWithHost(), conversation },
      );
      expect(mem).not.toContain('${');

      const timeAndBot = await renderer.render(
        '${time.date} ${time.time} ${time.weekday} tz=${time.timezone} v8=${runtime.v8} gen=${bot.generation} plugins=${bot.pluginCount} heap=${process.heapPercent}% up=${process.uptimeText}',
        { requester, snapshot: snapshotWithHost(), conversation },
      );
      expect(timeAndBot).not.toContain('${');
      expect(timeAndBot).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 星期/);
    });
  });
});
