---
applyTo: "plugins/**,examples/**"
---

# Zhin Plugin Runtime authoring

## Package contract

- Every Plugin is an npm package with `package.json#zhin`, an optional `plugin.ts` and optional `schema.json`.
  Without `plugin.ts` (no `zhin.entry` / `exports["./zhin"]`) the Plugin is named after its unscoped
  package name and contributes only convention directories.
- `plugin.ts`, if present, default-exports `definePlugin()` from `zhin.js` (Feature package authors may
  import from `@zhin.js/kernel` directly), which owns lifecycle and Resources; or declares capabilities
  with top-level `command` / `handler` / `middleware` / `component` / `schedule` calls; or both.
  Loading fails when it has neither. Without a default export the unscoped package name must match
  `/^[a-z][a-z0-9-]*$/`; otherwise (e.g. `zhin.js-foo`) add `definePlugin({ name })`. Isolated plugins
  need the default export.
- Child packages live one level below `plugins/*`. Logical ancestry comes from `zhin.plugins`, not
  nested directories.
- Feature providers are explicit `zhin.features` mounts. Root apps that depend on `zhin.js` inherit
  Stable Features via `platformFeatures` — they do **not** need separate `@zhin.js/command` /
  `@zhin.js/middleware` / `@zhin.js/handler` / `@zhin.js/adapter` / `@zhin.js/component`
  unless a child peer requires a directly resolvable shared provider.
  This inheritance is root-only: child plugins must declare each Feature they use in
  `zhin.features`. Shared providers such as Command belong in optional `peerDependencies`,
  supplied by the host as a direct dependency so child resolution reaches the same physical
  package. Do not install a separate provider copy inside a mounted child; npm optional peers
  do not make the runtime Feature optional. See the first-plugin tutorial for both mount modes.

## Convention directories

```text
adapters/<name>/index.ts              defineAdapter()      // import from zhin.js/adapter
commands/**/index.ts                  command()      // directory path is the route
components/<name>/index.ts            component()    // import from zhin.js/component
middlewares/<name>/index.ts           middleware()   // import from zhin.js/middleware
handlers/<name>/index.ts              handler()      // explicit event supports dotted runtime names
tools/<name>/index.ts                 defineAgentTool()
hooks/<name>/index.ts                 defineHook()         // import from @zhin.js/agent/hooks; reserved, not loaded yet
skills/<name>/SKILL.md                Markdown Skill SSOT
skills/<name>/tools/<name>/index.ts   Skill-private defineAgentTool()
agents/<name>/agent.json              Agent metadata SSOT
agents/<name>/tools/<name>/index.ts   Agent-private defineAgentTool()
agents/<name>/skills/<name>/SKILL.md  Agent-private Skill SSOT
agents/<name>/skills/<name>/tools/<name>/index.ts
                                      Agent-Skill-private defineAgentTool()
mcps/<name>/index.ts                  defineMcp()
schedules/<name>/index.ts             schedule()
pages/<name>/index.tsx                definePage()
pages/{nav,footer}/index.tsx          layout overrides
```

Each TypeScript capability default-exports exactly one definition. Single-file applications call
`command('hello', fn, opts)` (and `handler`, `middleware`, `component`, `schedule`) at the top of
`plugin.ts`, as shown in `examples/single-file-bot`; when splitting into files, the convention file
default-exports the same call without the name (`export default command(fn, opts)`). Use
`setup({ addCommand })` only for names computed at runtime. Do not call the removed
`usePlugin()` or `getPlugin()` APIs. Migrate old code with
`.github/skills/migrate-zhin-plugin-runtime`.

Tool placement is an authority and disclosure boundary. Root Tools are plugin-wide; Agent Tools
require that Agent; Skill Tools unlock only after `load_skill`; Agent-Skill Tools require both.
Do not place a domain-specific Tool at package root merely to make discovery convenient.

## Imports and native TypeScript

- Local imports use `.js` specifiers.
- Import Stable Feature `define*` from `zhin.js/*` facade subpaths when the app depends on `zhin.js`.
  Import IM execution contracts from `zhin.js/core/runtime` (or `@zhin.js/core/runtime`).
