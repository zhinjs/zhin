import type { StatusTone } from '@zhin.js/console-ui';
import type { MilkyAccountRow, MilkyConnectionMode, MilkyDriftEntry } from './types.js';

export interface MilkyStatusPresentation {
  readonly tone: StatusTone;
  readonly zh: string;
  readonly en: string;
}

export function resolveAccountStatusPresentation(account: Pick<MilkyAccountRow, 'enabled' | 'started' | 'connected' | 'error'>): MilkyStatusPresentation {
  if (account.error) {
    return { tone: 'danger', zh: '异常', en: 'Error' };
  }
  if (account.connected) {
    return { tone: 'ok', zh: '在线', en: 'Online' };
  }
  if (account.started || account.enabled) {
    return { tone: 'progress', zh: '连接中', en: 'Connecting' };
  }
  return { tone: 'neutral', zh: '已停用', en: 'Stopped' };
}

export function resolveConnectionBadgeTone(mode: MilkyConnectionMode): 1 | 2 | 3 | 4 {
  switch (mode) {
    case 'ws':
      return 1;
    case 'sse':
      return 2;
    case 'webhook':
      return 3;
    case 'wss':
      return 4;
  }
}

export function resolveDriftBadgeVariant(kind: MilkyDriftEntry['kind']): 'warning' | 'info' | 'secondary' | 'success' {
  switch (kind) {
    case 'changed':
      return 'warning';
    case 'config_only':
      return 'info';
    case 'snapshot_only':
      return 'secondary';
    case 'in_sync':
      return 'success';
  }
}

export const MILKY_CARD_GRID_MIN = '20rem';
