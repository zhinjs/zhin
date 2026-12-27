import { createRequire } from 'node:module';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { IntlProvider } from '@zhin.js/client';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';

vi.mock('@icqqjs/icqq', async () => import('./_icqq-mock.js'));

import type { IcqqAssetAccount, IcqqOpsAccount, LoginFlow } from '../pages/index/types.js';
import localeEn from '../pages/index/locales/en.json' with { type: 'json' };

const uiRequire = createRequire(new URL('../../../../packages/console/ui/package.json', import.meta.url));
const { createElement } = (globalThis as { React?: typeof React }).React = uiRequire('react') as typeof React;
const { renderToString } = uiRequire('react-dom/server') as { renderToString: (element: React.ReactElement) => string };

const { createIcqqText, icqqSourceText } = await import('../pages/index/i18n.js');
const { AssetsPanel } = await import('../pages/index/AssetsPanel.js');
const { ProtocolQsignPanel, RiskReconnectPanel } = await import('../pages/index/DiagnosticsPanel.js');
const { LoginChallengeWorkbench } = await import('../pages/index/LoginChallengeWorkbench.js');
const { describeError, formatDurationMs, PluginRpcError } = await import('../pages/index/rpc.js');

/** Chinese characters and full-width punctuation. */
const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/u;
const noop = async () => {};

const account: IcqqOpsAccount = {
  endpointId: '10001', online: false, transportState: 'reconnecting', everOnline: true, nickname: 'Bot',
  reloginAttempts: 2, reloginMaxAttempts: 5, reloginPending: true, reloginInFlight: false,
  lastAutoFailure: 'network', dataDirDisplay: 'data/10001', friendCount: 3, groupCount: 1,
  stat: { startTime: 1, uptimeMs: 3_660_000, lostTimes: 1, recvMsgCnt: 4, sentMsgCnt: 5, recvPktCnt: 6, sentPktCnt: 7, msgCntPerMin: 1 },
  protocol: {
    platform: 5, platformLabel: 'iPad 平板', ver: '9.1.70', qqnt: true, ntLogin: true,
    autoReconnect: true, autoServer: true, logLevel: 'warn', signConfigured: true,
  },
  recentEvents: [{ id: 'e1', kind: 'offline.kickoff', level: 'warn', timestamp: 1, message: 'kicked' }],
  desiredEnabled: true, started: true, admitted: false,
  scopeUrl: '/s', chatUrl: '/c', approvalUrl: '/a',
};

const assets: IcqqAssetAccount = {
  endpointId: '10001', online: true, friendCount: 3, groupCount: 1, scopeUrl: '/s', chatUrl: '/c', approvalUrl: '/a',
  groups: [{
    groupId: '20001', groupName: 'Team', memberCount: 9, maxMemberCount: 200, role: 'owner',
    wholeMute: false, meMuted: false, chatUrl: '/c', manageUrl: '/m',
  }],
};

const flow = {
  id: 'f1', adapter: 'icqq', endpointKey: '10001', startedAt: 1, updatedAt: 1, revision: 1, attempt: 1, state: 'active', currentStep: 's1',
  steps: [{
    id: 's1', kind: 'challenge', status: 'active', title: 'Slider', at: 1,
    challenge: { id: 'c1', kind: 'slider', title: 'Slider', input: { kind: 'ticket', label: 'Ticket' }, actions: [] },
  }],
} as unknown as LoginFlow;

function render(locale: 'zh-CN' | 'en', element: React.ReactElement): string {
  return renderToString(createElement(IntlProvider, { locale },
    createElement(ConsoleUiI18nProvider, { locale },
      createElement(PageChromeProvider, { store: createPageChromeStore() }, element))));
}

describe('ICQQ page languages', () => {
  it('resolves every text in both languages', () => {
    const en = createIcqqText('en');
    for (const [source, english] of Object.entries(localeEn)) {
      expect(en(source)).toBe(english);
      expect(icqqSourceText(source)).toBe(source);
    }
    expect(en('有效倒计时 {0}s · 第 {1} 次尝试', 1200, 2)).toBe('Expires in 1200s · Attempt 2');
    expect(icqqSourceText('有效倒计时 {0}s · 第 {1} 次尝试', 1200, 2)).toBe('有效倒计时 1200s · 第 2 次尝试');
  });

  it('localizes errors and durations and keeps unknown messages unchanged', () => {
    const en = createIcqqText('en');
    expect(formatDurationMs(3_660_000, en)).toBe('1h 1m');
    expect(describeError(new PluginRpcError('x', 'forbidden', 403), en('保存账号失败'), en))
      .toBe('Failed to save the account: permission denied. Contact an administrator or use a token with more access');
    expect(describeError(new Error('bad {0} {n, plural, other {x}}'), 'Save', en)).toBe('Save: bad {0} {n, plural, other {x}}');
  });

  it.each([
    ['groups and friends', () => createElement(AssetsPanel, { accounts: [assets], totalFriends: 3, totalGroups: 1 }), 'Group Chat'],
    ['empty groups', () => createElement(AssetsPanel, { accounts: [], totalFriends: 0, totalGroups: 0 }), 'No online groups in this scope'],
    ['protocol diagnostics', () => createElement(ProtocolQsignPanel, {
      accounts: [account], probeByEndpoint: {}, busyKey: null, onCheckAll: noop, onCheckOne: noop,
    }), 'iPad'],
    ['reconnects', () => createElement(RiskReconnectPanel, {
      accounts: [account], canManage: true, busyKey: null, onResetRelogin: noop, onClearSessionCache: noop,
    }), 'Backoff 2 / 5'],
    ['login verification', () => createElement(LoginChallengeWorkbench, {
      flows: [flow], legacyTasks: [], busyKey: null, nowMs: 1, onSubmitAction: noop, onCancelLogin: noop,
      onRefreshChallenge: noop, onRelogin: noop,
    }), 'Waiting for slider verification'],
  ])('renders %s in English', (_name, element, text) => {
    const html = render('en', element());
    expect(html).toContain(text);
    expect(html.split(/[<>]/u).filter((part) => CJK.test(part))).toEqual([]);
    expect(CJK.test(render('zh-CN', element()))).toBe(true);
  });
});
