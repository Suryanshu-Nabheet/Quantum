import { ChatMessage } from "core";
import type { IAgentSessionStore } from "workbench/common/agentSessionStore";

/**
 * Coalesce high-frequency stream chunks into at most one store dispatch per
 * animation frame. The previous microtask flush dispatched after every host
 * yield, re-rendering the whole transcript subscription graph per chunk;
 * frame-throttling bounds that to the display rate while `flushNow()` keeps
 * turn completion synchronous for callers that need settled state.
 */
export function createStreamRenderBatcher(store: Pick<IAgentSessionStore, "streamUpdate">, isCurrent: () => boolean) {
  let pending: ChatMessage[] = [];
  let scheduled = false;
  let frameId: number | undefined;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelScheduled = () => {
    scheduled = false;
    if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameId);
    }
    frameId = undefined;
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
  };

  const flush = (force = false) => {
    scheduled = false;
    frameId = undefined;
    fallbackTimer = undefined;
    if (pending.length === 0) {
      return;
    }
    if (force || isCurrent()) {
      const batch = pending;
      pending = [];
      store.streamUpdate(batch);
    }
    // Not current (e.g. abort bumped the epoch while a frame was pending):
    // keep the batch buffered. The driver's settle-time flushNow decides
    // force-vs-drop with session context the frame callback does not have;
    // discarding here raced the abort path and lost partial answers.
  };

  const schedule = () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    if (typeof requestAnimationFrame === "function") {
      frameId = requestAnimationFrame(() => flush());
    } else {
      fallbackTimer = setTimeout(() => flush(), 16);
    }
  };

  return {
    push(messages: ChatMessage[]) {
      if (!messages?.length) {
        return;
      }
      pending.push(...messages);
      schedule();
    },
    flushNow(options: { force?: boolean } = {}) {
      cancelScheduled();
      if (!options.force && !isCurrent()) {
        pending = [];
        scheduled = false;
        return;
      }
      flush(options.force ?? false);
    },
  };
}
