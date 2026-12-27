/**
 * Command authoring API consumed from `zhin.js/command`.
 * @module zhin.js/command
 */
import {
  resolveLocale,
  type Locale,
  type PluginId,
  type RuntimeSnapshot,
  createCapabilityContext,
  type CapabilityOperation,
  readOperationClient,
  readOperationSession,
  type OperationSession,
  readOperationInputSignal,
  type AdapterClient,
  type RegisteredAdapterName,
  type CapabilityContext,
} from '@zhin.js/kernel';
import { assertPermitField, assertPermitSyntax } from '@zhin.js/permission';
import { validateArgumentSchemas } from './arguments.js';
import type { UserInteraction } from '@zhin.js/im';
import { normalizeExecutionPolicy, type CommandExecutionPolicy } from './execution-policy.js';
export type { CommandExecutionPolicy, CommandExecutionLimit } from './execution-policy.js';

const commandBrand = 'zhin.command/1' as const;

export type CommandParameterType =
  | 'string'
  | 'number'
  | 'integer'
  | 'float'
  | 'boolean'
  | 'word'
  | 'text'
  | 'mention'
  | 'image'
  | 'face'
  | 'reply'
  | 'forward'
  | 'dice'
  | 'rps';
export type CommandParameterValue =
  | string
  | number
  | boolean
  | ReadonlyArray<string | number | boolean | Readonly<Record<string, unknown>>>
  | Readonly<Record<string, unknown>>
  | null;

/**
 * 可从运行时会话上下文动态解析的参数值。
 *
 * 静态值直接使用；函数值在命令派发时接收 {@link CommandSession}，
 * 返回最终的 {@link CommandParameterValue}。适用于 shortcut 预填
 * 和 params.default。
 *
 * ```ts
 * defineCommand({
 *   params: {
 *     user_id: { type: 'string', default: (s) => s.sender?.id ?? '' },
 *   },
 *   shortcut: {
 *     '查看我的信息': { user_id: (s) => s.sender?.id ?? '' },
 *   },
 *   execute: ({ params }) => `profile:${params.user_id}`,
 * })
 * ```
 */
export type CommandDynamicValue =
  | CommandParameterValue
  | ((session: CommandSession) => CommandParameterValue);

/** @internal Runtime validator lookup. */
export const commandParameterTypes: ReadonlySet<CommandParameterType> = new Set([
  'string',
  'number',
  'integer',
  'float',
  'boolean',
  'word',
  'text',
  'mention',
  'image',
  'face',
  'reply',
  'forward',
  'dice',
  'rps',
]);

/**
 * Next.js 风格参数声明（`defineCommand({ params: ... })`）。
 * 文件名只声明参数形态（`[name]` / `[[name]]` / `[...name]` / `[[...name]]`），
 * 类型与默认值统一在这里声明。
 */
export interface CommandParamSchema {
  readonly type: CommandParameterType;
  readonly default?: CommandDynamicValue;
  readonly description?: string;
  /** Optional translated display text; machine keys and values remain unchanged. */
  readonly descriptionI18n?: Readonly<Partial<Record<Locale, string>>>;
  readonly optional?: boolean;
  readonly rest?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly CommandParameterValue[];
  /**
   * Display-only values (not validated), shown instead of `[name]` in the near-miss "did you mean"
   * reply, e.g. a game's subcommands (`玩石头剪刀布 开始|继续|退出`). #1250
   */
  readonly suggestions?: readonly string[];
  /** Per-locale {@link suggestions}; a locale without an entry falls back to `suggestions`. */
  readonly suggestionsI18n?: Readonly<Partial<Record<Locale, readonly string[]>>>;
  readonly pattern?: RegExp;
  readonly validate?: (value: CommandParameterValue, session: CommandSession) => boolean | string;
}

export interface CommandOptionSchema extends Omit<CommandParamSchema, 'rest' | 'suggestions' | 'suggestionsI18n'> {
  readonly alias?: string;
}

export type CommandParams = Readonly<Record<string, CommandParamSchema>>;
export type CommandOptions = Readonly<Record<string, CommandOptionSchema>>;
type ParameterScalar<S extends CommandParamSchema> = S['type'] extends 'number' | 'integer' | 'float' | 'dice' | 'rps'
  ? number : S['type'] extends 'boolean' ? boolean
  : S['type'] extends 'image' ? Readonly<Record<string, unknown>> | string
  : S['type'] extends 'mention' | 'face' | 'reply' | 'forward' ? string | number : string;
type ParameterResult<S extends CommandParamSchema> = S extends { readonly rest: true }
  ? readonly ParameterScalar<S>[] : ParameterScalar<S>;
type HasDefault<S extends CommandParamSchema> = S extends { readonly default: infer D }
  ? undefined extends D ? false : true : false;
type OptionalParam<S extends CommandParamSchema> = S extends { readonly rest: true } ? false
  : HasDefault<S> extends true ? false : S extends { readonly optional: true } ? true : false;
type OptionalOption<S extends CommandOptionSchema> = HasDefault<S> extends true ? false
  : S extends { readonly optional: false } ? false : true;
export type InferCommandParams<P extends CommandParams> = {
  readonly [K in keyof P as OptionalParam<P[K]> extends true ? never : K]: ParameterResult<P[K]>;
} & {
  readonly [K in keyof P as OptionalParam<P[K]> extends true ? K : never]?: ParameterResult<P[K]>;
};
export type InferCommandOptions<O extends CommandOptions> = {
  readonly [K in keyof O as OptionalOption<O[K]> extends true ? never : K]: ParameterResult<O[K]>;
} & {
  readonly [K in keyof O as OptionalOption<O[K]> extends true ? K : never]?: ParameterResult<O[K]>;
};

/** Minimal structural contract shared with canonical IM segments. */
export interface CommandSegment {
  readonly type: string | { readonly name: string };
  readonly data: Readonly<Record<string, unknown>>;
}

