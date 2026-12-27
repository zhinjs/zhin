/**
 * ZhinA2AExecutor — runs inbound A2A tasks via bound ZhinAgent.
 *
 * Supports:
 * - real-time streaming progress & partial artifact updates via `TurnRequest.ports.activity`
 * - `TASK_STATE_INPUT_REQUIRED` interruption and multi-turn resumption
 * - cross-instance propagation (`X-Zhin-Call-Stack`, `X-Zhin-Authority-Ceiling`, `X-Zhin-Remaining-Budget`)
 */
import { randomUUID } from 'node:crypto';
import { TaskState, type Message, type Task } from '@a2a-js/sdk';
import {
  AgentEvent,
  type AgentExecutor,
  type ExecutionEventBus,
  type RequestContext,
} from '@a2a-js/sdk/server';
import type { AgentHostProtocolPort } from '@zhin.js/agent/runtime';
import type { ActivityPort, TurnOutcome, TurnRequest } from '@zhin.js/agent/turn';
import { agentTextMessage, partsToPromptText, textPart } from './a2a-parts.js';
import {
  resolveInboundToolScope,
  resolveInboundTurnNetworkPolicy,
  sanitizeBudget,
  wallTimeSignal,
  type A2aInboundPropagationContext,
  type A2aServerNetworkPolicy,
  type ZhinServerCallContext,
} from './propagation.js';

export interface ZhinA2AExecutorOptions {
  agentName: string;
  protocol: AgentHostProtocolPort;
  networkPolicy?: A2aServerNetworkPolicy;
}

