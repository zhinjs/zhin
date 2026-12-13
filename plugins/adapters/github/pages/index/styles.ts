/**
 * Fresh Airy Cyan-Teal theme layer for the GitHub Developer Integration & Subscription Workbench.
 * Uses only `@zhin.js/console-ui` semantic tokens (ADR 0063) for automatic light/dark harmony and
 * audit compliance (zero hardcoded hex, zero raw px, zero Card border overrides).
 */
export const githubWorkbenchStyles = `
.zhin-github-wb {
  min-width: 0;
}

.gh-onboarding-box {
  background: linear-gradient(135deg, hsl(var(--console-tint-4)) 0%, hsl(var(--console-sunken)) 100%);
  border: var(--console-border-hairline) solid hsl(var(--console-line));
  border-radius: var(--console-hero-radius);
  padding: var(--console-card-padding);
}

.gh-url-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: hsl(var(--console-sunken));
  border: var(--console-border-hairline) solid hsl(var(--console-line));
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
  min-width: 0;
}

.zhin-github-wb .gh-sub-route-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: hsl(var(--console-sunken));
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
  min-width: 0;
}

.zhin-github-wb .gh-test-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
  background: hsl(var(--console-sunken));
  color: hsl(var(--console-ink));
}

.zhin-github-wb .gh-test-result[data-state="ok"] {
  background: hsl(var(--console-ok-bg));
  color: hsl(var(--console-ok));
}

.zhin-github-wb .gh-test-result[data-state="error"] {
  background: hsl(var(--console-danger-bg));
  color: hsl(var(--console-danger));
}

.gh-dropzone {
  border: var(--console-border-hairline) dashed hsl(var(--console-control));
  background: hsl(var(--console-sunken));
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
  transition: border-color var(--console-motion-fast) var(--console-ease-fast),
    background-color var(--console-motion-fast) var(--console-ease-fast);
}

.gh-dropzone[data-drag="true"] {
  border-color: hsl(var(--console-accent-4));
  background: hsl(var(--console-tint-4));
}

.zhin-github-wb .gh-chip-wrap,
.gh-chip-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: var(--console-control-gap);
}

.zhin-github-wb .gh-mono-break,
.gh-mono-break {
  word-break: break-all;
  overflow-wrap: anywhere;
}

.zhin-github-wb .gh-stage-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-stack-gap);
  min-width: 0;
  padding: var(--console-card-padding);
  border-radius: var(--console-card-radius);
  background: hsl(var(--console-surface));
  box-shadow: var(--console-card-elevation);
}

.zhin-github-wb .gh-stage-identity {
  display: flex;
  align-items: center;
  gap: var(--console-control-gap);
  min-width: 0;
}

.zhin-github-wb .gh-tabular {
  font-variant-numeric: tabular-nums;
}
`;
