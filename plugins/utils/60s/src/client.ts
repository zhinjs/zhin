import type { Locale } from 'zhin.js/i18n';
import { messages as t } from './i18n.js';
import { definePluginStore } from 'zhin.js';
import { UserFacingError } from 'zhin.js/command';

export const DEFAULT_API_BASE = 'https://60s.viki.moe';

export type SixtySApiBase = () => string | undefined;

/** Owner-scoped transport for one 60s plugin instance. */
export class SixtySClient {
  readonly #getApiBase: SixtySApiBase;

  constructor(getApiBase: SixtySApiBase) {
    this.#getApiBase = getApiBase;
  }

  get apiBase(): string {
    return this.#getApiBase()?.trim().replace(/\/$/u, '') || DEFAULT_API_BASE;
  }

  async fetch<T = Record<string, unknown>>(
    endpoint: string,
    params?: Readonly<Record<string, string>>,
    locale?: Locale,
  ): Promise<T> {
    const url = new URL(`${this.apiBase}/v2${endpoint}`);
    for (const [key, value] of Object.entries(params ?? {})) {
      url.searchParams.set(key, value);
    }
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      throw requestError(error, locale);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new UserFacingError(t(locale)('httpError', { status: response.status, text: response.statusText }));
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      await response.body?.cancel();
      throw new UserFacingError(t(locale)('jsonError', { type: contentType || 'unknown' }));
    }
    let envelope: {
      error?: string;
      code?: number;
      message?: string;
      msg?: string;
      data?: T;
    };
    try {
      envelope = (await response.json()) as typeof envelope;
    } catch (error) {
      // The timeout also covers the body; a broken body is reported like a failed request.
      throw requestError(error, locale);
    }
    if (envelope.error) throw new UserFacingError(envelope.error);
    if (envelope.code !== undefined && envelope.code !== 200 && envelope.code !== 0) {
      throw new UserFacingError(envelope.message || envelope.msg || t(locale)('apiError', { code: envelope.code }));
    }
    return (envelope.data ?? envelope) as T;
  }
}

/** Replies carry the reason: commands would otherwise answer only with a generic internal error. */
function requestError(error: unknown, locale?: Locale): UserFacingError {
  const cause = error instanceof Error ? error : new Error(String(error));
  return new UserFacingError(
    cause.name === 'TimeoutError' ? t(locale)('requestTimeout') : t(locale)('requestFailed', { detail: cause.message }),
    { cause: error },
  );
}

export const sixtySClientStore = definePluginStore<SixtySClient>(
  'zhin.sixty-s.client',
  'Owner-scoped 60s API client',
);
export const sixtySClientToken = sixtySClientStore;
