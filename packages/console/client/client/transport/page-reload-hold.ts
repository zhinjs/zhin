/**
 * Plugin pages bundle their own copy of this package, so they cannot reach the Console's
 * `ConsoleTransport`. The connected transport publishes its `holdReload` here instead.
 */
const PAGE_RELOAD_HOLD_KEY = '__ZHIN_CONSOLE_HOLD_RELOAD__';

type HoldReload = () => () => void;

/** Called by the connected transport; the returned function withdraws it (only if still current). */
export function publishPageReloadHold(hold: HoldReload): () => void {
  const target = globalThis as Record<string, unknown>;
  target[PAGE_RELOAD_HOLD_KEY] = hold;
  return () => {
    if (target[PAGE_RELOAD_HOLD_KEY] === hold) delete target[PAGE_RELOAD_HOLD_KEY];
  };
}

/**
 * Keeps the Console from reloading the page (`hmr:reload`) until the returned release is called
 * (idempotent); a reload asked for meanwhile then runs. For page work whose own requests start new
 * runtime generations. A Console without the hook holds nothing.
 */
export function holdConsolePageReload(): () => void {
  const hold = (globalThis as Record<string, unknown>)[PAGE_RELOAD_HOLD_KEY];
  return typeof hold === 'function' ? (hold as HoldReload)() : () => undefined;
}