export interface CommandParameterDefinition {
  readonly name: string;
  readonly type: CommandParameterType;
  readonly defaultValue?: CommandDynamicValue;
  /** `[[name]]` / `[[...name]]` 可选段；缺省按 `defaultValue === undefined` 推断。 */
  readonly optional?: boolean;
  /** `[...name]` / `[[...name]]` 捕获所有段，运行时值为 `string[]`。 */
  readonly rest?: boolean;
  readonly description?: string;
  readonly descriptionI18n?: Readonly<Partial<Record<Locale, string>>>;
}

/** 场景：群 / 私聊 / 频道等。 */
export interface CommandScene {
  readonly id: string;
  readonly type: string;
  readonly name?: string;
}

/**
 * 发送者。
 * `role` 为角色列表（如 `user` / `trusted` / `master`，以及平台侧 `owner` / `admin` 等）。
 */
export interface CommandSender {
  readonly id: string;
  readonly name?: string;
  /** Highest zhin chat role effective in this conversation (ADR 0056), set by the Runtime. */
  readonly chatRole?: 'owner' | 'admin' | 'trusted';
  /** Per role, the topmost level it is held at on this conversation's chain, set by the Runtime. */
  readonly chatRoleLevels?: Readonly<Partial<Record<'owner' | 'admin' | 'trusted', 'global' | 'adapter' | 'endpoint' | 'conversation'>>>;
  /** Normalized platform standing; absent in private chats. */
  readonly platform?: Readonly<{
    standing: 'owner' | 'admin' | 'member' | 'guest';
    roles?: readonly Readonly<{ id: string; name?: string }>[];
    permissions?: readonly string[];
  }>;
}

/**
 * 命令侧入站会话契约（结构对齐 `@zhin.js/im` 的 ConversationRef；
 * command 为 Feature 层，不能 import core / IM 契约包，故独立声明）。
 */
export interface CommandConversation {
  readonly endpoint: Readonly<{
    readonly id: string;
    /** 适配器插件 owner（PluginId），与 `snapshot.config.get(adapter)` 对齐。 */
    readonly adapter: string;
  }>;
  readonly kind: 'private' | 'group' | 'channel';
  readonly id: string;
  readonly parent?: Readonly<{
    readonly kind: 'private' | 'group' | 'channel';
    readonly id: string;
  }>;
  readonly threadId?: string;
}

/**
 * 命令侧入站消息契约。
 *
 * `@zhin.js/core/runtime` 的 `Message` 结构兼容本接口（duck typing）。
 * 因架构分层（command 为 Feature 层，不能 import core），此处独立声明。
 */
export interface CommandMessage {
  readonly conversation: CommandConversation;
  readonly content: string;
  /** Display preference resolved by the IM runtime, when this is an IM operation. */
  readonly locale?: Locale;
  /** 发送者（结构化视图见 CommandContext.sender）。 */
  readonly sender?: { readonly id: string; readonly name?: string; readonly chatRole?: CommandSender['chatRole']; readonly chatRoleLevels?: CommandSender['chatRoleLevels']; readonly platform?: CommandSender['platform'] };
  readonly id?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly clientAdapter?: string;
  readonly $client?: unknown;
  /** 若上游已结构化，优先采用。 */
  readonly scene?: CommandScene;
  // 方法式声明（而非属性式函数类型）：方法参数双变，runtime `Message` 的
  // `$reply(content: SendContent)` 等才能鸭式兼容本契约（属性式是抗变，会报错）。
  $reply?(content: unknown): Promise<unknown>;
  $replyFrom?(requester: string, content: unknown): Promise<unknown>;
  /** 向同 Endpoint 的另一个通道发送消息（结构兼容 `Message.$sendTo`）。 */
  $sendTo?(
    conversation: {
      readonly kind: 'private' | 'group' | 'channel';
      readonly id: string;
      readonly parent?: Readonly<{ readonly kind: 'private' | 'group' | 'channel'; readonly id: string }>;
      readonly threadId?: string;
    },
    content: unknown,
  ): Promise<unknown>;
  /** 私信当前消息的发送者（结构兼容 `Message.$replyToPrivate`）。 */
  $replyToPrivate?(
    content: unknown,
    from?: boolean | { readonly kind: 'group' | 'channel'; readonly id: string },
  ): Promise<unknown>;
  /** 向指定群发送消息（结构兼容 `Message.$replyToGroup`）。 */
  $replyToGroup?(groupId: string, content: unknown): Promise<unknown>;
  /** 向指定频道发送消息（结构兼容 `Message.$replyToChannel`）。 */
  $replyToChannel?(channelId: string, guildId: string, content: unknown, threadId?: string): Promise<unknown>;
}

/**
 * IM 入站快捷字段。
 * 有 `CommandMessage` 来源时由 Runtime 从消息结构填充；
 * `CommandIndex.execute(name)` 等无消息路径下为 `undefined`。
 */
export interface CommandSession {
  /**
   * 适配器插件实例 id（CapabilityId 的 owner 段，如 `root/icqq`）。
   * 与 `snapshot.config.get(adapter)` 对齐。
   */
  readonly adapter?: string;
  /** Endpoint 名（`metadata.endpoint`）。 */
  readonly endpoint?: string;
  /** 场景对象（id / type / name）。 */
  readonly scene?: CommandScene;
  /** 发送者对象（id / name / role[]）。 */
  readonly sender?: CommandSender;
}

/** Options for `context.confirm()` and `context.choose()`. */
export interface CommandInteractionOptions {
  /** Timeout in seconds (default: 60). Ignored when `timeoutMs` is set. */
  readonly timeout?: number;
  /** Timeout in milliseconds. Takes precedence over `timeout`. */
  readonly timeoutMs?: number;
}

/** Options for `context.prompt()`. */
export interface CommandPromptOptions extends CommandInteractionOptions {
  /** Optional hint/placeholder shown with the prompt. */
  readonly placeholder?: string;
}

