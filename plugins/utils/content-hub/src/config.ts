export interface ContentHubConfig {
  /** WebSocket path PostDeck dials, e.g. `wss://bot.example.com/content-hub/postdeck?access_token=…`. */
  readonly postdeckPath?: string;
  /** Shared token PostDeck presents as `?access_token=` (or `Authorization: Bearer`). */
  readonly postdeckToken?: string;
  /** HTTP path for webhook events (PostDeck without WebSocket, or the 自影 factory). */
  readonly eventsPath?: string;
  /** Bearer token for the webhook; falls back to `postdeckToken`. */
  readonly eventsToken?: string;
}

export interface ResolvedContentHubConfig {
  readonly postdeckPath: string;
  readonly postdeckToken: string | undefined;
  readonly eventsPath: string;
  readonly eventsToken: string | undefined;
  /** The webhook reuses the PostDeck token (works, but the factory then holds PostDeck's credential). */
  readonly sharedToken: boolean;
}

export const DEFAULT_POSTDECK_PATH = '/content-hub/postdeck';
export const DEFAULT_EVENTS_PATH = '/content-hub/events';

export function resolveContentHubConfig(config: ContentHubConfig | undefined): ResolvedContentHubConfig {
  const postdeckToken = token(config?.postdeckToken);
  const eventsToken = token(config?.eventsToken);
  return {
    postdeckPath: path(config?.postdeckPath, DEFAULT_POSTDECK_PATH),
    postdeckToken,
    eventsPath: path(config?.eventsPath, DEFAULT_EVENTS_PATH),
    eventsToken: eventsToken ?? postdeckToken,
    sharedToken: eventsToken === undefined && postdeckToken !== undefined,
  };
}

function path(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  if (!trimmed) return fallback;
  if (!/^\/[A-Za-z0-9/_-]*$/u.test(trimmed)) throw new TypeError(`内容中枢路径不合法：${trimmed}`);
  return trimmed;
}

function token(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  // An unexpanded `${ENV}` means the variable is missing; never accept it as a literal token.
  if (!trimmed || /^\$\{[^}]*\}$/u.test(trimmed)) return undefined;
  return trimmed;
}
