/**
 * An exhausted SQLite busy retry answered the way the management gateway answers it
 * (`503 { code: 'database_busy' }` with `Retry-After`), so the Console says 「数据库忙」 instead of
 * reading the driver's "database is locked".
 */
export const DATABASE_BUSY_CODE = 'database_busy';

export const DATABASE_BUSY_MESSAGE = '数据库正忙，请稍后重试';

/** Seconds a `503 database_busy` asks the client to wait (the gateway's value). */
export const DATABASE_BUSY_RETRY_AFTER_SECONDS = 2;

/**
 * `SQLITE_BUSY` of a `node:sqlite` error or one of its causes. Read structurally, by the rule of
 * `isSqliteBusyError` in `@zhin.js/database` (this package does not depend on it): the primary
 * result code is 5, except 517 `SQLITE_BUSY_SNAPSHOT`, which never clears by waiting.
 */
export function isDatabaseBusyError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 4; depth += 1) {
    const { errcode, cause } = current as { errcode?: unknown; cause?: unknown };
    if (typeof errcode === 'number' && (errcode & 0xff) === 5 && errcode !== 517) return true;
    current = cause;
  }
  return false;
}

/** `error` (and `code`) of a failed RPC reply: `database_busy`, else the error's own message after `prefix`. */
export function rpcFailure(error: unknown, prefix = ''): { error: string; code?: string } {
  if (isDatabaseBusyError(error)) return { error: DATABASE_BUSY_MESSAGE, code: DATABASE_BUSY_CODE };
  return { error: `${prefix}${error instanceof Error ? error.message : String(error)}` };
}
