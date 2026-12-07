import {
  ArrowDownIcon,
  ChatBubbleOvalLeftIcon,
} from "@heroicons/react/24/outline";
import { Editor, JSONContent } from "@tiptap/react";
import { ChatHistoryItem, InputModifiers, TodoItem } from "core";
import {
  chatMessageHasText,
  renderChatMessage,
} from "core/util/messageContent";
import {
  type CSSProperties,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorBoundary } from "react-error-boundary";
import styled from "styled-components";
import { Button, lightGray, vscBackground } from "../../components";
import { useFindWidget } from "../../components/find/FindWidget";
import TimelineItem from "../../components/gui/TimelineItem";

import ThinkingBlockPeek from "../../components/mainInput/belowMainInput/ThinkingBlockPeek";
import AgentInputBox from "../../components/mainInput/AgentInputBox";
import { ShinyLoading } from "../../components/mainInput/ShinyLoading";
import StepContainer from "../../components/StepContainer";
import { TabBar } from "../../components/TabBar/TabBar";
import { TaskList } from "../../components/ui/task-list";
import { HostBridgeContext } from "../../context/HostBridge";
import { useWebviewListener } from "../../hooks/useWebviewListener";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { selectStreamingStatus } from "../../redux/selectors";
import {
  selectDoneApplyStates,
  selectPendingToolCalls,
} from "../../redux/selectors/selectToolCalls";
import {
  cancelToolCall,
  ChatHistoryItemWithMessageId,
  enqueueMessage,
  newSession,
  resetTodosForNewRequest,
  updateToolCallOutput,
} from "../../redux/slices/sessionSlice";
import { streamEditThunk } from "../../redux/thunks/edit";

import { streamResponseThunk } from "../../redux/thunks/streamResponse";
import { waitForAgentDriver } from "../../redux/thunks/streamModelTurn";
import { cancelStream } from "../../redux/thunks/cancelStream";
import { ToolCallDiv } from "./ToolCallDiv";

import { useStore } from "react-redux";

import { FatalErrorIndicator } from "../../components/config/FatalErrorNotice";
import InlineErrorMessage from "../../components/mainInput/InlineErrorMessage";
import { setDialogMessage, setShowDialog } from "../../redux/slices/uiSlice";
import { RootState } from "../../redux/store";
import {
  CHAT_HISTORY_STACK_CLASS,
  CHAT_SURFACE_CLASS,
  CHAT_TURN_GAP_CLASS,
} from "../../styles/chatLayout";
import { getFontSize } from "../../util";
import { EmptyChatBody } from "./EmptyChatBody";
import { useAutoScroll } from "./useAutoScroll";
import { editorPreview } from "../../redux/util/messageQueue";
import { scheduleDebouncedSessionSave } from "../../redux/util/debouncedSessionSave";
import { v4 as uuidv4 } from "uuid";

// Helper function to find the index of the latest conversation summary
function findLatestSummaryIndex(history: ChatHistoryItem[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary) {
      return i;
    }
  }
  return -1; // No summary found
}

const StepsDiv = styled.div`
  position: relative;
  background-color: transparent;

  min-width: 0;
  overflow-x: hidden;

  /* Only a real thread needs room under the last line. An empty chat stays flush. */
  &.has-thread {
    padding-bottom: 96px;
  }

  & > * {
    position: relative;
  }

  .thread-message {
    margin: 0;
  }
`;

export const MAIN_EDITOR_INPUT_ID = "main-editor-input";

// Stable references so memoized timeline rows can skip re-rendering.
const ASSISTANT_TIMELINE_ICON = (
  <ChatBubbleOvalLeftIcon width="16px" height="16px" />
);
const NOOP_TIMELINE_TOGGLE = () => {};

