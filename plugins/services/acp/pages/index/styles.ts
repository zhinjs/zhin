/**
 * Token-only CSS for the `@zhin.js/acp` Console Workbench (ADR 0063 compliant).
 * Zero hardcoded colors, pixel spacing, or opacity hacks — uses `--console-*` tokens exclusively.
 */
export const acpWorkbenchStyles = `
.zhin-acp-fallback-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-acp-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-acp-inline {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-acp-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-acp-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-acp-muted {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-acp-label {
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
}

.zhin-acp-pre {
  margin: 0;
  padding: var(--console-space-3);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  color: hsl(var(--console-ink));
  font-family: var(--console-font-mono);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-sm);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.zhin-acp-tool-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--console-space-2);
}
`;
