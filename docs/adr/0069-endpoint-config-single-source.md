---
sidebar: false
---

# ADR 0069：适配器账号与环境变量的单一真相源——账号入库即清源，环境变量归 `.env`

状态：提议（2026-12-17）

关联：[ADR 0054](./0054-management-gateway.md)（管理网关与配置事务）、[ADR 0057](./0057-config-storage.md)（配置与状态存放，§2 功能覆盖「迁移入库后备份并原子清除 yml 块」的先例）、[ADR 0060](./0060-chat-identity-single-source.md)（聊天身份唯一事实来源）、[ADR 0062](./0062-one-path-per-task.md)（每件事只留一条路）。

## 1. 背景与问题

按 [ADR 0057](./0057-config-storage.md) 与 [ADR 0062](./0062-one-path-per-task.md)，适配器账号的运行时真相源已经是数据库（加密持久化账号目录），环境变量的真相源是 `.env`。但在当前实现中，**账号配置与密钥仍残留双真相源**，导致线上出现一连串误报与死循环：

1. **导入后不清理 `zhin.config.yml`**：首次启动或手动 `endpoint-import` 把 `<adapter>.endpoints` 导入数据库后，原条目仍留在 `zhin.config.yml` 中。用户后续在 Console 修改账号（增删、改 token、启停），文件与数据库立刻分叉，持续触发 `endpoint.config-drift` 告警。
2. **`endpoint-writeback` 制造幽灵环境变量**：用户为了消掉 drift 告警而点击「写回配置文件」时，出于安全不写明文，`endpoint-writeback` 会在 `zhin.config.yml` 中自动生成 `${KOOK_ZHIN_TOKEN}`、`${DISCORD_ZHIN_TOKEN}` 等占位引用；但 `.env` 中并不存在这些变量，且真实 token 已经在数据库里。结果立刻触发两处误报：
   - **Console 适配器页**：`compareEndpointConfiguration` 无法把未设值的 `${VAR}` 与库中实际值比对，产出 `unverified: [{ id, paths: ['token'] }]`，前端将其渲染为无法消除、且没有任何操作按钮的黄色警告横幅（「账号与配置文件不一致 / 无法核对」）。
   - **`attention` / `zhin doctor`**：校验 `zhin.config.yml` 原文时仍把这些占位 `${VAR}` 报成 `plugin.config`（「插件配置需要修正：未设置的环境变量」），即便账号已经正常在线。
3. **清空 `endpoints` 反而触发空块误判**：如果用户手动把 `zhin.config.yml` 中的 `endpoints` 清成 `kook: {}`，`configuredEndpointSeeds()` 会把空对象当成默认单账号（`endpointId: 'kook'`），继续报 `config_only: ['kook']` 与 `savedOnly: ['zhin']` 的漂移告警——用户陷入无解的死循环。

## 2. 决策

确立**账号配置与环境变量的单一真相源边界**，并采用「**导入入库即清源**」机制，从根上消除双真相源：

### 2.1 真相源划分

| 数据类别 | 唯一真相源 | `zhin.config.yml` 的角色 |
|---|---|---|
| 适配器账号与账号凭据（`endpoints`） | **数据库**（直接填写的密钥加密落库；显式引用 `${VAR}` 存入 `secretRefs`） | 仅作**一次性种子入口**；导入数据库成功后自动清除已导入的 `endpoints`（或单账号字段） |
| 环境变量 | **`.env` 文件**（由人、CLI、`env.*` 接口维护） | 仅在插件级配置或未导入种子里以 `${VAR}` 引用；绝不凭空写回不存在的占位 `${VAR}` |
| 插件 / 适配器级非账号配置（如 `commandPrefix`、`streaming`、默认 `intents`） | **`zhin.config.yml`** | 长期保留，不受账号导入清理影响 |

### 2.2 导入即清源（Import-and-Clear）

沿用 [ADR 0057 §2](./0057-config-storage.md)（`feature_overrides` 迁移入库后备份并原子清除 yml 块）的成熟做法：

1. **触发时机**：
   - **首次启动自动种子导入**：适配器尚无数据库快照、且 `zhin.config.yml` 中存在有效账号配置时；
   - **手动导入（`endpoint-import`）**：用户后续主动在 `zhin.config.yml` 中写入新账号并在 Console / CLI 导入时。
2. **原子顺序（数据库优先，绝不丢配置）**：
   - 第一步：在数据库事务中持久化账号记录（保留显式 `${VAR}` 为 `secretRefs`，直接值加密存储）。数据库未提交成功，绝不改动 `zhin.config.yml`。
   - 第二步：将当前 `zhin.config.yml` 备份到 `.zhin/backups/endpoint-import-<timestamp>/`（同一次启动多适配器共享一份备份）。
   - 第三步：通过配置文档的 `prepare` / `commit`（校验修订号 + 原子替换）从 `zhin.config.yml` 移除已导入的 `endpoints` 条目（全部导入后删除 `endpoints` 键；单账号形式则仅删除账号凭据与 `id` 字段），完整保留该适配器块下的非账号配置项。
