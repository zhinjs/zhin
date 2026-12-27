import {
  readOperationInputResources,
  redactChatIdentityBindText,
  resolveLocale,
  type CapabilityId,
  type PluginId,
  type RuntimeSnapshot,
} from '@zhin.js/kernel';
import { adapterFeatureId, isAdapterIndex } from '@zhin.js/adapter';
import {
  type CommandDispatchResult,
  type CommandMatchInput,
  type CommandSegment,
} from '@zhin.js/command';
import type { UserInteractionFactory } from '@zhin.js/im';
import { formatCompact, getLogger, truncatePreview } from '@zhin.js/logger';
import { literalText, type Message, type MessageDispatchResult, type SendContent } from './contracts.js';
import { commandMenuReply, renderCommandFeedback } from './command-feedback.js';
import { gatedCommandIndex } from './feature-gate.js';
import { isNonHumanOrigin } from './inbound-origin.js';

const logger = getLogger('command');

/**
 * 命令前缀解析器：返回该消息要求的命令前缀。
 * `''` 表示无前缀（任意文本都尝试按命令匹配）。
 */
export type CommandPrefixResolver = (message: Message, snapshot: RuntimeSnapshot) => string;

/** @internal Keep command facts separate from the author of the rendered reply. */
export interface MessageDispatchOutcome {
  readonly dispatch: MessageDispatchResult;
  readonly reply?: { readonly owner: PluginId; readonly content: SendContent };
}

function dispatchOutcome(dispatched: CommandDispatchResult | MessageDispatchResult, replyOwner = dispatched.owner): MessageDispatchOutcome {
  // A refusal (UserFacingError) or a menu error quotes user input: sent as written, never a template.
  const result: MessageDispatchResult = 'literal' in dispatched && dispatched.literal && typeof dispatched.value === 'string'
    ? Object.freeze({ ...dispatched, value: literalText(dispatched.value) }) : dispatched;
  return { dispatch: result, ...(result.value !== undefined && replyOwner
    ? { reply: { owner: replyOwner, content: result.value as SendContent } } : {}) };
}

function ownerOfMessage(message: Message, snapshot: RuntimeSnapshot): PluginId | undefined {
  // adapter is a platform literal (e.g. terminal), not the Plugin owner.
  const slot = snapshot.capabilities.get(message.conversation.endpoint.id as CapabilityId);
  if (slot) return slot.owner;
  // Expanded endpoint records have identities distinct from their source slot.
  // Resolve their ownership through the generation's canonical AdapterIndex.
  const adapters = snapshot.projections.get(adapterFeatureId);
  if (!isAdapterIndex(adapters)) return undefined;
  try { return adapters.owner(message.conversation.endpoint.id as CapabilityId); } catch { return undefined; }
}

/**
 * 默认解析：优先读取持久化账号配置中的 `commandPrefix`（显式空字符串 `''` 覆盖 YAML 默认值），
 * 未持久化或未显式设置时回退到消息所属适配器实例 YAML config 的 `commandPrefix`（默认 `''`）；
 * 实例声明 `endpoints` 数组时，按消息 endpoint 名找 entry，`entry.commandPrefix` 覆盖顶层。
 */
export const defaultCommandPrefixResolver: CommandPrefixResolver = (message, snapshot) => {
  const owner = ownerOfMessage(message, snapshot);
  const adapters = snapshot.projections.get(adapterFeatureId);
  const endpointCapabilityId = message.conversation.endpoint.id as CapabilityId;
  const canonicalEndpointId = isAdapterIndex(adapters)
    ? (adapters.endpointEntry(endpointCapabilityId)
        ? endpointCapabilityId
        : (typeof message.endpointId === 'string' && message.endpointId.length > 0
            ? adapters.resolve(owner ? String(owner) : message.conversation.endpoint.adapter, message.endpointId)
            : undefined))
    : undefined;
  if (isAdapterIndex(adapters) && canonicalEndpointId && typeof adapters.configuredCommandPrefix === 'function') {
    const configured = adapters.configuredCommandPrefix(canonicalEndpointId);
    if (configured !== undefined) return configured;
  }
  const config = (owner ? snapshot.config.get(owner) : undefined) as
    | { commandPrefix?: unknown; endpoints?: unknown }
    | undefined;
  if (!config) return '';
  const desiredEndpointId = isAdapterIndex(adapters)
    ? adapters.endpointEntry(canonicalEndpointId ?? endpointCapabilityId)?.desired.endpointId
    : undefined;
  const candidateIds = new Set(
    [message.endpointId, desiredEndpointId].filter((v): v is string => typeof v === 'string' && v.length > 0),
  );
  if (candidateIds.size > 0 && Array.isArray(config.endpoints)) {
    const entry = config.endpoints.find((item) => {
      if (!item || typeof item !== 'object') return false;
      const id = (item as { id?: unknown }).id;
      const name = (item as { name?: unknown }).name;
      return (typeof id === 'string' && candidateIds.has(id))
        || (typeof name === 'string' && candidateIds.has(name));
    }) as { commandPrefix?: unknown } | undefined;
    if (typeof entry?.commandPrefix === 'string') return entry.commandPrefix;
  }
  return typeof config.commandPrefix === 'string' ? config.commandPrefix : '';
};

