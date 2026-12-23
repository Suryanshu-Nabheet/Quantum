import { unwrapResult } from "@reduxjs/toolkit";
import { AppDispatch } from "../store";
import { callToolById } from "../thunks/callToolById";
import { streamResponseAfterToolCall } from "../thunks/streamResponseAfterToolCall";
import { runAgentToolBatch } from "agent/common/agentToolBatch";

export type AgentToolCallRef = {
  toolCallId: string;
  name?: string;
};

export function toAgentToolCallRef(call: {
  toolCallId: string;
  toolCall: { function?: { name?: string } };
}): AgentToolCallRef {
  return {
    toolCallId: call.toolCallId,
    name: call.toolCall.function?.name,
  };
}

/** One LLM continuation after parallel tools finish (avoids concurrent streams). */
async function resumeAgentAfterParallelTools(
  dispatch: AppDispatch,
  lastToolCallId: string,
  depth: number,
): Promise<void> {
  if (!lastToolCallId) {
    return;
  }
  unwrapResult(
    await dispatch(
      streamResponseAfterToolCall({
        toolCallId: lastToolCallId,
        depth,
        skipToolMessage: true,
      }),
    ),
  );
}

export async function runParallelToolCalls(
  dispatch: AppDispatch,
  toolCallIds: Array<string | AgentToolCallRef>,
  options: {
    depth: number;
    isAutoApproved: boolean;
    /** Single LLM continuation after every tool in the batch finishes. */
    resumeAgent: boolean;
  },
): Promise<void> {
  const calls = toolCallIds.map((entry) =>
    typeof entry === "string" ? { toolCallId: entry } : entry,
  );
  if (calls.length === 0) {
    return;
  }

  const runOne = async (toolCallId: string) => {
    unwrapResult(
      await dispatch(
        callToolById({
          toolCallId,
          isAutoApproved: options.isAutoApproved,
          depth: options.depth,
          deferAgentContinuation: true,
        }),
      ),
    );
  };

  await runAgentToolBatch(calls, runOne, async () => {
    if (options.resumeAgent) {
      await resumeAgentAfterParallelTools(
        dispatch,
        calls[calls.length - 1].toolCallId,
        options.depth,
      );
    }
  });
}
