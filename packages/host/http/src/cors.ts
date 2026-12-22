/** Whether `origin` is in a CORS allowlist: exact entries, `prefix*` entries, or `*`. */
export function corsMatch(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin || allowed.length === 0) return false;
  return allowed.includes('*')
    || allowed.some((entry) => (
      entry === origin
      || (entry.endsWith('*') && origin.startsWith(entry.slice(0, -1)))
    ));
}
