import type { StatusTone } from '@zhin.js/console-ui';
import type { SatoriAccountRow, SatoriDriftEntry } from './types.js';

export interface SatoriStatusPresentation {
  readonly tone: StatusTone;
  readonly badgeVariant: 'success' | 'warning' | 'destructive' | 'secondary' | 'info';
  readonly zh: string;
  readonly en: string;
}

export function resolveAccountStatusPresentation(account: Pick<SatoriAccountRow, 'enabled' | 'started' | 'connected' | 'error'>): SatoriStatusPresentation {
  if (account.error) {
    return {
      tone: 'danger',
      badgeVariant: 'destructive',
      zh: '异常',
      en: 'Error',
    };
  }
  if (account.connected) {
    return {
      tone: 'ok',
      badgeVariant: 'success',
      zh: '在线',
      en: 'Online',
    };
  }
  if (account.started || account.enabled) {
    return {
      tone: 'progress',
      badgeVariant: 'info',
      zh: '连接中',
      en: 'Connecting',
    };
  }
  return {
    tone: 'neutral',
    badgeVariant: 'secondary',
    zh: '已停用',
    en: 'Stopped',
  };
}

export function resolveDriftBadgeVariant(kind: SatoriDriftEntry['kind']): 'warning' | 'info' | 'secondary' | 'success' {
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

export const SATORI_CARD_GRID_MIN = '20rem';
