import { describe, expect, it } from 'vitest';
import { EMPTY_TOKEN_USAGE, projectPromptContext, type AssistantMessage } from '@zhin.js/ai';
import { projectAssistantHistoryPlainText } from '../../src/context/history-window.js';
import { omitInlineBinaryInAssistantMessage } from '../../src/media/inline-binary.js';

function makeSignedAssistant(text: string, withActor = false): AssistantMessage {
  return {
    role: 'assistant',
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    usage: EMPTY_TOKEN_USAGE,
    stopReason: 'stop',
    timestamp: Date.now(),
    providerStateScope: {
      serviceId: 'anthropic',
      accountId: 'acc-1',
      accountIncarnation: 'inc-1',
      model: 'claude-sonnet-5-5',
      protocol: 'anthropic-messages',
    },
    ...(withActor ? {
      assistantActor: { subjectId: 'bot-1', displayName: 'Bot', origin: 'self' as const, scope: 'group' as const },
      messageId: 'm-1',
    } : {}),
    content: [
      { type: 'thinking', thinking: '', providerOptions: { anthropic: { signature: 'sig-2572-chars' } } },
      { type: 'text', text },
    ],
  };
}

describe('assistant history rewriters strip provider-opaque reasoning state', () => {
  it('projectPromptContext strips thinking and providerStateScope when prepending participant header', () => {
    const projected = projectPromptContext([makeSignedAssistant('正文内容', true)]);
    const assistant = projected[0] as AssistantMessage;
    expect(assistant.providerStateScope).toBeUndefined();
    expect(assistant.content.some((b) => b.type === 'thinking')).toBe(false);
    expect(assistant.content[0]).toMatchObject({ type: 'text' });
    expect((assistant.content[0] as { text: string }).text).toContain('正文内容');
  });

  it('projectAssistantHistoryPlainText strips thinking and providerStateScope when unpacking structured JSON', () => {
    const jsonReply = JSON.stringify({ messages: [{ segments: [{ type: 'text', data: { text: '你好世界' } }] }] });
    const projected = projectAssistantHistoryPlainText([makeSignedAssistant(jsonReply)]);
    const assistant = projected[0] as AssistantMessage;
    expect(assistant.providerStateScope).toBeUndefined();
    expect(assistant.content).toEqual([{ type: 'text', text: '你好世界' }]);
  });

  it('omitInlineBinaryInAssistantMessage strips thinking and providerStateScope when replacing inline binary', () => {
    const payload = `data:image/png;base64,${'A'.repeat(4096)}`;
    const projected = omitInlineBinaryInAssistantMessage(makeSignedAssistant(payload));
    expect(projected.providerStateScope).toBeUndefined();
    expect(projected.content.some((b) => b.type === 'thinking')).toBe(false);
  });
});
