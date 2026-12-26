import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ConsoleLocale } from '@zhin.js/console';
import { holdConsolePageReload } from '../transport/page-reload-hold.js';
import { adapterConsoleText } from './messages.js';

/** One `endpoint-import` request of a batch. */
export interface ConfiguredEndpointImportInput {
  readonly id: string;
  readonly start: boolean;
  readonly expectedGeneration?: number;
  readonly expectedRevision: number | null;
  readonly confirmMigration?: true;
}

export interface ConfiguredEndpointImportRequest {
  readonly targets: readonly { readonly id: string; readonly start: boolean }[];
  /** Runtime generation of the account list on screen; sent with the first import only. */
  readonly expectedGeneration?: number;
  /** Account list revision on screen; later imports use the one the previous import returned. */
  readonly expectedRevision: number | null;
  readonly confirmMigration?: boolean;
  /** Sends one `endpoint-import` and resolves with its response. */
  readonly importOne: (input: ConfiguredEndpointImportInput) => Promise<unknown>;
}

export interface ConfiguredEndpointImportOutcome {
  readonly imported: readonly string[];
  /** The import that stopped the batch; accounts after it were not tried. */
  readonly failed?: { readonly id: string; readonly error: unknown };
}

function returnedRevision(response: unknown): number | undefined {
  const revision = (response as { runtime?: { revision?: unknown } } | null | undefined)?.runtime?.revision;
  return typeof revision === 'number' ? revision : undefined;
}

/**
 * Imports `zhin.config.yml` accounts one by one. Every import commits a new account list revision,
 * so each request carries the revision the previous one returned: a change made elsewhere in
 * between still stops the batch. An import also clears its entry from the file, which starts a new
 * runtime generation the response cannot name yet, so only the first request pins the generation.
 */
export async function importConfiguredEndpoints(
  request: ConfiguredEndpointImportRequest,
): Promise<ConfiguredEndpointImportOutcome> {
  const imported: string[] = [];
  let expectedRevision = request.expectedRevision;
  for (const target of request.targets) {
    const first = imported.length === 0;
    try {
      const response = await request.importOne({
        id: target.id,
        start: target.start,
        ...(first && request.expectedGeneration !== undefined ? { expectedGeneration: request.expectedGeneration } : {}),
        expectedRevision,
        ...(first && request.confirmMigration ? { confirmMigration: true as const } : {}),
      });
      expectedRevision = returnedRevision(response) ?? expectedRevision;
      imported.push(target.id);
    } catch (error) {
      return { imported, failed: { id: target.id, error } };
    }
  }
  return { imported };
}

/** Says which accounts a stopped batch did import; `reason` is the page's text for the failure. */
export function describePartialEndpointImport(
  locale: ConsoleLocale,
  imported: readonly string[],
  failedId: string,
  reason: string,
): string {
  return adapterConsoleText(locale, '已导入 {0}；导入 {1} 时失败，其后的账号未导入：{2}', imported.join(', '), failedId, reason);
}

export interface ConfiguredEndpointImporter {
  readonly run: (request: ConfiguredEndpointImportRequest) => Promise<ConfiguredEndpointImportOutcome>;
  /** The user has seen the outcome of a stopped batch: a reload it deferred may happen now. */
  readonly acknowledge: () => void;
}

/**
 * {@link importConfiguredEndpoints} for a page. Each import makes the Console reload the page, which
 * would drop the rest of the batch. The reload waits until the batch ends, even when the user has
 * moved to another Console page meanwhile. After a half-way failure it waits until `acknowledge`
 * (or unmount), so the message naming the imported accounts stays readable.
 */
export function useConfiguredEndpointImport(): ConfiguredEndpointImporter {
  const hold = useRef<{ release?: () => void; running: number; failureShown: boolean; mounted: boolean }>(
    { running: 0, failureShown: false, mounted: true },
  );
  const settle = useCallback(() => {
    const current = hold.current;
    if (current.running > 0 || (current.failureShown && current.mounted)) return;
    current.release?.();
    current.release = undefined;
  }, []);
  const acknowledge = useCallback(() => {
    hold.current.failureShown = false;
    settle();
  }, [settle]);
  useEffect(() => {
    const current = hold.current;
    current.mounted = true;
    return () => {
      current.mounted = false;
      settle();
    };
  }, [settle]);
  const run = useCallback(async (request: ConfiguredEndpointImportRequest) => {
    const current = hold.current;
    // The message of an earlier batch may still keep a reload waiting.
    const reloadMayWait = current.failureShown;
    if (current.running === 0) {
      // Hold anew before letting go: the Console may have reconnected since the last failure.
      const previous = current.release;
      current.release = holdConsolePageReload();
      previous?.();
      current.failureShown = false;
    }
    current.running += 1;
    const outcome = await importConfiguredEndpoints(request);
    current.running -= 1;
    // With nothing imported and nothing waiting (a refused first import, or one that needs the
    // migration confirmed first) there is no reload to keep back.
    if (outcome.failed && (outcome.imported.length > 0 || reloadMayWait)) current.failureShown = true;
    settle();
    return outcome;
  }, [settle]);
  return useMemo(() => ({ run, acknowledge }), [run, acknowledge]);
}
