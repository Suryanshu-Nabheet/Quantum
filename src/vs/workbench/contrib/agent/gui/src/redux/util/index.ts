import { ContextItem, ToolCallState, ToolStatus } from "workbench/runtime/core/index.js";
import { IHostBridge } from "../../context/HostBridge";
import { ChatHistoryItemWithMessageId } from "../slices/sessionSlice";
import { RootState } from "../store";
import { findCurrentToolCalls, findToolCall } from "workbench/common/agentToolHistory";
export { findCurrentToolCalls as findAllCurToolCalls, findToolCall as findToolCallById };
export { driverOwnsToolBatch } from "workbench/common/agentToolBatch";

/**
 * Finds current tool calls with a specific status.
 *
 * @param chatHistory - The chat history array from Redux state
 * @param status - The tool call status to filter by
 * @returns Array of tool call states with the specified status
 */
export function findAllCurToolCallsByStatus(
  chatHistory: RootState["session"]["history"],
  status: ToolStatus,
): ToolCallState[] {
  return findCurrentToolCalls(chatHistory).filter(
    (toolCall) => toolCall.status === status,
  );
}

export function findChatHistoryItemByToolCallId(
  chatHistory: RootState["session"]["history"],
  toolCallId: string,
): ChatHistoryItemWithMessageId | undefined {
  return chatHistory.findLast(
    (item) =>
      item.message.role === "tool" && item.message.toolCallId === toolCallId,
  );
}

export function logToolUsage(
  toolCallState: ToolCallState,
  accepted: boolean,
  success: boolean,
  messenger: IHostBridge,
  finalOutput?: ContextItem[],
) {}

let fileEditQueue: Promise<void> = Promise.resolve();

export function enqueueFileEdit<T>(task: () => Promise<T>): Promise<T> {
  const run = fileEditQueue.then(task, task);
  fileEditQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const FILE_EDIT_SETTLE_MS = 120_000;

export async function waitForFileEditToSettle(
  getState: () => RootState,
  toolCallId: string,
): Promise<void> {
  if (!getState().session?.history) {
    return;
  }
  const started = Date.now();
  while (Date.now() - started < FILE_EDIT_SETTLE_MS) {
    const tool = findToolCall(getState().session.history, toolCallId);
    if (
      !tool ||
      tool.status === "done" ||
      tool.status === "errored" ||
      tool.status === "canceled"
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("Timed out waiting for the file edit to finish.");
}
