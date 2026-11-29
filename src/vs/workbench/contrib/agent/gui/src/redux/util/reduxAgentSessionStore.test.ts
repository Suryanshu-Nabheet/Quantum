import { describe, expect, it } from "vitest";
import { getEmptyRootState, createMockStore } from "../../util/test/mockStore";
import {
  addPromptCompletionPair,
  setActive,
  setAgentStepDepth,
  setAppliedRulesAtIndex,
  setInlineErrorMessage,
  setIsPruned,
  setToolGenerated,
  setInactive,
  streamUpdate,
} from "../slices/sessionSlice";
import { RootState } from "../store";
import { createReduxAgentSessionStore } from "./reduxAgentSessionStore";

type MockStore = ReturnType<typeof createMockStore>;

function makeStore(): MockStore {
  return createMockStore(getEmptyRootState());
}

function getStateOf(store: MockStore): RootState {
  return store.getState() as unknown as RootState;
}

function adapterFor(store: MockStore) {
  return createReduxAgentSessionStore(
    store.dispatch as never,
    store.getState as never,
  );
}

describe("ReduxAgentSessionStore parity with direct dispatch", () => {
  it("reads the same session snapshot the slice holds", () => {
    const store = makeStore();
    const adapter = adapterFor(store);

    expect(adapter.session.id).toBe(getStateOf(store).session.id);
    expect(adapter.session.isStreaming).toBe(false);
    expect(adapter.session.streamEpoch).toBe(
      getStateOf(store).session.streamEpoch ?? 0,
    );
    expect(adapter.session.mode).toBe("agent");
  });

  it("streams chunks identically to direct streamUpdate dispatch", () => {
    const a = makeStore();
    const b = makeStore();

    const adapter = adapterFor(a);
    adapter.streamUpdate([{ role: "assistant", content: "hello" }]);
    adapter.streamUpdate([{ role: "assistant", content: " world" }]);

    b.dispatch(streamUpdate([{ role: "assistant", content: "hello" }]));
    b.dispatch(streamUpdate([{ role: "assistant", content: " world" }]));

    expect(getStateOf(a).session.history).toEqual(getStateOf(b).session.history);
  });

  it("mirrors every scalar write through the matching reducer", () => {
    const a = makeStore();
    const b = makeStore();
    const adapter = adapterFor(a);

    adapter.setActive();
    adapter.setAgentStepDepth(3);
    adapter.setIsPruned(true);
    adapter.setInlineErrorMessage("max-agent-steps");
    adapter.setAppliedRulesAtIndex(1, []);
    adapter.setInactive();

    b.dispatch(setActive());
    b.dispatch(setAgentStepDepth(3));
    b.dispatch(setIsPruned(true));
    b.dispatch(setInlineErrorMessage("max-agent-steps"));
    b.dispatch(setAppliedRulesAtIndex({ index: 1, appliedRules: [] }));
    b.dispatch(setInactive());

    const sa = getStateOf(a).session;
    const sb = getStateOf(b).session;
    expect(sa.isStreaming).toBe(sb.isStreaming);
    expect(sa.agentStepDepth).toBe(sb.agentStepDepth);
    expect(sa.isPruned).toBe(sb.isPruned);
    expect(sa.inlineErrorMessage).toBe(sb.inlineErrorMessage);
  });

  it("forwards prompt completion pairs unchanged", () => {
    const a = makeStore();
    const b = makeStore();
    const adapter = adapterFor(a);

    const logs = [
      {
        prompt: "p",
        completion: "c",
        modelTitle: "m",
        modelProvider: "p",
      },
    ];
    adapter.addPromptCompletionPair(logs);
    b.dispatch(addPromptCompletionPair(logs));

    expect(getStateOf(a).session.history).toEqual(getStateOf(b).session.history);
  });

  it("exposes the selected chat model from the config slice", () => {
    const state = getEmptyRootState();
    const store = createMockStore({
      ...state,
      config: {
        ...state.config,
        config: {
          ...state.config.config,
          selectedModelByRole: {
            ...state.config.config.selectedModelByRole,
            chat: {
              title: "M",
              model: "m",
              provider: "p",
              underlyingProviderName: "p",
            } as never,
          },
        },
      },
    } as unknown as RootState);
    const adapter = adapterFor(store);

    expect(adapter.config.selectedChatModel?.title).toBe("M");
  });

  it("passes tool-generated writes through with config tools attached", () => {
    const base = getEmptyRootState();
    const a = createMockStore({
      ...base,
      session: {
        ...base.session,
        history: [
          {
            message: { id: "m1", role: "user", content: "go" },
            contextItems: [],
          },
          {
            message: { id: "m2", role: "assistant", content: "" },
            contextItems: [],
            toolCallStates: [
              {
                toolCallId: "tc1",
                toolCall: {
                  id: "tc1",
                  type: "function",
                  function: { name: "grep_search", arguments: "{}" },
                },
                status: "generating",
                parsedArgs: {},
              },
            ],
          },
        ],
      },
    } as unknown as RootState);
    const adapter = adapterFor(a);

    adapter.setToolGenerated("tc1");

    const call = getStateOf(a).session.history[1].toolCallStates?.[0];
    expect(call?.status).toBe("generated");
  });
});
