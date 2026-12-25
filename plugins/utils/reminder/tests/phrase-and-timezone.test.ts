import { describe, expect, it } from 'vitest';
import type { PluginStateStore } from 'zhin.js';
import { REMINDER_PHRASE, readReminderPhrase } from '../src/phrase.js';
import { parseNaturalReminderTime } from '../src/natural-time.js';
import { ReminderTimezone } from '../src/timezone.js';

const read = (text: string) => readReminderPhrase(REMINDER_PHRASE.exec(text) ?? undefined);

describe('whole-sentence reminders', () => {
  it.each([
    ['提醒我十分钟后喝水', '十分钟后', '喝水'],
    ['十分钟后提醒我一下喝水', '十分钟后', '喝水'],
    ['十分钟后提醒我一下子做完', '十分钟后', '一下子做完'],
    ['提醒我 10 分钟后 喝水', '10 分钟后', '喝水'],
    ['请提醒我半小时后，去开会', '半小时后', '去开会'],
    ['两个小时后提醒我交周报', '两个小时后', '交周报'],
    ['明天九点半提醒我开会', '明天九点半', '开会'],
    ['提醒我明天下午3点取快递', '明天下午3点', '取快递'],
    ['提醒我今天18:30下班', '今天18:30', '下班'],
    ['提醒我明天九点三十分开会', '明天九点三十分', '开会'],
    ['提醒我十分钟后3号会议室开会', '十分钟后', '3号会议室开会'],
    ['明天九点提醒我「开会」', '明天九点', '「开会」'],
    ['明天九点提醒我一下开会', '明天九点', '开会'],
    ['十分钟后提醒我好好休息', '十分钟后', '好好休息'],
    ['remind me in 10 minutes to stretch', 'in 10 minutes', 'stretch'],
    ['remind me tomorrow at 09:00 to call Bob', 'tomorrow at 09:00', 'call Bob'],
  ])('%s', (sentence, when, text) => {
    const phrase = read(sentence);
    expect(phrase).toMatchObject({ when, text });
    expect(() => parseNaturalReminderTime(phrase!.when, { now: Date.UTC(2026, 9, 20, 1), timezone: 'Asia/Shanghai', locale: phrase!.locale })).not.toThrow();
  });

  it.each(['提醒我喝水', '提醒我十分钟后', '提醒我明天九点三十开会', '提醒我明天九点钟开会', '提醒我明天九点左右开会', '每天九点提醒我喝水', '你十分钟后提醒我喝水',
    '提醒小王十分钟后喝水', 'remind me later',
    // A word after the time changes it, or there are two times.
    '提醒我明天9:30之前交报告', '提醒我明天9:30前交', '提醒我明天9:30左右交', '提醒我明天9:30分交', '提醒我明天九点前交', '提醒我明天九点到十点开会', '提醒我明天9点-10点开会',
    '提醒我明天上午九点、下午三点吃药', '提醒我明天上午九点，下午三点吃药', '提醒我两天后九点开会', '提醒我三天后的会议要带电脑', '提醒我明天一点一刻开会',
    // Nothing to remind of, or an announcement to others.
    '提醒我明天九点？', '提醒我十分钟后。', '提醒明天九点开会，大家别迟到',
    '明天九点提醒我们开会', '两天后提醒我的是老板', '十分钟后提醒我一下', '明天九点提醒我吧', '十分钟后提醒我行吗？', '提醒我十分钟后好吗',
    '明天九点提醒我一下下午三点开会', '明天九点提醒我一下明天开会', '十分钟后提醒我一下，谢谢', '十分钟后提醒我可以么',
    'remind me tomorrow at 5:00 pm to call mom', 'remind me tomorrow at 05:00 pm to call mom', 'remind me in 1 hour and 30 minutes to leave', 'remind me in 1 hour to 2 hours'])('leaves %s alone', sentence => {
    expect(read(sentence)).toBeUndefined();
  });
});

it.each([['提醒我明天3点开会', true], ['明天  3点提醒我开会', true], ['提醒我明天三点半开会', true], ['提醒我明天3:00开会', true], ['提醒我明天03:00开会', false], ['提醒我明天下午3点开会', false], ['提醒我明天九点开会', false],
  ['提醒我明天十三点开会', false], ['提醒我三天后开会', false]])('%s: asks which half of the day: %s', (sentence, unclear) => {
  expect(read(sentence)?.unclearHour).toBe(unclear);
});

it('answers at once for a long run of filler words', () => {
  // An ambiguous filler list would try 2^40 readings here and hit the test timeout.
  expect(read(`十分钟后提醒我${'好吗'.repeat(40)}喝水`)?.when).toBe('十分钟后');
});

describe('reminder timezone', () => {
  const memory = () => {
    const values = new Map<string, unknown>();
    return { get: async (key: string) => values.get(key), set: async (key: string, value: unknown) => { values.set(key, value); } } as unknown as PluginStateStore;
  };

  it('is UTC until someone picks one, then keeps the choice across restarts', async () => {
    const state = memory(); const first = new ReminderTimezone(undefined, state); await first.ready();
    expect([first.value, first.source]).toEqual(['UTC', 'default']);
    await first.save('Asia/Shanghai');
    const restarted = new ReminderTimezone('', state); await restarted.ready();
    expect([restarted.value, restarted.source]).toEqual(['Asia/Shanghai', 'saved']);
  });

  it('lets the configuration win, an explicit UTC included', async () => {
    const state = memory(); await new ReminderTimezone(undefined, state).save('Asia/Shanghai');
    const configured = new ReminderTimezone('UTC', state); await configured.ready();
    expect([configured.value, configured.source]).toEqual(['UTC', 'config']);
  });
});
