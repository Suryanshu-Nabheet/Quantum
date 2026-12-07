import { afterEach, describe, expect, it, vi } from "vitest";
import { createStreamRenderBatcher } from "./streamRenderBatch";

function makeStore() {
  return { streamUpdate: vi.fn() };
}

const msg = (content: string) =>
  ({ role: "assistant", content }) as never;

describe("createStreamRenderBatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces pushes within a frame into one dispatch", async () => {
    vi.useFakeTimers();
    const store = makeStore();
    const batcher = createStreamRenderBatcher(store, () => true);

    batcher.push([msg("a")]);
    batcher.push([msg("b"), msg("c")]);

    // A microtask turn must not flush: one dispatch per frame, not per chunk.
    await Promise.resolve();
    expect(store.streamUpdate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(16);
    expect(store.streamUpdate).toHaveBeenCalledTimes(1);
    expect(store.streamUpdate).toHaveBeenCalledWith([
      msg("a"),
      msg("b"),
      msg("c"),
    ]);
  });

  it("flushNow dispatches synchronously and cancels the pending frame", async () => {
    vi.useFakeTimers();
    const store = makeStore();
    const batcher = createStreamRenderBatcher(store, () => true);

    batcher.push([msg("a")]);
    batcher.flushNow();

    expect(store.streamUpdate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(32);
    expect(store.streamUpdate).toHaveBeenCalledTimes(1);
  });

  it("flushNow({force}) settles an aborted same-session stream's partial chunk", () => {
    const store = makeStore();
    const batcher = createStreamRenderBatcher(store, () => false);

    batcher.push([msg("partial")]);
    batcher.flushNow({ force: true });

    expect(store.streamUpdate).toHaveBeenCalledTimes(1);
    expect(store.streamUpdate).toHaveBeenCalledWith([msg("partial")]);
  });

  it("keeps the batch when a frame fires after abort, for the settle decision", async () => {
    vi.useFakeTimers();
    const store = makeStore();
    let current = true;
    const batcher = createStreamRenderBatcher(store, () => current);

    batcher.push([msg("partial")]);
    current = false; // abort bumps the epoch before the frame fires
    await vi.advanceTimersByTimeAsync(16);
    expect(store.streamUpdate).not.toHaveBeenCalled();

    // Settle-time decision (same-session abort) still delivers the batch.
    batcher.flushNow({ force: true });
    expect(store.streamUpdate).toHaveBeenCalledTimes(1);
    expect(store.streamUpdate).toHaveBeenCalledWith([msg("partial")]);
  });

  it("drops buffered chunks when the stream is no longer current", async () => {
    vi.useFakeTimers();
    const store = makeStore();
    const batcher = createStreamRenderBatcher(store, () => false);

    batcher.push([msg("stale")]);
    await vi.advanceTimersByTimeAsync(16);

    expect(store.streamUpdate).not.toHaveBeenCalled();
  });
});