/** Choice item accepted by `context.choose()`. */
export type CommandChoice<T extends string = string> =
  | T
  | Readonly<{ readonly label: string; readonly value: T }>;

/**
 * 命令内对话式交互输入。
 *
 * IM 派发时自动注入（`context.interaction`）；Host / CLI 无消息来源时为 `undefined`。
 *
 * ```ts
 * defineCommand(async ({ prompt }) => {
 *   const name = await prompt('新昵称是什么？', { timeout: 30 });
 *   return name ? `以后叫你 ${name}` : '超时了，昵称没改';
 * });
 * ```
 */
export interface CommandContext<
  TConfig = unknown,
  TInput extends CommandMessage = CommandMessage,
  TAdapter extends string | undefined = undefined,
> extends CapabilityContext<TConfig>, CommandSession {
  /** Language resolved once for the current operation. */
  readonly locale: Locale;
  /**
   * Resolve a static local command path to its current chat invocation. Defaults to this
   * plugin; an explicit owner may reference another indexed plugin.
   * Includes the actual Endpoint prefix and configured commandNamespace. Arguments
   * are appended explicitly by the caller. Returns undefined for unknown/disabled
   * paths or calls without a known chat command environment.
   */
  formatCommand(localPath: string, owner?: PluginId): string | undefined;
  readonly args: readonly string[];
  readonly params: Readonly<Record<string, CommandParameterValue>>;
  readonly options: Readonly<Record<string, CommandParameterValue>>;
  /** Structured arguments left after the command pattern was consumed. */
  readonly segments: readonly Readonly<CommandSegment>[];
  /**
   * 派发来源。IM 命中时为 Runtime `Message`（满足 {@link CommandMessage}）；
   * Host / `CommandIndex.execute` 等无消息路径可能为 `undefined`。
   */
  readonly input?: TInput;
  /** Lazily resolved native Client. Without `adapter`, its static type is `unknown`. */
  readonly $client: AdapterClient<TAdapter>;
  /** Bound by the actual IM operation; direct CommandIndex.execute calls may have no Session. */
  readonly session: OperationSession<TAdapter> | undefined;
  /**
   * 对话式交互输入。IM 派发时自动注入；无消息来源时为 `undefined`。
   */
  /** Canonical user-facing input/confirmation/selection module. */
  readonly interaction?: UserInteraction;
  /**
   * Ask the user for text input. Returns the trimmed string, or `undefined` on
   * timeout, cancellation, or when no interaction host is available.
   */
  prompt(question: string, options?: CommandPromptOptions): Promise<string | undefined>;
  /**
   * Ask the user for a yes/no confirmation. Returns `true`/`false`, or `undefined`
   * on timeout, cancellation, or when no interaction host is available.
   */
  confirm(question: string, options?: CommandInteractionOptions): Promise<boolean | undefined>;
  /**
   * Ask the user to select one choice. Returns the selected value, or `undefined`
   * on timeout, cancellation, or when no interaction host is available.
   */
  choose<T extends string = string>(
    question: string,
    choices: readonly CommandChoice<T>[],
    options?: CommandInteractionOptions,
  ): Promise<T | undefined>;
  /**
   * Send a reply on the current message (`input.$replyFrom(owner, content)` or `input.$reply(content)`).
   * Returns `undefined` when invoked without an inbound message.
   */
  reply(content: unknown): Promise<unknown>;
  /**
   * 由 `match` 正则触发时的匹配结果（捕获组、具名组 `match.groups`）。
   * 走指令名路由且正文同样符合 `match` 时也会填入；其余情况为 `undefined`。
   */
  readonly match?: Readonly<RegExpExecArray>;
}

export interface CommandDefinition<
  TConfig = unknown,
  TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  TAdapter extends string | undefined = string | undefined,
> {
  /** @internal Runtime feature brand. */
  readonly $feature: typeof commandBrand;
  /** @internal Convention-derived parameter metadata. */
  readonly $parameter?: CommandParameterDefinition;
  /** @internal Host built-in: its aliases give way to every other command, the project's own included. */
  readonly $builtin?: true;
  readonly description?: string;
  readonly descriptionI18n?: Readonly<Partial<Record<Locale, string>>>;
  /** Restrict this command to one adapter and infer `context.$client`. */
  readonly adapter?: TAdapter;
  /**
   * Next.js 风格参数声明：动态段文件名（`[name]` 等）的形态配合这里的
   * 类型 / 默认值 / 描述使用。静态命令可忽略本字段。
   */
  readonly params?: CommandParams;
  readonly options?: CommandOptions;
  /**
   * 本地静态段别名（可多词，如 `'gh issue'`）。Capability owner 不参与
   * 用户路由；alias 只替换文件路径提供的静态段。
   */
  readonly alias?: readonly string[];
  /** Display an explicitly declared alias for this locale; every value must also occur in alias. */
  readonly preferredAliasI18n?: Readonly<Partial<Record<Locale, string>>>;
  /**
   * 内置 permit DSL（AND）。单项内逗号为 OR。
   * 例：`adapter(icqq)`、`owner`、`trusted`、`platform:admin`、`group(123,456)`。
   */
  readonly permit?: readonly string[];
  /**
   * Where the built-in menu shows this command; where it can run does not change.
   * `'private'`: only in private chats, for setup and maintenance that is noise to a group.
   * `'detail'`: only on the plugin's own page, never among its examples in the overview.
   */
  readonly menu?: 'private' | 'detail';
  /** Optional full-operation cooldown, concurrency and one-shot progress feedback. */
  readonly execution?: Readonly<CommandExecutionPolicy>;
  /**
   * 全局整句快捷方式：触发串（trim 后全文相等）→ 预填 params。
   * 与普通路由一样是全局用户输入，冲突会在 generation 构建时拒绝。
   */
  readonly shortcut?: Readonly<Record<string, Readonly<Record<string, CommandDynamicValue>>>>;
  /**
   * 正则触发：消息正文（去掉指令前缀并 trim 后、只含文本时）符合此正则即执行本指令，
   * 匹配结果见 `context.match`。指令名路由照常可用，先按路由匹配，路由不中再试正则；
   * 多条指令的正则都符合时取指令列表顺序中的第一条。不允许 `g` / `y` 标志（有状态）。
   */
  readonly match?: RegExp;
  /**
   * 固定回复：与 `execute` 二选一，等价于 `execute: () => reply`。
   * 可以是文本、消息段或 JSX 等任何 `execute` 可返回的内容。
   */
  readonly reply?: TResult;
  execute(context: CommandContext<TConfig, TInput, TAdapter>): TResult | Promise<TResult>;
}

