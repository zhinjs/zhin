/**
 * Calendar Workbench styles (Fresh Airy Cyan-Teal / Emerald soft-card tokens).
 * Semantic tokens only (`var(--console-*)`), 4px spacing scale, compatible with light & dark themes.
 */
export const calendarWorkbenchStyles = `
.zhin-cal-wb {
  min-width: 0;
}

.zhin-cal-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cal-status-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cal-rail-head {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
}

.zhin-cal-rail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cal-rail-title {
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-cal-month-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-1);
}

.zhin-cal-month-label {
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
  font-variant-numeric: tabular-nums;
}

.zhin-cal-month-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: var(--console-space-1);
}

.zhin-cal-weekday {
  text-align: center;
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-muted));
  padding-block: var(--console-space-1);
}

.zhin-cal-day {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--console-space-1);
  min-height: var(--console-control-height-compact);
  padding: var(--console-space-1);
  border: 0;
  border-radius: var(--console-control-radius);
  background: transparent;
  color: hsl(var(--console-ink));
  font-size: var(--console-text-xs);
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-align: center;
  transition: background-color var(--console-motion-fast) var(--console-ease-fast);
}

.zhin-cal-day:hover {
  background: var(--console-surface-hover);
}

.zhin-cal-day:focus-visible {
  outline: var(--console-focus-ring);
  outline-offset: var(--console-focus-ring-offset);
}

.zhin-cal-day[data-outside="true"] {
  color: hsl(var(--console-faint));
}

.zhin-cal-day[data-today="true"] {
  background: hsl(var(--console-ok-bg));
  color: hsl(var(--console-ok));
  font-weight: var(--console-weight-strong);
}

.zhin-cal-day[data-selected="true"] {
  background: hsl(var(--console-primary));
  color: hsl(var(--console-on-primary));
  font-weight: var(--console-weight-strong);
}

.zhin-cal-day-dot {
  width: 0.375rem;
  height: 0.375rem;
  border-radius: var(--console-pill-radius);
  background: hsl(var(--console-accent-4));
}

.zhin-cal-day[data-selected="true"] .zhin-cal-day-dot {
  background: hsl(var(--console-on-primary));
}

.zhin-cal-card-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-cal-card-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-cal-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cal-detail-desc {
  margin: 0;
  padding: var(--console-space-3);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  color: hsl(var(--console-ink));
  overflow-wrap: anywhere;
}

.zhin-cal-bucket-head {
  display: flex;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cal-row-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cal-row-desc {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-cal-inline-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--console-space-1);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-cal-muted {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-cal-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
  padding: var(--console-space-3);
  border-radius: var(--console-control-radius);
  background: hsl(var(--console-sunken));
}

.zhin-cal-switch-copy {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
}

.zhin-cal-switch-title {
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
}

.zhin-cal-conn-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--console-grid-gap);
}

.zhin-cal-conn-tile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  padding: var(--console-space-3);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
  min-width: 0;
}
`;
