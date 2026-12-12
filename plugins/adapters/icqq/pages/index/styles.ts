/**
 * ICQQ 专属运维工作台样式（Fresh Airy Cyan-Teal 语义主题）。
 * 严格遵循 @zhin.js/console-ui tokens.css 标尺（HSL 三元组用 hsl(...)，间距严格 4px 倍数，兼容 light / .dark）。
 */
export const icqqWorkbenchStyles = `
.zhin-icqq {
  --icqq-accent: #0891b2;
  --icqq-accent-strong: #0e7490;
  --icqq-accent-fg: #ffffff;
  --icqq-accent-soft: #ecfeff;
  --icqq-accent-border: #a5f3fc;
  --icqq-teal-soft: #f0fdfa;
  --icqq-teal-fg: #0f766e;
  --icqq-qr-frame: #ffffff;
  display: flex;
  flex-direction: column;
  gap: var(--console-space-5);
  color: hsl(var(--foreground));
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
}

.dark .zhin-icqq {
  --icqq-accent: #22d3ee;
  --icqq-accent-strong: #06b6d4;
  --icqq-accent-fg: #083344;
  --icqq-accent-soft: rgba(8, 145, 178, 0.16);
  --icqq-accent-border: rgba(34, 211, 238, 0.34);
  --icqq-teal-soft: rgba(13, 148, 136, 0.16);
  --icqq-teal-fg: #5eead4;
  --icqq-qr-frame: #ffffff;
}

.zhin-icqq-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-icqq-hero-banner {
  background: var(--icqq-accent-soft);
  border: var(--console-border-hairline) solid var(--icqq-accent-border);
  border-radius: var(--console-radius-3);
  padding: var(--console-space-4);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-icqq-hero-lead {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
  flex: 1 1 18rem;
}

.zhin-icqq-hero-title {
  margin: 0;
  font-size: var(--console-text-section);
  line-height: var(--console-leading-section);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--foreground));
  display: inline-flex;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-icqq-hero-sub {
  margin: 0;
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--muted-foreground));
}

.zhin-icqq-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-icqq-filter-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
  flex: 1 1 20rem;
}

.zhin-icqq-search-box {
  flex: 1 1 14rem;
  min-width: 12rem;
}

.zhin-icqq-select-box {
  flex: 0 1 13rem;
  min-width: 10rem;
}

.zhin-icqq-login-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--console-space-4);
}

@media (min-width: 48rem) {
  .zhin-icqq-login-layout {
    grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
    align-items: start;
  }
}

.zhin-icqq-qr-stage {
  background: var(--icqq-qr-frame);
  border: var(--console-border-hairline) solid hsl(var(--border));
  border-radius: var(--console-radius-2);
  padding: var(--console-space-3);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--console-space-2);
  color: #0f172a;
}

.zhin-icqq-qr-stage img {
  width: 11rem;
  height: 11rem;
  object-fit: contain;
  display: block;
}

.zhin-icqq-steps {
  margin: 0;
  padding-left: var(--console-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
  color: hsl(var(--foreground));
}

.zhin-icqq-step-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--console-space-2);
}

.zhin-icqq-row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-icqq-inline-field {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: var(--console-space-2);
}

.zhin-icqq-inline-field > :first-child {
  flex: 1 1 14rem;
  min-width: 0;
}

.zhin-icqq-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
  padding: var(--console-space-2) var(--console-space-3);
  border: var(--console-border-hairline) solid hsl(var(--border));
  border-radius: var(--console-radius-2);
}

.zhin-icqq-switch-copy {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
}

.zhin-icqq-switch-title {
  font-size: var(--console-text-body);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--foreground));
}

.zhin-icqq-switch-desc {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--muted-foreground));
}

.zhin-icqq-preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: var(--console-space-2);
}

.zhin-icqq-muted-meta {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--muted-foreground));
}

.zhin-icqq-form-scroll {
  max-height: 70dvh;
  overflow-y: auto;
  padding-right: var(--console-space-1);
}

.zhin-icqq-copy-pre {
  margin: 0;
  padding: var(--console-space-2);
  border-radius: var(--console-radius-2);
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
  font-family: var(--console-font-mono);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-code);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 10rem;
  overflow-y: auto;
}
`;