declare module '@zhin.js/kernel' {
  interface PluginSetupContext<TConfig = unknown> {
    addCommand<
      TResult = unknown,
      TInput extends CommandMessage = CommandMessage,
      TAdapter extends string | undefined = undefined,
    >(
      localName: string,
      definition: CommandDefinition<TConfig, TResult, TInput, TAdapter>,
    ): void;
    addCommand<
      const TResult = unknown,
      TInput extends CommandMessage = CommandMessage,
    >(
      localName: string,
      execute: (context: CommandContext<TConfig, TInput, undefined>) => TResult | Promise<TResult>,
    ): void;
    addCommand<
      const TResult = unknown,
      TInput extends CommandMessage = CommandMessage,
      const P extends CommandParams = {},
      const O extends CommandOptions = {},
      const D extends CommandShorthandOptions<TConfig, TResult, TInput, P, O> = CommandShorthandOptions<TConfig, TResult, TInput, P, O>,
    >(
      localName: string,
      execute: (context: TypedCommandContext<TConfig, TInput, DeclaredCommandAdapter<D>, P, O>) => TResult | Promise<TResult>,
      options: CommandShorthandOptions<TConfig, TResult, TInput, P, O> & D,
    ): void;
  }
}

/**
 * 定义一个命令模块（`commands/` 约定目录下默认导出）。
 * @public 用户侧创作面，承诺 semver（见 docs/contributing/public-api-surface.md）。
 */
export type CommandAuthoringDefinition<
  TConfig,
  TResult,
  TInput extends CommandMessage,
  P extends CommandParams,
  O extends CommandOptions,
> =
  | Omit<CommandDefinition<TConfig, TResult, TInput, undefined>, '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'> & { readonly params?: P; readonly options?: O } & CommandBody<TConfig, TResult, TInput, undefined, P, O>
  | {
      [TAdapter in RegisteredAdapterName]: Omit<
        CommandDefinition<TConfig, TResult, TInput, TAdapter>,
        '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'
      > & { readonly adapter: TAdapter; readonly params?: P; readonly options?: O } & CommandBody<TConfig, TResult, TInput, TAdapter, P, O>
    }[RegisteredAdapterName];

/** `execute` 与固定回复 `reply` 二选一。 */
type CommandBody<TConfig, TResult, TInput extends CommandMessage, TAdapter extends string | undefined, P extends CommandParams, O extends CommandOptions> =
  | { execute(context: TypedCommandContext<TConfig, TInput, TAdapter, P, O>): TResult | Promise<TResult> }
  | { readonly reply: TResult; readonly execute?: undefined };

export type TypedCommandContext<TConfig, TInput extends CommandMessage, TAdapter extends string | undefined, P extends CommandParams, O extends CommandOptions> =
  Omit<CommandContext<TConfig, TInput, TAdapter>, 'params' | 'options'> & {
    readonly params: keyof P extends never ? Readonly<Record<string, CommandParameterValue>> : InferCommandParams<P>;
    readonly options: InferCommandOptions<O>;
  };

/** The returned declaration retains its platform, parameter schemas and callback result. */
export type DeclaredCommandAdapter<D> = D extends { readonly adapter: infer A extends string } ? A
  : D extends { readonly adapter?: infer A extends string | undefined } ? A : undefined;
export type TypedCommandDefinition<TConfig, TResult, TInput extends CommandMessage, TAdapter extends string | undefined, P extends CommandParams, O extends CommandOptions> =
  Omit<CommandDefinition<TConfig, TResult, TInput, TAdapter>, 'params' | 'options' | 'execute'> & {
    readonly params?: P;
    readonly options?: O;
    execute(context: TypedCommandContext<TConfig, TInput, TAdapter, P, O>): TResult | Promise<TResult>;
  };

/**
 * `defineCommand.withConfig<Config>()` 返回的定义函数：config 类型已固定，params / options / 返回值
 * 仍从定义推断。
 * @public
 */
export type CommandDefiner<TConfig, TInput extends CommandMessage = CommandMessage> = <
  const TResult = unknown,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> = CommandAuthoringDefinition<TConfig, TResult, TInput, P, O>,
>(
  definition: CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> & D,
) => Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;

/** Options accepted by the `defineCommand(pattern, execute, options)` shorthand. */
export type CommandShorthandOptions<
  TConfig = unknown,
  TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  P extends CommandParams = {},
  O extends CommandOptions = {},
> =
  | (Omit<
      CommandDefinition<TConfig, TResult, TInput, undefined>,
      '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'
    > & { readonly params?: P; readonly options?: O })
  | {
      [TAdapter in RegisteredAdapterName]: Omit<
        CommandDefinition<TConfig, TResult, TInput, TAdapter>,
        '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'
      > & { readonly adapter: TAdapter; readonly params?: P; readonly options?: O };
    }[RegisteredAdapterName];

type DefaultCommandAuthoringDefinition<
  TConfig,
  TResult,
  TInput extends CommandMessage,
  P extends CommandParams,
  O extends CommandOptions,
> = Omit<
  CommandDefinition<TConfig, TResult, TInput, undefined>,
  '$feature' | '$parameter' | 'params' | 'options' | 'execute' | 'reply'
> & { readonly params?: P; readonly options?: O } & CommandBody<TConfig, TResult, TInput, undefined, P, O>;

