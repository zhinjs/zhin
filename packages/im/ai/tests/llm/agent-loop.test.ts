import { z } from 'zod';
import { SyntheticCompletionRuntime } from '../helpers/synthetic-completion-runtime.js';
import { describe, it, expect, beforeEach } from "vitest";
import {
  agentLoop,
  agentContextFrom,
  createAssistantMessageEventStream,
  createUserMessage,
  EMPTY_TOKEN_USAGE,
  type AssistantMessage,
  type LlmTool,
} from "../../src/llm/index.js";
import { agentLoop as runLoop } from "../../src/llm/agent-loop.js";

describe("agentLoop", () => {
  let runtime: SyntheticCompletionRuntime;
  const echoTool: LlmTool = {
    name: "echo",
    description: "echo",
    parameters: z.object({ message: z.string() }),
  };

  beforeEach(() => {
    runtime = new SyntheticCompletionRuntime();
    runtime.registerProvider("test", { sdk: "openai" }, ["mock"]);
    runtime.registerApiProvider({
      api: "ai-sdk",
      stream(_model, context) {
        const last = context.messages.at(-1);
        const userText =
          last?.role === "user"
            ? last.content.find((b) => b.type === "text")?.text ?? ""
            : "";

        const hasToolResults = context.messages.some(
          (m) => m.role === "toolResult"
        );
        if (
          !hasToolResults &&
          context.tools?.length &&
          userText.startsWith("tool:")
        ) {
          const message: AssistantMessage = {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                id: "call_1",
                name: "echo",
                arguments: { message: userText.slice(5) },
              },
            ],
            api: "ai-sdk",
            provider: "test",
            model: "mock",
            usage: EMPTY_TOKEN_USAGE,
            stopReason: "toolCalls",
            timestamp: Date.now(),
          };
          return createAssistantMessageEventStream(async (push) => {
            push({ type: "done", message });
            return message;
          });
        }

        const reply = hasToolResults
          ? `done:${context.messages
              .filter((m) => m.role === "toolResult")
              .map((m) =>
                m.role === "toolResult"
                  ? m.content[0]?.type === "text"
                    ? m.content[0].text
                    : ""
                  : ""
              )
              .join("")}`
          : userText;

        const message: AssistantMessage = {
          role: "assistant",
          content: [{ type: "text", text: reply }],
          api: "mock",
          provider: "test",
          model: "mock",
          usage: EMPTY_TOKEN_USAGE,
          stopReason: "stop",
          timestamp: Date.now(),
        };
        return createAssistantMessageEventStream(async (push) => {
          push({ type: "done", message });
          return message;
        });
      },
    });
  });

  it("single iteration when no tools (maxIterations=1)", async () => {
    const model = runtime.model("test", "mock");
    const events = [];
    for await (const event of runLoop(
      createUserMessage("hello"),
      agentContextFrom({ systemPrompt: "sys", messages: [], tools: [] }),
      { model, transport: runtime, maxIterations: 1 }
    )) {
      events.push(event.type);
    }
    expect(events).toContain("agent_end");
    expect(events).toContain("turn_end");
  });

  it("executes tool call then completes", async () => {
    const model = runtime.model("test", "mock");
    const events = [];
    for await (const event of runLoop(
      createUserMessage("tool:ping"),
      agentContextFrom({
        systemPrompt: "sys",
        messages: [],
        tools: [echoTool],
      }),
      {
        model,
        transport: runtime,
        maxIterations: 4,
        executeTool: async (call) => ({
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: call.arguments.message as string }],
          isError: false,
          timestamp: Date.now(),
        }),
      }
    )) {
      events.push(event.type);
    }
    expect(events.filter((t) => t === "tool_execution_end")).toHaveLength(1);
    expect(events).toContain("agent_end");
  });

  it("attributes a tool execution to the latest participant message", async () => {
    const model = runtime.model("test", "mock");
    let causedBy: unknown;
    for await (const _event of runLoop(
      createUserMessage(
        "tool:ping",
        undefined,
        1,
        {
          subjectId: "bob-id",
          displayName: "Bob",
          roles: ["trusted"],
          scope: "group",
        },
        { turnId: "turn-bob", intent: "steer", targetTurnId: "turn-alice" }
      ),
      agentContextFrom({
        systemPrompt: "sys",
        messages: [],
        tools: [echoTool],
      }),
      {
        model,
        transport: runtime,
        maxIterations: 4,
        executeTool: async (call, _tools, _signal, context) => {
          causedBy = context;
          return {
            role: "toolResult",
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: "text", text: "ok" }],
            isError: false,
            timestamp: Date.now(),
          };
        },
      }
    )) {
      // consume the authoritative stream
    }

    expect(causedBy).toEqual({
      principal: {
        subjectId: "bob-id",
        displayName: "Bob",
        roles: ["trusted"],
        scope: "group",
      },
      turn: { turnId: "turn-bob", intent: "steer", targetTurnId: "turn-alice" },
    });
  });

  it("does not drain queued follow-up messages when aborted", async () => {
    const model = runtime.model("test", "mock");
    const controller = new AbortController();
    controller.abort();
    const queue = [createUserMessage("queued-follow-up")];
    let followUpCalls = 0;

    for await (const _event of runLoop(
      createUserMessage("hello"),
      agentContextFrom({ systemPrompt: "sys", messages: [], tools: [] }),
      {
        model,
        transport: runtime,
        getFollowUpMessages: async () => {
          followUpCalls += 1;
          return queue.splice(0, 1);
        },
      },
      controller.signal,
    )) {
      // consume
    }

    expect(followUpCalls).toBe(0);
    expect(queue).toHaveLength(1);
  });

  it("processes follow-up batches iteratively and preserves history across batches", async () => {
    const model = runtime.model("test", "mock");
    const seenUserTextsPerCall: string[][] = [];
    const customRuntime = new SyntheticCompletionRuntime();
    customRuntime.registerProvider("test", { sdk: "openai" }, ["mock"]);
    customRuntime.registerApiProvider({
      api: "ai-sdk",
      stream(_model, context) {
        const users = context.messages
          .filter((m) => m.role === "user")
          .map((m) => m.content.find((b) => b.type === "text")?.text ?? "");
        seenUserTextsPerCall.push(users);
        const message: AssistantMessage = {
          role: "assistant",
          content: [{ type: "text", text: `reply:${users.at(-1)}` }],
          api: "mock",
          provider: "test",
          model: "mock",
          usage: EMPTY_TOKEN_USAGE,
          stopReason: "stop",
          timestamp: Date.now(),
        };
        return createAssistantMessageEventStream(async (push) => {
          push({ type: "done", message });
          return message;
        });
      },
    });

    const batches = [
      [createUserMessage("follow-1")],
      [createUserMessage("follow-2")],
    ];
    const events: string[] = [];
    let endMessages: unknown[] = [];

    for await (const event of runLoop(
      createUserMessage("initial"),
      agentContextFrom({ systemPrompt: "sys", messages: [], tools: [] }),
      {
        model,
        transport: customRuntime,
        getFollowUpMessages: async () => batches.shift() ?? [],
      },
    )) {
      events.push(event.type);
      if (event.type === "agent_end") {
        endMessages = event.messages;
      }
    }

    expect(events.filter((e) => e === "agent_start")).toHaveLength(1);
    expect(events.filter((e) => e === "agent_end")).toHaveLength(1);
    expect(seenUserTextsPerCall).toEqual([
      ["initial"],
      ["initial", "follow-1"],
      ["initial", "follow-1", "follow-2"],
    ]);
    expect(endMessages).toHaveLength(5);
  });
});
