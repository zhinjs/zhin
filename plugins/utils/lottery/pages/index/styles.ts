/**
 * Lottery Workbench styles (Fresh Airy Cyan-Teal / Amber soft-card tokens).
 * Uses only `@zhin.js/console-ui` semantic tokens (`var(--console-*)`).
 */
export const lotteryWorkbenchStyles = `
.zhin-lot-wb {
  min-width: 0;
}

.zhin-lot-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-status-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-lot-balls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-1);
}

.zhin-lot-ball {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 2rem;
  height: 2rem;
  border-radius: var(--console-pill-radius);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  font-weight: var(--console-weight-strong);
  font-variant-numeric: tabular-nums;
  border: var(--console-divider-width) solid hsl(var(--console-line));
}

.zhin-lot-ball[data-ball="red"] {
  background: hsl(var(--console-danger-bg));
  color: hsl(var(--console-danger));
  border-color: hsl(var(--console-danger) / 0.35);
}

.zhin-lot-ball[data-ball="blue"] {
  background: hsl(var(--console-tint-4));
  color: hsl(var(--console-brand-text));
  border-color: hsl(var(--console-accent-4) / 0.45);
}

.zhin-lot-ball[data-ball="brand"] {
  background: hsl(var(--console-tint-5));
  color: hsl(var(--console-warn));
  border-color: hsl(var(--console-accent-5) / 0.45);
}

.zhin-lot-stage-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
  padding: var(--console-card-padding);
  border-radius: var(--console-card-radius);
  background: hsl(var(--console-surface));
  box-shadow: var(--console-card-elevation);
  min-width: 0;
}

.zhin-lot-stage-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-3);
  min-width: 0;
}

.zhin-lot-stage-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-lot-stage-title {
  margin: 0;
  font-size: var(--console-text-xl);
  line-height: var(--console-leading-xl);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-lot-muted {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-lot-showcase-box {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
  padding: var(--console-space-3);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  min-width: 0;
}

.zhin-lot-showcase-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-showcase-label {
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
}

.zhin-lot-sim-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-sim-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  padding: var(--console-space-2) var(--console-space-3);
  border-radius: var(--console-control-radius);
  background: hsl(var(--console-surface));
}

.zhin-lot-weight-row {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
}

.zhin-lot-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-rail-title {
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-lot-card-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-card-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-lot-report-pick-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-lot-pick-label {
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
}
`;