3. **只读 / 不可写环境降级**：
   - 若 `zhin.config.yml` 所在文件系统只读（如只读容器挂载、CI 夹具或无写权限），清理步骤捕获错误并记录一条结构化提示日志，**不阻断实例启动或导入结果**；数据库仍作为该适配器的权威来源。

### 2.3 修正空块默认单账号误判

调整 `configuredEndpointSeeds()`（`packages/im/adapter/src/endpoint-config-drift.ts`）：

- 当 `zhin.config.yml` 中某适配器块缺失、为空对象（如 `kook: {}`）、或 `endpoints: []`，且不包含任何账号级字段（`id` 或凭据字段）时，在 `authority === 'snapshot'`（数据库已有账号）下**不合成默认单账号种子**，避免产生虚假的 `config_only: [<adapter>]` 漂移。
- 无需配置即可运行的适配器（如 `sandbox`）在尚无数据库快照（`authority === 'config'`）时的冷启动默认单账号行为保持不变。
- 冷启动（`authority === 'config'`）时，块里没有任何账号级字段、且适配器自己的配置校验不接受空配置（如刚从 Console 装好的 `napcat: {}`），同样**不创建默认账号**：适配器以零账号运行，账号在 Console 里新增。

### 2.4 退役「写回配置文件」与幽灵 `${VAR}` 占位符

- 不再提供把数据库账号反写回 `zhin.config.yml` 的 `endpoint-writeback` 写回路径（及 Console「写回配置文件」按钮），彻底停止生成不存在于 `.env` 的 `${ADAPTER_ID_TOKEN}` 占位符。
- 若用户需要备份或迁移账号，走数据库备份与 `.zhin/keys/` 导出（[ADR 0057](./0057-config-storage.md)），而非往声明式 yml 回写脱敏占位。

### 2.5 校验与告警口径统一

- **`zhin doctor` / `attention`（`plugin.config`）**：
  - 对 `zhin.config.yml` 的 `${VAR}` 校验只覆盖实际生效的插件级配置与尚未导入的种子；
  - 对数据库账号的 `${VAR}` 校验仅检查其 `secretRefs` 中真实引用的环境变量是否存在于 `.env` / 进程环境，不再因已入库账号在 yml 中的残留占位报错。
- **Console 适配器页**：
  - 当 `zhin.config.yml` 中没有待导入账号时，不展示任何 drift 警告横幅；
  - 当 `zhin.config.yml` 中新出现待导入账号时，仅展示简洁的「检测到 `zhin.config.yml` 中有未导入账号」提示与「导入到账号管理（导入后自动从 yml 清理）」按钮。

## 3. 备选方案

- **备选 A：以 `zhin.config.yml` + `.env` 为唯一真相源，数据库只存运行态**。
  - 缺点：Console 添加/编辑账号、扫码登录、OAuth 刷新令牌都需要反复改写 `zhin.config.yml` 与 `.env`，与手工编辑和 Git 版本控制冲突；且与 [ADR 0057](./0057-config-storage.md) / [ADR 0062](./0062-one-path-per-task.md) 已确立的「账号入库」方向相悖。
- **备选 B：继续保留双源，只靠修补 drift 比对规则压制误报**。
  - 缺点：双真相源本身会让用户困惑「到底改 yml 还是改 Console」，且写回占位符与 `.env` 校验的矛盾会不断在边缘场景复发。

## 4. 分阶段实施计划

| 阶段 | 内容 | 涉及模块 | 状态 |
|---|---|---|---|
| **P1（止血）** | 压制 `unverified`-only 不可消除黄条；`attention-sources` 忽略已入库账号 `drift.unverified` 的假 `missingEnv` | `zhinjs/console#315`、`zhinjs/zhin#1596` | PR 已开，待合入 |
| **P2（导入即清源 + 空块修正）** | 首次种子导入与 `endpoint-import` 落库后自动备份并原子清理 `zhin.config.yml` 中的已导入 `endpoints`（含只读降级）；修正空块误合成单账号种子；补齐单测与 E2E | `packages/im/adapter`、`packages/im/zhin/src/instance/runtime-endpoints/`、`basic/cli` | 待实施 |
| **P3（退役写回与 Console 收口）** | 弃用/移除 `endpoint-writeback` RPC 与权限登记（按 minor 策略评估）；Console 适配器页移除「写回配置文件」与双源核对黄条，统一为「账号存数据库，环境变量存 `.env`」 | `@zhin.js/adapter`、`@zhin.js/console-protocol`、`zhinjs/console`、`docs/` | 待实施 |

## 5. 影响与风险

- **向后兼容**：老项目升级后，首次启动仍会照常读取数据库里已保存的账号；对于 `zhin.config.yml` 里历史残留的 `endpoints`，在确认已全部存在于数据库后可由一次性清理逻辑（或 `zhin doctor --fix`）备份并清除，避免升级时产生额外告警。
- **只读部署（Docker / K8s ConfigMap）**：通过「数据库优先 + 只读降级仅打日志」保证只读挂载的 `zhin.config.yml` 不会导致启动失败。
- **审计与可恢复性**：任何自动清理 `zhin.config.yml` 之前必先落盘备份到 `.zhin/backups/endpoint-import-<timestamp>/`，与 ADR 0057 §2 保持一致。
