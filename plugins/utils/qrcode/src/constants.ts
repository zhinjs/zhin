/**
 * QR image size limits shared by every entry point (chat command, Agent tool, Console page).
 * Import-free so the Console page blueprint can read it too.
 */
export const QR_DEFAULT_SIZE = 300;
export const QR_MIN_SIZE = 64;
export const QR_MAX_SIZE = 1024;
/** Recent generations the Console page lists (all entry points, since the plugin started). */
export const QR_HISTORY_LIMIT = 20;
