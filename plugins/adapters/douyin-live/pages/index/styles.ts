/**
 * 抖音直播弹幕工作台局部样式：引用 `--console-*` 语义尺寸、圆角与间距 Token（ADR 0063）。
 */
export const douyinLiveWorkbenchStyles = `
.zhin-dylive-wb {
  --dy-coral: #FE2C55;
  --dy-coral-soft: #FFF1F4;
  --dy-coral-line: rgba(254, 44, 85, 0.28);
  --dy-cyan: #0891B2;
  --dy-cyan-soft: #ECFEFF;
  --dy-cyan-line: rgba(8, 145, 178, 0.26);
  --dy-ink: #E11D48;
}

.dark .zhin-dylive-wb,
[data-theme="dark"] .zhin-dylive-wb {
  --dy-coral: #FB7185;
  --dy-coral-soft: rgba(254, 44, 85, 0.14);
  --dy-coral-line: rgba(251, 113, 133, 0.34);
  --dy-cyan: #22D3EE;
  --dy-cyan-soft: rgba(34, 211, 238, 0.14);
  --dy-cyan-line: rgba(34, 211, 238, 0.30);
  --dy-ink: #FDA4AF;
}

.zhin-dylive-wb .dy-hero-card {
  background: linear-gradient(135deg, var(--dy-coral-soft) 0%, var(--dy-cyan-soft) 100%);
  border: var(--console-border-hairline) solid var(--dy-coral-line);
  border-radius: var(--console-hero-radius);
  padding: var(--console-card-padding);
}

.zhin-dylive-wb .dy-step-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--console-grid-gap);
}

.zhin-dylive-wb .dy-step-card {
  background: hsl(var(--console-surface));
  border: var(--console-border-hairline) solid var(--dy-cyan-line);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-dylive-wb .dy-status-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: var(--dy-cyan-soft);
  border: var(--console-border-hairline) solid var(--dy-cyan-line);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-dylive-wb .dy-brand-pill {
  background: var(--dy-coral-soft);
  color: var(--dy-ink);
  border: var(--console-border-hairline) solid var(--dy-coral-line);
}
`;
