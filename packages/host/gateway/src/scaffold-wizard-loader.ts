/**
 * The scaffold wizard (catalogs, project config loading, database dialect definitions) loads on
 * first use. Gateway modules the supervised instance imports (`@zhin.js/gateway/iam`,
 * `@zhin.js/gateway/plugin-management`) must not load it at startup (#1250
 * `instance-still-loads-cli-bits`): import it through this loader, never statically.
 */
type ScaffoldWizard = typeof import('create-zhin-app/wizard');

let pending: Promise<ScaffoldWizard> | undefined;

export function loadScaffoldWizard(): Promise<ScaffoldWizard> {
  pending ??= import('create-zhin-app/wizard').catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
  return pending;
}
