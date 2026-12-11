/**
 * Bilibili 直播弹幕工作台局部样式：引用 `--console-*` 语义尺寸、圆角与间距 Token（ADR 0063）。
 */
export const bilibiliLiveWorkbenchStyles = `
.zhin-blive-wb {
  --bl-pink: #FB7299;
  --bl-pink-soft: #FFF1F5;
  --bl-pink-line: rgba(251, 114, 153, 0.30);
  --bl-cyan: #00AEEC;
  --bl-cyan-soft: #F0F9FF;
  --bl-cyan-line: rgba(0, 174, 236, 0.28);
  --bl-ink: #D94877;
}

.dark .zhin-blive-wb,
[data-theme="dark"] .zhin-blive-wb {
  --bl-pink: #FB7299;
  --bl-pink-soft: rgba(251, 114, 153, 0.14);
  --bl-pink-line: rgba(251, 114, 153, 0.34);
  --bl-cyan: #38BDF8;
  --bl-cyan-soft: rgba(56, 189, 248, 0.14);
  --bl-cyan-line: rgba(56, 189, 248, 0.32);
  --bl-ink: #FDA4AF;
}

.zhin-blive-wb .bl-hero-card {
  background: linear-gradient(135deg, var(--bl-pink-soft) 0%, var(--bl-cyan-soft) 100%);
  border: var(--console-border-hairline) solid var(--bl-pink-line);
  border-radius: var(--console-hero-radius);
  padding: var(--console-card-padding);
}

.zhin-blive-wb .bl-step-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--console-grid-gap);
}

.zhin-blive-wb .bl-step-card {
  background: hsl(var(--console-surface));
  border: var(--console-border-hairline) solid var(--bl-cyan-line);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-blive-wb .bl-status-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: var(--bl-cyan-soft);
  border: var(--console-border-hairline) solid var(--bl-cyan-line);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-blive-wb .bl-brand-pill {
  background: var(--bl-pink-soft);
  color: var(--bl-ink);
  border: var(--console-border-hairline) solid var(--bl-pink-line);
}
`;
