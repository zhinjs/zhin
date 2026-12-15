/**
 * Process Monitor Workbench styles (Fresh Airy Cyan-Teal soft-card tokens).
 * Semantic tokens only (`var(--console-*)`), 4px spacing scale, compatible with light & dark themes.
 */
export const processMonitorStyles = `
.zhin-pm-wb {
  min-width: 0;
}

.zhin-pm-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-pm-status-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-pm-meter-card {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
  padding: var(--console-space-4);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  min-width: 0;
}

.zhin-pm-meter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-pm-meter-title {
  display: inline-flex;
  align-items: center;
  gap: var(--console-space-2);
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
  min-width: 0;
}

.zhin-pm-meter-value {
  font-size: var(--console-text-xl);
  line-height: var(--console-leading-xl);
  font-weight: var(--console-weight-strong);
  font-variant-numeric: tabular-nums;
  color: hsl(var(--console-ink));
}

.zhin-pm-meter-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
  font-variant-numeric: tabular-nums;
}

.zhin-pm-spark-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  min-height: 1.75rem;
}

.zhin-pm-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
  padding: var(--console-space-3);
  border-radius: var(--console-control-radius);
  background: hsl(var(--console-sunken));
}

.zhin-pm-switch-copy {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
}

.zhin-pm-switch-title {
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
}

.zhin-pm-switch-desc {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-pm-card-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-pm-card-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-pm-footer-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  width: 100%;
}

.zhin-pm-muted-note {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-pm-banner-stack {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
}

.zhin-pm-banner-title {
  font-weight: var(--console-weight-medium);
}
`;
