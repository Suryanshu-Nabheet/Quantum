import { afterEach, describe, expect, it, vi } from "vitest";
import { HostBridge } from "./HostBridge";

describe("HostBridge request lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fails boundedly when the extension host does not respond", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("vscode", { postMessage: vi.fn() });
    const messenger = new HostBridge();
    const request = messenger.request("getIdeInfo", undefined);
    const rejection = expect(request).rejects.toThrow(
      "The agent request timed out while waiting for getIdeInfo.",
    );

    await vi.advanceTimersByTimeAsync(30_000);

    await rejection;
  });

  it("buffers every chunk from a single batched host message", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("vscode", { postMessage });
    const messenger = new HostBridge();

    const generator = messenger.streamRequest(
      "llm/streamChat",
      {} as never,
      new AbortController().signal,
    );
    const firstYield = generator.next();

    const streamMessageId = postMessage.mock.calls[0][0].messageId as string;
    const chunkA = { role: "assistant", content: "hel" };
    const chunkB = { role: "assistant", content: "lo" };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          messageId: streamMessageId,
          data: { done: false, contents: [chunkA, chunkB], status: "success" },
        },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          messageId: streamMessageId,
          data: { done: true, content: "prompt-log", status: "success" },
        },
      }),
    );

    const yielded = await firstYield;
    expect(yielded.done).toBe(false);
    expect(yielded.value).toEqual([chunkA, chunkB]);

    const finished = await generator.next();
    expect(finished.done).toBe(true);
    expect(finished.value).toBe("prompt-log");
  });

  it("settles immediately when the stream is already cancelled", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("vscode", { postMessage });
    vi.stubGlobal("window", new EventTarget());
    const messenger = new HostBridge();
    const controller = new AbortController();
    controller.abort();

    const generator = messenger.streamRequest(
      "llm/streamChat",
      {} as never,
      controller.signal,
    );
    const result = await generator.next();

    expect(result.done).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(2);
    const [streamRequest, abortRequest] = postMessage.mock.calls.map(([message]) => message);
    expect(abortRequest).toMatchObject({
      messageType: "abort",
      data: streamRequest.messageId,
    });
    expect(abortRequest.messageId).not.toBe(streamRequest.messageId);
  });
});
