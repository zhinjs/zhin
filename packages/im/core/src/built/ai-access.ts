/**
 * AI Access Gate config — 控制 LLM 回复路径是否对当前会话开放（平台 AIGC 合规等）。
 * The gate itself lives in `@zhin.js/agent` (`plugin-runtime/ingress/ai-access.ts`); core only owns the config shape.
 */
export type AIAccessMode = 'open' | 'closed' | 'whitelist';

/** ai.access 配置块：whitelist 模式下 users 与 groups 命中任一即放行 */
export interface AIAccessScopeConfig {
  mode?: AIAccessMode;
  /** 允许触发 AI 的 sender.id（私聊和任何群里都放行） */
  users?: string[];
  /** 允许触发 AI 的 group/channel id（群里所有人都放行） */
  groups?: string[];
  /** 私聊拒绝时的回复文案 */
  denyMessage?: string;
}

/** 全局 ai.access 配置（与 AIAccessScopeConfig 同形） */
export type AIAccessConfig = AIAccessScopeConfig;
