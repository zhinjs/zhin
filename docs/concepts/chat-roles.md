---
title: 聊天角色
description: zhin 如何决定聊天中「谁能做什么」：zhin 角色 owner / admin / trusted × 四个层级，发言者平台身份与机器人自身平台身份是独立维度（ADR 0056）
---

# 聊天角色

聊天中的权限由三条**相互独立**的维度组成（[ADR 0056](../adr/0056-chat-roles.md)）：

| 维度 | 来源 | 管什么 | permit 写法 |
| --- | --- | --- | --- |
| 发言者的 zhin 角色 | `chat_roles` 表中的授予（Console / 聊天 `角色 授予`） | zhin 的功能：功能开关与配置、角色管理、聊天改配置、Agent 信任档位 | `owner` / `admin` / `trusted`、`role(…)` |
| 发言者的平台身份 | 适配器上报的 `sender.platform` | 平台的功能：谁可以让机器人禁言、踢人、改身份组…… | `platform:owner\|admin`、`platform-role:<id>`、`platform-permission:<name>` |
| 机器人自身的平台身份 | 适配器的自身身份查询（按会话缓存） | 平台操作能否执行：机器人是不是本群管理员、有没有某项权限 | `bot:owner\|admin`、`bot-role:<id>`、`bot-permission:<name>` |

三条维度互不换算：平台群主**不会**因为是群主就成为 zhin `admin`，zhin `owner` 也不会因此获得平台权限。命令的 `permit`、Agent 工具 / 技能 / Agent 包的 `permissions`、中间件与按钮的 `permit` 都由同一个评估器判断。

## 平台身份

适配器把发言者在群里的地位归一后放在入站消息的 `sender.platform` 上：

```ts
interface PlatformStanding {
  standing: 'owner' | 'admin' | 'member' | 'guest';   // 群主 / 管理员 / 成员 / 访客
  roles?: { id: string; name?: string }[];            // 平台原生角色（如 Discord 身份组）
  permissions?: string[];                              // 平台原生权限
}
```

私聊没有平台身份。

### 机器人自身的平台身份

同样的形状也描述**机器人账号自己**在当前会话的身份。适配器实现 `management.inspectSelfStanding`、在能力画像声明 `scene.selfStanding` 后，框架在需要时（`bot:*` permit、Agent 回合开始）查询并按会话缓存：已知结果 60 秒、未知 10 秒；机器人的角色变化事件会让缓存失效。未声明、私聊、查询失败都视为「未知」，任何 `bot:*` 条件都不满足。

| 适配器 | 支持 | 来源 |
| --- | --- | --- |
| ICQQ、OneBot 11、NapCat、Milky | 群：`standing` | `get_group_member_info`（机器人自己） |
| QQ 官方 | 群：`standing`；频道：`standing`、`roles` | 群 `getBotState.member_role`；频道成员身份组（4 = 频道主、2 = 超级管理员） |
| Discord | 频道：`standing`、`roles`、`permissions` | `guild.members.me` 的身份组与频道权限 |
| Telegram | 群：`standing`、`permissions` | `getChatMember(bot)` |
| KOOK | 频道：`standing`、`roles`、`permissions` | `/v3/user/view`（机器人自己）的服务器角色与权限位 |
| 飞书 | 群：`standing` | `chat.get` 的群主与 `bot_manager_id_list` |
| 钉钉等其他适配器 | 不支持 | 平台没有机器人群内身份的查询接口 |

## 三个 zhin 角色

| 角色 | 含义 | 典型用途 |
| --- | --- | --- |
| `owner` | 机器人的主人（原 `master`） | Agent 危险工具、主人审批、聊天中改配置、重启、账号管理 |
| `admin` | zhin 管理员 | 群内功能自助、角色管理、群规审批、订阅类命令 |
| `trusted` | 受信任用户 | Agent 中等风险工具 |

能力包含：`owner` ⊃ `admin` ⊃ `trusted`——要求 `trusted` 的地方，`admin` 与 `owner` 也满足。

## 四个层级

| 层级 | 作用范围键 | 例子 |
| --- | --- | --- |
| 全局 | `''` | 所有适配器 |
| 适配器 | `<别名>` | `qq` |
| 账号 | `<别名>/<账号 id>` | `qq/bot-1` |
| 会话 | `<别名>/<账号 id>/<kind>:<id>` | `qq/bot-1/group:123` |

