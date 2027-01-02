/**
 * The Sandbox workbench owns its complete presentation. Every colour derives from the Console theme tokens
 * (`--background`, `--primary`, ...) with a light fallback so the page also renders outside the Console, and
 * nothing here relies on Tailwind utilities or on the shared adapter-console stylesheet being injected first.
 * Rules: no hex literals, no gradients, no text below 12px, tap targets of at least 44px under 768px.
 * Sizes are Console tokens (ADR 0063 P2): font sizes / weights, spacing, radii and elevation read
 * `var(--console-…)` from @zhin.js/ui, breakpoints are the Console ones (40 / 48 / 64 / 90rem).
 * The code-block syntax palette below keeps its own colors (a code theme, not UI chrome).
 */
export const sandboxStyles = `
.zhin-sandbox {
  --sb-bg: #FFFFFF;
  --sb-fg: #0F172A;
  --sb-muted: #F1F6F9;
  --sb-muted-fg: #475569;
  --sb-accent: #EEF4F8;
  --sb-border: #E2EBF0;
  --sb-border-soft: rgba(226, 235, 240, 0.78);
  --sb-input: #CBD8E0;
  --sb-sidebar: #FFFFFF;
  --sb-primary: hsl(var(--console-primary, 187 85% 30%));
  --sb-primary-hover: hsl(var(--console-primary-hover, 187 88% 25%));
  --sb-primary-fg: hsl(var(--console-on-primary, 0 0% 100%));
  --sb-primary-soft: hsl(var(--console-primary-soft, 186 85% 94%));
  --sb-primary-text: hsl(var(--console-brand-text, 187 88% 26%));
  --sb-primary-line: rgba(8, 145, 178, 0.30);
  --sb-ring: var(--sb-primary);
  --sb-danger: #E11D48;
  --sb-danger-fg: #FFFFFF;
  --sb-danger-soft: rgba(225, 29, 72, 0.10);
  --sb-danger-line: rgba(225, 29, 72, 0.30);
  --sb-ok: #059669;
  --sb-bot-bg: #ECFDF5;
  --sb-bot-fg: #059669;
  --sb-bot-line: rgba(5, 150, 105, 0.28);
  --sb-warn: #D97706;
  --sb-warn-soft: rgba(217, 119, 6, 0.12);
  --sb-warn-line: rgba(217, 119, 6, 0.32);
  --sb-info: #0D9488;
  --sb-overlay: rgba(15, 23, 42, 0.36);
  --sb-shadow: rgba(15, 23, 42, 0.08);
  --sb-surface-rail: #FFFFFF;
  --sb-surface-stage: #F6F9FB;
  --sb-surface-header: #FFFFFF;
  --sb-surface-panel: #F6F9FB;
  --sb-surface-card: #FFFFFF;
  --sb-surface-bubble: #FFFFFF;
  --sb-surface-composer: #FFFFFF;
  --sb-surface-input: #FFFFFF;
  --sb-surface-popover: #FFFFFF;
  --sb-surface-active: #F1F6F9;
  --sb-surface-hover: rgba(15, 23, 42, 0.04);
  --sb-hairline: #E2EBF0;
  --sb-hairline-subtle: #E2EBF0;
  --sb-user-bubble: var(--sb-primary);
  --sb-user-fg: #FFFFFF;
  --sb-user-border: var(--sb-primary);
  --sb-mono: 'Geist Mono', 'SF Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'PingFang SC', monospace;
  color: var(--sb-fg);
  font-family: 'Geist', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif;
  font-size: var(--console-text-body);
  line-height: 1.6;
  text-align: left;
}
.dark .zhin-sandbox, [data-theme="dark"] .zhin-sandbox {
  --sb-bg: #111922;
  --sb-fg: #F1F5F9;
  --sb-muted: #16212C;
  --sb-muted-fg: #94A3B8;
  --sb-accent: rgba(255, 255, 255, 0.06);
  --sb-border: rgba(255, 255, 255, 0.08);
  --sb-border-soft: rgba(255, 255, 255, 0.06);
  --sb-input: rgba(255, 255, 255, 0.14);
  --sb-sidebar: #111922;
  --sb-primary: hsl(var(--console-primary, 189 94% 48%));
  --sb-primary-hover: hsl(var(--console-primary-hover, 189 95% 56%));
  --sb-primary-fg: hsl(var(--console-on-primary, 210 38% 7%));
  --sb-primary-soft: hsl(var(--console-primary-soft, 192 52% 16%));
  --sb-primary-text: hsl(var(--console-brand-text, 187 92% 62%));
  --sb-primary-line: rgba(6, 182, 212, 0.36);
  --sb-ring: var(--sb-primary);
  --sb-danger: #FB7185;
  --sb-danger-fg: #FFFFFF;
  --sb-danger-soft: rgba(251, 113, 133, 0.14);
  --sb-danger-line: rgba(251, 113, 133, 0.34);
  --sb-ok: #34D399;
  --sb-bot-bg: rgba(16, 185, 129, 0.16);
  --sb-bot-fg: #34D399;
  --sb-bot-line: rgba(52, 211, 153, 0.30);
  --sb-warn: #FBBF24;
  --sb-warn-soft: rgba(251, 191, 36, 0.14);
  --sb-warn-line: rgba(251, 191, 36, 0.34);
  --sb-info: #2DD4BF;
  --sb-overlay: rgba(0, 0, 0, 0.62);
  --sb-surface-rail: #111922;
  --sb-surface-stage: #0B1117;
  --sb-surface-header: #111922;
  --sb-surface-panel: #0E151D;
  --sb-surface-card: #111922;
  --sb-surface-bubble: #111922;
  --sb-surface-composer: #111922;
  --sb-surface-input: #0B1117;
  --sb-surface-popover: #16212C;
  --sb-surface-active: rgba(255, 255, 255, 0.07);
  --sb-surface-hover: rgba(255, 255, 255, 0.045);
  --sb-hairline: rgba(255, 255, 255, 0.08);
  --sb-hairline-subtle: rgba(255, 255, 255, 0.08);
  --sb-user-bubble: #0E7490;
  --sb-user-fg: #FFFFFF;
  --sb-user-border: rgba(6, 182, 212, 0.44);
}
.zhin-sandbox *, .zhin-sandbox *::before, .zhin-sandbox *::after { box-sizing: border-box; }
.zhin-sandbox :where(h1, h2, h3, h4, h5, h6, p, ul, ol, dl, dd, figure, pre) { margin: 0; }
.zhin-sandbox :where(button, input, select, textarea):where(:not(.console-control, [data-state])) { font: inherit; color: inherit; }
.zhin-sandbox :where(a):where(:not(.console-control, [data-state])) { color: var(--sb-primary); text-underline-offset: 3px; overflow-wrap: anywhere; }
.zhin-sandbox :where(button, a, input, select, textarea, summary):focus-visible:where(:not(.console-control, [data-state])) { outline: 2px solid var(--sb-ring); outline-offset: 2px; }
.zhin-sandbox [hidden] { display: none !important; }

/* ---------- Shell ---------- */
.zhin-sandbox.agent-playground-shell { position: relative; display: grid; grid-template-columns: 240px minmax(0,1fr); gap: var(--console-space-3); width: 100%; height: var(--sb-shell-height, calc(100dvh - var(--console-header-h, 4.5rem) - var(--console-page-padding-block, 1.5rem) * 2)); max-height: 100%; min-height: 0; overflow: hidden; isolation: isolate; border: 0; border-radius: var(--console-radius-3); background: transparent; }

/* ---------- Shared controls ---------- */
.zhin-sandbox button:where(:not(.console-control, [data-state])) { display: inline-flex; justify-content: center; align-items: center; gap: var(--console-space-2); min-height: 34px; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-border); border-radius: var(--console-radius-1); background: var(--sb-bg); color: var(--sb-fg); font-size: var(--console-text-label); line-height: 1.4; cursor: pointer; transition: background-color .16s ease, border-color .16s ease, color .16s ease; }
.zhin-sandbox button:hover:not(:disabled):where(:not(.console-control, [data-state])) { background: var(--sb-accent); }
.zhin-sandbox button:disabled:where(:not(.console-control, [data-state])) { opacity: .5; cursor: not-allowed; }
.zhin-sandbox button.primary:where(:not(.console-control, [data-state])) { background: var(--sb-primary); color: var(--sb-primary-fg); border-color: var(--sb-primary); }
.zhin-sandbox button.primary:hover:not(:disabled):where(:not(.console-control, [data-state])) { background: var(--sb-primary-hover); border-color: var(--sb-primary-hover); }
.zhin-sandbox button.danger:where(:not(.console-control, [data-state])) { background: var(--sb-danger); color: var(--sb-danger-fg); border-color: var(--sb-danger); }
.zhin-sandbox button.danger:hover:not(:disabled):where(:not(.console-control, [data-state])) { background: var(--sb-danger); opacity: .9; }
.zhin-sandbox :where(input:not([type="checkbox"]), select):where(:not(.console-control, [data-state])) { width: 100%; min-width: 0; min-height: 34px; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-input); border-radius: var(--console-radius-1); background: var(--sb-bg); color: var(--sb-fg); font-size: var(--console-text-label); line-height: 1.5; }
.zhin-sandbox :where(input, select):disabled:where(:not(.console-control, [data-state])) { opacity: .6; cursor: not-allowed; background: var(--sb-muted); }
.zhin-sandbox :where(input):where(:not(.console-control, [data-state]))::placeholder { color: var(--sb-muted-fg); }
.zhin-sandbox .is-spinning { animation: sandbox-spin 1s linear infinite; }

/* ---------- Mobile bar and overlays (hidden on wide screens) ---------- */
.zhin-sandbox .agent-playground-inspector-overlay, .zhin-sandbox .channel-overlay { display: none; }

/* ---------- Sessions sidebar ---------- */
.zhin-sandbox .agent-playground-sessions { min-width: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--sb-surface-rail); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3); box-shadow: var(--console-card-elevation); }
.zhin-sandbox .agent-playground-brand { padding: var(--console-space-3) var(--console-space-4); border-bottom: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-brand > div { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-brand > div > div { display: flex; align-items: center; gap: var(--console-space-2); min-width: 0; }
.zhin-sandbox .agent-playground-brand h2 { font-size: var(--console-text-section); font-weight: var(--console-weight-strong); letter-spacing: -.02em; }
.zhin-sandbox .agent-playground-brand small { display: block; font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-mark, .zhin-sandbox .agent-playground-empty-mark { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--sb-primary); background: var(--sb-primary-soft); }
.zhin-sandbox .agent-playground-mark { width: 28px; height: 28px; border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-2); }
.zhin-sandbox .agent-playground-connection { display: inline-block; flex-shrink: 0; width: 8px; height: 8px; border-radius: var(--console-radius-full); background: var(--sb-warn); outline: 3px solid var(--sb-warn-soft); outline-offset: 0; }
.zhin-sandbox .agent-playground-connection.is-online { background: var(--sb-ok); outline: 3px solid var(--sb-bot-bg); outline-offset: 0; }
.zhin-sandbox .is-online { color: var(--sb-ok); }
.zhin-sandbox .agent-playground-section-label { display: flex; flex-shrink: 0; align-items: center; gap: var(--console-space-2); min-height: 48px; padding: var(--console-space-2) var(--console-space-3) var(--console-space-2) var(--console-space-4); border-bottom: 1px solid var(--sb-hairline-subtle); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-fg); }
.zhin-sandbox .sandbox-sidebar-title { font-size: var(--console-text-body); font-weight: var(--console-weight-strong); letter-spacing: -.01em; color: var(--sb-fg); }
.zhin-sandbox .sandbox-sidebar-count { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 var(--console-space-1); border-radius: var(--console-radius-full); background: var(--sb-surface-hover); color: var(--sb-muted-fg); font-size: var(--console-text-xs); font-weight: var(--console-weight-strong); font-variant-numeric: tabular-nums; }
.zhin-sandbox .sandbox-sidebar-actions { display: inline-flex; align-items: center; gap: var(--console-space-1); margin-left: auto; }
.zhin-sandbox .sandbox-sidebar-actions > .console-control { width: 28px; min-width: 28px; height: 28px; min-height: 28px; padding: 0; }
.zhin-sandbox .agent-playground-session-list { flex: 1; min-height: 0; overflow-y: auto; padding: var(--console-space-2); scrollbar-width: thin; }
.zhin-sandbox .agent-playground-session { position: relative; width: 100%; justify-content: flex-start; gap: var(--console-space-3); margin: calc(var(--console-space-1) / 2) 0; padding: var(--console-space-2) var(--console-space-3); border: 1px solid transparent; border-radius: var(--console-radius-2); background: transparent; text-align: left; transition: background-color .16s ease, border-color .16s ease, box-shadow .16s ease; }
.zhin-sandbox .agent-playground-session:hover:not(:disabled) { background: var(--sb-surface-hover); }
.zhin-sandbox .agent-playground-session.active { background: var(--sb-primary-soft); border-color: var(--sb-primary-line); box-shadow: none; }
.zhin-sandbox .agent-playground-session.active .agent-playground-session-title { color: var(--sb-primary-text); }
.zhin-sandbox .agent-playground-session-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 30px; height: 30px; border-radius: var(--console-radius-2); background: var(--sb-surface-hover); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-session.active .agent-playground-session-icon { background: var(--sb-surface-card); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-session-copy { flex: 1; min-width: 0; }
.zhin-sandbox .agent-playground-session-title { font-size: var(--console-text-label); font-weight: var(--console-weight-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-session-scope { margin-top: calc(var(--console-space-1) / 2); font-size: var(--console-text-xs); color: var(--sb-muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-unread { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 20px; height: 20px; padding: 0 var(--console-space-2); border-radius: var(--console-radius-full); background: var(--sb-danger); color: var(--sb-danger-fg); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-new-session { flex-shrink: 0; padding: var(--console-space-2) var(--console-space-3); border-bottom: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-panel); }
.zhin-sandbox .agent-playground-new-form { display: grid; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-scope-picker { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--console-space-1); padding: var(--console-space-1); border-radius: var(--console-radius-2); background: var(--sb-surface-hover); }
.zhin-sandbox .agent-playground-scope-picker button:where(:not(.console-control, [data-state])) { min-height: 30px; padding: var(--console-space-1); border: 0; border-radius: var(--console-radius-1); background: transparent; color: var(--sb-muted-fg); font-size: var(--console-text-label); }
.zhin-sandbox .agent-playground-scope-picker button.active:where(:not(.console-control, [data-state])) { background: var(--sb-primary-soft); color: var(--sb-primary-text); box-shadow: none; }
.zhin-sandbox .agent-playground-new-actions { display: flex; justify-content: flex-end; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-endpoint { display: flex; flex-shrink: 0; align-items: center; justify-content: flex-start; gap: var(--console-space-2); min-width: 0; min-height: 40px; padding: var(--console-space-2) var(--console-space-4); border-top: 1px solid var(--sb-hairline-subtle); font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-endpoint strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sb-mono); font-size: var(--console-text-label); font-weight: var(--console-weight-medium); color: var(--sb-fg); }

/* ---------- Main column: run bar ---------- */
.zhin-sandbox .agent-playground-main { display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3); background: var(--sb-surface-stage); box-shadow: var(--console-card-elevation); }
.zhin-sandbox .agent-playground-runbar { display: flex; flex-shrink: 0; flex-wrap: nowrap; align-items: center; justify-content: space-between; gap: var(--console-space-3); min-height: 52px; padding: var(--console-space-2) var(--console-space-4); border-bottom: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-header); }
.zhin-sandbox .agent-playground-run-identity { display: flex; flex: 1 1 auto; align-items: center; gap: var(--console-space-3); min-width: 0; }
.zhin-sandbox .agent-playground-run-identity > div { flex: 1; min-width: 0; }
.zhin-sandbox .agent-playground-run-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 32px; height: 32px; border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-2); background: var(--sb-primary-soft); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-run-title { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--console-space-2); min-width: 0; }
.zhin-sandbox .agent-playground-run-title h2 { min-width: 0; overflow: hidden; font-size: var(--console-text-section); font-weight: var(--console-weight-strong); letter-spacing: -.02em; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-run-title span { flex-shrink: 0; padding: var(--console-border-hairline) var(--console-space-2); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-full); background: var(--sb-surface-hover); font-size: var(--console-text-xs); font-weight: var(--console-weight-strong); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-run-actions { display: flex; flex-shrink: 0; flex-wrap: nowrap; align-items: center; justify-content: flex-end; gap: var(--console-space-2); min-width: 0; margin-left: auto; }
.zhin-sandbox .sandbox-runbar-icon-btn { width: 34px; min-width: 34px; height: 34px; min-height: 34px; padding: 0; flex-shrink: 0; }
.zhin-sandbox .sandbox-runbar-icon-btn.is-active { border-color: var(--sb-primary-line); background: var(--sb-primary-soft); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-run-actions > a:where(:not(.console-control, [data-state])) { display: inline-flex; align-items: center; justify-content: center; gap: var(--console-space-2); min-height: 34px; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-card); color: var(--sb-muted-fg); font-size: var(--console-text-label); text-decoration: none; transition: background-color .16s ease, border-color .16s ease, color .16s ease; }
.zhin-sandbox .agent-playground-run-actions > a:hover:where(:not(.console-control, [data-state])) { background: var(--sb-surface-hover); border-color: var(--sb-primary-line); color: var(--sb-fg); }
.zhin-sandbox .agent-playground-run-actions > button:where(:not(.console-control, [data-state])) { color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-run-actions > button:hover:not(:disabled):where(:not(.console-control, [data-state])) { border-color: var(--sb-primary-line); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-run-actions > button.active:where(:not(.console-control, [data-state])) { border-color: var(--sb-primary-line); background: var(--sb-primary-soft); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-run-state { display: inline-flex; align-items: center; gap: var(--console-space-1); margin-right: calc(var(--console-space-1) / 2); color: var(--sb-muted-fg); font-size: var(--console-text-label); white-space: nowrap; }
.zhin-sandbox .agent-playground-run-state.is-running { color: var(--sb-primary); }
.zhin-sandbox .agent-playground-run-state.is-running svg { animation: sandbox-breathe 1.5s ease-in-out infinite; }
.zhin-sandbox .agent-playground-run-state.has-problem { color: var(--sb-danger); }

/* ---------- Banners and run settings ---------- */
.zhin-sandbox .agent-playground-run-settings { position: relative; z-index: 3; display: flex; flex-wrap: wrap; gap: var(--console-space-3); padding: var(--console-space-3) var(--console-space-5); border-bottom: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-panel); }
.zhin-sandbox .agent-playground-run-settings label, .zhin-sandbox .agent-playground-run-settings .sandbox-field { display: flex; flex: 1 1 140px; flex-direction: column; gap: var(--console-space-1); min-width: 0; }
.zhin-sandbox .agent-playground-run-settings .agent-playground-directory-field { flex-basis: 100%; }
.zhin-sandbox .agent-playground-run-settings label > span, .zhin-sandbox .agent-playground-run-settings .sandbox-field > span { display: flex; align-items: center; gap: var(--console-space-1); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-run-settings > p { display: flex; flex-basis: 100%; align-items: flex-start; gap: var(--console-space-2); font-size: var(--console-text-label); color: var(--sb-warn); }
.zhin-sandbox .agent-playground-run-settings > p > svg { flex-shrink: 0; margin-top: var(--console-space-1); }
.zhin-sandbox .agent-playground-network-toggle { position: relative; flex: none !important; flex-direction: row !important; align-items: center; gap: var(--console-space-3) !important; }

/* ---------- Conversation ---------- */
.zhin-sandbox .agent-playground-conversation { position: relative; flex: 1; display: flex; min-height: 0; overflow: hidden; }
.zhin-sandbox .agent-playground-message-scroll { flex: 1; min-width: 0; height: 100%; overflow-y: auto; overscroll-behavior: contain; padding: var(--console-space-4); scrollbar-gutter: stable; scrollbar-width: thin; }
.zhin-sandbox .agent-playground-conversation-details { flex: 1; min-height: 0; overflow: auto; padding: var(--console-space-4); }
.zhin-sandbox .agent-playground-history-navigation { display: flex; flex-direction: column; align-items: center; gap: var(--console-space-2); width: 100%; padding: 0 0 var(--console-space-3); font-size: var(--console-text-label); text-align: center; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-history-notice { padding: var(--console-space-2) var(--console-space-4); font-size: var(--console-text-label); text-align: center; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-history-navigation p[role=alert] { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--console-space-2) var(--console-space-3); width: 100%; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-danger-line); border-radius: var(--console-radius-2); background: var(--sb-danger-soft); color: var(--sb-danger); text-align: left; overflow-wrap: anywhere; }
.zhin-sandbox .agent-playground-history-navigation button:where(:not(.console-control, [data-state])) { min-height: 32px; border-color: transparent; background: transparent; color: var(--sb-primary); }
.zhin-sandbox .agent-playground-empty { display: grid; width: min(100%, calc(var(--console-content-reading) * 0.7)); min-height: 100%; align-content: center; margin: 0 auto; padding: var(--console-space-6) 0; text-align: center; }
.zhin-sandbox .agent-playground-empty-mark { width: 52px; height: 52px; margin: 0 auto var(--console-space-4); border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-3); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-empty h2 { font-size: var(--console-text-title); font-weight: var(--console-weight-strong); letter-spacing: -.025em; margin-bottom: var(--console-space-2); }
.zhin-sandbox .agent-playground-empty p { max-width: 48ch; margin: 0 auto; color: var(--sb-muted-fg); font-size: var(--console-text-body); line-height: 1.7; }
.zhin-sandbox .agent-playground-prompts { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: var(--console-space-3); margin-top: var(--console-space-5); }
.zhin-sandbox .agent-playground-prompts button:where(:not(.console-control, [data-state])) { flex-direction: column; align-items: flex-start; justify-content: flex-start; min-height: 76px; padding: var(--console-space-3) var(--console-space-4); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); font-size: var(--console-text-label); line-height: 1.5; text-align: left; transition: transform .16s ease, border-color .16s ease, background-color .16s ease, box-shadow .16s ease; }
.zhin-sandbox .agent-playground-prompts button:where(:not(.console-control, [data-state]))::after { margin-top: auto; color: var(--sb-primary); content: "\\2197"; }
.zhin-sandbox .agent-playground-prompts button:hover:not(:disabled):where(:not(.console-control, [data-state])) { border-color: var(--sb-primary-line); background: var(--sb-surface-active); transform: translateY(-1px); }
.zhin-sandbox .agent-playground-message-list { display: flex; flex-direction: column; gap: var(--console-space-4-5); width: 100%; margin: 0; padding-top: var(--console-space-2); padding-bottom: var(--console-space-5); }
.zhin-sandbox .agent-playground-message { display: flex; align-items: flex-start; gap: var(--console-space-3); }
.zhin-sandbox .agent-playground-message.is-user { flex-direction: row-reverse; }
.zhin-sandbox .agent-playground-message-avatar { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 32px; height: 32px; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); color: var(--sb-muted-fg); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-message.is-agent .agent-playground-message-avatar { border-color: var(--sb-bot-line); background: var(--sb-bot-bg); color: var(--sb-bot-fg); }
.zhin-sandbox .agent-playground-message-main { min-width: 0; max-width: min(calc(100% - 44px), 76%); }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-main { max-width: min(calc(100% - 44px), 76%); }
.zhin-sandbox .agent-playground-message-meta { display: flex; align-items: center; flex-wrap: wrap; gap: var(--console-space-1) var(--console-space-2); margin: 0 var(--console-space-1) calc(var(--console-space-1) * 1.5); font-size: var(--console-text-label); color: var(--sb-muted-fg); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-meta { justify-content: flex-end; }
.zhin-sandbox .agent-playground-message-meta strong { font-weight: var(--console-weight-strong); color: var(--sb-fg); }
.zhin-sandbox .agent-playground-message-meta span { color: var(--sb-warn); }
.zhin-sandbox .agent-playground-message-content { min-width: 0; padding: var(--console-space-3) var(--console-space-4); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2) var(--console-radius-2) var(--console-radius-2) var(--console-radius-1); background: var(--sb-surface-bubble); box-shadow: var(--console-elevation-1); line-height: 1.7; overflow-wrap: anywhere; overflow: hidden; }
.zhin-sandbox .agent-playground-message-content img { max-width: 100%; border-radius: var(--console-radius-2); }
.zhin-sandbox .agent-playground-message-content > :first-child { margin-top: 0; }
.zhin-sandbox .agent-playground-message-content > :last-child { margin-bottom: 0; }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content { border-color: var(--sb-user-border); border-radius: var(--console-radius-2) var(--console-radius-2) var(--console-radius-1) var(--console-radius-2); background: var(--sb-user-bubble); color: var(--sb-user-fg); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .im-markdown-heading { color: inherit; }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .im-inline-code { background: rgba(255, 255, 255, 0.14); border-color: rgba(255, 255, 255, 0.22); color: var(--sb-user-fg); }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .im-message-link,
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content a:where(:not(.console-control, [data-state])) { color: #CFFAFE; }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .sandbox-chip { background: rgba(255, 255, 255, 0.16); color: var(--sb-user-fg); }
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .sandbox-reply-quote,
.zhin-sandbox .agent-playground-message.is-user .agent-playground-message-content .im-markdown-quote { background: rgba(255, 255, 255, 0.10); border-color: rgba(255, 255, 255, 0.30); color: rgba(236, 254, 255, 0.94); }
.zhin-sandbox .agent-playground-message.is-approval .agent-playground-message-avatar { border-color: var(--sb-warn-line); background: var(--sb-warn-soft); color: var(--sb-warn); }
.zhin-sandbox .agent-playground-message.is-approval .agent-playground-message-content { border-color: var(--sb-warn-line); background: var(--sb-warn-soft); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-message.is-approval .agent-playground-message-meta span:last-of-type { padding: 0 var(--console-space-2); border: 1px solid var(--sb-warn-line); border-radius: var(--console-radius-full); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-approval-actions { display: grid; gap: var(--console-space-2); margin-top: var(--console-space-3); padding-top: var(--console-space-3); border-top: 1px solid var(--sb-warn-line); }
.zhin-sandbox .agent-playground-approval-actions > div { display: flex; flex-wrap: wrap; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-approval-actions button:where(:not(.console-control, [data-state])) { min-height: 34px; font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-approval-actions button.is-primary:where(:not(.console-control, [data-state])) { background: var(--sb-primary); border-color: var(--sb-primary); color: var(--sb-primary-fg); }
.zhin-sandbox .agent-playground-approval-actions button.is-danger:where(:not(.console-control, [data-state])) { background: var(--sb-danger-soft); border-color: var(--sb-danger-line); color: var(--sb-danger); }
.zhin-sandbox .agent-playground-approval-actions small { display: inline-flex; align-items: center; gap: var(--console-space-1); font-size: var(--console-text-label); color: var(--sb-primary); }

/* ---------- Message segments (formerly Tailwind utilities) ---------- */
.zhin-sandbox .sandbox-chip { display: inline-flex; align-items: center; margin: 0 var(--console-space-1); padding: 0 var(--console-space-2); border-radius: var(--console-radius-1); background: var(--sb-muted); color: var(--sb-fg); font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-chip.is-mention { background: var(--sb-accent); }
.zhin-sandbox .sandbox-inline-face { display: inline-block; width: 24px; height: 24px; margin: 0 var(--console-space-1); vertical-align: middle; }
.zhin-sandbox .sandbox-segment-note { font-size: var(--console-text-label); opacity: .8; }
.zhin-sandbox .sandbox-media-link { display: block; margin: var(--console-space-1) 0; }
.zhin-sandbox .sandbox-media-image { display: block; max-width: min(320px, 88%); border: 1px solid var(--sb-border); border-radius: var(--console-radius-2); }
.zhin-sandbox .sandbox-media-video { display: block; max-width: min(360px, 92%); max-height: 288px; margin: var(--console-space-1) 0; border: 1px solid var(--sb-border); border-radius: var(--console-radius-2); background: var(--sb-muted); }
.zhin-sandbox .sandbox-media-audio { display: block; width: 100%; max-width: 384px; height: 40px; margin: var(--console-space-2) 0; }
.zhin-sandbox .sandbox-html-frame { display: block; width: 100%; min-width: 0; margin: var(--console-space-1) 0; border: 0; border-radius: var(--console-radius-2); background: transparent; }
/* #1250 command-menu-unreadable-in-sandbox: the scaled box takes the message column's width (never the
   design width of its frame), and the absolutely positioned frame stays out of the bubble's sizing. */
.zhin-sandbox .sandbox-html-scaled { position: relative; width: 100%; min-width: 0; margin: var(--console-space-1) 0; overflow: hidden; border-radius: var(--console-radius-2); }
.zhin-sandbox .sandbox-html-scaled > .sandbox-html-frame { position: absolute; top: 0; left: 0; margin: 0; max-width: none; border-radius: 0; }
.zhin-sandbox .agent-playground-message-main:has(.sandbox-html-scaled) { width: 100%; max-width: calc(100% - 44px); min-width: 0; }
.zhin-sandbox .agent-playground-message-content:has(.sandbox-html-scaled) { width: 100%; min-width: 0; }
.zhin-sandbox .sandbox-reply-quote { margin-bottom: var(--console-space-1); padding: var(--console-space-1) var(--console-space-2); border: 1px dashed var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-forward { display: grid; gap: var(--console-space-1); margin: var(--console-space-1) 0; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-hover); font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-forward-title { font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-forward-list { display: grid; gap: var(--console-space-1); padding-left: var(--console-space-2); border-left: 2px solid var(--sb-hairline-subtle); }
.zhin-sandbox .sandbox-forward-more, .zhin-sandbox .sandbox-forward-empty { color: var(--sb-muted-fg); }

/* ---------- Rendered Markdown, lists, tables, code ---------- */
.zhin-sandbox .zhin-markdown { min-width: 0; color: inherit; font-size: var(--console-text-body); line-height: 1.7; overflow-wrap: anywhere; }
.zhin-sandbox .zhin-markdown > * + * { margin-top: var(--console-space-2); }
.zhin-sandbox .zhin-markdown--inverse { color: inherit; }
.zhin-sandbox .im-markdown-heading { font-weight: var(--console-weight-strong); line-height: 1.35; letter-spacing: -.01em; }
.zhin-sandbox .im-markdown-heading-1 { font-size: var(--console-text-title); }
.zhin-sandbox .im-markdown-heading-2 { font-size: var(--console-text-section); }
.zhin-sandbox .im-markdown-heading-3 { font-size: var(--console-text-section); }
.zhin-sandbox .im-markdown-heading-4, .zhin-sandbox .im-markdown-heading-5, .zhin-sandbox .im-markdown-heading-6 { font-size: var(--console-text-body); }
.zhin-sandbox .im-markdown-paragraph { margin: 0; }
.zhin-sandbox .im-markdown-quote { padding: var(--console-space-2) var(--console-space-3); border-left: 3px solid var(--sb-primary-line); border-radius: 0 var(--console-radius-1) var(--console-radius-1) 0; background: var(--sb-surface-hover); color: var(--sb-muted-fg); }
.zhin-sandbox .im-markdown-list { padding-left: var(--console-space-5); list-style: disc; }
.zhin-sandbox .im-markdown-list-ordered { list-style: decimal; }
.zhin-sandbox .im-markdown-list > li { padding-left: var(--console-space-1); }
.zhin-sandbox .im-markdown-list > li + li { margin-top: var(--console-space-1); }
.zhin-sandbox .im-markdown-list > li::marker { color: var(--sb-muted-fg); }
.zhin-sandbox .zhin-markdown-task { display: flex; align-items: baseline; gap: var(--console-space-2); margin-left: calc(var(--console-space-5) * -1); list-style: none; }
.zhin-sandbox .zhin-markdown-task input:where(:not(.console-control, [data-state])) { flex-shrink: 0; width: 14px; height: 14px; min-height: 0; margin: 0; padding: 0; accent-color: var(--sb-primary); transform: translateY(2px); }
.zhin-sandbox .zhin-markdown-rule { width: 100%; margin: var(--console-space-2) 0; border: 0; border-top: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .im-inline-code { padding: var(--console-border-hairline) var(--console-space-1); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); font-family: var(--sb-mono); font-size: var(--console-text-label); }
.zhin-sandbox .im-message-link { color: var(--sb-primary); }
.zhin-sandbox .zhin-markdown-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-panel); }
.zhin-sandbox .zhin-markdown-table { width: 100%; min-width: 320px; border-collapse: collapse; font-size: var(--console-text-label); line-height: 1.5; font-variant-numeric: tabular-nums; }
.zhin-sandbox .zhin-markdown-table th, .zhin-sandbox .zhin-markdown-table td { padding: var(--console-space-2) var(--console-space-3); border-right: 1px solid var(--sb-hairline-subtle); border-bottom: 1px solid var(--sb-hairline-subtle); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.zhin-sandbox .zhin-markdown-table th { background: var(--sb-surface-hover); font-weight: var(--console-weight-strong); white-space: nowrap; }
.zhin-sandbox .zhin-markdown-table tbody tr:nth-child(even) td { background: var(--sb-surface-hover); }
.zhin-sandbox .zhin-markdown-table tr:last-child td { border-bottom: 0; }
.zhin-sandbox .zhin-markdown-table th:last-child, .zhin-sandbox .zhin-markdown-table td:last-child { border-right: 0; }
.zhin-sandbox .zhin-code-block { width: 100%; max-width: 100%; min-width: 0; overflow: hidden; margin: var(--console-space-1) 0; border: 1px solid #2C2926; border-radius: var(--console-radius-2); background: #181716; color: #F5F5F4; font-family: var(--sb-mono); }
.zhin-sandbox .zhin-code-toolbar { display: flex; align-items: center; gap: var(--console-space-2); min-height: 36px; padding: var(--console-space-1) var(--console-space-2) var(--console-space-1) var(--console-space-3); border-bottom: 1px solid #2C2926; background: #211F1D; }
.zhin-sandbox .zhin-code-language { color: #A8A29E; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); letter-spacing: .04em; }
.zhin-sandbox .zhin-code-streaming { color: #34D399; font-size: var(--console-text-label); }
.zhin-sandbox .zhin-code-streaming::before { display: inline-block; width: 6px; height: 6px; margin-right: var(--console-space-1); border-radius: var(--console-radius-full); background: currentColor; content: ""; animation: sandbox-breathe 1.2s ease-in-out infinite; }
.zhin-sandbox .zhin-code-actions { display: flex; gap: var(--console-space-1); margin-left: auto; }
.zhin-sandbox .zhin-code-actions button:where(:not(.console-control, [data-state])), .zhin-sandbox .zhin-code-expand { min-height: 28px; border: 0; border-radius: var(--console-radius-1); background: transparent; color: #D6D3D1; font-size: var(--console-text-label); }
.zhin-sandbox .zhin-code-actions button:hover:not(:disabled):where(:not(.console-control, [data-state])), .zhin-sandbox .zhin-code-expand:hover:not(:disabled) { background: #2E2B28; color: #FFFFFF; }
.zhin-sandbox .zhin-code-pre { max-width: 100%; overflow: auto; padding: var(--console-space-2) 0 var(--console-space-3); font: inherit; font-size: var(--console-text-label); line-height: 1.65; tab-size: 2; }
.zhin-sandbox .zhin-code-pre--wrap .zhin-code-line-content { white-space: pre-wrap; overflow-wrap: anywhere; }
.zhin-sandbox .zhin-code-line { display: table-row; }
.zhin-sandbox .zhin-code-line-number { display: table-cell; width: 42px; padding: 0 var(--console-space-3) 0 var(--console-space-2); color: #78716C; text-align: right; user-select: none; }
.zhin-sandbox .zhin-code-line-content { display: table-cell; min-width: 100%; padding-right: var(--console-space-4); white-space: pre; }
.zhin-sandbox .zhin-code-token--comment { color: #86EFAC; font-style: italic; }
.zhin-sandbox .zhin-code-token--string { color: #FCD34D; }
.zhin-sandbox .zhin-code-token--number { color: #2DD4BF; }
.zhin-sandbox .zhin-code-token--keyword { color: #FB7185; font-weight: var(--console-weight-medium); }
.zhin-sandbox .zhin-code-token--literal { color: #FB923C; }
.zhin-sandbox .zhin-code-expand { width: 100%; padding: var(--console-space-2); border-top: 1px solid #2C2926; border-radius: 0; background: #1E1C1A; }

/* ---------- Recovery panel ---------- */
.zhin-sandbox .agent-playground-recovery { display: grid; flex: none; gap: var(--console-space-3); max-height: min(40dvh, 24rem); margin: var(--console-space-4); overflow: auto; font-size: var(--console-text-body); }
.zhin-sandbox .agent-playground-recovery > section, .zhin-sandbox .agent-playground-recovery > details { min-width: 0; padding: var(--console-space-4); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-recovery h3 { margin-bottom: var(--console-space-3); font-size: var(--console-text-body); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-recovery summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--console-space-2) var(--console-space-4); cursor: pointer; }
.zhin-sandbox .agent-playground-recovery time { margin-left: auto; font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-recovery details[open] summary { margin-bottom: var(--console-space-4); }
.zhin-sandbox .agent-playground-recovery details > a:where(:not(.console-control, [data-state])) { display: inline-flex; margin: var(--console-space-2) var(--console-space-3) 0 0; }
.zhin-sandbox .agent-playground-recovery > p[role=alert] { color: var(--sb-danger); overflow-wrap: anywhere; }
.zhin-sandbox .agent-playground-recovery > button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-recovery > p > button:where(:not(.console-control, [data-state])) { color: var(--sb-primary); }
.zhin-sandbox .agent-playground-main:has(> .agent-playground-recovery:not([hidden])) .agent-playground-empty { display: none; }

/* ---------- Inline run card ---------- */
.zhin-sandbox .agent-playground-inline-run { position: relative; overflow: hidden; margin-left: var(--console-space-7); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-inline-run-rail { position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--sb-primary); }
.zhin-sandbox .agent-playground-inline-run.is-running .agent-playground-inline-run-rail { background: var(--sb-info); }
.zhin-sandbox .agent-playground-inline-run.is-failed .agent-playground-inline-run-rail { background: var(--sb-danger); }
.zhin-sandbox .agent-playground-inline-run.is-cancelled .agent-playground-inline-run-rail { background: var(--sb-warn); }
.zhin-sandbox .agent-playground-inline-run-head { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: start; gap: var(--console-space-3); padding: var(--console-space-4) var(--console-space-4) var(--console-space-3) var(--console-space-4); }
.zhin-sandbox .agent-playground-inline-run-icon { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-2); background: var(--sb-primary-soft); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-inline-run-copy { min-width: 0; }
.zhin-sandbox .agent-playground-inline-run-copy > span { display: block; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); letter-spacing: .04em; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-inline-run-copy h3 { font-size: var(--console-text-body); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-inline-run-copy p { display: -webkit-box; margin-top: var(--console-space-1); overflow: hidden; font-size: var(--console-text-label); line-height: 1.5; color: var(--sb-muted-fg); overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.zhin-sandbox .agent-playground-inline-run-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-inline-run-actions button:where(:not(.console-control, [data-state])) { min-height: 30px; padding: var(--console-space-1) var(--console-space-3); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-inline-run-actions button.is-stop:where(:not(.console-control, [data-state])) { background: var(--sb-danger-soft); border-color: var(--sb-danger-line); color: var(--sb-danger); }
.zhin-sandbox .agent-playground-inline-run-metrics { display: grid; grid-template-columns: repeat(5, minmax(0,1fr)); margin: 0; border-top: 1px solid var(--sb-hairline-subtle); border-bottom: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-hover); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-inline-run-metrics > div { display: flex; align-items: baseline; justify-content: center; gap: var(--console-space-1); min-width: 0; padding: var(--console-space-2) var(--console-space-2); border-right: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-inline-run-metrics > div:last-child { border-right: 0; }
.zhin-sandbox .agent-playground-inline-run-metrics dt { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-inline-run-metrics dd { overflow: hidden; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-inline-run-metrics .has-problem dd { color: var(--sb-danger); }
.zhin-sandbox .agent-playground-inline-run-steps { display: grid; padding: var(--console-space-2) var(--console-space-4) var(--console-space-2) var(--console-space-4); list-style: none; }
.zhin-sandbox .agent-playground-inline-run-steps li { position: relative; display: grid; grid-template-columns: 12px minmax(0,1fr) auto; align-items: center; gap: var(--console-space-2); min-height: 34px; }
.zhin-sandbox .agent-playground-inline-run-steps li:not(:last-child)::after { position: absolute; top: 20px; bottom: -14px; left: 5px; width: 1px; background: var(--sb-hairline-subtle); content: ""; }
.zhin-sandbox .agent-playground-inline-run-steps i { position: relative; z-index: 1; width: 10px; height: 10px; border: 2px solid var(--sb-surface-card); border-radius: var(--console-radius-full); background: var(--sb-primary); outline: var(--console-border-hairline) solid var(--sb-primary-line); outline-offset: calc(var(--console-border-hairline) * -1); }
.zhin-sandbox .agent-playground-inline-run-steps li.is-running i { background: var(--sb-info); animation: sandbox-breathe 1.4s ease-in-out infinite; }
.zhin-sandbox .agent-playground-inline-run-steps li.is-failed i, .zhin-sandbox .agent-playground-inline-run-steps li.is-denied i { background: var(--sb-danger); }
.zhin-sandbox .agent-playground-inline-run-steps li.is-cancelled i { background: var(--sb-warn); }
.zhin-sandbox .agent-playground-inline-run-steps li > div { display: flex; flex-direction: column; min-width: 0; }
.zhin-sandbox .agent-playground-inline-run-steps strong { overflow: hidden; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-inline-run-steps small { overflow: hidden; font-size: var(--console-text-label); color: var(--sb-muted-fg); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-inline-run-steps li > span { font-size: var(--console-text-label); color: var(--sb-muted-fg); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-inline-run-steps li.is-failed > span, .zhin-sandbox .agent-playground-inline-run-steps li.is-denied > span { color: var(--sb-danger); }
.zhin-sandbox .agent-playground-inline-run-empty { padding: var(--console-space-3) var(--console-space-4); font-size: var(--console-text-label); text-align: center; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-inline-run footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--console-space-2); padding: var(--console-space-2) var(--console-space-4) var(--console-space-2) var(--console-space-4); }
.zhin-sandbox .agent-playground-inline-run footer button:where(:not(.console-control, [data-state])) { min-height: 30px; padding: var(--console-space-1) var(--console-space-2); border: 0; background: transparent; color: var(--sb-muted-fg); font-size: var(--console-text-label); }
.zhin-sandbox .agent-playground-inline-run footer button:hover:not(:disabled):where(:not(.console-control, [data-state])) { color: var(--sb-primary); }
.zhin-sandbox .agent-playground-inline-run footer button:first-child:where(:not(.console-control, [data-state])) svg { transition: transform .15s ease; }
.zhin-sandbox .agent-playground-inline-run footer button:first-child[aria-expanded="true"]:where(:not(.console-control, [data-state])) svg { transform: rotate(180deg); }

/* ---------- Composer (unified modern card) ---------- */
.zhin-sandbox .agent-playground-composer { position: relative; z-index: 2; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--console-space-2); margin: 0 var(--console-space-4) var(--console-space-3); padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
.zhin-sandbox .sandbox-composer-card { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3); background: var(--sb-surface-composer); box-shadow: var(--console-elevation-1); transition: border-color .16s ease, box-shadow .16s ease; }
/* One focus frame: the editor draws its own ring, so the card around it adds none. */
.zhin-sandbox .sandbox-composer-card.is-drag-active { border-color: var(--sb-ring); outline: 2px dashed var(--sb-ring); outline-offset: 2px; }
.zhin-sandbox .sandbox-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: nowrap; gap: var(--console-space-2); min-width: 0; padding: var(--console-space-2) var(--console-space-3); border-top: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .sandbox-toolbar-tools { display: flex; flex: 1 1 auto; align-items: center; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; gap: var(--console-space-1); min-width: 0; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.zhin-sandbox .sandbox-toolbar-tools::-webkit-scrollbar { display: none; }
.zhin-sandbox .sandbox-toolbar-tools > .console-control { flex-shrink: 0; width: 32px; min-width: 32px; height: 32px; min-height: 32px; padding: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-toolbar-tools > .console-control:hover:not(:disabled) { color: var(--sb-fg); }
.zhin-sandbox .sandbox-toolbar-mode { display: inline-flex; align-items: center; gap: var(--console-space-1); flex-shrink: 0; }
.zhin-sandbox .sandbox-toolbar-mode > .console-control:not(.sandbox-send-button) { width: 32px; min-width: 32px; height: 32px; min-height: 32px; padding: 0; }
.zhin-sandbox .sandbox-send-button { height: 32px; min-height: 32px; padding: 0 var(--console-space-4); border-radius: var(--console-radius-2); background: var(--sb-primary); border-color: var(--sb-primary); color: var(--sb-primary-fg); font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-send-button:hover:not(:disabled) { background: var(--sb-primary-hover); border-color: var(--sb-primary-hover); }
.zhin-sandbox .sandbox-toolbar-mode [role="tab"][data-state="active"],
.zhin-sandbox .sandbox-toolbar-mode [role="tab"][aria-selected="true"] { background: var(--sb-primary); color: var(--sb-primary-fg); }
.zhin-sandbox .sandbox-toolbar-spacer { flex: 1; min-width: 16px; }
.zhin-sandbox .sandbox-panel { display: grid; gap: var(--console-space-2); max-height: 256px; overflow-y: auto; padding: var(--console-space-3); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3); background: var(--sb-surface-popover); box-shadow: var(--console-elevation-2); }
.zhin-sandbox .sandbox-panel-hint { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-face-grid { display: grid; grid-template-columns: repeat(8, minmax(0,1fr)); gap: var(--console-space-1); }
.zhin-sandbox .sandbox-face-button { width: 100%; min-width: 0; height: 40px; padding: 0; }
.zhin-sandbox .sandbox-face-img { width: 32px; height: 32px; }
.zhin-sandbox .sandbox-empty-hint { display: flex; flex-direction: column; align-items: center; gap: var(--console-space-2); padding: var(--console-space-3); font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-empty-hint > svg { opacity: .5; }
.zhin-sandbox .sandbox-editor-row { display: flex; align-items: flex-start; gap: var(--console-space-2); }
.zhin-sandbox .sandbox-editor-wrap { position: relative; flex: 1; min-width: 0; }
.zhin-sandbox [contenteditable="true"] { min-height: 44px; padding: var(--console-space-3) var(--console-space-4) var(--console-space-2); background: transparent; border: 0; border-radius: var(--console-radius-3) var(--console-radius-3) 0 0; line-height: 1.6; overflow-y: auto; outline: none; }
.zhin-sandbox .rich-text-editor[aria-disabled="true"] { overflow-y: auto; color: var(--sb-muted-fg); cursor: not-allowed; }
.zhin-sandbox [contenteditable="true"]:focus-visible { outline: 2px solid var(--sb-primary); outline-offset: -2px; border-radius: var(--console-radius-3); }
.zhin-sandbox [contenteditable="true"]:empty::before { content: attr(data-placeholder); color: var(--sb-muted-fg); pointer-events: none; }
.zhin-sandbox .editor-face { width: 24px; height: 24px; display: inline-block; vertical-align: middle; }
.zhin-sandbox .editor-image { max-width: 100%; max-height: 100px; display: inline-block; vertical-align: middle; border-radius: var(--console-radius-1); }
.zhin-sandbox .editor-video, .zhin-sandbox .editor-audio, .zhin-sandbox .editor-at { display: inline-flex; align-items: center; margin: 0 var(--console-space-1); padding: 0 var(--console-space-2); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); font-size: var(--console-text-label); vertical-align: baseline; }
.zhin-sandbox .editor-at { color: var(--sb-primary); }
.zhin-sandbox .editor-md-bold { font-weight: var(--console-weight-strong, 600); color: var(--sb-fg); }
.zhin-sandbox .editor-md-italic { font-style: italic; color: var(--sb-fg); }
.zhin-sandbox .editor-md-strike { text-decoration: line-through; color: var(--sb-muted-fg); }
.zhin-sandbox .editor-md-code { padding: var(--console-border-hairline) var(--console-space-1); border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-1); background: var(--sb-primary-soft); color: var(--sb-primary-text); font-family: var(--sb-mono); font-size: var(--console-text-label); }
.zhin-sandbox .editor-md-heading { display: inline-block; font-weight: var(--console-weight-strong, 600); font-size: var(--console-text-section); line-height: 1.4; letter-spacing: -.01em; color: var(--sb-fg); }
.zhin-sandbox .editor-md-heading[data-md-prefix="# "] { font-size: var(--console-text-title); }
.zhin-sandbox .editor-md-quote { display: inline-block; padding: var(--console-border-hairline) var(--console-space-3); border-left: 3px solid var(--sb-primary); border-radius: 0 var(--console-radius-1) var(--console-radius-1) 0; background: var(--sb-surface-hover); color: var(--sb-muted-fg); }
/* ADR 0064 D13 (I1): uploaded files in the composer, the upload list and the drop target. */
.zhin-sandbox img.editor-uploaded { max-width: min(200px, 100%); max-height: 100px; display: inline-block; vertical-align: middle; border-radius: var(--console-radius-1); }
.zhin-sandbox span.editor-uploaded { display: inline-flex; align-items: center; max-width: 100%; margin: 0 var(--console-space-1); padding: 0 var(--console-space-2); border-radius: var(--console-radius-1); background: var(--sb-accent); font-size: var(--console-text-label); vertical-align: baseline; overflow-wrap: anywhere; }
.zhin-sandbox .sandbox-editor-wrap.is-drag-active [contenteditable="true"] { border-color: var(--sb-ring); outline: 2px dashed var(--sb-ring); outline-offset: 1px; }
.zhin-sandbox .sandbox-file-input { display: none; }
.zhin-sandbox .sandbox-upload-list { display: flex; flex-direction: column; gap: var(--console-space-1); margin: 0 0 var(--console-space-2); padding: 0; list-style: none; }
.zhin-sandbox .sandbox-upload-item { display: flex; align-items: center; gap: var(--console-space-2); min-width: 0; color: var(--sb-muted-fg); font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-upload-item.is-failed { color: var(--sb-danger); }
.zhin-sandbox .sandbox-upload-item > svg { flex-shrink: 0; }
.zhin-sandbox .sandbox-upload-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-upload-state { min-width: 0; overflow-wrap: anywhere; }
.zhin-sandbox .sandbox-command-popover { position: absolute; bottom: calc(100% + 8px); left: 0; right: 0; z-index: 50; max-width: 440px; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3); background: var(--sb-surface-popover); box-shadow: var(--console-elevation-2); overflow: hidden; }
.zhin-sandbox .sandbox-command-popover-header { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); padding: var(--console-space-2) var(--console-space-3); border-bottom: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-hover); font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-command-popover-title { display: inline-flex; align-items: center; gap: var(--console-space-2); font-weight: var(--console-weight-strong); color: var(--sb-fg); }
.zhin-sandbox .sandbox-command-popover-count { font-variant-numeric: tabular-nums; }
.zhin-sandbox .sandbox-command-popover-list { max-height: 260px; overflow-y: auto; padding: var(--console-space-1); scrollbar-width: thin; }
.zhin-sandbox .sandbox-command-item { display: flex; align-items: center; gap: var(--console-space-3); width: 100%; padding: var(--console-space-2) var(--console-space-3); border-radius: var(--console-radius-2); text-align: left; transition: background-color .14s ease, color .14s ease; }
.zhin-sandbox .sandbox-command-item:hover, .zhin-sandbox .sandbox-command-item.is-active { background: var(--sb-primary-soft); color: var(--sb-primary-text); }
.zhin-sandbox .sandbox-command-item > svg { flex-shrink: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-command-item:hover > svg, .zhin-sandbox .sandbox-command-item.is-active > svg { color: var(--sb-primary); }
.zhin-sandbox .sandbox-command-item-copy { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.zhin-sandbox .sandbox-command-item-name { font-family: var(--sb-mono); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .sandbox-command-item-desc { font-size: var(--console-text-label); color: var(--sb-muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .sandbox-at-popover { position: absolute; z-index: 50; min-width: 240px; max-height: 288px; overflow-y: auto; padding: var(--console-space-1); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-popover); box-shadow: var(--console-elevation-2); }
.zhin-sandbox .sandbox-at-item { display: flex; align-items: center; gap: var(--console-space-2); padding: var(--console-space-2) var(--console-space-3); border-radius: var(--console-radius-1); cursor: pointer; transition: background-color .14s ease; }
.zhin-sandbox .sandbox-at-item:hover { background: var(--sb-surface-hover); }
.zhin-sandbox .sandbox-at-item > svg { flex-shrink: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-at-name { font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-at-id { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-hints { padding: var(--console-space-1) var(--console-space-1) var(--console-space-2); font-size: var(--console-text-xs); line-height: 1.6; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-hints > summary { display: inline-flex; align-items: center; gap: var(--console-space-1); cursor: pointer; user-select: none; list-style: none; }
.zhin-sandbox .sandbox-hints > summary::-webkit-details-marker { display: none; }
.zhin-sandbox .sandbox-hints > summary:hover { color: var(--sb-fg); }
.zhin-sandbox .sandbox-hints > ul { display: flex; flex-wrap: wrap; gap: var(--console-space-1) var(--console-space-3); margin: var(--console-space-1) 0 0; padding: 0; list-style: none; }
.zhin-sandbox .sandbox-hints li { display: inline-flex; align-items: center; gap: var(--console-space-1); white-space: nowrap; }
.zhin-sandbox .sandbox-inspector-card { display: grid; gap: var(--console-space-3); padding: var(--console-space-3); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .sandbox-speaker-mode { display: grid; gap: var(--console-space-2); }
.zhin-sandbox .sandbox-speaker-toggle { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-fg); }
.zhin-sandbox .sandbox-speaker-mode > p { margin: 0; color: var(--sb-muted-fg); font-size: var(--console-text-label); line-height: 1.5; }
.zhin-sandbox .sandbox-speaker-badges { display: flex; flex-wrap: wrap; align-items: center; gap: var(--console-space-2); }
.zhin-sandbox .sandbox-speaker-setup { display: flex; flex-wrap: wrap; align-items: center; gap: var(--console-space-2); padding-top: var(--console-space-2); border-top: 1px dashed var(--sb-hairline-subtle); font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-speaker-setup > em { font-style: normal; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-inspector-form { display: grid; gap: var(--console-space-3); margin-top: var(--console-space-3); }
.zhin-sandbox .sandbox-inspector-form:first-child { margin-top: 0; }
.zhin-sandbox .sandbox-field { display: flex; flex-direction: column; gap: var(--console-space-1); min-width: 0; }
.zhin-sandbox .sandbox-field > span { display: inline-flex; align-items: center; gap: var(--console-space-1); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-network-card { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-3); }
.zhin-sandbox .sandbox-network-card > span { display: inline-flex; align-items: center; gap: var(--console-space-1); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-fg); }
.zhin-sandbox .sandbox-inspector-warning { display: flex; align-items: flex-start; gap: var(--console-space-2); margin: 0; padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-warn-line); border-radius: var(--console-radius-2); background: var(--sb-warn-soft); font-size: var(--console-text-label); line-height: 1.5; color: var(--sb-warn); }
.zhin-sandbox .sandbox-inspector-warning > svg { flex-shrink: 0; margin-top: calc(var(--console-space-1) / 2); }
.zhin-sandbox .sandbox-inspector-danger-zone { margin-top: auto; border-top: 1px solid var(--sb-hairline-subtle); border-bottom: 0; }
.zhin-sandbox .sandbox-hint-key { padding: var(--console-border-hairline) var(--console-space-2); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); color: var(--sb-fg); font-family: var(--sb-mono); font-size: var(--console-text-label); line-height: 1.4; }

/* ---------- Inspector ---------- */
.zhin-sandbox .agent-playground-inspector { position: absolute; right: 0; top: 0; bottom: 0; z-index: 30; display: flex; flex-direction: column; width: min(360px, 90%); min-width: 0; overflow: hidden; background: var(--sb-surface-rail); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-3) 0 0 var(--console-radius-3); box-shadow: var(--console-elevation-3); }
.zhin-sandbox .agent-playground-inspector-head { display: flex; flex-shrink: 0; align-items: center; justify-content: space-between; gap: var(--console-space-3); min-height: 52px; padding: var(--console-space-2) var(--console-space-4); border-bottom: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-inspector-head > div:last-child { display: flex; gap: var(--console-space-1); }
.zhin-sandbox .agent-playground-inspector-head > div:first-child > span { display: block; font-size: var(--console-text-xs); font-weight: var(--console-weight-strong); letter-spacing: .04em; color: var(--sb-primary); }
.zhin-sandbox .agent-playground-inspector-head h2 { font-size: var(--console-text-section); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-inspector-head button:where(:not(.console-control, [data-state])) { width: 34px; padding: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-inspector-view { display: flex; flex: 1 1 0%; flex-direction: column; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.zhin-sandbox .agent-playground-inspector-section { padding: var(--console-space-4); border-bottom: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-inspector-title { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); margin-bottom: var(--console-space-3); font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-inspector-title small { font-size: var(--console-text-label); font-weight: var(--console-weight-medium); letter-spacing: .03em; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-metrics { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); overflow: hidden; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-metrics > div { display: grid; grid-template-columns: auto 1fr; gap: var(--console-space-1) var(--console-space-2); min-width: 0; padding: var(--console-space-3); }
.zhin-sandbox .agent-playground-metrics > div:nth-child(odd) { border-right: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-metrics > div:nth-child(-n+2) { border-bottom: 1px solid var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-metrics svg { grid-row: span 2; width: 15px; height: 15px; color: var(--sb-primary); }
.zhin-sandbox .agent-playground-metrics strong { overflow: hidden; font-size: var(--console-text-section); font-weight: var(--console-weight-strong); font-variant-numeric: tabular-nums; text-overflow: ellipsis; }
.zhin-sandbox .agent-playground-metrics span { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-metrics .has-problem svg, .zhin-sandbox .agent-playground-metrics .has-problem strong { color: var(--sb-danger); }
.zhin-sandbox .agent-playground-context-list { display: grid; }
.zhin-sandbox .agent-playground-context-list > div { display: flex; align-items: baseline; justify-content: space-between; gap: var(--console-space-3); min-width: 0; padding: var(--console-space-2) 0; border-bottom: 1px dashed var(--sb-hairline-subtle); font-size: var(--console-text-label); }
.zhin-sandbox .agent-playground-context-list > div:last-child { border-bottom: 0; }
.zhin-sandbox .agent-playground-context-list dt { flex-shrink: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-context-list dd { min-width: 0; overflow: hidden; font-family: var(--sb-mono); text-align: right; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-trace-section { flex: 1; }
.zhin-sandbox .agent-playground-trace-list { position: relative; display: grid; }
.zhin-sandbox .agent-playground-trace-list::before { position: absolute; top: 10px; bottom: 10px; left: 5px; width: 1px; background: var(--sb-hairline-subtle); content: ""; }
.zhin-sandbox .agent-playground-trace-item { position: relative; display: grid; grid-template-columns: 12px minmax(0,1fr) auto; align-items: start; gap: var(--console-space-2); padding: var(--console-space-2) 0; font-size: var(--console-text-label); }
.zhin-sandbox .agent-playground-trace-dot { position: relative; z-index: 1; width: 10px; height: 10px; margin-top: var(--console-space-1); border: 2px solid var(--sb-surface-rail); border-radius: var(--console-radius-full); background: var(--sb-muted-fg); outline: var(--console-border-hairline) solid var(--sb-hairline-subtle); outline-offset: calc(var(--console-border-hairline) * -1); }
.zhin-sandbox .agent-playground-trace-item.is-success .agent-playground-trace-dot { background: var(--sb-ok); }
.zhin-sandbox .agent-playground-trace-item.is-running .agent-playground-trace-dot, .zhin-sandbox .agent-playground-trace-item.is-thinking .agent-playground-trace-dot { background: var(--sb-info); }
.zhin-sandbox .agent-playground-trace-item.is-tool .agent-playground-trace-dot, .zhin-sandbox .agent-playground-trace-item.is-usage .agent-playground-trace-dot { background: var(--sb-primary); }
.zhin-sandbox .agent-playground-trace-item.is-capability .agent-playground-trace-dot { background: var(--sb-warn); }
.zhin-sandbox .agent-playground-trace-item.is-problem .agent-playground-trace-dot { background: var(--sb-danger); }
.zhin-sandbox .agent-playground-trace-item > div { display: flex; flex-direction: column; min-width: 0; }
.zhin-sandbox .agent-playground-trace-item strong { overflow: hidden; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-trace-item small { overflow: hidden; font-size: var(--console-text-label); color: var(--sb-muted-fg); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-trace-item time { margin-top: var(--console-space-1); font-size: var(--console-text-label); color: var(--sb-muted-fg); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-trace-loading, .zhin-sandbox .agent-playground-trace-empty, .zhin-sandbox .agent-playground-trace-notice, .zhin-sandbox .agent-playground-artifact-empty { display: flex; align-items: center; justify-content: center; gap: var(--console-space-2); min-height: 80px; padding: var(--console-space-3); border: 1px dashed var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-hover); font-size: var(--console-text-label); line-height: 1.5; text-align: center; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-artifact-empty { flex-direction: column; min-height: 104px; }
.zhin-sandbox .agent-playground-trace-notice { min-height: 0; margin-bottom: var(--console-space-3); border-color: var(--sb-warn-line); background: var(--sb-warn-soft); color: var(--sb-warn); }
.zhin-sandbox .agent-playground-trace-loading i { width: 6px; height: 6px; border-radius: var(--console-radius-full); background: var(--sb-primary); animation: sandbox-pulse .9s ease-in-out infinite alternate; }
.zhin-sandbox .agent-playground-trace-loading i:nth-child(2) { animation-delay: .15s; }
.zhin-sandbox .agent-playground-trace-loading i:nth-child(3) { animation-delay: .3s; }
.zhin-sandbox .agent-playground-task-section, .zhin-sandbox .agent-playground-artifact-section { flex: 0 0 auto; }
.zhin-sandbox .agent-playground-artifact-section { flex: 1 0 auto; }
.zhin-sandbox .agent-playground-task-list, .zhin-sandbox .agent-playground-artifact-list { display: grid; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-task-list article { display: grid; grid-template-columns: 10px minmax(0,1fr); gap: var(--console-space-1) var(--console-space-2); padding: var(--console-space-3); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-task-list article > i { width: 8px; height: 8px; margin-top: var(--console-space-2); border-radius: var(--console-radius-full); background: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-task-list article.is-running > i { background: var(--sb-info); }
.zhin-sandbox .agent-playground-task-list article.is-completed > i { background: var(--sb-ok); }
.zhin-sandbox .agent-playground-task-list article.is-failed > i { background: var(--sb-danger); }
.zhin-sandbox .agent-playground-task-list article.is-cancelled > i { background: var(--sb-warn); }
.zhin-sandbox .agent-playground-task-list article > div { display: flex; align-items: baseline; justify-content: space-between; gap: var(--console-space-2); min-width: 0; }
.zhin-sandbox .agent-playground-task-list strong { font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-task-list code { overflow: hidden; font-family: var(--sb-mono); font-size: var(--console-text-label); color: var(--sb-muted-fg); text-overflow: ellipsis; }
.zhin-sandbox .agent-playground-task-list dl { display: grid; grid-column: 2; grid-template-columns: repeat(3, minmax(0,1fr)); margin-top: var(--console-space-2); padding-top: var(--console-space-2); border-top: 1px dashed var(--sb-hairline-subtle); }
.zhin-sandbox .agent-playground-task-list dl > div { display: flex; flex-direction: column; }
.zhin-sandbox .agent-playground-task-list dt { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-task-list dd { font-size: var(--console-text-label); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-artifact-list article { overflow: hidden; border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-2); background: var(--sb-surface-card); box-shadow: var(--console-elevation-1); }
.zhin-sandbox .agent-playground-artifact-list article.is-expanded { border-color: var(--sb-primary-line); }
.zhin-sandbox .agent-playground-artifact-list article > button:where(:not(.console-control, [data-state])) { display: grid; grid-template-columns: auto minmax(0,1fr) auto auto; gap: var(--console-space-2); align-items: center; width: 100%; padding: var(--console-space-2) var(--console-space-3); border: 0; border-radius: 0; background: transparent; text-align: left; }
.zhin-sandbox .agent-playground-artifact-icon { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-1); background: var(--sb-primary-soft); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-artifact-list article > button:where(:not(.console-control, [data-state])) > span:nth-child(2) { display: flex; flex-direction: column; min-width: 0; }
.zhin-sandbox .agent-playground-artifact-list strong, .zhin-sandbox .agent-playground-artifact-list small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .agent-playground-artifact-list strong { font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-artifact-list small, .zhin-sandbox .agent-playground-artifact-list em { font-size: var(--console-text-label); font-style: normal; color: var(--sb-muted-fg); }
.zhin-sandbox .agent-playground-artifact-list article.is-completed em { color: var(--sb-ok); }
.zhin-sandbox .agent-playground-artifact-list article.is-failed em, .zhin-sandbox .agent-playground-artifact-list article.is-denied em { color: var(--sb-danger); }
.zhin-sandbox .agent-playground-artifact-list article > button:where(:not(.console-control, [data-state])) > svg { color: var(--sb-muted-fg); transition: transform .16s ease; }
.zhin-sandbox .agent-playground-artifact-list article.is-expanded > button:where(:not(.console-control, [data-state])) > svg { transform: rotate(180deg); }
.zhin-sandbox .agent-playground-artifact-detail { display: grid; gap: var(--console-space-2); padding: 0 var(--console-space-3) var(--console-space-3) var(--console-space-7); font-size: var(--console-text-label); }
.zhin-sandbox .agent-playground-artifact-detail > code { font-family: var(--sb-mono); font-size: var(--console-text-label); color: var(--sb-muted-fg); overflow-wrap: anywhere; }
.zhin-sandbox .agent-playground-artifact-detail pre { max-height: 240px; overflow: auto; padding: var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-input); color: var(--sb-fg); font-family: var(--sb-mono); font-size: var(--console-text-label); line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.zhin-sandbox .agent-playground-artifact-detail footer { display: flex; justify-content: space-between; gap: var(--console-space-2); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-file-link { display: inline-flex; align-items: center; gap: var(--console-space-1); color: var(--sb-primary); }
.zhin-sandbox .agent-playground-studio-link { display: flex; flex-shrink: 0; flex-direction: column; gap: var(--console-space-1); margin: var(--console-space-3); padding: var(--console-space-3) var(--console-space-3); border: 1px solid var(--sb-primary-line); border-radius: var(--console-radius-2); background: var(--sb-primary-soft); color: var(--sb-primary); font-size: var(--console-text-label); text-decoration: none; transition: border-color .16s ease, background-color .16s ease, transform .16s ease; }
.zhin-sandbox .agent-playground-studio-link:hover { border-color: var(--sb-primary); transform: translateY(-1px); }
.zhin-sandbox .agent-playground-studio-link > span { display: flex; align-items: center; gap: var(--console-space-2); font-weight: var(--console-weight-strong); }
.zhin-sandbox .agent-playground-studio-link code { overflow: hidden; font-family: var(--sb-mono); font-size: var(--console-text-label); text-overflow: ellipsis; white-space: nowrap; opacity: .8; }
.zhin-sandbox .sandbox-inspector-diagnostics { display: flex; flex-shrink: 0; flex-direction: column; gap: var(--console-space-2); padding: var(--console-space-3); border-top: 1px solid var(--sb-hairline-subtle); background: var(--sb-surface-panel); }
.zhin-sandbox .sandbox-inspector-diagnostics-head { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); min-width: 0; }
.zhin-sandbox .sandbox-inspector-diagnostics-head > span { flex-shrink: 0; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-inspector-diagnostics-head > code { min-width: 0; overflow: hidden; font-family: var(--sb-mono); font-size: var(--console-text-label); color: var(--sb-muted-fg); text-overflow: ellipsis; white-space: nowrap; opacity: .85; }
.zhin-sandbox .sandbox-inspector-diagnostics-links { display: flex; flex-wrap: wrap; gap: var(--console-space-1); }
.zhin-sandbox .sandbox-diagnostic-link { display: inline-flex; flex: 1 1 auto; align-items: center; justify-content: center; gap: var(--console-space-1); min-height: 30px; padding: var(--console-space-1) var(--console-space-3); border: 1px solid var(--sb-hairline); border-radius: var(--console-radius-full); background: var(--sb-surface-card); color: var(--sb-fg); font-size: var(--console-text-label); font-weight: var(--console-weight-medium); line-height: 1.3; text-decoration: none; white-space: nowrap; transition: border-color .16s ease, background-color .16s ease, color .16s ease; }
.zhin-sandbox .sandbox-diagnostic-link > svg { flex-shrink: 0; color: var(--sb-primary); }
.zhin-sandbox .sandbox-diagnostic-link:hover { border-color: var(--sb-primary-line); background: var(--sb-primary-soft); color: var(--sb-primary-text); }

/* ---------- Animations ---------- */
@keyframes sandbox-spin { to { transform: rotate(360deg); } }
@keyframes sandbox-breathe { 0%, 100% { opacity: .5; transform: scale(.92); } 50% { opacity: 1; transform: scale(1); } }
@keyframes sandbox-pulse { from { opacity: .25; transform: translateY(1px); } to { opacity: 1; transform: translateY(-1px); } }

/* ---------- @zhin.js/ui components inside the workbench (ADR 0063 D13 step 2) ----------
 * Buttons, inputs, selects, switches, tabs, menus and dialogs come from the component library; the element
 * rules above skip them (:where(:not(.console-control, [data-state]))), so they keep the Console look.
 * Only layout lives here. */
.zhin-sandbox .agent-playground-run-settings label.sandbox-speaker-toggle { flex: none; flex-direction: row; align-items: center; }
.zhin-sandbox .agent-playground-network-toggle { min-height: 36px; }
.zhin-sandbox .sandbox-block-button { width: 100%; }
.zhin-sandbox .sandbox-details-back { margin-bottom: var(--console-space-4); }
.zhin-sandbox .sandbox-alert { display: flex; flex: none; align-items: center; gap: var(--console-space-3); width: auto; margin: var(--console-space-3) var(--console-space-4) 0; }
.zhin-sandbox .sandbox-alert-copy { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.zhin-sandbox .sandbox-inspector-tabs { display: grid; flex-shrink: 0; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: var(--console-space-2) var(--console-space-3) 0; }
.zhin-sandbox .sandbox-inspector-tabs > * { gap: var(--console-space-1); min-width: 0; padding-inline: var(--console-space-1); font-size: var(--console-text-xs); }
.zhin-sandbox .sandbox-inspector-subtabs-wrap { flex-shrink: 0; padding: var(--console-space-2) var(--console-space-3) 0; }
.zhin-sandbox .sandbox-inspector-subtabs { display: grid; grid-template-columns: 1fr 1.25fr; width: 100%; }
.zhin-sandbox .sandbox-inspector-subtabs > * { gap: var(--console-space-1); min-width: 0; font-size: var(--console-text-xs); }
.zhin-sandbox .sandbox-tab-count { min-width: 18px; padding: 0 var(--console-space-2); border-radius: var(--console-radius-full); background: var(--sb-accent); color: var(--sb-muted-fg); font-size: var(--console-text-label); font-variant-numeric: tabular-nums; }
.zhin-sandbox .agent-playground-inspector-head > div:last-child { gap: var(--console-space-1); }
.zhin-sandbox .agent-playground-approval-actions > div { display: flex; flex-wrap: wrap; gap: var(--console-space-2); }
.zhin-sandbox .agent-playground-inline-run-actions, .zhin-sandbox .agent-playground-inline-run footer { gap: var(--console-space-2); }
.zhin-sandbox .sandbox-editor-row > .console-control { flex-shrink: 0; align-self: flex-end; background: var(--sb-primary); border-color: var(--sb-primary); color: var(--sb-primary-fg); }
.zhin-sandbox .sandbox-editor-row > .console-control:hover:not(:disabled) { background: var(--sb-primary-hover); border-color: var(--sb-primary-hover); }
/* Inside the Console shell the page header sits above the workbench (ADR 0063 决策 2). */
.zhin-sandbox.agent-playground-shell.is-hosted { height: var(--sb-shell-height, calc(100dvh - var(--console-header-h, 4.5rem) - var(--console-page-header-h, 5rem) - var(--console-page-padding-block, 1.5rem) * 2)); }

/* ---------- Simulated sender, quick commands and rich cards ---------- */
.zhin-sandbox .sandbox-role-switcher { display: inline-flex; flex-wrap: wrap; gap: var(--console-space-1); }
.zhin-sandbox .sandbox-role-switcher > .sandbox-role-option { min-height: 32px; padding: var(--console-space-1) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-card); color: inherit; font-size: var(--console-text-label); transition: background-color .16s ease, border-color .16s ease, color .16s ease; }
.zhin-sandbox .sandbox-role-switcher > .sandbox-role-option.active { border-color: var(--sb-primary-line); background: var(--sb-primary-soft); color: var(--sb-primary-text); font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-sender-presets { display: flex; flex-wrap: wrap; align-items: center; gap: var(--console-space-2); }
.zhin-sandbox .sandbox-quick-commands { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--console-space-1); margin-left: var(--console-space-2); }
.zhin-sandbox .sandbox-quick-commands > .sandbox-command-chip { min-height: 28px; gap: var(--console-space-1); padding: 0 var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-full); background: var(--sb-surface-hover); color: inherit; font-size: var(--console-text-label); transition: background-color .16s ease, border-color .16s ease, color .16s ease; }
.zhin-sandbox .sandbox-quick-commands > .sandbox-command-chip:hover:not(:disabled) { border-color: var(--sb-primary-line); background: var(--sb-primary-soft); color: var(--sb-primary-text); }
.zhin-sandbox .sandbox-rich-card { max-width: 440px; margin-top: var(--console-space-2); overflow: hidden; border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-panel); }
.zhin-sandbox .sandbox-rich-card-image { display: block; width: 100%; max-height: 200px; object-fit: cover; }
.zhin-sandbox .sandbox-rich-card-body { display: flex; flex-direction: column; gap: var(--console-space-2); padding: var(--console-space-3) var(--console-space-3); }
.zhin-sandbox .sandbox-rich-card-title { font-size: var(--console-text-body); font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-rich-card-subtitle, .zhin-sandbox .sandbox-rich-card-field dt { font-size: var(--console-text-label); color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-rich-card-desc { font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-rich-card-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--console-space-2); margin: var(--console-space-1) 0 0; }
.zhin-sandbox .sandbox-rich-card-field { padding: var(--console-space-1) var(--console-space-2); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); }
.zhin-sandbox .sandbox-rich-card-field dd { margin: 0; font-size: var(--console-text-label); font-weight: var(--console-weight-medium); }
.zhin-sandbox .sandbox-share-card { display: flex; align-items: center; gap: var(--console-space-3); max-width: 440px; margin-top: var(--console-space-2); padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-panel); }
.zhin-sandbox .sandbox-share-card-thumb { flex-shrink: 0; width: 52px; height: 52px; border-radius: var(--console-radius-1); object-fit: cover; }
.zhin-sandbox .sandbox-share-card-main { display: flex; flex: 1; flex-direction: column; gap: var(--console-space-1); min-width: 0; }
.zhin-sandbox .sandbox-share-card-title { font-size: var(--console-text-label); font-weight: var(--console-weight-strong); }
.zhin-sandbox .sandbox-share-card-desc, .zhin-sandbox .sandbox-share-card-url { overflow: hidden; color: var(--sb-muted-fg); font-size: var(--console-text-label); text-overflow: ellipsis; }
.zhin-sandbox .sandbox-share-card-url { white-space: nowrap; }
.zhin-sandbox .sandbox-share-card:has(.sandbox-share-card-audio) { flex-direction: column; align-items: stretch; }
.zhin-sandbox .sandbox-share-card-row { display: flex; align-items: center; gap: var(--console-space-3); min-width: 0; }
.zhin-sandbox .sandbox-share-card-link { color: inherit; text-decoration: none; }
.zhin-sandbox .sandbox-share-card-link:hover { text-decoration: underline; }
.zhin-sandbox .sandbox-share-card-audio { display: block; width: 100%; height: 36px; }

/* ---------- ADR 0064: file / link / QR code / TTS segments ---------- */
.zhin-sandbox .sandbox-file-card { display: flex; align-items: center; gap: var(--console-space-3); max-width: 440px; margin-top: var(--console-space-2); padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-panel); }
.zhin-sandbox .sandbox-file-card-icon { flex-shrink: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-file-card-main { display: flex; flex: 1; flex-direction: column; gap: var(--console-space-1); min-width: 0; }
.zhin-sandbox .sandbox-file-card-name { overflow: hidden; font-size: var(--console-text-label); font-weight: var(--console-weight-strong); text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .sandbox-file-card-meta { color: var(--sb-muted-fg); font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-file-card-download { display: inline-flex; flex-shrink: 0; align-items: center; gap: var(--console-space-1); min-height: 32px; padding: 0 var(--console-space-2); border-radius: var(--console-radius-1); color: var(--sb-primary); font-size: var(--console-text-label); text-decoration: none; }
.zhin-sandbox .sandbox-file-card-download:hover { background: var(--sb-primary-soft); }
.zhin-sandbox .sandbox-link-card { display: inline-flex; align-items: center; gap: var(--console-space-2); max-width: 100%; margin: var(--console-space-1) 0; padding: var(--console-space-1) var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-1); background: var(--sb-surface-hover); color: var(--sb-primary); font-size: var(--console-text-label); text-decoration: none; transition: border-color .16s ease, background-color .16s ease; }
.zhin-sandbox .sandbox-link-card:hover { border-color: var(--sb-primary-line); background: var(--sb-surface-active); }
.zhin-sandbox .sandbox-link-card.is-inert { color: inherit; }
.zhin-sandbox .sandbox-link-card-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zhin-sandbox .sandbox-link-card-host { flex-shrink: 0; color: var(--sb-muted-fg); }
.zhin-sandbox .sandbox-qrcode { display: inline-flex; flex-direction: column; align-items: center; gap: var(--console-space-2); max-width: 240px; margin: var(--console-space-2) 0 0; padding: var(--console-space-3); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-2); background: var(--sb-surface-panel); }
.zhin-sandbox .sandbox-qrcode-image { display: block; width: 180px; max-width: 100%; height: auto; }
/* A QR code is read by cameras: dark modules on a light field in every theme. */
.zhin-sandbox .sandbox-qrcode-light { fill: #fff; }
.zhin-sandbox .sandbox-qrcode-dark { fill: #000; }
.zhin-sandbox .sandbox-qrcode-text { max-width: 100%; overflow-wrap: anywhere; color: var(--sb-muted-fg); font-size: var(--console-text-label); text-align: center; }
.zhin-sandbox .sandbox-qrcode-error { font-size: var(--console-text-label); }
.zhin-sandbox .sandbox-tts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--console-space-2); margin-top: var(--console-space-1); }
.zhin-sandbox .sandbox-tts-text { min-width: 0; overflow-wrap: anywhere; }
.zhin-sandbox .sandbox-action-feedback { display: flex; align-items: flex-start; gap: var(--console-space-1); margin: var(--console-space-1) 0 0; color: var(--sb-muted-fg); font-size: var(--console-text-label); overflow-wrap: anywhere; }
.zhin-sandbox .sandbox-action-feedback.is-error { color: var(--sb-danger); }
.zhin-sandbox .sandbox-action-feedback > svg { flex-shrink: 0; margin-top: calc(var(--console-space-1) / 2); }
.zhin-sandbox .sandbox-reactions { display: flex; flex-wrap: wrap; gap: var(--console-space-1); margin-top: var(--console-space-1); }
.zhin-sandbox .sandbox-reaction { display: inline-flex; align-items: center; min-height: 24px; padding: 0 var(--console-space-2); border: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-radius-full); background: var(--sb-surface-hover); font-size: var(--console-text-label); }
.zhin-sandbox .im-markdown-image { display: inline-block; max-width: 100%; max-height: 320px; vertical-align: middle; border-radius: var(--console-radius-1); }
.zhin-sandbox .im-markdown-list .im-markdown-list { margin-top: var(--console-space-1); list-style: circle; }
.zhin-sandbox .im-markdown-list .im-markdown-list .im-markdown-list { list-style: square; }
.zhin-sandbox .im-markdown-list .im-markdown-list-ordered { list-style: lower-alpha; }

/* ---------- Responsive ---------- */
@media (width >= 64rem) {
  .zhin-sandbox .agent-playground-mobilebar { display: none; }
}
/* Tablet and up: the page fills the content area edge to edge, so it keeps the shell's gap around its panels itself,
   and the panels use the page panel radius. */
@media (width >= 48rem) {
  .console-route-view .zhin-sandbox.agent-playground-shell { box-sizing: border-box; padding: var(--console-space-3); }
}
@media (width >= 64rem) {
  .zhin-sandbox .agent-playground-sessions, .zhin-sandbox .agent-playground-main { border-radius: var(--console-card-radius); }
}
/* Below 64rem (Console lg) the conversation list is a drawer (workspace styles); the bar holds its toggle. */
@media (width < 64rem) {
  .zhin-sandbox .agent-playground-mobilebar { display: flex; align-items: center; justify-content: space-between; gap: var(--console-space-2); padding: var(--console-space-2) var(--console-space-3); border: 1px solid var(--sb-hairline); border-bottom: 1px solid var(--sb-hairline-subtle); border-radius: var(--console-card-radius) var(--console-card-radius) 0 0; background: var(--sb-surface-header); }
  /* One column: the list is a drawer and the inspector an overlay (the workspace styles place the bar and main). */
  .zhin-sandbox.agent-playground-shell, .zhin-sandbox.agent-playground-shell.has-inspector { grid-template-columns: minmax(0,1fr); grid-template-rows: auto minmax(0,1fr); gap: 0; }
  .zhin-sandbox.agent-playground-shell:has(> .agent-playground-mobilebar) .agent-playground-main { border-top: 0; border-radius: 0 0 var(--console-card-radius) var(--console-card-radius); }
  /* The drawer stays inside the workbench and never covers the Console shell (D19). */
  .zhin-sandbox .agent-playground-sessions.channel-sidebar { position: absolute; z-index: 40; height: auto; border-radius: 0 var(--console-radius-3) var(--console-radius-3) 0; }
  .zhin-sandbox .channel-overlay { position: absolute; z-index: 35; }
}
/* Phones: every control of the workbench is at least 44px tall (D18 第 7 条 / D19). */
@media (width < 48rem) {
  .zhin-sandbox .sandbox-quick-commands > .sandbox-command-chip, .zhin-sandbox .sandbox-role-switcher > .sandbox-role-option, .zhin-sandbox .sandbox-diagnostic-link { min-height: 44px; }
  .zhin-sandbox [role="tablist"] { height: auto; }
  .zhin-sandbox [role="tab"] { min-height: 44px; }
  .zhin-sandbox .agent-playground-network-toggle, .zhin-sandbox .agent-playground-run-settings label.sandbox-speaker-toggle { min-height: 44px; }
}
@media (width >= 90rem) {
  .zhin-sandbox.agent-playground-shell.has-inspector { grid-template-rows: minmax(0, 1fr); }
  .zhin-sandbox .agent-playground-inspector { min-height: 0; }
}
@media (width >= 90rem) {
  .zhin-sandbox.agent-playground-shell.has-inspector { grid-template-columns: 240px minmax(0,1fr) 330px; }
  .zhin-sandbox .agent-playground-inspector { position: static; width: auto; border-radius: var(--console-card-radius); box-shadow: var(--console-card-elevation); }
}
@media (width < 90rem) {
  .zhin-sandbox .agent-playground-inspector-overlay { display: block; position: absolute; inset: 0; z-index: 25; background: var(--sb-overlay); }
}
@media (width < 64rem) {
  .zhin-sandbox .agent-playground-inline-run-metrics { grid-template-columns: repeat(3, minmax(0,1fr)); }
  .zhin-sandbox .agent-playground-inline-run-metrics > div:nth-child(3) { border-right: 0; }
  .zhin-sandbox .agent-playground-inline-run-metrics > div:nth-child(n+4) { border-top: 1px solid var(--sb-hairline-subtle); }
  .zhin-sandbox .sandbox-toolbar { flex-wrap: nowrap; align-items: center; gap: var(--console-space-1); min-width: 0; max-width: 100%; }
  .zhin-sandbox .sandbox-toolbar-spacer { display: none; }
  .zhin-sandbox .sandbox-toolbar-tools { flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; gap: var(--console-space-1); scrollbar-width: none; -webkit-overflow-scrolling: touch; }
  .zhin-sandbox .sandbox-toolbar-tools::-webkit-scrollbar { display: none; }
  .zhin-sandbox .sandbox-toolbar-tools > * { flex-shrink: 0; }
  .zhin-sandbox .sandbox-toolbar-tools > .console-control { width: 32px; min-width: 32px; height: 32px; padding: 0; }
  .zhin-sandbox .sandbox-toolbar-tools .sandbox-quick-commands { flex-wrap: nowrap; flex-shrink: 0; margin-left: calc(var(--console-space-1) / 2); gap: var(--console-space-1); }
  .zhin-sandbox .sandbox-toolbar-tools .sandbox-command-chip { flex-shrink: 0; white-space: nowrap; padding: var(--console-border-hairline) var(--console-space-2); }
  .zhin-sandbox .sandbox-toolbar-mode { flex-shrink: 0; }
  .zhin-sandbox .sandbox-toolbar-mode [role="tablist"] { display: inline-flex; align-items: center; height: auto; padding: var(--console-space-1); flex-wrap: nowrap; flex-shrink: 0; overflow: visible; scrollbar-width: none; border-radius: var(--console-radius-full); }
  .zhin-sandbox .sandbox-toolbar-mode [role="tablist"]::-webkit-scrollbar { display: none; }
  .zhin-sandbox .sandbox-toolbar-mode [role="tab"] { height: 28px; min-height: 28px; padding: 0 var(--console-space-3); line-height: 1; white-space: nowrap; flex-shrink: 0; border-radius: var(--console-radius-full); }
}
@media (width < 48rem) {
  .zhin-sandbox.agent-playground-shell { grid-template-columns: minmax(0,1fr); grid-template-rows: auto minmax(0,1fr); height: var(--sb-shell-height, calc(100dvh - var(--console-header-h, 4.5rem) - var(--console-page-padding-block, 1rem) * 2)); min-height: 0; border-radius: var(--console-radius-3); }
  .zhin-sandbox button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-run-actions > a:where(:not(.console-control, [data-state])) { min-height: 44px; min-width: 44px; }
  .zhin-sandbox :where(input:not([type="checkbox"]), select):where(:not(.console-control, [data-state])) { min-height: 44px; font-size: var(--console-text-section); }
  .zhin-sandbox .agent-playground-network-toggle { min-height: 44px; }
  .zhin-sandbox .agent-playground-sessions { display: none; position: absolute; inset: 0 auto 0 0; z-index: 40; width: min(300px, 88%); box-shadow: var(--console-elevation-3); }
  .zhin-sandbox .agent-playground-sessions.show { display: flex; }
  .zhin-sandbox .channel-overlay { display: block; position: absolute; inset: 0; z-index: 35; background: var(--sb-overlay); }
  .zhin-sandbox .agent-playground-runbar { flex-direction: row; align-items: center; justify-content: space-between; flex-wrap: nowrap; gap: var(--console-space-2); min-height: 50px; padding: var(--console-space-2) var(--console-space-3); }
  .zhin-sandbox .agent-playground-run-identity { flex: 1 1 auto; min-width: 0; gap: var(--console-space-2); }
  .zhin-sandbox .agent-playground-run-actions { flex-shrink: 0; flex-wrap: nowrap; justify-content: flex-end; gap: var(--console-space-1); margin-left: 0; }
  .zhin-sandbox .sandbox-runbar-icon-btn { width: 34px; min-width: 34px; height: 34px; min-height: 34px; padding: 0; }
  .zhin-sandbox .agent-playground-run-actions > a:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-run-actions > button:where(:not(.console-control, [data-state])) { flex-shrink: 0; white-space: nowrap; width: auto; font-size: var(--console-text-label); }
  .zhin-sandbox .agent-playground-run-title span { display: none; }
  .zhin-sandbox .agent-playground-message-scroll { padding: var(--console-space-4) var(--console-space-3); }
  .zhin-sandbox .agent-playground-message-list { gap: var(--console-space-4); }
  .zhin-sandbox .agent-playground-message-main { max-width: calc(100% - 40px); }
  .zhin-sandbox .agent-playground-message.is-user .agent-playground-message-main { max-width: 86%; }
  .zhin-sandbox .agent-playground-message-content { padding: var(--console-space-3); }
  .zhin-sandbox .agent-playground-composer { margin: 0 var(--console-space-2) var(--console-space-2); padding: 0; }
  .zhin-sandbox .sandbox-toolbar-spacer { display: none; }
  .zhin-sandbox .sandbox-face-grid { grid-template-columns: repeat(6, minmax(0,1fr)); }
  .zhin-sandbox .sandbox-face-button { height: 44px; }
  .zhin-sandbox .sandbox-hints { display: none; }
  .zhin-sandbox .agent-playground-run-settings { max-height: 256px; overflow-y: auto; padding: var(--console-space-3); }
  .zhin-sandbox .agent-playground-empty { padding: var(--console-space-5) 0; }
  .zhin-sandbox .agent-playground-prompts { grid-template-columns: 1fr; }
  .zhin-sandbox .agent-playground-inline-run { margin-left: 0; }
  .zhin-sandbox .agent-playground-inline-run-head { grid-template-columns: auto minmax(0,1fr); }
  .zhin-sandbox .agent-playground-inline-run-actions { grid-column: 1 / -1; justify-content: flex-start; }
  .zhin-sandbox .agent-playground-scope-picker button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-section-label button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-inline-run-actions button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-inline-run footer button:where(:not(.console-control, [data-state])), .zhin-sandbox .zhin-code-actions button:where(:not(.console-control, [data-state])), .zhin-sandbox .zhin-code-expand, .zhin-sandbox .agent-playground-history-navigation button:where(:not(.console-control, [data-state])), .zhin-sandbox .agent-playground-inspector-head button:where(:not(.console-control, [data-state])) { min-height: 44px; min-width: 44px; }
}
@media (width < 40rem) {
  /* The tools scroll sideways: fade the cut edge so a half icon reads as "more", not as a glitch. */
  .zhin-sandbox .sandbox-toolbar-tools { padding-right: var(--console-space-5); mask-image: linear-gradient(to right, #000 calc(100% - var(--console-space-6)), transparent); }
  .zhin-sandbox .sandbox-runbar-icon-btn { width: 44px; min-width: 44px; height: 44px; min-height: 44px; padding: 0; }
  .zhin-sandbox .sandbox-toolbar { gap: var(--console-space-1); }
  .zhin-sandbox .sandbox-toolbar-tools { gap: var(--console-space-1); }
  .zhin-sandbox .sandbox-toolbar-tools > .console-control { width: 44px; min-width: 44px; height: 44px; min-height: 44px; padding: 0; }
  .zhin-sandbox .sandbox-toolbar-tools .sandbox-quick-commands { gap: var(--console-space-1); margin-left: calc(var(--console-space-1) / 2); }
  .zhin-sandbox .sandbox-toolbar-tools .sandbox-command-chip { min-height: 44px; padding: var(--console-border-hairline) var(--console-space-2); font-size: var(--console-text-xs); }
  .zhin-sandbox .sandbox-toolbar-mode [role="tab"] { height: 28px; min-height: 28px; padding: 0 var(--console-space-2); font-size: var(--console-text-xs); }
  .zhin-sandbox .sandbox-toolbar-mode > .console-control:not(.sandbox-send-button) { width: 44px; min-width: 44px; height: 44px; min-height: 44px; padding: 0; }
  .zhin-sandbox .sandbox-send-button { height: 44px; min-height: 44px; }
}
@media (width < 30rem) {
  .zhin-sandbox .agent-playground-run-state { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .zhin-sandbox *, .zhin-sandbox *::before, .zhin-sandbox *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
}
`;
