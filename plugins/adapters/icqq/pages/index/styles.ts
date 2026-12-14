/**
 * ICQQ 扫码与登录挑战大舞台样式（Fresh Airy Cyan-Teal 柔光卡片标尺）。
 * 严格遵循 @zhin.js/console-ui tokens.css 标尺（仅使用 var(--console-*) 令牌，间距严格 4px 倍数，兼容 light / .dark）。
 */
export const icqqWorkbenchStyles = `
.zhin-icqq {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-4);
  color: hsl(var(--console-ink));
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
}

.zhin-icqq-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-icqq-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-icqq-rail-head {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
}

.zhin-icqq-rail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-icqq-rail-title-group {
  display: inline-flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-icqq-rail-title {
  margin: 0;
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-icqq-rail-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-1);
}

.zhin-icqq-rail-empty {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
  padding: var(--console-space-4);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
}

.zhin-icqq-rail-empty-title {
  margin: 0;
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-icqq-rail-empty-desc {
  margin: 0;
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-icqq-rail-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-icqq-stage-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-3);
  min-width: 0;
  flex: 1 1 16rem;
}

.zhin-icqq-stage-avatar {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: var(--console-size-tile-md);
  height: var(--console-size-tile-md);
  border-radius: var(--console-pill-radius);
  background: hsl(var(--console-tint-4));
  color: hsl(var(--console-accent-4));
}

.zhin-icqq-stage-avatar > svg {
  width: var(--console-size-icon);
  height: var(--console-size-icon);
}

.zhin-icqq-stage-title-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
}

.zhin-icqq-stage-title {
  margin: 0;
  font-size: var(--console-text-xl);
  line-height: var(--console-leading-xl);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
  overflow-wrap: anywhere;
}

.zhin-icqq-qr-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--console-space-3);
  text-align: left;
}

.zhin-icqq-qr-btn-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--console-space-2);
}

.zhin-icqq-qr-non-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--console-space-2);
  padding: var(--console-space-3);
  text-align: center;
  color: #0f172a;
}

.zhin-icqq-qr-non-qr > svg {
  width: var(--console-size-tile-md);
  height: var(--console-size-tile-md);
  color: #0e7490;
}

.zhin-icqq-qr-non-qr-label {
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-strong);
  color: #0f172a;
}

.zhin-icqq-qr-non-qr-sub {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: #334155;
}

.zhin-icqq-stage-footer {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-3);
  text-align: left;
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

.zhin-icqq-steps {
  margin: 0;
  padding-left: var(--console-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
  color: hsl(var(--console-ink));
}

.zhin-icqq-step-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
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
  border: var(--console-border-hairline) solid hsl(var(--console-line));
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
  color: hsl(var(--console-ink));
}

.zhin-icqq-switch-desc {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-icqq-muted-meta {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-icqq-copy-pre {
  margin: 0;
  padding: var(--console-space-2);
  border-radius: var(--console-radius-2);
  background: hsl(var(--console-sunken));
  color: hsl(var(--console-ink));
  font-family: var(--console-font-mono);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-code);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 10rem;
  overflow-y: auto;
}

.zhin-icqq-rail-avatar {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--console-badge-radius);
  object-fit: cover;
}
`;
