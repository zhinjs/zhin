import { describe, expect, it } from 'vitest';
import {
  AgentCompactionRuntime,
  ContextBudgetCoordinator,
  resolveCompactionTriggerTokens,
  resolveUnifiedHistoryAndCompactionBudget,
} from '../../src/memory/compaction-runtime.js';

describe('resolveCompactionTriggerTokens', () => {
  it('triggers at 70% of the window minus the fixed prompt by default', () => {
    expect(resolveCompactionTriggerTokens(undefined, 128_000, 4_000)).toBe(85_600);
  });

  it('honours thresholdRatio', () => {
    expect(resolveCompactionTriggerTokens({ thresholdRatio: 0.5 }, 100_000)).toBe(50_000);
  });

  it('never exceeds the window minus the safety buffer', () => {
    expect(resolveCompactionTriggerTokens({ thresholdRatio: 1 }, 100_000)).toBe(87_000);
  });

  it('does not raise the trigger above the available budget to fit retention', () => {
    expect(resolveCompactionTriggerTokens({ keepRecentTokens: 20_000 }, 32_000, 10_000)).toBe(9_000);
  });
});

it.each([8_192, 16_384])('uses the available message budget in a %i-token window', (window) => {
  const trigger = resolveCompactionTriggerTokens(undefined, window, 1_000);
  expect(trigger).toBeLessThanOrEqual(Math.floor(window * 0.7) - 1_000);
  expect(trigger).toBeGreaterThanOrEqual(0);
});

it('never returns a negative budget when fixed instructions consume the window', () => {
  expect(resolveCompactionTriggerTokens(undefined, 8_192, 9_000)).toBe(0);
});

describe('resolveUnifiedHistoryAndCompactionBudget', () => {
  it('caps triggerTokens at windowTokens and keepRecentTokens at 75% of windowTokens', () => {
    const budget = resolveUnifiedHistoryAndCompactionBudget({
      windowTokens: 8_000,
      windowMessages: 20,
      triggerTokens: 20_000,
      keepRecentTokens: 15_000,
      triggerMessages: 50,
      keepRecentMessages: 30,
    });
    expect(budget).toEqual({
      windowTokens: 8_000,
      windowMessages: 20,
      effectiveTriggerTokens: 8_000,
      effectiveKeepRecentTokens: 6_000,
      effectiveTriggerMessages: 20,
      effectiveKeepRecentMessages: 15,
    });
  });

  it('derives sensible defaults when only windowTokens and windowMessages are given', () => {
    const runtime = new AgentCompactionRuntime({ historyWindowTokens: 10_000, historyWindowMessages: 24 });
    const aligned = runtime.alignWithHistoryWindow({ maxTokens: 10_000, maxMessages: 24, triggerMessages: 20 });
    expect(aligned.windowTokens).toBe(10_000);
    expect(aligned.windowMessages).toBe(24);
    expect(aligned.effectiveTriggerTokens).toBe(8_500);
    expect(aligned.effectiveKeepRecentTokens).toBe(4_250);
    expect(aligned.effectiveTriggerMessages).toBe(20);
    expect(aligned.effectiveKeepRecentMessages).toBe(12);
  });
});

describe('ContextBudgetCoordinator', () => {
  it('computes 0.85 trigger and 0.40 keepRecent aligned with active L2 history budget', () => {
    const coordinator = new ContextBudgetCoordinator();

    expect(coordinator.coordinate({
      contextWindow: 128_000,
      reservedTokens: 4_000,
      historyWindow: { budget: 8_000, maxMessages: 40 },
    })).toEqual({
      l2Budget: 8_000,
      compactTrigger: 6_800,
      keepRecentTarget: 3_200,
      historyWindowMessages: 40,
      triggerMessages: 34,
      keepRecentMessages: 16,
    });

    expect(coordinator.coordinate({
      contextWindow: 128_000,
      reservedTokens: 4_000,
      historyWindow: { budget: 24_000, maxMessages: Number.POSITIVE_INFINITY },
    })).toEqual({
      l2Budget: 24_000,
      compactTrigger: 20_400,
      keepRecentTarget: 9_600,
    });
  });

  it('bounds l2Budget by model window ceiling when contextWindow is smaller than history budget', () => {
    const coordinator = new ContextBudgetCoordinator();
    const coordinated = coordinator.coordinate({
      contextWindow: 8_192,
      reservedTokens: 1_000,
      historyWindow: { budget: 24_000 },
    });
    // resolveCompactionTriggerTokens(undefined, 8_192, 1_000) = 4_734
    expect(coordinated.l2Budget).toBe(4_734);
    expect(coordinated.compactTrigger).toBe(Math.floor(0.85 * 4_734));
    expect(coordinated.keepRecentTarget).toBe(Math.floor(0.40 * 4_734));
  });

  it('falls back to model compaction thresholds when history token bound is disabled (0)', () => {
    const coordinator = new ContextBudgetCoordinator();
    const coordinated = coordinator.coordinate({
      contextWindow: 128_000,
      reservedTokens: 4_000,
      historyWindow: { budget: 0 },
    });
    expect(coordinated.l2Budget).toBe(85_600);
    expect(coordinated.compactTrigger).toBe(85_600);
    expect(coordinated.keepRecentTarget).toBe(20_000);
  });
});