- Node-authored files must use erasable TypeScript syntax. Do not use enums, namespaces,
  constructor parameter properties in native `.ts` server files. Server command, middleware and
  component entries may use `.tsx`; set `jsx: react-jsx` and `jsxImportSource: zhin.js`.
  `zhin.js/jsx` supplies message JSX and typed native tags (`text`, `image`, `mention`, `share`,
  `card`, `button`, etc.), usable without imports. Registered components can be used as named tags.
  Only `<html>` / `<Html>` serializes its children as HTML; optional visuals from
  `@zhin.js/components` belong inside that boundary. Native `button.onClick` receives the clicking
  Message; replyable return content is sent automatically (`null`, booleans and `void` send nothing); callbacks stay in the original conversation and
  active snapshot. Inbound handles return JSX or forward next(); outbound handles call
  `input.replace(JSX)` and then `await next()` to continue delivery, returning void. Omitting
  `next()` stops the send even after replacing its content.
- Server TSX only transpiles JSX. Do not import `.css`, CSS Modules or CSS `?raw`;
  Sass/SCSS, Less, Stylus, PostCSS processing are outside its scope.
  Use inline `style`, shared themes and `custom.style`.
- Browser `pages/*/index.tsx` entries are compiled by the Client Build adapter and are not imported by Node.

## Command routes

The file path is the route SSOT:

```text
commands/gh/issue/list/index.ts    gh issue list
commands/gh/pr/[[title]]/index.ts  gh pr [title]
```

Dynamic parameter directories use Next.js-style brackets: `[name]` required, `[[name]]` optional,
`[...name]` catch-all, `[[...name]]` optional catch-all. Type and default value are declared
in `command({ params })` — `params.<name>.type` is required, `default` is optional (a default
requires the double-bracket file form). Catch-all parameters are `string[]` at runtime.

Read parsed values from `context.params`, extra words from `context.args`, and the inbound Message
from `context.input`. Do not duplicate route metadata inside the definition — but parameter type
and default must live in `command({ params })`, not in the file name.

## Config, Resources and lifecycle

- `schema.json` declares only the package's own config fields. Root values are under `plugin`.
  The application config (`configVersion: 2`) mounts a child in the `plugins` map
  (`<alias>: "<package>"`) and puts that child's values in a top-level `<alias>:` block.
- Capability callbacks use owner-scoped `context.config` and `context.use(token)`.
- Shared database, router, credentials and connections are Plugin Resources, never module globals.
- Register setup cleanup with `context.lifecycle`. Adapter authors use
  `defineAdapter({ capabilities, createAdapter })`; the Adapter owns account state and lifecycle.
  Endpoint inherits the actual SDK or protocol Client and implements the structural `endpointSpec`
  contract. See `docs/authoring/adapters.md`; do not restore removed Endpoint base classes.
- Do not mutate RuntimeSnapshot projections or maintain a second registry.

## AI capabilities

```typescript
import { defineAgentTool } from '@zhin.js/tool';

export default defineAgentTool({
  description: 'Synchronize records',
  inputSchema: {},
  async execute(input, context) {
    return context.config;
  },
});
```

Tool, Skill, Agent and MCP Features are optional mounts. IM-only packages must not pull model SDKs,
Zod or `@zhin.js/agent` into their production dependency closure unless their public contract needs
them.

## Validation

Run the smallest relevant package build/test, then `zhin runtime migrate status` for migrated
packages. Runtime code is complete only after a real Root start or domain-level execution test;
TypeScript compilation alone is insufficient.

静态工具类可按需使用 `@zhin.js/components/tailwind` 的 `createTailwindStyle()`，输出接入 `style` / `custom.style` / 主题样式；不会启用 `className` 扫描、CSS import 或预处理器。图片引擎统一使用 `@zhin.js/components/html`（`@pixel.js/shotium`），不要导入已移除的 Satori 图片包；Satori 聊天协议适配器不受影响。