- 角色授予给身份 `(适配器别名, 用户 id)`，在其作用范围及以下全部有效；同一人可以在不同范围担任不同角色。
- 处理每条消息时，Runtime 沿「会话 → 账号 → 适配器 → 全局」计算发送者的最高角色，写入 `sender.chatRole`，并在 `sender.chatRoleLevels` 记录每个角色最高来自哪一层。适配器或插件自带的 `chatRole` / `chatRoleLevels` 一律丢弃。
- 线程 / 子话题（`conversation.threadId`）沿用父会话的会话键：频道上授予的角色在其线程中同样有效；guild 等平台容器（`conversation.parent`）不增加层级。会话无法生成会话键时按账号层链解析。

### 角色的作用范围 {#scope}

会话层 `owner` 只是这个会话的主人，不是宿主的主人：

| 能力 | 要求 |
| --- | --- |
| Agent 危险工具 / exec / 文件写与敏感读、主人审批的接收人、重启实例（聊天 `/restart` 另需二次确认，见 [Agent](../ai/agent.md)）、写全局 / 平台记忆、定时任务的高信任运行、聊天改项目配置、跨适配器的账号恢复 | **全局层** `owner` |
| 增删适配器账号（`<适配器> endpoint add\|remove`） | **适配器层或以上** `owner` |
| 功能自助、角色管理、订阅等其余 zhin 功能 | 按目标作用范围判断 |

更低层的 owner 在 Agent 信任档位上按 `admin` 计。
- 存储：项目数据库的 `chat_roles` 表，启动时加载、写入即时生效。zhin 角色只来自这里的授予（含从旧配置迁移来的授予）。

管理入口：

- Console：全局 / 适配器 / 账号 / 会话对象页的「角色」页签（`chat-roles.list|grant|revoke`，需要 `iam.manage`；绑定到适配器 / 账号的权限对其下的作用范围也有效）。授予 / 撤销 `owner`（或改动已有的 owner 授予）需要**全局** `iam.manage`；列表中调用者不管理的上级条目只显示角色与层级（`redacted: true`）。
- 聊天：`角色 列表|授予|撤销 <用户> <角色> [层级]` / `role list|grant|revoke …`（需开启 `features.selfService.enabled`）。规则：被触及的角色（要授予的、以及对方在该范围已有而将被替换或撤销的）都不能高于你在该范围的角色；触及 `owner` 只能由更高层的 `owner` 进行；对方已有与你同级的角色时，只有更高的角色或在更高层持有同一角色的人才能改动。`角色 列表` 需要本会话的 `admin`，上级授予的条目不显示身份。
- 授予只保存在关系型项目数据库（sqlite / mysql / pg）中；数据库不支持时授予 / 撤销被拒绝（Console 503 `chat-roles-unpersisted`，聊天回复「未保存」）。

::: tip 群主想管理功能怎么办
功能开关、订阅等是 zhin 的功能，平台群主 / 管理员需要被授予 zhin 角色才能使用：由 owner 在聊天中发送 `角色 授予 @群主 admin`，或在 Console 会话页的「角色」页签授予。
:::

## 拉黑某人 {#block}

被拉黑的人发的消息，机器人一概不处理：不触发命令、插件和 AI，也不回复；对方的戳一戳和表情回应也会忽略。消息仍会记录，Console 里看得到，但拉黑之后的消息不会再作为群聊背景给 AI 看。群管插件的违禁词、刷屏等规则也不再检查其消息；入群申请等其他事件照常处理。

- 聊天：`拉黑 <@某人|用户 id> [会话|账号|适配器|全局]` / `block …`，`取消拉黑 <@某人|用户 id>` / `unblock …`，单独发 `拉黑` 列出已拉黑的人。不需要开启群内自助。请从成员列表里选人来 @；有的平台只把手打的 `@名字` 当文字发来，机器人认不出是谁，会提示改用用户 id。
- 指令本名是 `chat-block` / `chat-unblock`。项目或插件自己已有同名的 `拉黑`、`block` 等指令时，以它们为准，本功能仍可用本名调用。
- Console：「聊天成员」页的「黑名单」（`chat-blocks.list|add|remove`，需要覆盖该范围的 `iam.manage`；拉黑管理员时还要覆盖其 admin 角色所在的范围）。

规则：