// Memoized so unchanged assistant rows skip re-rendering their StepContainer
// subtree while the tail row streams. Props are primitives or stable item refs.
const AssistantMessageRow = memo(function AssistantMessageRow({
  index,
  item,
  isLast,
  inProgress,
  latestSummaryIndex,
  open,
}: {
  index: number;
  item: ChatHistoryItemWithMessageId;
  isLast: boolean;
  inProgress: boolean;
  latestSummaryIndex: number;
  open: boolean;
}) {
  return (
    <TimelineItem
      item={item}
      iconElement={ASSISTANT_TIMELINE_ICON}
      open={open}
      onToggle={NOOP_TIMELINE_TOGGLE}
    >
      <StepContainer
        index={index}
        isLast={isLast}
        inProgress={inProgress}
        item={item}
        latestSummaryIndex={latestSummaryIndex}
      />
    </TimelineItem>
  );
});

/** Index of the most recent user input, or -1 when there is none. */
export function lastUserInputIndex(
  history: ChatHistoryItemWithMessageId[],
): number {
  for (let index = history.length - 1; index >= 0; index--) {
    if (history[index].message.role === "user") {
      return index;
    }
  }
  return -1;
}

/** First todo list of each ask. Later edits stay on the composer list. */
export function frozenTurnTodosByIndex(
  history: ChatHistoryItemWithMessageId[],
): (TodoItem[] | undefined)[] {
  const todosByIndex: (TodoItem[] | undefined)[] = new Array(history.length);
  let turnStart = 0;

  while (turnStart < history.length) {
    let turnEnd = turnStart + 1;
    while (
      turnEnd < history.length &&
      history[turnEnd].message.role !== "user"
    ) {
      turnEnd++;
    }

    for (let index = turnStart; index < turnEnd; index++) {
      const snapshot = history[index].toolCallStates?.find(
        (state) => state.todosSnapshot?.length,
      )?.todosSnapshot;
      if (snapshot?.length) {
        todosByIndex[index] = snapshot;
        break;
      }
    }

    turnStart = turnEnd;
  }

  return todosByIndex;
}

function fallbackRender({ error, resetErrorBoundary }: any) {
  // Call resetErrorBoundary() to reset the error boundary and retry the render.

  return (
    <div
      role="alert"
      className="px-2"
      style={{ backgroundColor: vscBackground }}
    >
      <p>Something went wrong:</p>
      <pre style={{ color: "red" }}>{error.message}</pre>
      <pre style={{ color: lightGray }}>{error.stack}</pre>

      <div className="text-center">
        <Button onClick={resetErrorBoundary}>Restart</Button>
      </div>
    </div>
  );
}

