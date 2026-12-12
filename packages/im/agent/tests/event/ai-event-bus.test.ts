import { describe, expect, it, vi } from 'vitest';
import { getLogger } from '@zhin.js/logger';
import { AgentEventBus } from '../../src/event/ai-event-bus.js';

describe('AgentEventBus failure logging and listener isolation', () => {
  it('logs a warning with event and error when a listener throws synchronously, while running other listeners', async () => {
    const bus = new AgentEventBus();
    const warn = vi.spyOn(getLogger('AgentEventBus'), 'warn').mockImplementation(() => undefined);
    const seen: string[] = [];

    bus.on('ai.processing.start', () => {
      seen.push('first');
    });
    bus.on('ai.processing.start', () => {
      throw new Error('sync boom\nsecond line');
    });
    bus.on('ai.processing.start', async () => {
      await Promise.resolve();
      seen.push('third');
    });

    try {
      await bus.dispatch('ai.processing.start', { sessionId: 's-sync', source: 'zhin-agent' });
      expect(seen).toEqual(['first', 'third']);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain('agent_event_listener_failed');
      expect(line).toContain('event: ai.processing.start');
      expect(line).toContain('error: sync boom⏎second line');
    } finally {
      warn.mockRestore();
      bus.clear();
    }
  });

  it('logs a warning with event and error when an async listener rejects, while isolating other listeners', async () => {
    const bus = new AgentEventBus();
    const warn = vi.spyOn(getLogger('AgentEventBus'), 'warn').mockImplementation(() => undefined);
    const seen: string[] = [];

    bus.on('ai.typing.start', async () => {
      await Promise.resolve();
      throw new Error('async rejection');
    });
    bus.on('ai.typing.start', () => {
      seen.push('healthy-sync');
    });
    bus.on('ai.typing.start', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      seen.push('healthy-async');
    });

    try {
      await bus.dispatch('ai.typing.start', { sessionId: 's-async', source: 'zhin-agent' });
      expect(seen).toEqual(['healthy-sync', 'healthy-async']);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain('agent_event_listener_failed');
      expect(line).toContain('event: ai.typing.start');
      expect(line).toContain('error: async rejection');
    } finally {
      warn.mockRestore();
      bus.clear();
    }
  });

  it('isolates failures on fire-and-forget emit() and tolerates logger transport errors', async () => {
    const bus = new AgentEventBus();
    const warn = vi.spyOn(getLogger('AgentEventBus'), 'warn').mockImplementation(() => {
      throw new Error('logger down');
    });
    const seen: string[] = [];

    bus.on('ai.session.new', () => {
      throw 'string-failure';
    });
    bus.on('ai.session.new', async () => {
      return Promise.reject(new Error('later-async-failure'));
    });
    bus.on('ai.session.new', () => {
      seen.push('survived');
    });

    try {
      bus.emit('ai.session.new', { sessionId: 's-emit', source: 'zhin-agent', reason: 'first_message' });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(seen).toEqual(['survived']);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(String(warn.mock.calls[0]![0])).toContain('error: string-failure');
      expect(String(warn.mock.calls[1]![0])).toContain('error: later-async-failure');
    } finally {
      warn.mockRestore();
      bus.clear();
    }
  });
});