- 在聊天里拉黑需要该范围的 `admin` 或 `owner` 角色；不写范围时，用你能管理的最大范围。主人默认全局拉黑，群里的 zhin 管理员默认只在本群拉黑。
- 不能拉黑自己和主人；拉黑管理员需要主人。拉黑之后又被授予 `owner` 的人会恢复响应；授予 `admin` 不会，需要另外取消拉黑。
- 全局拉黑对同一个人在各平台的身份都生效；其他范围只对该适配器上的身份生效。
- 同一个群里有多个机器人时，每条消息只由其中一个处理。只在某个账号或会话范围拉黑，轮到该账号处理的消息就没有人回应；想让所有机器人表现一致，请按适配器或全局拉黑。
- 对方之前创建的定时任务不受影响，需要时请单独停用。
- 黑名单保存在关系型项目数据库（sqlite / mysql / pg）中；数据库不支持时会提示「未保存」。

只想限制谁能用 AI、保留命令和插件时，用 [`ai.access`](../ai/index.md)。

## 「谁是管理员」的唯一来源（ADR 0060） {#single-source}

聊天角色（`chat_roles`）是唯一事实来源。历史上「谁是管理员」散在五处，现状与方向：

| 名单 | 现状 | 方向 |
| --- | --- | --- |
| 聊天角色 `chat_roles` | 唯一事实来源；授予属于「人」，一个人可有多个平台身份（ADR 0060 P2） | — |
| `ai.personalPrincipals` | 首次启动导入为「人 ↔ Console 账号」链接（不授予角色，P3；需要关系型项目数据库 sqlite / mysql / pg）；之后个人推理主体只读链接。之后新增或修改的条目，以及会链接到持有角色的人的条目，进入「需要你处理」等待全局 `iam.manage` 确认。键必须是 `user:<Console 用户 id>`（`zhin console user list` 显示 id；网关自己的日志——前台运行时的终端或 `.zhin/logs/gateway.log`——会给出建议的键）；首次导入时因键无效而跳过的条目不算已迁移：在首次导入后 30 天内改正键，下次启动照首次导入处理（每个身份一次；被确认、忽略或导入过的身份不再适用；持有角色的人仍需确认）。剩余风险：窗口内持有 `ops.config.write` 的人能把首次配置里没有授予的身份链接到任意 Console 用户 | P4 从 schema 移除（出现时告警并忽略） |
| 适配器 `master` / `trusted`、`ai.trigger.masters` / `trusted` | 只作**种子**：首次启动导入；之后再出现不自动授予，进入 Console「需要你处理」等待确认导入（见[升级指南](../migrations/chat-roles.md)） | 长期作为种子格式支持 |
| 插件自建名单（`masters` 等） | 不推荐 | 改用 `isOwner` / `hasChatRole` / `chatRolesToken`（见下节） |
| Console 账号 | 另一个主体体系：Console 权限不等于聊天角色；可与聊天中的「人」一对一链接（不传递权限）。Console「聊天成员」页、Sandbox「以我的聊天身份发言」与个人推理主体都读这条链接（P3） | — |

### 人、平台身份与 Console 链接 {#people}

