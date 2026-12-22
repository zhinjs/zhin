---
'@zhin.js/agent': minor
'@zhin.js/runtime': patch
'@zhin.js/kernel': patch
'@zhin.js/cli': patch
'@zhin.js/gateway': patch
'zhin.js': patch
'create-zhin-app': patch
'@zhin.js/adapter-dingtalk': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-github': patch
'@zhin.js/adapter-icqq': patch
'@zhin.js/adapter-kook': patch
'@zhin.js/adapter-lark': patch
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-onebot11': patch
'@zhin.js/adapter-qq': patch
'@zhin.js/adapter-slack': patch
'@zhin.js/adapter-telegram': patch
'@zhin.js/adapter-wecom': patch
---

`@zhin.js/agent-feature`, `@zhin.js/mcp-feature` and `@zhin.js/prompt-section` are merged into `@zhin.js/agent` and removed. Their APIs now come from `@zhin.js/agent/feature/agent`, `@zhin.js/agent/feature/mcp` and `@zhin.js/agent/feature/prompt-section` (`defineAgentPromptSection` is also exported by `@zhin.js/agent` and `zhin.js/agent`), and the providers are the named providers `agent`, `mcp` and `prompt-section` of `@zhin.js/agent`: reference them as `{ "package": "@zhin.js/agent", "feature": "<name>" }` in `zhin.features`.

`@zhin.js/agent` stays an optional install tier: the official adapters list it as an optional peer and mount the `agent` Feature with `"optional": true`, and the references inferred from `agents/`, `mcps/` and `prompt-sections/` are optional, so a project without the Agent loads those plugins and skips the directories. The AI setup wizard declares `{ package: '@zhin.js/agent', feature: 'prompt-section' }` instead of installing `@zhin.js/prompt-section`, and the Console's Prompt Section listing no longer imports the Agent at all.
