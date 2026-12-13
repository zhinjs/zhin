/**
 * 微信 iPad 扫码与设备验证工作台样式（Emerald 柔光卡片标尺）。
 * 严格遵循 @zhin.js/console-ui tokens.css 标尺（仅使用 var(--console-*) 令牌，间距严格 4px 倍数，兼容 light / .dark）。
 */
export const ipadWechatWorkbenchStyles = `
.zhin-ipad {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-4);
  color: hsl(var(--console-ink));
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
}

.zhin-ipad-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-ipad-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
}

.zhin-ipad-row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-2);
}

.zhin-ipad-rail-head {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
}

.zhin-ipad-rail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
}

.zhin-ipad-rail-title-group {
  display: inline-flex;
  align-items: center;
  gap: var(--console-space-2);
  min-width: 0;
}

.zhin-ipad-rail-title {
  margin: 0;
  font-size: var(--console-text-md);
  line-height: var(--console-leading-md);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-ipad-rail-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--console-space-1);
}

.zhin-ipad-rail-empty {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-2);
  padding: var(--console-space-4);
  border-radius: var(--console-sub-radius);
  background: hsl(var(--console-sunken));
}

.zhin-ipad-rail-empty-title {
  margin: 0;
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
}

.zhin-ipad-rail-empty-desc {
  margin: 0;
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-ipad-rail-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-2);
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
}

.zhin-ipad-stage-identity {
  display: flex;
  align-items: center;
  gap: var(--console-space-3);
  min-width: 0;
  flex: 1 1 16rem;
}

.zhin-ipad-stage-avatar {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: var(--console-size-tile-md);
  height: var(--console-size-tile-md);
  border-radius: var(--console-pill-radius);
  background: hsl(var(--console-ok-bg));
  color: hsl(var(--console-ok));
}

.zhin-ipad-stage-avatar > svg {
  width: var(--console-size-icon);
  height: var(--console-size-icon);
}

.zhin-ipad-stage-title-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  min-width: 0;
}

.zhin-ipad-stage-title {
  margin: 0;
  font-size: var(--console-text-xl);
  line-height: var(--console-leading-xl);
  font-weight: var(--console-weight-strong);
  color: hsl(var(--console-ink));
  overflow-wrap: anywhere;
}

.zhin-ipad-muted-meta {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: hsl(var(--console-muted));
  overflow-wrap: anywhere;
}

.zhin-ipad-qr-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--console-space-3);
  text-align: left;
}

.zhin-ipad-qr-btn-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--console-space-2);
}

.zhin-ipad-qr-non-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--console-space-2);
  padding: var(--console-space-3);
  text-align: center;
  color: #0f172a;
}

.zhin-ipad-qr-non-qr > svg {
  width: var(--console-size-tile-md);
  height: var(--console-size-tile-md);
  color: #047857;
}

.zhin-ipad-qr-non-qr-label {
  font-size: var(--console-text-sm);
  line-height: var(--console-leading-sm);
  font-weight: var(--console-weight-strong);
  color: #0f172a;
}

.zhin-ipad-qr-non-qr-sub {
  font-size: var(--console-text-xs);
  line-height: var(--console-leading-xs);
  color: #334155;
}

.zhin-ipad-stage-footer {
  display: flex;
  flex-direction: column;
  gap: var(--console-space-3);
  text-align: left;
}

.zhin-ipad-steps {
  margin: 0;
  padding-left: var(--console-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--console-space-1);
  font-size: var(--console-text-body);
  line-height: var(--console-leading-body);
  color: hsl(var(--console-ink));
}

.zhin-ipad-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--console-space-3);
  padding: var(--console-space-2) var(--console-space-3);
  border: var(--console-border-hairline) solid hsl(var(--console-line));
  border-radius: var(--console-radius-3);
}

.zhin-ipad-switch-label {
  font-size: var(--console-text-body);
  font-weight: var(--console-weight-medium);
  color: hsl(var(--console-ink));
  cursor: pointer;
}
`;