- **人**（`chat_principals`，id 形如 `cp_…`）持有角色授予；一个**平台身份**（适配器实例别名 + 用户 id，`chat_identities`）至多属于一个人。从未被授予角色、也未绑定的发言者是「隐式单身份人」（id `implicit:<别名>:<用户 id>`），不建行。
- **全局**授予对这个人的全部平台身份生效；**低于全局**的授予（适配器 / 账号 / 会话层）只对这个人在**该作用范围所属适配器**上的身份生效——在 `qq` 适配器层授予某人 `admin`，他的 Telegram 身份不会因此在 Telegram 上成为 admin。
- 归并 / 拆分：Console RPC `chat-principals.merge` / `split`（需要涉及的每个适配器上的 `iam.manage`；涉及持有全局角色的人时需要**全局** `iam.manage`）。归并时同一作用范围保留较高的角色，从不降级。
- **把聊天身份绑定到我**：Console 用户（权限 `self.chat-identity`，所有内置角色默认带）获取一次性绑定码（8 位、10 分钟、单次），在聊天中**私聊**机器人发送 `绑定 <码>`（`bind <code>`，**不需要命令前缀**，带前缀也有效；免前缀只在存在开放的绑定码时生效——没有开放码时 `bind username`、`绑定 82345678` 这类消息照常交给命令和 AI，也不计失败）。群聊中发送的正确码立即作废；模拟适配器上不接受；同一身份已属于别人（已链接其他 Console 用户或已有其他身份）时拒绝；绑定会把角色带到另一个身份上时，需要持有全局 `iam.manage` 的 Console 用户生成的码。一个 Console 用户只链接一个人，反之亦然；链接**不传递任何权限**。
- Console 用户被删除或禁用时，网关通知实例删除其链接（角色不受影响）。授予记录的 `grantedBy` 是已链接的 Console 用户时，Console 显示链接的人名（`grantedByName`）。
- 入站消息上 Runtime 写入只读的 `sender.chatPrincipal`（人 id）；适配器或插件自带的同名字段被丢弃。最近发言时间与显示名缓存（供 Console 选择器用，不参与鉴权）保留 90 天。
- **Sandbox 的发言者**：Console Sandbox 默认「以我的聊天身份发言」——服务端按连接上的 Console 用户找到其链接的人在 Sandbox 上的身份，角色按这个人的授予解析（全局 owner 在 Sandbox 里就是 owner）。还没有 Sandbox 身份时，第一条消息由服务端直接为你建立 `console-<Console 用户 id>`（同 `chat-identities.simulated.ensure`：需要 Console 权限 `self.chat-identity`；没有链接的人时新建并链接；只作用于 `@zhin.js/adapter-sandbox` 的模拟适配器，且只认实例自己的 HTTP Host 在这条连接上认证的 Console 用户——第三方插件声明 `runtime.sandbox` 不能代你建立身份），并以它发言；没有 `self.chat-identity` 时消息按模拟身份发送，页面关闭开关并说明缺这项权限；建立失败或 10 秒内没有完成时这条消息按模拟身份发送，页面关闭开关并显示原因。关闭开关后客户端自填的发送者 ID 一律是**模拟身份，无角色**：服务端把它写成保留 id `~sim:<id>`（以 `~` 开头的 id 不是聊天身份，不能持有、被授予或解析任何角色），信任档位最低；填 owner 的 id 也不会成为 owner。所以模拟适配器上**只有** Console Sandbox 身份（其人链接了 Console 用户）能持有角色：给 `sandbox-user`、`dev-user` 这类自填 id 授予角色会被拒绝（`chat-roles.grant` 返回 400 `simulated-identity`，聊天中的 `角色 授予` 同样拒绝），这类授予也不算「已有全局 owner」；它们不出现在「最近发言人」里（`chat-identities.recent` 返回 `simulatedSendersOmitted`），成员列表中标为 `simulatedSender`。没有 Console 用户（未登录的引导令牌、`--standalone`）时全部按模拟身份处理。
- 聊天中 `角色 授予` 的目标除 `@提及` 与用户 id 外，还可以写 `#<人 id 前缀>`（如 `#cp_ab12cd`，前缀唯一时）引用一个人，便于给多平台的同一人授予全局角色。
- 导出 / 导入：`zhin chat-roles export [文件]` / `zhin chat-roles import <文件>`（经运行中实例，需要全局 `iam.manage`；导入只新增或提升，不降级、不删除、不改挂已属于他人的身份）。
- **Sandbox 会话是共享的**：一个 Sandbox 账号的会话对所有能打开 Sandbox 的 Console 用户共享——同一会话的消息回显给每个打开它的页面，会话记录也对他们回放。所以在 Sandbox 里发的 `绑定 <码>`、`/绑定 <码>`（Sandbox 本来就不接受绑定码）只按形态显示为 `绑定 ***`（形如绑定码的其它参数也一样；绑定码总含数字，没有数字的词照写，见 [Sandbox 适配器](../adapters/sandbox.md)）：广播、发送者自己的气泡、会话记录与回放、日志里都没有码的原文，与码是否仍有效无关；真实平台上的会话记录、Agent 会话消息与 trace 也同样按形态隐藏。其它内容仍对所有 Console 用户可见，不要在 Sandbox 里输入不该被其他人看到的东西。后续计划：沙盒会话按 Console 用户隔离（[ADR 0060](../adr/0060-chat-identity-single-source.md)「共享 Sandbox 里的绑定码」）。