export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
>(
  execute: (context: CommandContext<TConfig, TInput, undefined>) => TResult | Promise<TResult>,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, undefined, {}, {}>>;
export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandShorthandOptions<TConfig, TResult, TInput, P, O> = CommandShorthandOptions<TConfig, TResult, TInput, P, O>,
>(
  execute: (context: TypedCommandContext<TConfig, TInput, DeclaredCommandAdapter<D>, P, O>) => TResult | Promise<TResult>,
  options: CommandShorthandOptions<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
>(
  pattern: string,
  execute: (context: CommandContext<TConfig, TInput, undefined>) => TResult | Promise<TResult>,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, undefined, {}, {}>>;
export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandShorthandOptions<TConfig, TResult, TInput, P, O> = CommandShorthandOptions<TConfig, TResult, TInput, P, O>,
>(
  pattern: string,
  execute: (context: TypedCommandContext<TConfig, TInput, DeclaredCommandAdapter<D>, P, O>) => TResult | Promise<TResult>,
  options: CommandShorthandOptions<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
  const P extends CommandParams = {},
  const O extends CommandOptions = {},
  const D extends CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> = CommandAuthoringDefinition<TConfig, TResult, TInput, P, O>,
>(
  definition: CommandAuthoringDefinition<TConfig, TResult, TInput, P, O> & D,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, DeclaredCommandAdapter<D>, P, O> & Pick<D, keyof D & 'adapter'>>;
export function defineCommand<
  TConfig = unknown,
  const TResult = unknown,
  TInput extends CommandMessage = CommandMessage,
>(
  definition: DefaultCommandAuthoringDefinition<TConfig, TResult, TInput, CommandParams, CommandOptions>,
): Readonly<TypedCommandDefinition<TConfig, TResult, TInput, undefined, {}, {}>>;
export function defineCommand(
  first: unknown,
  second?: unknown,
  third?: unknown,
): Readonly<CommandDefinition> {
  const definition = normalizeDefineCommandArgs(first, second, third);
  const body = normalizeCommandBody(definition as { readonly execute?: unknown; readonly reply?: unknown });
  validateAdapterName(definition.adapter);
  if (definition.params !== undefined) {
    if (!definition.params || typeof definition.params !== 'object') {
      throw new TypeError('Command params must be a Record<string, CommandParamSchema>');
    }
    for (const [name, schema] of Object.entries(definition.params)) {
      if (!schema || typeof schema !== 'object'
        || !commandParameterTypes.has((schema as CommandParamSchema).type)) {
        throw new TypeError(`Command params.${name} requires a valid type`);
      }
    }
  }
  validateArgumentSchemas(definition.params, definition.options);
  validateDescriptionI18n(definition.descriptionI18n);
  validateCommandAlias(definition.alias);
  validatePreferredAliases(definition);
  assertPermitField(definition, 'permit', 'Command');
  validateCommandPermit(definition.permit);
  validateCommandShortcutShape(definition.shortcut);
  validateCommandMatch(definition.match);
  const execution = normalizeExecutionPolicy(definition.execution);
  return Object.freeze({ $feature: commandBrand, ...definition, ...body, ...(execution ? { execution } : {}) }) as Readonly<CommandDefinition>;
}

function normalizeDefineCommandArgs(
  first: unknown,
  second: unknown,
  third: unknown,
): Partial<CommandDefinition> {
  if (typeof first === 'function') {
    if (second === undefined) return { execute: first as CommandDefinition['execute'] };
    if (!second || typeof second !== 'object' || Array.isArray(second)) {
      throw new TypeError('Command options must be an object');
    }
    const opts = second as Partial<CommandDefinition>;
    if (opts.execute !== undefined || (Object.hasOwn(opts, 'reply') && opts.reply !== undefined)) {
      throw new TypeError('Command shorthand options must not declare execute or reply');
    }
    return { ...opts, execute: first as CommandDefinition['execute'] };
  }
  if (typeof first === 'string') {
    if (typeof second !== 'function') {
      throw new TypeError('Command execute must be a function');
    }
    if (third !== undefined && (!third || typeof third !== 'object' || Array.isArray(third))) {
      throw new TypeError('Command options must be an object');
    }
    const normalizedPattern = first.trim().split(/\s+/u).filter(Boolean).join(' ');
    if (!normalizedPattern) {
      throw new TypeError('Command pattern must contain at least one token');
    }
    const opts = (third ?? {}) as Partial<CommandDefinition>;
    if (opts.execute !== undefined || (Object.hasOwn(opts, 'reply') && opts.reply !== undefined)) {
      throw new TypeError('Command shorthand options must not declare execute or reply');
    }
    validateCommandAlias(opts.alias);
    const seen = new Set<string>([normalizedPattern]);
    const mergedAlias: string[] = [normalizedPattern];
    for (const entry of opts.alias ?? []) {
      const normalized = entry.trim().split(/\s+/u).filter(Boolean).join(' ');
      if (!seen.has(normalized)) {
        seen.add(normalized);
        mergedAlias.push(entry);
      }
    }
    return {
      ...opts,
      alias: Object.freeze(mergedAlias),
      execute: second as CommandDefinition['execute'],
    };
  }
  if (!first || typeof first !== 'object' || Array.isArray(first)) {
    throw new TypeError('Command definition must be an object, (execute, options?), or (pattern, execute, options?)');
  }
  return first as Partial<CommandDefinition>;
}

/** @internal Validate display-only translations without changing their fallback text. */
export function validateDescriptionI18n(value: CommandDefinition['descriptionI18n']): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.entries(value).some(([locale, text]) => !['zh-CN', 'en'].includes(locale) || typeof text !== 'string')) {
    throw new TypeError('Command descriptionI18n must map zh-CN/en to strings');
  }
}

/**
 * 先固定插件 config 类型，再定义命令；params / options / 返回值仍从定义推断。
 *
 * ```ts
 * export default defineCommand.withConfig<Config>()({
 *   params: { count: { type: 'integer' } },
 *   execute({ params, config }) { params.count; config.prefix },
 * })
 * ```
 *
 * `defineCommand<Config>({...})` 仍然可用，但 TypeScript 不支持部分推断，显式写了
 * 类型参数后 params 会退化成 `Record<string, CommandParameterValue>`。
 * 这里是独立的属性而不是 `defineCommand()` 重载：`defineCommand` 常被当作值传给
 * `createEndpointCommands(spec, defineCommand)` 这类工厂，重载会让它推断错签名。
 */
defineCommand.withConfig = function withConfig<
  TConfig = unknown,
  TInput extends CommandMessage = CommandMessage,
>(): CommandDefiner<TConfig, TInput> {
  return (definition) => defineCommand(definition);
};

function normalizeCommandBody(definition: { readonly execute?: unknown; readonly reply?: unknown }): { readonly execute: (...args: never[]) => unknown } {
  const hasReply = Object.hasOwn(definition, 'reply') && definition.reply !== undefined;
  if (typeof definition.execute === 'function') {
    if (hasReply) throw new TypeError('Command declares both execute and reply; use one of them');
    return { execute: definition.execute as (...args: never[]) => unknown };
  }
  if (definition.execute !== undefined) throw new TypeError('Command execute must be a function');
  if (!hasReply) throw new TypeError('Command needs execute or reply');
  if (typeof definition.reply === 'function') {
    throw new TypeError('Command reply is a fixed value; pass a function as execute instead');
  }
  const reply = definition.reply;
  return { execute: () => reply };
}

/** @internal `match` is tested many times per generation, so stateful flags would skip matches. */
export function validateCommandMatch(match: unknown): void {
  if (match === undefined) return;
  if (!(match instanceof RegExp)) throw new TypeError('Command match must be a RegExp');
  if (match.global || match.sticky) throw new TypeError('Command match must not use the g or y flag');
}

function validateAdapterName(adapter: string | undefined): void {
  if (adapter !== undefined && (typeof adapter !== 'string' || adapter.trim() === '')) {
    throw new TypeError('Command adapter must be a non-empty string');
  }
}

function validatePreferredAliases(definition: Pick<CommandDefinition, 'alias' | 'preferredAliasI18n'>): void {
  const preferred = definition.preferredAliasI18n;
  if (preferred === undefined) return;
  validateDescriptionI18n(preferred);
  const normalize = (value: string) => value.trim().split(/\s+/u).filter(Boolean).join(' ');
  const aliases = new Set(definition.alias?.map(normalize));
  for (const [locale, alias] of Object.entries(preferred)) {
    if (alias === undefined) continue;
    if (!aliases.has(normalize(alias))) {
      throw new TypeError(`Command preferredAliasI18n.${locale} must reference a declared alias`);
    }
  }
}

function validateCommandAlias(alias: readonly string[] | undefined): void {
  if (alias === undefined) return;
  if (!Array.isArray(alias)) {
    throw new TypeError('Command alias must be a readonly string[]');
  }
  for (const [index, entry] of alias.entries()) {
    if (typeof entry !== 'string') {
      throw new TypeError(`Command alias[${index}] must be a string`);
    }
    const tokens = entry.trim().split(/\s+/u).filter(Boolean);
    if (tokens.length === 0) {
      throw new TypeError(`Command alias[${index}] must contain at least one token`);
    }
  }
}

function validateCommandPermit(permit: readonly string[] | undefined): void {
  if (permit === undefined) return;
  if (!Array.isArray(permit)) {
    throw new TypeError('Command permit must be a readonly string[]');
  }
  for (const [index, entry] of permit.entries()) {
    if (typeof entry !== 'string') {
      throw new TypeError(`Command permit[${index}] must be a string`);
    }
  }
  assertPermitSyntax(permit);
}

function validateCommandShortcutShape(
  shortcut: Readonly<Record<string, Readonly<Record<string, CommandDynamicValue>>>> | undefined,
): void {
  if (shortcut === undefined) return;
  if (!shortcut || typeof shortcut !== 'object' || Array.isArray(shortcut)) {
    throw new TypeError('Command shortcut must be a Record<string, Record<string, value>>');
  }
  for (const [trigger, params] of Object.entries(shortcut)) {
    if (!trigger.trim()) {
      throw new TypeError('Command shortcut keys must be non-empty after trim');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError(`Command shortcut[${JSON.stringify(trigger)}] must be a params Record`);
    }
  }
}

/** @internal Convention-loader assembly helper. */
export function bindCommandParameter<
  TConfig,
  TResult,
  TInput extends CommandMessage,
  TAdapter extends string | undefined,
>(
  definition: CommandDefinition<TConfig, TResult, TInput, TAdapter>,
  parameter: CommandParameterDefinition | undefined,
): Readonly<CommandDefinition<TConfig, TResult, TInput, TAdapter>> {
  if (!parameter) return definition;
  return Object.freeze({ ...definition, $parameter: Object.freeze({ ...parameter }) });
}

function invalidCommandModule(): TypeError {
  return new TypeError("Command module must default-export a command: export default command(() => 'hi'), without a name (the directory is the name)");
}

/** @internal Runtime validation for convention-discovered modules. */
export function parseCommandDefinition(value: unknown): CommandDefinition {
  if (!value || typeof value !== 'object') {
    throw invalidCommandModule();
  }
  const definition = value as Partial<CommandDefinition>;
  if (definition.$feature !== commandBrand || typeof definition.execute !== 'function') {
    throw invalidCommandModule();
  }
  validateAdapterName(definition.adapter);
  normalizeExecutionPolicy(definition.execution);
  validateCommandAlias(definition.alias);
  validatePreferredAliases(definition);
  return definition as CommandDefinition;
}

/**
 * 将动态参数值（可能包含函数）批量解析为静态值。
 * 函数值接收从 `source`（通常是 IM Runtime `Message`）解析出的 {@link CommandSession}。
 * @internal Command projection helper.
 */
export function resolveDynamicParams(
  params: Readonly<Record<string, CommandDynamicValue>>,
  source: unknown,
): Readonly<Record<string, CommandParameterValue>> {
  const session = resolveCommandSession(source);
  const resolved: Record<string, CommandParameterValue> = {};
  for (const [key, value] of Object.entries(params)) {
    resolved[key] = typeof value === 'function' ? value(session) : value;
  }
  return Object.freeze(resolved);
}

/** Parsed invocation values, independent of the caller's transport and lifetime. */
export interface CommandInvocationArguments {
  readonly args: readonly string[];
  readonly params?: Readonly<Record<string, CommandParameterValue>>;
  readonly options?: Readonly<Record<string, CommandParameterValue>>;
  readonly segments?: readonly Readonly<CommandSegment>[];
  readonly match?: RegExpExecArray;
}

/** Author and lifetime authority captured by the dispatcher for this invocation. */
export interface CommandInvocationOperation {
  readonly snapshot: RuntimeSnapshot;
  readonly ownerId: PluginId;
  readonly operation?: CapabilityOperation;
  readonly input?: unknown;
  readonly interaction?: UserInteraction;
  readonly adapter?: string;
  readonly presentation?: Readonly<{
    locale: Locale;
    formatCommand?: (localPath: string, owner?: PluginId) => string | undefined;
  }>;
}

const DEFAULT_INTERACTION_TIMEOUT_MS = 60_000;

function resolveInteractionTimeoutMs(options?: CommandInteractionOptions): number {
  if (options?.timeoutMs !== undefined) return options.timeoutMs;
  if (options?.timeout !== undefined) return options.timeout * 1000;
  return DEFAULT_INTERACTION_TIMEOUT_MS;
}

function isInteractionEndError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'UserInteractionTimeoutError'
    || error.name === 'UserInteractionCancelledError'
    || error.name === 'UserInteractionSupersededError'
    || error.name === 'AbortError';
}

/** @internal Command dispatcher assembly helper; each value has one owner. */
export function createCommandContext(operation: CommandInvocationOperation, invocation: CommandInvocationArguments): CommandContext {
  const { snapshot, ownerId, input, interaction, adapter, presentation } = operation;
  const { args, params = {}, options = {}, segments = [], match } = invocation;
  const resolvedLocale = presentation?.locale ?? resolveLocale((snapshot.config.get(snapshot.root) as { locale?: unknown } | undefined)?.locale);
  const context = createCapabilityContext({ snapshot, ownerId, input, signal: readOperationInputSignal(input), operation: operation.operation, locale: resolvedLocale });
  const session = resolveCommandSession(input);
  const parameterValues: Record<string, CommandParameterValue> = { __proto__: null, ...params };
  const optionValues: Record<string, CommandParameterValue> = { __proto__: null, ...options };
  const message = input as CommandMessage | undefined;

  const prompt: CommandContext['prompt'] = async (question, promptOptions) => {
    if (!interaction) return undefined;
    try {
      const answer = await interaction.ask({
        type: 'text',
        title: question,
        timeout: resolveInteractionTimeoutMs(promptOptions),
        ...(promptOptions?.placeholder !== undefined ? { tip: promptOptions.placeholder } : {}),
      });
      return typeof answer === 'string' ? answer.trim() : undefined;
    } catch (error) {
      if (isInteractionEndError(error)) return undefined;
      throw error;
    }
  };

  const confirm: CommandContext['confirm'] = async (question, confirmOptions) => {
    if (!interaction) return undefined;
    try {
      const answer = await interaction.ask({
        type: 'confirm',
        title: question,
        timeout: resolveInteractionTimeoutMs(confirmOptions),
      });
      return typeof answer === 'boolean' ? answer : undefined;
    } catch (error) {
      if (isInteractionEndError(error)) return undefined;
      throw error;
    }
  };

  const choose: CommandContext['choose'] = async <T extends string = string>(
    question: string,
    choices: readonly CommandChoice<T>[],
    chooseOptions?: CommandInteractionOptions,
  ): Promise<T | undefined> => {
    if (!interaction || choices.length === 0) return undefined;
    const normalized = choices.map((choice) =>
      typeof choice === 'string'
        ? { label: choice, value: choice }
        : { label: choice.label, value: choice.value },
    );
    try {
      const answer = await interaction.ask({
        type: 'select',
        title: question,
        options: normalized,
        timeout: resolveInteractionTimeoutMs(chooseOptions),
      });
      return typeof answer === 'string' ? (answer as T) : undefined;
    } catch (error) {
      if (isInteractionEndError(error)) return undefined;
      throw error;
    }
  };

  const reply: CommandContext['reply'] = async (content) => {
    if (typeof message?.$replyFrom === 'function') {
      return await message.$replyFrom(ownerId, content);
    }
    if (typeof message?.$reply === 'function') {
      return await message.$reply(content);
    }
    return undefined;
  };

  const result = {
    ...context,
    ...session,
    locale: resolvedLocale,
    formatCommand: presentation?.formatCommand ?? (() => undefined),
    args: Object.freeze([...args]),
    params: Object.freeze(parameterValues),
    options: Object.freeze(optionValues),
    segments: freezeSegments(segments),
    prompt,
    confirm,
    choose,
    reply,
    ...(input !== undefined ? { input: input as CommandMessage } : {}),
    ...(interaction !== undefined ? { interaction } : {}),
    ...(match !== undefined ? { match: Object.freeze(match) } : {}),
  } as CommandContext;
  Object.defineProperty(result, 'session', {
    enumerable: true,
    get: () => readOperationSession(input, adapter),
  });
  Object.defineProperty(result, '$client', {
    enumerable: true,
    get: () => readOperationClient(input, adapter),
  });
  return Object.freeze(result);
}

/**
 * 从派发来源（通常是 Runtime `Message`）解析入站快捷字段。
 * 不依赖 `@zhin.js/core`，按 {@link CommandMessage} 结构鸭式识别。
 * @internal Command dispatcher projection helper.
 */
export function resolveCommandSession(input: unknown): CommandSession {
  const operation = readOperationSession(input);
  if (operation) {
    const endpoint = input && typeof input === 'object' ? (input as { readonly endpointId?: unknown }).endpointId : undefined;
    const sender = operation.sender;
    return Object.freeze({
      adapter: operation.scene.endpoint.adapter,
      ...(typeof endpoint === 'string' && endpoint ? { endpoint } : {}),
      scene: Object.freeze({ id: operation.scene.id, type: operation.scene.kind,
        ...(operation.scene.name !== undefined ? { name: operation.scene.name } : {}) }),
      ...(sender ? { sender: freezeSender(sender) } : {}),
    });
  }
  if (!isCommandMessageLike(input)) return Object.freeze({});

  const metadata = input.metadata && typeof input.metadata === 'object'
    ? input.metadata as Readonly<Record<string, unknown>>
    : undefined;

  const adapter = input.conversation.endpoint.adapter || undefined;
  const endpoint = (input as { endpointId?: string }).endpointId
    || (typeof metadata?.endpoint === 'string' && metadata.endpoint ? metadata.endpoint : undefined);

  const scene = resolveScene(input, metadata);
  const sender = resolveCommandSender(input, metadata);

  return Object.freeze({
    ...(adapter ? { adapter } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(scene !== undefined ? { scene } : {}),
    ...(sender !== undefined ? { sender } : {}),
  });
}

function isCommandMessageLike(input: unknown): input is CommandMessage {
  if (!input || typeof input !== 'object') return false;
  const value = input as Partial<CommandMessage>;
  return !!value.conversation
    && typeof value.conversation === 'object'
    && typeof value.content === 'string';
}

function resolveScene(
  input: CommandMessage,
  metadata: Readonly<Record<string, unknown>> | undefined,
): CommandScene | undefined {
  if (isCommandScene(input.scene)) {
    return Object.freeze({
      id: input.scene.id,
      type: input.scene.type,
      ...(input.scene.name !== undefined ? { name: input.scene.name } : {}),
    });
  }

  const conversation = input.conversation;
  const type = conversation.kind;
  const id = conversation.id;
  if (!type || !id) return undefined;

  const name = firstString(
    metadata?.channelName,
    metadata?.group_name,
    metadata?.groupName,
    metadata?.sceneName,
  );

  return Object.freeze({
    id,
    type,
    ...(name !== undefined ? { name } : {}),
  });
}

/**
 * Pure canonical sender projection shared with read-only command condition simulation.
 * @internal Command dispatcher projection helper.
 */
export function resolveCommandSender(
  input: Pick<CommandMessage, 'sender'>,
  metadata: Readonly<Record<string, unknown>> | undefined,
): CommandSender | undefined {
  const structured = (input as { readonly from?: unknown }).from;
  if (isCommandSender(structured)) {
    return freezeSender(structured);
  }

  const id = input.sender?.id || firstString(metadata?.user_id, metadata?.userId);
  if (!id) return undefined;

  const name = input.sender?.name || firstString(metadata?.nickname, metadata?.senderName, metadata?.name);
  // Roles come only from the Runtime-set sender fields, never from metadata (ADR 0056).
  return freezeSender({ ...(input.sender ?? {}), id, ...(name !== undefined ? { name } : {}) } as CommandSender);
}

function isCommandScene(value: unknown): value is CommandScene {
  if (!value || typeof value !== 'object') return false;
  const scene = value as Partial<CommandScene>;
  return typeof scene.id === 'string'
    && scene.id.length > 0
    && typeof scene.type === 'string'
    && scene.type.length > 0;
}

function isCommandSender(value: unknown): value is CommandSender {
  if (!value || typeof value !== 'object') return false;
  const sender = value as Partial<CommandSender>;
  return typeof sender.id === 'string'
    && sender.id.length > 0
    && (sender.chatRole === undefined || isChatRoleName(sender.chatRole));
}

function isChatRoleName(value: unknown): value is NonNullable<CommandSender['chatRole']> {
  return value === 'owner' || value === 'admin' || value === 'trusted';
}

const STANDINGS = new Set(['owner', 'admin', 'member', 'guest']);

const LEVELS = new Set(['global', 'adapter', 'endpoint', 'conversation']);

function chatRoleLevelsOf(value: unknown): CommandSender['chatRoleLevels'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const levels = Object.fromEntries((['owner', 'admin', 'trusted'] as const)
    .filter(role => LEVELS.has(String((value as Record<string, unknown>)[role])))
    .map(role => [role, (value as Record<string, unknown>)[role]]));
  return Object.keys(levels).length ? Object.freeze(levels) as CommandSender['chatRoleLevels'] : undefined;
}

function freezeSender(sender: Readonly<{ id: string; name?: string; chatRole?: unknown; chatRoleLevels?: unknown; platform?: unknown }>): CommandSender {
  const platform = sender.platform && typeof sender.platform === 'object'
    && STANDINGS.has(String((sender.platform as { standing?: unknown }).standing))
    ? sender.platform as CommandSender['platform'] : undefined;
  return Object.freeze({
    id: sender.id,
    ...(sender.name !== undefined ? { name: sender.name } : {}),
    ...(isChatRoleName(sender.chatRole) ? { chatRole: sender.chatRole } : {}),
    ...(isChatRoleName(sender.chatRole) && chatRoleLevelsOf(sender.chatRoleLevels) ? { chatRoleLevels: chatRoleLevelsOf(sender.chatRoleLevels) } : {}),
    ...(platform ? { platform } : {}),
  });
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

function freezeSegments(
  segments: readonly Readonly<CommandSegment>[],
): readonly Readonly<CommandSegment>[] {
  return Object.freeze(segments.map((segment) => Object.freeze({
    type: typeof segment.type === 'string'
      ? segment.type
      : Object.freeze({ name: segment.type.name }),
    data: Object.freeze({ ...segment.data }),
  })));
}
