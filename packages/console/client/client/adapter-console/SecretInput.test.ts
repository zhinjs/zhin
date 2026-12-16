import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allNodes, createHookEnv, isComponent } from '../../tests/hook-harness.js';

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

describe('SecretInput', () => {
  it('defaults to password type and toggles visibility via the eye button', () => {
    const env = createHookEnv();
    const mod = env.load(file('./SecretInput.tsx'));
    const SecretInput = mod.SecretInput as (props: Record<string, unknown>) => unknown;

    let tree = env.mount(() => SecretInput({
      id: 'bot-token',
      value: '${BOT_TOKEN}',
      onChange: () => {},
    }));

    const getInput = (root: unknown) => allNodes(root).find((n) => isComponent(n, 'Input'));
    const getToggle = (root: unknown) => allNodes(root).find((n) => n.props?.['data-slot'] === 'secret-input-toggle');

    let input = getInput(tree);
    let toggle = getToggle(tree);

    expect(input?.props?.type).toBe('password');
    expect(String(input?.props?.className ?? '')).toContain('pr-9');
    expect(input?.props?.style).toMatchObject({ width: '100%', paddingRight: 36 });

    const wrapper = allNodes(tree).find((n) => n.props?.['data-slot'] === 'secret-input');
    expect(wrapper?.props?.style).toMatchObject({
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      width: '100%',
    });

    expect(toggle?.props?.type).toBe('button');
    expect(toggle?.props?.style).toMatchObject({
      position: 'absolute',
      right: 6,
      top: '50%',
      transform: 'translateY(-50%)',
      width: 28,
      height: 28,
    });
    expect(toggle?.props?.['aria-label']).toBe('显示密钥');
    expect(toggle?.props?.['aria-pressed']).toBe(false);
    expect(toggle?.props?.disabled).toBe(false);

    // Click to reveal
    (toggle?.props?.onClick as () => void)();
    tree = env.rerender();
    input = getInput(tree);
    toggle = getToggle(tree);

    expect(input?.props?.type).toBe('text');
    expect(toggle?.props?.['aria-label']).toBe('隐藏密钥');
    expect(toggle?.props?.['aria-pressed']).toBe(true);

    // Click again to hide
    (toggle?.props?.onClick as () => void)();
    tree = env.rerender();
    input = getInput(tree);
    toggle = getToggle(tree);

    expect(input?.props?.type).toBe('password');
    expect(toggle?.props?.['aria-label']).toBe('显示密钥');
    expect(toggle?.props?.['aria-pressed']).toBe(false);
  });

  it('disables reveal when input is disabled or contains a masked placeholder', () => {
    const env = createHookEnv();
    const mod = env.load(file('./SecretInput.tsx'));
    const SecretInput = mod.SecretInput as (props: Record<string, unknown>) => unknown;
    const isMaskedSecretValue = mod.isMaskedSecretValue as (v: unknown) => boolean;

    expect(isMaskedSecretValue('••••••••')).toBe(true);
    expect(isMaskedSecretValue('••••••')).toBe(true);
    expect(isMaskedSecretValue('sk-***123')).toBe(true);
    expect(isMaskedSecretValue('****')).toBe(true);
    expect(isMaskedSecretValue('')).toBe(false);
    expect(isMaskedSecretValue('${BOT_TOKEN}')).toBe(false);
    expect(isMaskedSecretValue('xoxb-real-token')).toBe(false);

    const maskedTree = SecretInput({
      value: '••••••••',
      onChange: () => {},
    });
    const maskedToggle = allNodes(maskedTree).find((n) => n.props?.['data-slot'] === 'secret-input-toggle');
    const maskedInput = allNodes(maskedTree).find((n) => isComponent(n, 'Input'));
    expect(maskedToggle?.props?.disabled).toBe(true);
    expect(maskedInput?.props?.type).toBe('password');

    const disabledTree = SecretInput({
      value: 'my-secret',
      disabled: true,
      onChange: () => {},
    });
    const disabledToggle = allNodes(disabledTree).find((n) => n.props?.['data-slot'] === 'secret-input-toggle');
    const disabledInput = allNodes(disabledTree).find((n) => isComponent(n, 'Input'));
    expect(disabledToggle?.props?.disabled).toBe(true);
    expect(disabledInput?.props?.type).toBe('password');
  });
});
