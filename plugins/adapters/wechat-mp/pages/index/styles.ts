/**
 * 微信公众号控制台工作台局部样式：严格引用 `--console-*` 语义尺寸、圆角与间距 Token，
 * 避免使用裸 px/rem 间距、圆角或阴影值（ADR 0063）。
 */
export const wechatMpWorkbenchStyles = `
.zhin-wxmp-wb {
  --wx-primary: #07C160;
  --wx-primary-hover: #06AD56;
  --wx-primary-soft: #ECFDF5;
  --wx-primary-line: rgba(7, 193, 96, 0.28);
  --wx-surface-tint: #F5FBF8;
  --wx-border-soft: rgba(7, 193, 96, 0.18);
  --wx-ink: #047857;
}

.dark .zhin-wxmp-wb,
[data-theme="dark"] .zhin-wxmp-wb {
  --wx-primary: #34D399;
  --wx-primary-hover: #6EE7B7;
  --wx-primary-soft: rgba(16, 185, 129, 0.14);
  --wx-primary-line: rgba(52, 211, 153, 0.34);
  --wx-surface-tint: rgba(16, 185, 129, 0.06);
  --wx-border-soft: rgba(52, 211, 153, 0.24);
  --wx-ink: #6EE7B7;
}

.zhin-wxmp-wb .wx-hero-card {
  background: linear-gradient(135deg, var(--wx-primary-soft) 0%, hsl(var(--console-surface)) 100%);
  border: var(--console-border-hairline) solid var(--wx-primary-line);
  border-radius: var(--console-hero-radius);
  padding: var(--console-card-padding);
}

.zhin-wxmp-wb .wx-webhook-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-control-gap);
  background: var(--wx-surface-tint);
  border: var(--console-border-hairline) solid var(--wx-border-soft);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-wxmp-wb .wx-step-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--console-grid-gap);
}

.zhin-wxmp-wb .wx-step-card {
  background: hsl(var(--console-surface));
  border: var(--console-border-hairline) solid var(--wx-border-soft);
  border-radius: var(--console-sub-radius);
  padding: var(--console-cell-padding);
}

.zhin-wxmp-wb .wx-brand-pill {
  background: var(--wx-primary-soft);
  color: var(--wx-ink);
  border: var(--console-border-hairline) solid var(--wx-primary-line);
}
`;
