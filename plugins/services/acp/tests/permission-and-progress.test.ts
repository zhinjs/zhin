import {
  createCommandChoosePermissionBridge,
  createToolQuestionPermissionBridge,
} from '../src/permission-bridge.js';
import { createThrottledProgressReporter } from '../src/progress-reporter.js';
import type { AcpPermissionRequest } from '../src/client.js';

const sampleRequest: AcpPermissionRequest = {
  sessionId: 'sess-1',
  toolCall: {
    toolCallId: 'tc-1',
    title: 'Edit src/app.ts',
    kind: 'edit',
    rawInput: { path: 'src/app.ts' },
  },
  options: [
    { optionId: 'allow-once', name: '允许一次', kind: 'allow_once' },
    { optionId: 'reject-once', name: '拒绝', kind: 'reject_once' },
  ],
};

describe('@zhin.js/acp permission bridge & progress reporter', () => {
  it('bridges ToolQuestionPort pick answer and fails closed on error/missing port', async () => {
    const ac = new AbortController();
    const noPort = createToolQuestionPermissionBridge({
      agentDisplayName: 'Claude Code',
      timeoutMs: 5000,
      signal: ac.signal,
    });
    expect(await noPort(sampleRequest)).toEqual({ outcome: 'cancelled' });

    const approving = createToolQuestionPermissionBridge({
      agentDisplayName: 'Claude Code',
      timeoutMs: 5000,
      signal: ac.signal,
      question: {
        async ask(req) {
          expect(req.type).toBe('pick');
          expect(req.options).toEqual(['允许一次', '拒绝']);
          return { type: 'pick', value: '允许一次', index: 0 };
        },
      },
    });
    expect(await approving(sampleRequest)).toEqual({ outcome: 'selected', optionId: 'allow-once' });

    const failing = createToolQuestionPermissionBridge({
      agentDisplayName: 'Claude Code',
      timeoutMs: 5000,
      signal: ac.signal,
      question: {
        async ask() {
          throw new Error('timeout');
        },
      },
    });
    expect(await failing(sampleRequest)).toEqual({ outcome: 'cancelled' });
  });

  it('bridges CommandContext.choose and fails closed when undefined', async () => {
    const ok = createCommandChoosePermissionBridge({
      agentDisplayName: 'Codex',
      timeoutMs: 5000,
      choose: async () => 'reject-once',
    });
    expect(await ok(sampleRequest)).toEqual({ outcome: 'selected', optionId: 'reject-once' });

    const timedOut = createCommandChoosePermissionBridge({
      agentDisplayName: 'Codex',
      timeoutMs: 5000,
      choose: async () => undefined,
    });
    expect(await timedOut(sampleRequest)).toEqual({ outcome: 'cancelled' });
  });

  it('throttles and deduplicates tool progress events', () => {
    let clock = 1000;
    const sent: string[] = [];
    const report = createThrottledProgressReporter({
      agentDisplayName: 'Claude',
      throttleMs: 2000,
      now: () => clock,
      send: async (text) => {
        sent.push(text);
      },
    });

    report({
      sessionId: 's1',
      kind: 'tool_call',
      toolCall: { toolCallId: 't1', title: 'Read file', status: 'in_progress' },
      raw: {},
    });
    // Throttled (only 500ms elapsed)
    clock += 500;
    report({
      sessionId: 's1',
      kind: 'tool_call_update',
      toolCall: { toolCallId: 't1', title: 'Read file', status: 'completed' },
      raw: {},
    });
    // Past throttle window
    clock += 2000;
    report({
      sessionId: 's1',
      kind: 'tool_call_update',
      toolCall: { toolCallId: 't1', title: 'Read file', status: 'completed' },
      raw: {},
    });
    // Duplicate key ignored even after throttle window
    clock += 5000;
    report({
      sessionId: 's1',
      kind: 'tool_call_update',
      toolCall: { toolCallId: 't1', title: 'Read file', status: 'completed' },
      raw: {},
    });

    expect(sent).toEqual([
      '[ACP · Claude] Read file (in_progress)',
      '[ACP · Claude] Read file (completed)',
    ]);
  });
});