export class MessageDispatcher {
  constructor(private readonly resolvePrefix: CommandPrefixResolver = defaultCommandPrefixResolver) {}

  /** The command prefix this message must carry (`''`: none). */
  prefixOf(message: Pick<Message, 'conversation' | 'endpointId'> & Readonly<{ commandPrefix?: string }>, snapshot: RuntimeSnapshot): string {
    return message.commandPrefix ?? this.resolvePrefix(message as Message, snapshot);
  }

  commandEnvironment(message: Message, snapshot: RuntimeSnapshot): Readonly<{ prefix: string; menu?: string }> {
    const prefix = this.resolvePrefix(message, snapshot);
    const commands = gatedCommandIndex(message, snapshot);
    return Object.freeze({ prefix, menu: commands ? commands.formatMenu(prefix, message.locale) : undefined });
  }

  async dispatch(
    message: Message,
    snapshot: RuntimeSnapshot,
    interactionFactory?: UserInteractionFactory,
    observe?: (stage: 'prefix' | 'dispatch', status: 'mismatch' | 'matched' | 'empty_input' | 'commands_unavailable' | 'started') => void,
  ): Promise<MessageDispatchResult> {
    return (await this.dispatchWithReply(message, snapshot, interactionFactory, observe)).dispatch;
  }

  /**
   * @internal ADR 0061 decision 11 (revised, #1250): whether this message routes to a command of
   * this endpoint (the CommandIndex's own matching, prefix included). Nothing runs, no permission
   * is checked; a pending prompt ends when the sender sends a command meanwhile.
   */
  routesToCommand(message: Message, snapshot: RuntimeSnapshot): boolean {
    // #1250 第 84 批: a message from something other than a person reaches no command (inbound spine).
    if (isNonHumanOrigin(message)) return false;
    const prefix = message.commandPrefix ?? this.resolvePrefix(message, snapshot);
    let input = normalizeCommandInputText(message);
    if (prefix && !input.startsWith(prefix)) return false;
    if (prefix) input = input.slice(prefix.length).trim();
    if (!input) return false;
    const commands = gatedCommandIndex(message, snapshot);
    if (!commands || typeof commands.routes !== 'function') return false;
    const structuredInput = message.segments ? stripCommandPrefix(message.segments, prefix) : undefined;
    try {
      return commands.routes(structuredInput ?? input, message.locale, message);
    } catch (error) {
      logger.debug(formatCompact({ op: 'command_route_probe_failed', error: error instanceof Error ? error.message : String(error) }));
      return false;
    }
  }

  /** @internal The inbound runtime retains reply authorship without changing command facts. */
  async dispatchWithReply(
    message: Message,
    snapshot: RuntimeSnapshot,
    interactionFactory?: UserInteractionFactory,
    observe?: (stage: 'prefix' | 'dispatch', status: 'mismatch' | 'matched' | 'empty_input' | 'commands_unavailable' | 'started') => void,
  ): Promise<MessageDispatchOutcome> {
    const note = (stage: 'prefix' | 'dispatch', status: 'mismatch' | 'matched' | 'empty_input' | 'commands_unavailable' | 'started') => {
      try { observe?.(stage, status); } catch { /* Observation never controls dispatch. */ }
    };
    const prefix = message.commandPrefix ?? this.resolvePrefix(message, snapshot);
    let input = normalizeCommandInputText(message);
    if (prefix && !input.startsWith(prefix)) {
      note('prefix', 'mismatch');
      return dispatchOutcome(Object.freeze({ matched: false }));
    }
    note('prefix', 'matched');
    if (prefix) input = input.slice(prefix.length).trim();
    if (!input) {
      note('dispatch', 'empty_input');
      return dispatchOutcome(Object.freeze({ matched: false }));
    }
    // ADR 0050: commands of a Plugin disabled for this endpoint do not exist here (no "disabled" reply).
    const commands = gatedCommandIndex(message, snapshot);
    if (!commands) {
      note('dispatch', 'commands_unavailable');
      return dispatchOutcome(Object.freeze({ matched: false }));
    }
    const structuredInput = message.segments
      ? stripCommandPrefix(message.segments, prefix)
      : undefined;
    const matchInput = structuredInput ?? input;
    note('dispatch', 'started');
    const result = await commands.dispatch({ input: matchInput, source: message, interactionFactory: interactionFactory, commandPrefix: prefix, snapshot: snapshot, operation: readOperationInputResources(message, snapshot) });
    // The global owner refusal names the Root `bind` command as it is sent here (prefix included),
    // the same text `restart` / `config` build with `formatCommand('bind')`.
    const bindCommand = result.status === 'denied' ? commands.formatCommand(snapshot.root, 'bind', prefix, resolveLocale(message.locale)) : undefined;
    const feedback = await renderCommandFeedback(result, message, snapshot, bindCommand);
    if (feedback) return dispatchOutcome(Object.freeze({ ...result, value: feedback.content }), feedback.owner);
    if (result.matched && result.value !== undefined) {
      if (!result.owner) throw new Error('Matched Command is missing its owner');
      logger.debug(formatCompact({
        // A UserFacingError refusal is an expected outcome, replied to the sender; logged apart.
        op: result.refused ? 'dispatch_refused' : 'dispatch_hit',
        command: result.command,
        owner: result.owner,
      }));
    } else if (!result.matched) {
      logger.debug(formatCompact({
        op: 'dispatch_miss',
        // #1250: a bind message is logged as `绑定 ***` (shape alone, open code or not).
        preview: truncatePreview(redactChatIdentityBindText(input)),
      }));
    }
    return dispatchOutcome(result.menu ? Object.freeze({ ...result,
      value: await commandMenuReply(result, { commands: commands, snapshot: snapshot, conversation: message.conversation, prefix: prefix }),
    }) : result);
  }
}

