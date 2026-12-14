import { describe, expect, it } from 'vitest';
import { formatInboundMetadata, isOneBot11BotMentioned, type OneBot11Event } from '../src/protocol.js';

describe('onebot11 protocol audit regressions', () => {
  it('detects bot mentions in CQ string mode while ignoring qq=all and other users', () => {
    expect(isOneBot11BotMentioned({
      selfId: '10001',
      message: '[CQ:at,qq=10001] hello',
    })).toBe(true);

    expect(isOneBot11BotMentioned({
      selfId: '10001',
      message: '[CQ:at,name=Bot,qq=10001] hello',
    })).toBe(true);

    expect(isOneBot11BotMentioned({
      selfId: '10001',
      raw_message: '[CQ:at,qq=10001] via raw',
    })).toBe(true);

    expect(isOneBot11BotMentioned({
      selfId: '10001',
      message: '[CQ:at,qq=all] everyone',
    })).toBe(false);

    expect(isOneBot11BotMentioned({
      selfId: '10001',
      message: '[CQ:at,qq=99999] someone else',
    })).toBe(false);
  });

  it('sets mentioned=true in formatInboundMetadata for CQ string events', () => {
    const ev = {
      post_type: 'message',
      message_type: 'group',
      self_id: 10001,
      group_id: 20002,
      user_id: 30003,
      message_id: 40004,
      message: '[CQ:at,qq=10001] hi',
      raw_message: '[CQ:at,qq=10001] hi',
    } as unknown as OneBot11Event;

    expect(formatInboundMetadata(ev, 'ob11-1').mentioned).toBe(true);
  });
});
