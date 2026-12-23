import { ContextItem, ContextWindowUsage, PromptLog, RuleMetadata, Tool, ToolCallDelta } from "workbench/runtime/core/index.js";
import type { IAgentSessionStore } from "workbench/common/agentSessionStore";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  addPromptCompletionPair,
  updateToolCallOutput,
  errorToolCall,
  recoverMarkdownJsonToolCallOnLastAssistant,
  resetNextCodeBlockToApplyIndex,
  setActive,
  setAgentStepDepth,
  setAppliedRulesAtIndex,
  setContextPercentage,
  setContextUsage,
  setInlineErrorMessage,
  setIsPruned,
  setToolGenerated,
  setInactive,
  streamUpdate,
} from "../slices/sessionSlice";
import { AppDispatch, RootState } from "../store";

/**
 * Redux-backed implementation of the driver-facing session store. The
 * adapter only forwards to reducers — it holds no state of its own — so
 * behavior is identical to the pre-adapter dispatch calls.
 */
export class ReduxAgentSessionStore implements IAgentSessionStore {
  constructor(
    private readonly dispatch: AppDispatch,
    private readonly getState: () => RootState,
  ) {}

  get session() {
    const s = this.getState().session;
    return {
      id: s.id,
      history: s.history,
      isStreaming: s.isStreaming,
      streamEpoch: s.streamEpoch ?? 0,
      streamAborter: s.streamAborter,
      todos: s.todos ?? [],
      mode: s.mode,
      hasReasoningEnabled: s.hasReasoningEnabled,
      planBrief: s.planBrief,
      isPruned: s.isPruned,
    };
  }

  get config() {
    const state = this.getState();
    return {
      selectedChatModel: selectSelectedChatModel(state),
      tools: state.config.config.tools as Tool[],
      ui: state.config.config.ui,
    };
  }

  setActive(): void {
    this.dispatch(setActive());
  }

  setInactive(): void {
    this.dispatch(setInactive());
  }

  setInlineErrorMessage(
    message: "out-of-context" | "max-agent-steps" | undefined,
  ): void {
    this.dispatch(setInlineErrorMessage(message));
  }

  setAgentStepDepth(depth: number): void {
    this.dispatch(setAgentStepDepth(depth));
  }

  setContextUsage(usage: {
    percentage: number | undefined;
    usage: ContextWindowUsage | undefined;
  }): void {
    if (usage.percentage !== undefined) {
      this.dispatch(setContextPercentage(usage.percentage));
    }
    this.dispatch(
      setContextUsage(
        usage.usage
          ? {
              ...usage.usage,
              modelKey: usage.usage.modelKey,
            }
          : undefined,
      ),
    );
  }

  setIsPruned(pruned: boolean): void {
    this.dispatch(setIsPruned(pruned));
  }

  addPromptCompletionPair(logs: PromptLog[]): void {
    this.dispatch(addPromptCompletionPair(logs));
  }

  streamUpdate(chunks: import("workbench/runtime/core/index.js").ChatMessage[]): void {
    this.dispatch(streamUpdate(chunks));
  }

  errorToolCall(toolCallId: string, output?: ContextItem[]): void {
    this.dispatch(errorToolCall({ toolCallId, output }));
  }

  updateToolCallOutput(toolCallId: string, contextItems: ContextItem[]): void {
    this.dispatch(updateToolCallOutput({ toolCallId, contextItems }));
  }

  setToolGenerated(toolCallId: string): void {
    this.dispatch(
      setToolGenerated({
        toolCallId,
        tools: this.getState().config.config.tools as Tool[],
      }),
    );
  }

  resetNextCodeBlockToApplyIndex(): void {
    this.dispatch(resetNextCodeBlockToApplyIndex());
  }

  setAppliedRulesAtIndex(
    appliedRuleIndex: number,
    appliedRules: RuleMetadata[],
  ): void {
    this.dispatch(
      setAppliedRulesAtIndex({ index: appliedRuleIndex, appliedRules }),
    );
  }

  recoverMarkdownJsonToolCallOnLastAssistant(recovered: ToolCallDelta): void {
    this.dispatch(recoverMarkdownJsonToolCallOnLastAssistant(recovered));
  }
}

/** Build the store adapter lazily from live dispatch/getState. */
export function createReduxAgentSessionStore(
  dispatch: AppDispatch,
  getState: () => RootState,
): IAgentSessionStore {
  return new ReduxAgentSessionStore(dispatch, getState);
}
