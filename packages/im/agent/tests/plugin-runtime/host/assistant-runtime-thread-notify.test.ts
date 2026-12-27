/**
 * A scheduled job created inside a thread/topic saves `target.threadId`; its notification must be
 * delivered back into that thread, not to the parent conversation.
 */
import { isUntrustedContent } from '@zhin.js/core/runtime';
import { rootPluginId } from '@zhin.js/kernel';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAssistantScheduleRuntime } from '../../../src/plugin-runtime/host/assistant-runtime.js';
import { AgentBindingRegistry } from '../../../src/config/agent-binding-registry.js';
import { DEFAULT_CONFIG } from '../../../src/config/index.js';

const dirs: string[] = [];
const disposers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function setup() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'zhin-schedule-thread-'));
  dirs.push(projectRoot);
  const send = vi.fn(async (_input: unknown) => ({ messageId: 'm1', receipt: { status: 'sent' as const } }));
  const agent = {
    config: DEFAULT_CONFIG,
    hostMailbox: new Proxy({}, { get: () => async () => undefined }),
    getControlPlane: () => undefined,
    getDecisionEvents: () => undefined,
    getEventEmitter: () => ({ dispatch: async () => undefined }),
  };
  const service = { getBindingRegistry: () => new AgentBindingRegistry({ zhin: {} }) };
  const im = { permissionHost: { currentSenderRoles: () => undefined }, endpoints: { send, capabilities: () => undefined } };
  const schedule = createAssistantScheduleRuntime(
    agent as never, service as never, { execute: vi.fn() } as never, im as never, projectRoot,
    { enabled: true } as never, { record: () => undefined } as never,
  );
  disposers.push(schedule.dispose);
  return { router: schedule.notificationRouter, send };
}

const scene = { platform: 'discord', endpointKey: 'bot1', kind: 'channel' as const, sceneId: 'c1' };

describe('scheduled notification thread target', () => {
  it('delivers into the saved thread instead of the parent conversation', async () => {
    const { router, send } = setup();
    const result = await router.deliver({ notify: { channel: 'im', target: { channel: 'im', scene, threadId: 't9' } }, content: 'hello', source: 'scheduled' });
    expect(result.delivered).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toMatchObject({ adapter: 'discord', endpointKey: 'bot1', conversation: { kind: 'channel', id: 'c1', threadId: 't9' } });
  });

  it('only an operator template reaches the outbound chain as a template', async () => {
    const { router, send } = setup();
    const notify = { channel: 'im' as const, target: { channel: 'im' as const, scene } };
    await router.deliver({ notify, content: '${1+1}', source: 'scheduled', template: true });
    await router.deliver({ notify, content: '${1+1}', source: 'scheduled' });
    const [template, output] = send.mock.calls.map(call => call[0] as { content: unknown });
    expect(template!.content).toBe('${1+1}');
    expect(isUntrustedContent(output!.content)).toBe(true);
    // Expanded whatever the adapter or the root plugin declares in `messageTemplates`.
    expect(template).toMatchObject({ requester: rootPluginId(), operatorTemplate: true });
  });

  it('a target without a thread is sent to the conversation itself', async () => {
    const { router, send } = setup();
    await router.deliver({ notify: { channel: 'im', target: { channel: 'im', scene } }, content: 'hello', source: 'scheduled' });
    expect(send.mock.calls[0]![0]).toMatchObject({ conversation: { kind: 'channel', id: 'c1' } });
    expect((send.mock.calls[0]![0] as { conversation: object }).conversation).not.toHaveProperty('threadId');
  });
});
