import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import type { CredentialStore } from './credential-store.js';
import type { MusicSource } from './types.js';

export const MUSIC_CONSOLE_PAGE = 'index';
export const MUSIC_READ_PERMISSION = 'music:read';
/** Credentials are account secrets: `:write` infers `manage` (ADR 0049), like the owner-only `cookie` commands. */
export const MUSIC_WRITE_PERMISSION = 'music:write';

/** Platforms whose search uses a login cookie; the others need none. */
export const MUSIC_LOGIN_SOURCES = ['qq', 'netease'] as const satisfies readonly MusicSource[];
type LoginSource = typeof MUSIC_LOGIN_SOURCES[number];

export interface MusicConsoleAccount {
  readonly source: LoginSource;
  /** `signed-in` when a cookie is saved, else `signed-out`. Never carries the cookie itself. */
  readonly state: string;
  readonly updatedAt: string;
  /** Other saved keys besides `cookie`, names only. */
  readonly otherKeys: string;
}

export interface MusicConsoleStatus {
  readonly signedInCount: number;
  readonly accounts: readonly MusicConsoleAccount[];
}

function loginSource(raw: unknown): LoginSource {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const match = MUSIC_LOGIN_SOURCES.find((source) => source === value);
  if (!match) throw new PluginConsoleRpcError('invalid_input', '只能管理 QQ 音乐和网易云音乐的登录');
  return match;
}

export async function buildMusicConsoleStatus(credentials: CredentialStore): Promise<MusicConsoleStatus> {
  const rows = await credentials.list();
  const accounts = MUSIC_LOGIN_SOURCES.map((source): MusicConsoleAccount => {
    const own = rows.filter((row) => row.source === source);
    const cookie = own.find((row) => row.key === 'cookie' && row.value.trim() !== '');
    return {
      source,
      state: cookie ? 'signed-in' : 'signed-out',
      updatedAt: cookie?.updated_at ?? '',
      otherKeys: own.filter((row) => row.key !== 'cookie').map((row) => row.key).join(', '),
    };
  });
  return { signedInCount: accounts.filter((account) => account.state === 'signed-in').length, accounts };
}

export function createMusicConsoleRpc(credentials: CredentialStore): PluginConsoleRpc {
  return definePluginConsoleRpc({
    // Same reach as the owner-only `cookie` commands on the Console side: admins and owners, not operators.
    permissions: [{ id: MUSIC_WRITE_PERMISSION, level: 'manage', description: '替换或删除音乐平台登录' }],
    status: {
      page: MUSIC_CONSOLE_PAGE,
      requiredPermissions: [MUSIC_READ_PERMISSION],
      async handler(): Promise<PluginConsoleRpcJson> {
        return await buildMusicConsoleStatus(credentials) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      'set-cookie': {
        page: MUSIC_CONSOLE_PAGE,
        requiredPermissions: [MUSIC_WRITE_PERMISSION],
        async handler(input) {
          const source = loginSource(input.source);
          const cookie = typeof input.cookie === 'string' ? input.cookie.trim() : '';
          if (!cookie) throw new PluginConsoleRpcError('invalid_input', '请粘贴 Cookie');
          if (cookie.length > 16_384) throw new PluginConsoleRpcError('invalid_input', 'Cookie 太长了，请确认只粘贴了 Cookie');
          await credentials.set(source, 'cookie', cookie);
          return { ok: true };
        },
      },
      'sign-out': {
        page: MUSIC_CONSOLE_PAGE,
        requiredPermissions: [MUSIC_WRITE_PERMISSION],
        async handler(input) {
          const source = loginSource(input.source);
          if ((await credentials.get(source, 'cookie')) === null) {
            throw new PluginConsoleRpcError('not_found', '这个平台已经没有登录信息了，请刷新');
          }
          await credentials.delete(source, 'cookie');
          return { ok: true };
        },
      },
    },
  });
}
