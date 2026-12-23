import { ChatMessage } from "workbench/runtime/core/index.js";
import type { IAgentSessionStore } from "workbench/common/agentSessionStore";

/** Coalesce high-frequency stream chunks; flush on the next microtask for low latency. */
export function createStreamRenderBatcher(store: Pick<IAgentSessionStore, "streamUpdate">, isCurrent: () => boolean) {
  let pending: ChatMessage[] = [];
  let scheduled = false;

  const flush = () => {
    if (pending.length === 0) {
      return;
    }
    const batch = pending;
    pending = [];
    if (isCurrent()) {
      store.streamUpdate(batch);
    }
  };

  return {
    push(messages: ChatMessage[]) {
      if (!messages?.length) {
        return;
      }
      pending.push(...messages);
      if (scheduled) {
        return;
      }
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        flush();
      });
    },
    flushNow() {
      scheduled = false;
      flush();
    },
  };
}
