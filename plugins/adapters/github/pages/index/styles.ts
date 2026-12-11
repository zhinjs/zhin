/**
 * Fresh Airy Cyan-Teal theme layer for the GitHub Bot Operations Workbench.
 * Sizing, radii, spacing and typography strictly defer to `--console-*` semantic tokens (ADR 0063).
 */
export const githubWorkbenchStyles = `
.zhin-github-wb {
  --gh-primary: #0891B2;
  --gh-primary-hover: #0E7490;
  --gh-primary-soft: #ECFEFF;
  --gh-primary-line: rgba(8, 145, 178, 0.28);
  --gh-teal: #0D9488;
  --gh-teal-soft: #CCFBF1;
  --gh-teal-line: rgba(13, 148, 136, 0.28);
  --gh-surface-tint: #F6FAFC;
  --gh-border-soft: rgba(8, 145, 178, 0.16);
  --gh-ok-soft: #ECFDF5;
  --gh-ok-ink: #047857;
  --gh-warn-soft: #FFFBEB;
  --gh-warn-ink: #B45309;
  --gh-danger-soft: #FFF1F2;
  --gh-danger-ink: #BE123C;
}

.dark .zhin-github-wb,
[data-theme="dark"] .zhin-github-wb {
  --gh-primary: #22D3EE;
  --gh-primary-hover: #67E8F9;
  --gh-primary-soft: rgba(6, 182, 212, 0.14);
  --gh-primary-line: rgba(34, 211, 238, 0.34);
  --gh-teal: #2DD4BF;
  --gh-teal-soft: rgba(45, 212, 191, 0.14);
  --gh-teal-line: rgba(45, 212, 191, 0.32);
  --gh-surface-tint: rgba(6, 182, 212, 0.06);
  --gh-border-soft: rgba(34, 211, 238, 0.22);
  --gh-ok-soft: rgba(16, 185, 129, 0.14);
  --gh-ok-ink: #34D399;
  --gh-warn-soft: rgba(251, 191, 36, 0.14);
  --gh-warn-ink: #FBBF24;
  --gh-danger-soft: rgba(251, 113, 133, 0.14);
  --gh-danger-ink: #FB7185;
}

.zhin-github-wb .gh-hero-surface {
  background: linear-gradient(135deg, var(--gh-primary-soft) 0%, var(--gh-teal-soft) 100%);
  border: var(--console-border-hairline) solid var(--gh-primary-line);
  border-radius: var(--console-hero-radius);
  padding: var(--console-card-padding);
}

.zhin-github-wb .gh-cyan-pill {
  background: var(--gh-primary-soft);
  color: var(--gh-primary);
  border: var(--console-border-hairline) solid var(--gh-primary-line);
}

.zhin-github-wb .gh-teal-pill {
  background: var(--gh-teal-soft);
  color: var(--gh-teal);
  border: var(--console-border-hairline) solid var(--gh-teal-line);
}

.zhin-github-wb .gh-url-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: var(--gh-surface-tint);
  border: var(--console-border-hairline) solid var(--gh-border-soft);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-github-wb .gh-step-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--console-grid-gap);
}

.zhin-github-wb .gh-step-card {
  background: hsl(var(--console-surface));
  border: var(--console-border-hairline) solid var(--gh-border-soft);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.gh-dropzone {
  border: var(--console-border-hairline) dashed var(--gh-primary-line, hsl(var(--border)));
  background: var(--gh-surface-tint, hsl(var(--secondary)));
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
  transition: border-color var(--console-motion-fast) var(--console-ease-fast),
    background-color var(--console-motion-fast) var(--console-ease-fast);
}

.gh-dropzone[data-drag="true"] {
  border-color: var(--gh-primary, hsl(var(--primary)));
  background: var(--gh-primary-soft, hsl(var(--accent)));
}

.zhin-github-wb .gh-account-card {
  border: var(--console-border-hairline) solid var(--gh-border-soft);
}

.zhin-github-wb .gh-account-card[data-online="true"] {
  border-color: var(--gh-primary-line);
}

.zhin-github-wb .gh-chip-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: var(--console-control-gap);
}

.zhin-github-wb .gh-mono-break {
  word-break: break-all;
}
`;
