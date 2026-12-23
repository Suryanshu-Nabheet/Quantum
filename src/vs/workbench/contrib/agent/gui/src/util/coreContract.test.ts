import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  AssistantChatMessage,
  ChatHistoryItem,
  ChatMessage,
  PromptLog,
  Session,
  ToolCall,
  ToolCallDelta,
  ToolCallState,
  ToolStatus,
} from "workbench/runtime/core/index.js";
import type { ChatHistoryItemWithMessageId } from "../redux/slices/sessionSlice";

/**
 * Locks the hand-maintained core/index.d.ts contract to the shapes the GUI
 * and the native runtime actually exchange. These declarations are not
 * generated from source, so a renamed field in a producer would otherwise
 * surface only as a runtime bug inside a live agent turn. If one of these
 * assertions fails after editing core or the .d.ts, update the declaration
 * and its consumers together.
 */

describe("chat message contract", () => {
  it("accepts the message shapes the stream produces", () => {
    expectTypeOf<AssistantChatMessage["role"]>().toEqualTypeOf<"assistant">();
    expectTypeOf<ToolCall["type"]>().toEqualTypeOf<"function">();
  });

  it("keeps tool call deltas optional in every field", () => {
    const delta: ToolCallDelta = {};
    expect(delta.id).toBeUndefined();
    expectTypeOf<ToolCallDelta["function"]>().toMatchTypeOf<
      { name?: string; arguments?: string } | undefined
    >();
  });

  it("narrows message roles to the declared union", () => {
    const roles: Array<ChatMessage["role"]> = [
      "user",
      "assistant",
      "thinking",
      "system",
      "tool",
    ];
    // @ts-expect-error roles outside the union must be rejected
    const invalid: Array<ChatMessage["role"]> = [...roles, "function"];
    expect(invalid.length).toBe(roles.length + 1);
  });
});

describe("session history contract", () => {
  it("extends the core history item with only the message id", () => {
    const item: ChatHistoryItemWithMessageId = {
      message: { role: "user", content: "hi", id: "m1" },
      contextItems: [],
    };
    // The GUI id must stay an additive field: a core item with no id
    // still satisfies the extended type's base.
    const plain: ChatHistoryItem = {
      message: { role: "user", content: "hi" },
      contextItems: [],
    };
    expect((plain.message as { id?: string }).id).toBeUndefined();
    expectTypeOf<ChatHistoryItemWithMessageId["message"]>().toEqualTypeOf<
      ChatMessage & { id: string }
    >();
  });

  it("tracks tool calls through the declared statuses", () => {
    const statuses: Array<ToolStatus> = [
      "generating",
      "generated",
      "calling",
      "errored",
      "done",
      "canceled",
    ];
    // @ts-expect-error unknown statuses must be rejected
    const invalid: Array<ToolStatus> = [...statuses, "running"];
    expect(invalid.length).toBe(statuses.length + 1);
  });

  it("keeps tool call state reachable from history items", () => {
    const state: ToolCallState = {
      toolCallId: "call-1",
      toolCall: { id: "call-1", type: "function", function: { name: "read_file", arguments: "{}" } },
      status: "done",
      parsedArgs: {},
    };
    const item: ChatHistoryItem = {
      message: { role: "assistant", content: "" },
      contextItems: [],
      toolCallStates: [state],
    };
    expect(item.toolCallStates?.[0].toolCallId).toBe("call-1");
  });
});

describe("session persistence contract", () => {
  it("round-trips the fields the history manager writes", () => {
    const session: Session = {
      sessionId: "s1",
      title: "Session",
      workspaceDirectory: "file:///ws",
      history: [],
    };
    expect(session.history).toEqual([]);
    expectTypeOf<Session["sessionId"]>().toEqualTypeOf<string>();
    expectTypeOf<Session["history"]>().toEqualTypeOf<ChatHistoryItem[]>();
  });

  it("keeps prompt logs attachable to history items", () => {
    const item: ChatHistoryItem = {
      message: { role: "assistant", content: "ok" },
      contextItems: [],
      promptLogs: [],
    };
    expect(item.promptLogs).toEqual([]);
    expectTypeOf<PromptLog>().toMatchTypeOf<{ prompt: string; completion: string }>();
  });
});