第一位全局 owner：在 Console「聊天角色」中授予；没有 Console 时，用 `zhin status` 显示的一次性认领码（日志只记哈希前缀），在真实平台的私聊中直接向机器人发送 `认领 <码>`（不需要命令前缀；这类消息不会交给 AI，也不进会话历史，详见[升级指南](../migrations/chat-roles.md#first-owner)）。只装了模拟适配器（Sandbox）时认领与绑定都不被接受：在 Sandbox 打开「以我的聊天身份发言」并发一条消息（建立 `console-<用户 id>` 身份），再到「聊天角色」把全局 owner 授予这个身份；`zhin status`、启动日志与「需要你处理」会给出这条路径。

## 在代码里使用

```ts
import { command } from 'zhin.js/command';

export default command({
  // 发言者是群管理员，且机器人自己也是管理员
  permit: ['group()', 'platform:admin', 'bot:admin'],
  execute: () => '…',
});
```

| 写法 | 含义 |
| --- | --- |
| `owner` / `admin` / `trusted`、`role(admin,trusted)` | 发言者在本会话层级链上的 zhin 角色 |
| `owner@global` / `owner@adapter` / `admin@endpoint` / `trusted@conversation`、`role(owner@global,admin)` | 该角色须来自该层级或更高层级（提供宿主全局能力的工具 / 命令用 `owner@global`） |
| `platform:owner` / `platform:admin` | 发言者的归一平台地位（`platform:admin` 也接受群主） |
| `platform-role:<id>` / `platform-permission:<name>` | 发言者的平台原生角色 / 权限 |
| `bot:owner` / `bot:admin` | 机器人自身的归一平台地位 |
| `bot-role:<id>` / `bot-permission:<name>` | 机器人自身的平台原生角色 / 权限（如 `bot-permission:ban_members`） |

列表各项 AND，单项括号内逗号 OR。不满足时：

- 命令走现有拒绝回复；`platform:*` / `bot:*` 条件会说明缺哪一项（如「无法执行此指令。机器人不是本群管理员（或无法确认其身份）。」）；zhin 角色条件说明去哪里获得角色（联系主人 / Console「聊天角色」页，不说缺哪个角色、谁持有），发言者是群主 / 群管理员时另说明平台身份不等于 zhin 角色（ADR 0060 §5.3）；会话条件保持通用提示。以上回复在私聊里发出；群聊和频道里，如果没满足的是对发言者的要求（zhin 角色、平台身份、指定用户），机器人不回复，避免刷屏，只在日志记 `permission_denied`。命令菜单只列出当前发言者可用的命令。
- Agent 工具 / 技能在回合开始前就不披露，执行时再校验一次（重新读取发言者当前角色与机器人身份）。
- 中间件跳过这条消息、继续后续链路（机器人身份只读缓存，缺失或过期视为未知）。因此 permit 不适合必须对每条消息生效的执法型中间件（审核、限流等）。
- 按钮回调不执行，点击者收到原因。

运行时读取：`message.sender.chatRole`、`message.sender.chatRoleLevels`、`message.sender.platform`。

插件读取聊天角色（ADR 0060 §6，从 `zhin.js` 导入；**不要自建 `masters` / 管理员名单**）：

```ts
import { chatRolesToken, hasChatRole, isOwner } from 'zhin.js';

isOwner(message.sender);                          // 宿主主人（全局 owner）
isOwner(message.sender, { level: 'endpoint' });   // 本账号或更高层的 owner
hasChatRole(message.sender, 'admin');             // 本会话链上的 admin（或 owner）

// 不在消息上下文中（定时任务、Webhook、通知）：只读
const roles = context.resources.use(chatRolesToken);   // definePlugin setup（命令等能力上下文用 context.use）
const owners = roles.holders('owner', { adapter: 'qq' });   // 全局 owner 及其身份，用于「通知主人」
roles.roleOf({ adapter: 'qq', userId: '10001' });          // 某身份在全局层的角色
roles.subscribe(change => { /* 授予 / 撤销 */ });
```

命令 / 工具仍首选声明式 `permit`（如 `owner@global`）；`isOwner` / `hasChatRole` 用于代码分支。写入只经 Console 与聊天命令（带门槛与审计）。

另有 `@zhin.js/core` 提供 `chatRoleIncludes(held, required)`、`chatRoleHeldAt(sender, role, level)`、`hostChatRole(sender)`、`expandChatRole(role)`、`chatRolesFromMessage(message)`；机器人身份由 `AdapterIndex.selfStanding(endpointId, conversation)` 读取。从旧写法升级见[升级到聊天角色](../migrations/chat-roles.md)。
