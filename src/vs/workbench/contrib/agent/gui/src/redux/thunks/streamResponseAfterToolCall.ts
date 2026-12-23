import { createAsyncThunk } from "@reduxjs/toolkit";
import { selectCurrentToolCalls } from "../selectors/selectToolCalls";
import {
  resetNextCodeBlockToApplyIndex,
  setActive,
} from "../slices/sessionSlice";
import { ThunkApiType } from "../store";
import { runAgentDriver } from "./streamModelTurn";
import { createReduxAgentSessionStore } from "../util/reduxAgentSessionStore";
import { streamThunkWrapper } from "./streamThunkWrapper";
import { appendToolResultMessage } from "../util/toolResultMessages";

import { canResumeAfterToolCall } from "workbench/common/agentToolHistory";

const resumingToolCalls = new Set<string>();

export const streamResponseAfterToolCall = createAsyncThunk<
  void,
  { toolCallId: string; depth?: number; skipToolMessage?: boolean },
  ThunkApiType
>(
  "chat/streamAfterToolCall",
  async (
    { toolCallId, depth = 0, skipToolMessage = false },
    { dispatch, extra, getState },
  ) => {
    if (resumingToolCalls.has(toolCallId)) {
      return;
    }
    resumingToolCalls.add(toolCallId);
    try {
      await dispatch(
      streamThunkWrapper(async () => {
        const state = getState();
        const currentToolCalls = selectCurrentToolCalls(state);
        const toolCallState = currentToolCalls.find(
          (tc) => tc.toolCallId === toolCallId,
        );

        if (!toolCallState) {
          return;
        }

        dispatch(resetNextCodeBlockToApplyIndex());

        if (!skipToolMessage) {
          appendToolResultMessage(
            dispatch,
            getState().session.history,
            toolCallId,
          );
        }

        if (
          !canResumeAfterToolCall(
            getState().session.history,
            toolCallId,
            getState().config.config.ui?.resumeAfterToolRejection,
          )
        ) {
          return;
        }

        if (!getState().session.isStreaming) {
          dispatch(setActive());
        }

        // The driver serializes each LLM stream through the stream lock itself.
        // Do not wrap the driver in the lock here: the lock is not reentrant and
        // the driver would wait on the lock this call already holds.
        await runAgentDriver({
          depth: depth + 1,
          store: createReduxAgentSessionStore(dispatch, getState),
          dispatch,
          extra,
          getState,
        });
      }),
      );
    } finally {
      resumingToolCalls.delete(toolCallId);
    }
  },
);
