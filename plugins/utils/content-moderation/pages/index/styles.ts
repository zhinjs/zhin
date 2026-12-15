/**
 * Content Moderation Workbench styles (Fresh Airy Cyan-Teal / Indigo soft-card tokens).
 * Semantic tokens only (`var(--console-*)`), 4px spacing scale, compatible with light & dark themes.
 */
export const contentModerationStyles = `
.zhin-cm-wb {
  min-width: 0;
}

.zhin-cm-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cm-status-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cm-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cm-rail-title {
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-cm-rail-group-label {
  padding: var(--console-space-2) var(--console-space-1) var(--console-space-1);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-muted));
}

.zhin-cm-card-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cm-card-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-cm-queue-card {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
  padding: var(--console-space-3);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  min-width: 0;
}

.zhin-cm-queue-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cm-queue-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-1);
}

.zhin-cm-queue-msg {
  margin: 0;
  padding: var(--console-space-2) var(--console-space-3);
  border-radius: var(--console-control-radius);
  background: hsl(var(--console-surface));
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  color: hsl(var(--console-ink));
  overflow-wrap: anywhere;
}

.zhin-cm-queue-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cm-queue-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-cm-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-1);
}

.zhin-cm-muted {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-cm-chip-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cm-verdict-title {
  font-weight: var(--console-weight-medium);
}
`;