export function Chat() {
  const chatFontSize = getFontSize();
  const dispatch = useAppDispatch();
  const hostBridge = useContext(HostBridgeContext);
  const reduxStore = useStore<RootState>();
  const showSessionTabs = useAppSelector(
    (store) => store.config.config.ui?.showSessionTabs,
  );
  const isStreaming = useAppSelector((state) => state.session.isStreaming);
  const [stepsOpen] = useState<(boolean | undefined)[]>([]);
  const mainTextInputRef = useRef<HTMLInputElement>(null);
  const stepsDivRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const history = useAppSelector((state) => state.session.history);
  const turnTodosByIndex = useMemo(
    () => frozenTurnTodosByIndex(history),
    [history],
  );
  const streamingStatus = useAppSelector(selectStreamingStatus);
  const showChatScrollbar = useAppSelector(
    (state) => state.config.config.ui?.showChatScrollbar,
  );
  const isInEdit = useAppSelector((store) => store.session.isInEdit);

  // Persist partial turns while they stream. The stream wrapper only saves
  // after a model/tool stage returns, which can be too late if the window is
  // refreshed during a long response.
  useEffect(() => {
    if (isStreaming && !isInEdit && history.length > 0) {
      scheduleDebouncedSessionSave(dispatch);
    }
  }, [dispatch, history, isInEdit, isStreaming]);

  const lastSessionId = useAppSelector((state) => state.session.lastSessionId);
  const { showScrollToBottom, scrollToBottom } = useAutoScroll(
    stepsDivRef,
    history,
    lastSessionId,
  );

  const { widget, highlights } = useFindWidget(
    stepsDivRef,
    tabsRef,
    isStreaming,
  );

  const sendInput = useCallback(
    (
      editorState: JSONContent,
      modifiers: InputModifiers,
      index?: number,
      editorToClearOnSend?: Editor,
    ) => {
      const stateSnapshot = reduxStore.getState();
      const latestPendingToolCalls = selectPendingToolCalls(stateSnapshot);
      const latestPendingApplyStates = selectDoneApplyStates(stateSnapshot);
      const isCurrentlyInEdit = stateSnapshot.session.isInEdit;
      const codeToEditSnapshot = stateSnapshot.editModeState.codeToEdit;
      const selectedModelByRole =
        stateSnapshot.config.config.selectedModelByRole;

      if (
        stateSnapshot.session.isStreaming &&
        index === undefined &&
        !isCurrentlyInEdit
      ) {
        const setting =
          stateSnapshot.config.config.ui?.queueMessages ?? "send";
        const mode = modifiers.sendMode ?? "default";
        const model = selectedModelByRole.chat;
        if (!model) {
          return;
        }
        const stopNow =
          mode === "stop" || (mode === "default" && setting === "stop");
        if (editorToClearOnSend) {
          editorToClearOnSend.commands.clearContent();
        }
        if (!stopNow) {
          dispatch(
            enqueueMessage({
              id: uuidv4(),
              editorState,
              modifiers: { noContext: modifiers.noContext },
              when: "after-turn",
              preview: editorPreview(editorState) || "Follow-up",
            }),
          );
          return;
        }
        latestPendingApplyStates.forEach((applyState) => {
          if (applyState.status === "done") {
            hostBridge.post("rejectDiff", applyState);
          }
        });
        void (async () => {
          await dispatch(cancelStream());
          await waitForAgentDriver();
          dispatch(resetTodosForNewRequest());
          await dispatch(
            streamResponseThunk({
              editorState,
              modifiers: { noContext: modifiers.noContext },
            }),
          );
        })();
        return;
      }

      // Cancel all pending tool calls
      latestPendingToolCalls.forEach((toolCallState) => {
        dispatch(
          cancelToolCall({
            toolCallId: toolCallState.toolCallId,
          }),
        );
      });

      // Reject all pending apply states
      latestPendingApplyStates.forEach((applyState) => {
        // Saved reviews stay on disk. Only an open diff is dropped when a new
        // message starts, because that diff has not been written yet.
        if (applyState.status === "done") {
          hostBridge.post("rejectDiff", applyState);
        }
      });
      const model = isCurrentlyInEdit
        ? (selectedModelByRole.edit ?? selectedModelByRole.chat)
        : selectedModelByRole.chat;

      if (!model) {
        return;
      }

      if (isCurrentlyInEdit && codeToEditSnapshot.length === 0) {
        return;
      }

      if (isCurrentlyInEdit) {
        void dispatch(
          streamEditThunk({
            editorState,
            codeToEdit: codeToEditSnapshot,
          }),
        );
      } else {
        if (editorToClearOnSend) {
          editorToClearOnSend.commands.clearContent();
        }

        dispatch(resetTodosForNewRequest());
        void dispatch(streamResponseThunk({ editorState, modifiers, index }));
      }


    },
    [dispatch, hostBridge, reduxStore],
  );

  useWebviewListener(
    "newSession",
    async () => {
      // unwrapResult(response) // errors if session creation failed
      mainTextInputRef.current?.focus?.();
    },
    [mainTextInputRef],
  );

  // Handle partial tool call output for streaming updates
  useWebviewListener(
    "toolCallPartialOutput",
    async (data) => {
      // Update tool call output in Redux store
      dispatch(
        updateToolCallOutput({
          toolCallId: data.toolCallId,
          contextItems: data.contextItems,
        }),
      );
    },
    [dispatch],
  );

  // Computed once per history change; the row renderer reads it for every item.
  const latestSummaryIndex = useMemo(
    () => findLatestSummaryIndex(history),
    [history],
  );

  // One backward scan per history change replaces a slice+some per user row
  // (O(n^2) allocations on long threads, paid on every streamed chunk).
  const lastUserIndex = useMemo(() => lastUserInputIndex(history), [history]);
  const isLastUserInput = useCallback(
    (index: number): boolean => index === lastUserIndex,
    [lastUserIndex],
  );

  // Stable per-row Enter handlers. Each row keeps one function identity, so the
  // memoized AgentInputBox skips re-rendering during streaming. The handler reads
  // the latest sendInput through a ref, so it never goes stale.
  const sendInputRef = useRef(sendInput);
  sendInputRef.current = sendInput;
  const userRowEnterHandlers = useRef(
    new Map<number, (editorState: any, modifiers: InputModifiers) => void>(),
  );
  const getUserRowEnterHandler = useCallback((index: number) => {
    let handler = userRowEnterHandlers.current.get(index);
    if (!handler) {
      handler = (editorState, modifiers) =>
        sendInputRef.current(editorState, modifiers, index);
      userRowEnterHandlers.current.set(index, handler);
    }
    return handler;
  }, []);

  const renderChatHistoryItem = useCallback(
    (item: ChatHistoryItemWithMessageId, index: number) => {
      const {
        message,
        editorState,
        contextItems,
        appliedRules,
        toolCallStates,
      } = item;

      const isBeforeLatestSummary =
        latestSummaryIndex !== -1 && index < latestSummaryIndex;

      if (message.role === "user") {
        return (
          <AgentInputBox
            onEnter={getUserRowEnterHandler(index)}
            isLastUserInput={isLastUserInput(index)}
            isMainInput={false}
            editorState={editorState ?? item.message.content}
            contextItems={contextItems}
            appliedRules={appliedRules}
            inputId={message.id}
          />
        );
      }

      if (message.role === "tool" || message.role === "system") {
        return null;
      }

      if (message.role === "assistant") {
        // Emptiness check only — avoid building + trimming the full rendered
        // text for every row on every streamed chunk.
        const hasMessageBody =
          chatMessageHasText(message) ||
          !!item.reasoning?.text ||
          !!item.conversationSummary;
        const hasTools = !!toolCallStates?.length;
        const isLast = index === history.length - 1;
        // Tool-only turns: tool stack only. Never mount an empty message shell.
        const showMessageShell = hasMessageBody;

        if (!showMessageShell && !hasTools) {
          return null;
        }

        return (
          <div className={CHAT_TURN_GAP_CLASS}>
            {showMessageShell ? (
              <div className="thread-message">
                <AssistantMessageRow
                  index={index}
                  item={item}
                  isLast={isLast}
                  inProgress={isLast && isStreaming}
                  latestSummaryIndex={latestSummaryIndex}
                  open={
                    typeof stepsOpen[index] === "undefined"
                      ? true
                      : stepsOpen[index]!
                  }
                />
              </div>
            ) : null}

            {hasTools ? (
              <ToolCallDiv
                toolCallStates={toolCallStates}
                historyIndex={index}
              />
            ) : null}
          </div>
        );
      }

      if (message.role === "thinking") {
        return (
          <div className={`px-2 ${isBeforeLatestSummary ? "opacity-50" : ""}`}>
            <ThinkingBlockPeek
              content={renderChatMessage(message)}
              redactedThinking={message.redactedThinking}
              index={index}
              prevItem={index > 0 ? history[index - 1] : null}
              inProgress={index === history.length - 1 && isStreaming}
              signature={message.signature}
            />
          </div>
        );
      }

      // Default case - regular assistant message
      return (
        <div className="thread-message">
          <TimelineItem
            item={item}
            iconElement={ASSISTANT_TIMELINE_ICON}
            open={
              typeof stepsOpen[index] === "undefined" ? true : stepsOpen[index]!
            }
            onToggle={NOOP_TIMELINE_TOGGLE}
          >
            <StepContainer
              index={index}
              isLast={index === history.length - 1}
              inProgress={index === history.length - 1 && isStreaming}
              item={item}
              latestSummaryIndex={latestSummaryIndex}
            />
          </TimelineItem>
        </div>
      );
    },
    [
      getUserRowEnterHandler,
      sendInput,
      isLastUserInput,
      history,
      latestSummaryIndex,
      stepsOpen,
      isStreaming,
    ],
  );

  const showScrollbar = showChatScrollbar ?? window.innerHeight > 5000;
  const hasVisibleStreamingOutput = useMemo(() => {
    if (!isStreaming) {
      return false;
    }

    let lastUserMessageIndex = -1;
    for (let index = history.length - 1; index >= 0; index--) {
      if (history[index].message.role === "user") {
        lastUserMessageIndex = index;
        break;
      }
    }

    const latestModelOutput = history
      .slice(lastUserMessageIndex + 1)
      .findLast(
        (item) =>
          item.message.role === "assistant" ||
          item.message.role === "thinking",
      );

    if (!latestModelOutput) {
      return false;
    }

    // A tool call is not streamed response text. Keep the status visible while
    // tools run and between the tool result and the next model response.
    if (
      latestModelOutput.message.role === "assistant" &&
      latestModelOutput.toolCallStates?.length
    ) {
      return false;
    }

    return (
      renderChatMessage(latestModelOutput.message).trim().length > 0 ||
      !!latestModelOutput.reasoning?.text
    );
  }, [history, isStreaming]);

  return (
    <div
      className={`${CHAT_SURFACE_CLASS} flex min-h-0 flex-1 flex-col`}
      style={
        {
          fontSize: chatFontSize,
          "--agent-chat-ui-font-size": `${chatFontSize}px`,
        } as CSSProperties
      }
    >
      {!!showSessionTabs && !isInEdit && <TabBar ref={tabsRef} />}
      {widget}

      <StepsDiv
        ref={stepsDivRef}
        className={`${history.length > 0 ? `has-thread min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-scroll ${showScrollbar ? "thin-scrollbar" : "no-scrollbar"}` : "min-w-0 max-w-full"}`}
      >
        {highlights}
        <div className={CHAT_HISTORY_STACK_CLASS}>
          {history.map((item, index: number) => {
            if (
              item.message.role === "system" ||
              item.message.role === "tool"
            ) {
              return null;
            }

            const rendered = renderChatHistoryItem(item, index);
            const turnTodos = turnTodosByIndex[index];
            if (rendered == null && !turnTodos) {
              return null;
            }

            return (
              <div key={item.message.id} className="min-w-0 max-w-full">
                <ErrorBoundary
                  FallbackComponent={fallbackRender}
                  onReset={() => {
                    dispatch(newSession());
                  }}
                >
                  {rendered}
                </ErrorBoundary>
                {turnTodos ? (
                  <div className={rendered ? "mt-3" : ""}>
                    <TaskList
                      todos={turnTodos}
                      scroll={false}
                      collapseWhenComplete
                    />
                  </div>
                ) : null}
                {index === history.length - 1 && <InlineErrorMessage />}
              </div>
            );
          })}
          {isStreaming && !hasVisibleStreamingOutput && (
            <div className="min-w-0 max-w-full">
              <ShinyLoading status={streamingStatus ?? undefined} />
            </div>
          )}
        </div>
      </StepsDiv>
      <div className="relative min-w-0 max-w-full shrink-0">
        {showScrollToBottom && (
          <button
            type="button"
            aria-label="Scroll to latest"
            title="Scroll to latest"
            onClick={scrollToBottom}
            className="absolute -top-11 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border-0 bg-vsc-input-background text-foreground shadow-none transition-colors hover:bg-list-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            style={{ boxShadow: "inset 0 0 0 1px rgba(160, 160, 160, 0.24)" }}
          >
            <ArrowDownIcon className="h-5 w-5" />
          </button>
        )}
        <AgentInputBox
          isMainInput
          isLastUserInput={false}
          onEnter={(editorState, modifiers, editor) =>
            sendInput(editorState, modifiers, undefined, editor)
          }
          inputId={MAIN_EDITOR_INPUT_ID}
        />


        <div
          style={{
            pointerEvents: isStreaming ? "none" : "auto",
          }}
        >

          <FatalErrorIndicator />
          {history.length === 0 && (
            <EmptyChatBody />
          )}
        </div>
      </div>
    </div>
  );
}