/**
 * Keep the text and structured views aligned. Falling back to `content` is
 * intentional when an adapter supplies inconsistent segment data.
 *
 * Platforms put a quote (`reply`) segment before the text ("quote a message, then type the
 * command"). Leading quotes are moved after the command text so the command name still
 * matches and a `reply` parameter can still read the quote; `message.replyTo` is untouched.
 */
function hasTextAfterLeadingMentions(segments: readonly Readonly<CommandSegment>[]): boolean {
  let seenMention = false;
  for (const segment of segments) {
    if (segment.type === 'reply') continue;
    if (segment.type === 'mention' || segment.type === 'at') {
      seenMention = true;
      continue;
    }
    return seenMention && segment.type === 'text' && typeof segment.data.text === 'string' && segment.data.text.trim().length > 0;
  }
  return false;
}

/** @internal The text a command is matched against: leading quotes and mentions dropped, trimmed. */
export function normalizeCommandInputText(message: Pick<Message, 'content' | 'segments' | 'conversation'>): string {
  const raw = message.content.trim();
  const segments = message.segments;
  if (segments && hasTextAfterLeadingMentions(segments)) {
    let atStart = true;
    const textParts: string[] = [];
    for (const segment of segments) {
      if (atStart && (segment.type === 'reply' || segment.type === 'mention' || segment.type === 'at')) {
        continue;
      }
      atStart = false;
      if (segment.type === 'text' && typeof segment.data?.text === 'string') {
        textParts.push(segment.data.text);
      }
    }
    const candidate = textParts.join('').trim();
    if (candidate) return candidate;
  }
  if (message.conversation?.kind !== 'private' && /^(?:@\S+\s+)+/u.test(raw)) {
    return raw.replace(/^(?:@\S+\s+)+/u, '').trim();
  }
  return raw;
}

function stripCommandPrefix(
  input: readonly Readonly<CommandSegment>[],
  prefix: string,
): CommandMatchInput | undefined {
  // A clicked quick reply carries its action segment next to the text its user would have typed.
  const segments = input.some(segment => segment.type === 'text') ? input.filter(segment => segment.type !== 'action') : input;
  let pendingPrefix = prefix;
  let atStart = true;
  let trimLeading = true;
  const skipLeadingMentions = hasTextAfterLeadingMentions(segments);
  const result: CommandSegment[] = [];
  const leadingQuotes: CommandSegment[] = [];

  for (const segment of segments) {
    if (!atStart) {
      result.push(segment);
      continue;
    }
    if (segment.type === 'reply') {
      leadingQuotes.push(segment);
      continue;
    }
    if (skipLeadingMentions && (segment.type === 'mention' || segment.type === 'at')) {
      continue;
    }
    if (segment.type !== 'text' || typeof segment.data.text !== 'string') {
      if (pendingPrefix) return undefined;
      atStart = false;
      result.push(segment);
      continue;
    }

    let text = segment.data.text;
    // Match the leading whitespace normalization of message.content without
    // discarding structured arguments when the prefix follows whitespace.
    if (trimLeading) {
      text = text.trimStart();
      if (text) trimLeading = false;
    }
    if (pendingPrefix) {
      if (text.startsWith(pendingPrefix)) {
        text = text.slice(pendingPrefix.length);
        pendingPrefix = '';
      } else if (pendingPrefix.startsWith(text)) {
        pendingPrefix = pendingPrefix.slice(text.length);
        continue;
      } else {
        return undefined;
      }
    }
    text = text.trimStart();
    if (!text) continue;
    atStart = false;
    result.push({ ...segment, data: { ...segment.data, text } });
  }
  return pendingPrefix ? undefined : [...result, ...leadingQuotes];
}
