import { describe, it, expect, vi } from 'vitest';
import {
  createNotificationRouter,
  imNotifyToSendOptions,
  parseJobNotify,
  resolveEffectiveNotify,
} from '../../src/assistant/notification-router.js';

const groupTarget = {
  channel: 'im' as const,
  target: {
    channel: 'im' as const,
    scene: {
      platform: 'qq',
      endpointKey: 'bot1',
      sceneId: 'group1',
      kind: 'group' as const,
    },
  },
};

const privateTarget = {
  channel: 'im' as const,
  target: {
    channel: 'im' as const,
    scene: {
      platform: 'icqq',
      endpointKey: '1',
      sceneId: 's2',
      kind: 'private' as const,
    },
  },
};

describe('NotificationRouter', () => {
  it('passes captured language to an explicitly supplied legacy sendMessage port', async () => {
    const sendMessage = vi.fn(async () => 'sent');
    const router = createNotificationRouter({ resolveAdapter: () => ({ sendMessage }) });
    await router.deliver({ notify: privateTarget, content: '原始任务输出', locale: 'en' });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      context: 'icqq', endpoint: '1', id: 's2', type: 'private', content: '原始任务输出', locale: 'en',
    });
  });

  it('imNotifyToSendOptions 构建 IM 发送选项', () => {
    expect(imNotifyToSendOptions(groupTarget, 'hello')).toEqual({
      context: 'qq',
      endpoint: 'bot1',
      id: 'group1',
      type: 'group',
      content: 'hello',
    });
  });

  it('parseJobNotify 拒绝 legacy flat im notify', () => {
    expect(() =>
      parseJobNotify({ channel: 'im', platform: 'icqq', endpointKey: '1' }),
    ).toThrow(/target/);
  });

  it('resolveEffectiveNotify 将 channel:im 解析为 defaults target', () => {
    const notify = resolveEffectiveNotify(
      { channel: 'im' },
      privateTarget,
    );
    expect(parseJobNotify(notify)).toEqual(privateTarget);
  });

  it('resolveEffectiveNotify 已有完整 IM target 时直接返回，不混入 defaults 的可选字段', () => {
    const explicitTarget = {
      channel: 'im' as const,
      target: {
        channel: 'im' as const,
        scene: {
          platform: 'icqq',
          endpointKey: '1',
          sceneId: 's2',
          kind: 'private' as const,
        },
      },
    };
    const defaultsWithOptionals = {
      channel: 'im' as const,
      target: {
        channel: 'im' as const,
        scene: {
          platform: 'discord',
          endpointKey: 'bot-default',
          sceneId: 'chan-default',
          kind: 'channel' as const,
          senderId: 'default-sender',
          parent: { kind: 'channel' as const, id: 'guild-default' },
        },
        threadId: 'thread-default',
        quoteId: 'quote-default',
      },
    };
    const notify = resolveEffectiveNotify(explicitTarget, defaultsWithOptionals);
    expect(notify).toBe(explicitTarget);
    expect(notify).toEqual(explicitTarget);
  });

  it('silent 通道不调用 sendMessage', async () => {
    const sendMessage = vi.fn();
    const router = createNotificationRouter({
      resolveAdapter: () => ({ sendMessage }),
    });
    const result = await router.deliver({
      notify: { channel: 'silent' },
      content: 'hidden',
      jobId: 'j1',
    });
    expect(result.delivered).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('im 通道经 Adapter.sendMessage 投递', async () => {
    const sendMessage = vi.fn(async () => 'msg-1');
    const router = createNotificationRouter({
      resolveAdapter: (platform) => (platform === 'icqq' ? { sendMessage } : undefined),
    });
    const result = await router.deliver({
      notify: {
        channel: 'im',
        target: {
          channel: 'im',
          scene: {
            platform: 'icqq',
            endpointKey: '8596238',
            sceneId: '1659488338',
            kind: 'private',
          },
        },
      },
      content: '早报内容',
    });
    expect(result.delivered).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith({
      context: 'icqq',
      endpoint: '8596238',
      id: '1659488338',
      type: 'private',
      content: '早报内容',
    });
  });
});