export interface A2aInputRequiredPayload {
  readonly prompt: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

type TurnOutputElement = Extract<TurnOutcome, { status: 'completed' }>['output'][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function outputElementsToText(elements: readonly TurnOutputElement[]): string {
  return elements
    .map((el) => {
      if (el.type === 'text') return el.content || '';
      if (el.type === 'message') {
        return el.segments
          .map((seg) => (seg.type === 'text' ? String((seg.data as { text?: unknown }).text ?? '') : ''))
          .filter(Boolean)
          .join('');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

function buildInitialHistory(requestContext: RequestContext): Message[] {
  const existing = requestContext.task?.history ? [...requestContext.task.history] : [];
  if (!existing.some((msg) => msg.messageId === requestContext.userMessage.messageId)) {
    existing.push(requestContext.userMessage);
  }
  return existing;
}

function initialTask(requestContext: RequestContext, agentName: string): Task {
  return {
    id: requestContext.taskId,
    contextId: requestContext.contextId,
    status: {
      state: TaskState.TASK_STATE_WORKING,
      message: undefined,
      timestamp: new Date().toISOString(),
    },
    artifacts: requestContext.task?.artifacts ? [...requestContext.task.artifacts] : [],
    history: buildInitialHistory(requestContext),
    metadata: {
      ...(requestContext.task?.metadata ?? {}),
      zhinAgent: agentName,
    },
  };
}

function extractInputRequiredData(data: unknown): A2aInputRequiredPayload {
  if (typeof data === 'string') {
    return { prompt: data };
  }
  if (!isRecord(data)) {
    return { prompt: 'Additional input is required to continue.' };
  }
  const prompt =
    (typeof data.prompt === 'string' && data.prompt)
    || (typeof data.question === 'string' && data.question)
    || (typeof data.message === 'string' && data.message)
    || (typeof data.text === 'string' && data.text)
    || 'Additional input is required to continue.';
  const metadata = isRecord(data.metadata) ? data.metadata : data;
  return {
    prompt,
    ...(Object.keys(metadata).length > 0 ? { metadata: Object.freeze({ ...metadata }) } : {}),
  };
}

function extractActivityText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (!isRecord(data)) return '';
  for (const key of ['message', 'text', 'content', 'step', 'status', 'summary', 'tool']) {
    const val = data[key];
    if (typeof val === 'string' && val.trim()) return val;
  }
  return '';
}

function extractOutcomeInputRequired(outcome: TurnOutcome): A2aInputRequiredPayload | undefined {
  const raw = outcome as unknown as Record<string, unknown>;
  if (raw.status === 'input-required' || raw.status === 'input_required') {
    return extractInputRequiredData(raw);
  }
  if (raw.inputRequired !== undefined) {
    return extractInputRequiredData(raw.inputRequired);
  }
  if (outcome.status === 'failed') {
    const code = outcome.error.code;
    if (code === 'input_required' || code === 'INPUT_REQUIRED' || code === 'clarification_required') {
      return {
        prompt: outcome.error.message,
        metadata: Object.freeze({ code }),
      };
    }
    return undefined;
  }
  if (outcome.status === 'completed') {
    for (const element of outcome.output) {
      const el = element as unknown as Record<string, unknown>;
      if (
        el.type === 'input_required'
        || el.type === 'input-required'
        || el.type === 'clarification'
        || el.type === 'question'
      ) {
        return extractInputRequiredData(el);
      }
      if (el.type === 'data' && isRecord(el.data) && el.data.inputRequired !== undefined) {
        return extractInputRequiredData(el.data.inputRequired);
      }
    }
  }
  return undefined;
}

function extractPropagation(requestContext: RequestContext): A2aInboundPropagationContext | undefined {
  const ctx = requestContext.context as Partial<ZhinServerCallContext> | undefined;
  const ctxProp = ctx?.zhinPropagation;
  if (ctxProp && (ctxProp.callStack.length > 0 || ctxProp.authorityCeiling || ctxProp.remainingBudget)) {
    return ctxProp;
  }
  const msgMeta = requestContext.userMessage.metadata;
  if (isRecord(msgMeta) && isRecord(msgMeta.zhin)) {
    const zhin = msgMeta.zhin;
    const callStack = Array.isArray(zhin.callStack)
      ? Object.freeze(zhin.callStack.filter((item): item is string => typeof item === 'string' && item.length > 0))
      : Object.freeze([] as string[]);
    const authorityCeiling = isRecord(zhin.authorityCeiling)
      ? Object.freeze({ ...zhin.authorityCeiling })
      : undefined;
    const remainingBudget = isRecord(zhin.remainingBudget)
      ? Object.freeze({ ...zhin.remainingBudget })
      : undefined;
    if (callStack.length === 0 && !authorityCeiling && !remainingBudget) {
      return undefined;
    }
    return Object.freeze({
      callStack,
      ...(authorityCeiling ? { authorityCeiling } : {}),
      ...(remainingBudget ? { remainingBudget } : {}),
    });
  }
  return undefined;
}

function buildTurnNetworkPolicy(
  propagation: A2aInboundPropagationContext | undefined,
  serverNetworkPolicy?: A2aServerNetworkPolicy,
): NonNullable<TurnRequest['policy']['network']> {
  return resolveInboundTurnNetworkPolicy(propagation?.authorityCeiling, serverNetworkPolicy);
}

export class ZhinA2AExecutor implements AgentExecutor {
  private readonly running = new Map<string, { abort: AbortController; contextId: string }>();

  constructor(private readonly options: ZhinA2AExecutorOptions) {}

  async execute(requestContext: RequestContext, eventBus: ExecutionEventBus): Promise<void> {
    const binding = this.options.protocol.listBindings()
      .find((entry) => entry.name === this.options.agentName);
    if (!binding) {
      const failed: Task = {
        ...initialTask(requestContext, this.options.agentName),
        status: {
          state: TaskState.TASK_STATE_FAILED,
          message: agentTextMessage(
            randomUUID(),
            requestContext.contextId,
            `Agent "${this.options.agentName}" not ready`,
            requestContext.taskId,
          ),
          timestamp: new Date().toISOString(),
        },
      };
      eventBus.publish(AgentEvent.task(failed));
      eventBus.finished();
      return;
    }

    const task = initialTask(requestContext, this.options.agentName);
    eventBus.publish(AgentEvent.task(task));
    const abort = new AbortController();
    this.running.set(requestContext.taskId, { abort, contextId: requestContext.contextId });

    const prompt = partsToPromptText(requestContext.userMessage.parts);
    const progressArtifactId = randomUUID();
    let pendingInputRequired: A2aInputRequiredPayload | undefined;

    const activity: ActivityPort = {
      publish: (event) => {
        if (abort.signal.aborted) return;
        const type = event.type;
        if (type === 'input_required' || type === 'input-required' || type === 'clarification_required') {
          pendingInputRequired = extractInputRequiredData(event.data);
          return;
        }
        if (type === 'text' || type === 'chunk' || type === 'artifact') {
          const chunk = extractActivityText(event.data);
          if (!chunk) return;
          eventBus.publish(AgentEvent.artifactUpdate({
            taskId: task.id,
            contextId: task.contextId,
            artifact: {
              artifactId: progressArtifactId,
              name: 'progress',
              description: '',
              parts: [textPart(chunk)],
              metadata: isRecord(event.data) ? event.data : undefined,
              extensions: [],
            },
            append: true,
            lastChunk: false,
            metadata: undefined,
          }));
          return;
        }
        if (
          type === 'progress'
          || type === 'status'
          || type === 'working'
          || type === 'step'
          || type === 'tool_start'
          || type === 'tool_result'
        ) {
          const text = extractActivityText(event.data);
          eventBus.publish(AgentEvent.statusUpdate({
            taskId: task.id,
            contextId: task.contextId,
            status: {
              state: TaskState.TASK_STATE_WORKING,
              message: text
                ? agentTextMessage(randomUUID(), requestContext.contextId, text, task.id)
                : undefined,
              timestamp: new Date().toISOString(),
            },
            metadata: isRecord(event.data) ? event.data : { activityType: type },
          }));
        }
      },
    };

    try {
      const outcome = await this.options.protocol.execute(
        this.options.agentName,
        createA2aTurnRequest(requestContext, prompt, abort.signal, activity, this.options.networkPolicy),
      );
      if (abort.signal.aborted) return;

      const inputRequired = pendingInputRequired ?? extractOutcomeInputRequired(outcome);
      if (inputRequired) {
        const inputMeta: Record<string, unknown> = {
          inputRequired: {
            prompt: inputRequired.prompt,
            ...(inputRequired.metadata ?? {}),
          },
          ...(inputRequired.metadata ?? {}),
        };
        eventBus.publish(AgentEvent.statusUpdate({
          taskId: task.id,
          contextId: task.contextId,
          status: {
            state: TaskState.TASK_STATE_INPUT_REQUIRED,
            message: agentTextMessage(
              randomUUID(),
              requestContext.contextId,
              inputRequired.prompt,
              task.id,
              inputMeta,
            ),
            timestamp: new Date().toISOString(),
          },
          metadata: inputMeta,
        }));
        return;
      }

      const output = completedOutput(outcome);
      const resultText = outputElementsToText(output)
        || '（A2A 任务已完成，Agent 未返回文本）';

      eventBus.publish(AgentEvent.artifactUpdate({
        taskId: task.id,
        contextId: task.contextId,
        artifact: {
          artifactId: randomUUID(),
          name: 'result',
          description: '',
          parts: [textPart(resultText)],
          metadata: undefined,
          extensions: [],
        },
        append: false,
        lastChunk: true,
        metadata: undefined,
      }));

      eventBus.publish(AgentEvent.statusUpdate({
        taskId: task.id,
        contextId: task.contextId,
        status: {
          state: TaskState.TASK_STATE_COMPLETED,
          message: agentTextMessage(
            randomUUID(),
            requestContext.contextId,
            resultText,
            task.id,
          ),
          timestamp: new Date().toISOString(),
        },
        metadata: undefined,
      }));
    } catch (err) {
      // cancelTask owns the A2A cancelled terminal. The canonical turn still
      // settles under the same AbortSignal, but must not publish a second
      // failed terminal after cancellation.
      if (abort.signal.aborted) return;
      const errorText = err instanceof Error ? err.message : String(err);
      eventBus.publish(AgentEvent.statusUpdate({
        taskId: task.id,
        contextId: task.contextId,
        status: {
          state: TaskState.TASK_STATE_FAILED,
          message: agentTextMessage(
            randomUUID(),
            requestContext.contextId,
            errorText,
            task.id,
          ),
          timestamp: new Date().toISOString(),
        },
        metadata: undefined,
      }));
    } finally {
      this.running.delete(requestContext.taskId);
      eventBus.finished();
    }
  }

  async cancelTask(taskId: string, eventBus: ExecutionEventBus): Promise<void> {
    const entry = this.running.get(taskId);
    entry?.abort.abort(new Error(`A2A task cancelled: ${taskId}`));
    this.running.delete(taskId);
    eventBus.publish(AgentEvent.statusUpdate({
      taskId,
      contextId: entry?.contextId ?? '',
      status: {
        state: TaskState.TASK_STATE_CANCELED,
        message: undefined,
        timestamp: new Date().toISOString(),
      },
      metadata: undefined,
    }));
    eventBus.finished();
  }
}

function createA2aTurnRequest(
  context: RequestContext,
  text: string,
  signal: AbortSignal,
  activity: ActivityPort,
  serverNetworkPolicy?: A2aServerNetworkPolicy,
): TurnRequest {
  const propagation = extractPropagation(context);
  const network = buildTurnNetworkPolicy(propagation, serverNetworkPolicy);
  const { wallMs, ...budget } = sanitizeBudget(propagation?.remainingBudget) ?? {};
  const allowance = {
    ...(propagation?.authorityCeiling ? { tools: resolveInboundToolScope(propagation.authorityCeiling.tools) } : {}),
    ...(Object.keys(budget).length > 0 ? { budget: Object.freeze(budget) } : {}),
  };
  const msgMeta = context.userMessage.metadata;
  const inputMetadata = propagation || msgMeta
    ? Object.freeze({
        ...(isRecord(msgMeta) ? msgMeta : {}),
        ...(propagation ? { zhin: propagation } : {}),
      })
    : undefined;

  return Object.freeze({
    identity: Object.freeze({ traceId: context.taskId, turnId: randomUUID() }),
    origin: Object.freeze({ kind: 'a2a' as const, taskId: context.taskId }),
    intent: Object.freeze({ kind: 'new' as const }),
    principal: Object.freeze({ subjectId: 'a2a-client', roles: Object.freeze(['user']) }),
    input: Object.freeze({
      text,
      ...(inputMetadata ? { metadata: inputMetadata } : {}),
    }),
    session: Object.freeze({ key: `a2a:${context.contextId}` }),
    policy: Object.freeze({
      permissions: Object.freeze(['user']),
      unattended: true,
      network,
      ...(Object.keys(allowance).length > 0 ? { allowance: Object.freeze(allowance) } : {}),
    }),
    signal: wallMs === undefined ? signal : AbortSignal.any([signal, wallTimeSignal(wallMs)]),
    ports: Object.freeze({ activity }),
  });
}

function completedOutput(outcome: TurnOutcome): readonly TurnOutputElement[] {
  if (outcome.status === 'completed') return outcome.output;
  if (outcome.status === 'failed') throw new Error(outcome.error.message);
  if (outcome.status === 'cancelled') throw new Error(outcome.reason);
  throw new Error(`Agent budget exceeded: ${outcome.budget}`);
}
