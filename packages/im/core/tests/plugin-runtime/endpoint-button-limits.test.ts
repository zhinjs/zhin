import { applyEndpointInteractiveLimits } from '../../src/plugin-runtime/im/endpoint-button-limits.js';

const button = (id: string, extra: object = {}) => ({ id, label: id, payload: `x:s:${id}`, ...extra });
const keyboard = (...buttons: object[]) => ({ type: 'keyboard', data: { rows: [buttons] } });
const text = (value: string) => ({ type: 'text', data: { text: value } });

describe('endpoint interactive limits', () => {
  it('returns the payload untouched when every button can be shown', () => {
    const payload = [text('hi'), keyboard(button('a'), button('b', { disabled: true }))];
    expect(applyEndpointInteractiveLimits(payload, undefined)).toBe(payload);
    expect(applyEndpointInteractiveLimits(payload, { commandButtons: false, maxButtons: 2 })).toBe(payload);
  });

  it('writes command buttons as numbered text and keeps the hint', () => {
    const remember = vi.fn();
    const command = { type: 'keyboard', data: { rows: [[button('help', { payload: '/help', mode: 'command' })]], fallback: { hint: '也可以直接发送对应指令。', map: { 1: '/help' } } } };
    expect(applyEndpointInteractiveLimits([text('答案'), command, text('尾')], { commandButtons: false }, remember))
      .toEqual([text('答案'), text('\n\n也可以直接发送对应指令。\n1. help\n\n'), text('尾')]);
    expect(remember).toHaveBeenCalledWith({ 1: '/help' });
  });

  it('keeps command buttons with an interactive payload as callback buttons and drops empty rows', () => {
    const restart = button('again', { mode: 'command', command: { enter: true } });
    expect(applyEndpointInteractiveLimits([{ type: 'keyboard', data: { rows: [[], [restart]] } }], { commandButtons: false }))
      .toEqual([keyboard(button('again', { mode: 'callback' }))]);
    expect(applyEndpointInteractiveLimits([text('hi'), { type: 'keyboard', data: { rows: [[]] } }], { commandButtons: false })).toEqual([text('hi')]);
  });

  it('counts the whole message, numbers all keyboards together and uses the allocated numbers', () => {
    const remember = vi.fn((map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, value]) => [String(Number(key) + 4), value])));
    const result = applyEndpointInteractiveLimits([keyboard(button('a'), button('b')), keyboard(button('c'), button('d', { disabled: true }))],
      { maxButtons: 2, disabledButtons: false }, remember) as { type: string; data: any }[];
    expect(remember).toHaveBeenCalledTimes(1);
    expect(result.map(item => item.type)).toEqual(['text', 'keyboard']);
    expect(result[0]!.data.text).toBe('更多选项（回复序号或名称）：\n7. c\n— d (不可用)');
    expect(result[1]!.data.rows.flat().map((item: { id: string }) => item.id)).toEqual(['a', 'b']);
  });

  it('turns every keyboard into text without native buttons', () => {
    const result = applyEndpointInteractiveLimits([text('轮到你'), keyboard(button('a')), keyboard(button('b', { disabled: true }))], { native: false });
    expect(result).toEqual([text('轮到你'), text('\n\n请选择（回复数字）：\n1. a'), text('\n\n— b (不可用)')]);
  });
});
