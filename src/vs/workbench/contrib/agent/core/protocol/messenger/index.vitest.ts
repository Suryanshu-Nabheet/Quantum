import { describe, expect, it, vi } from "vitest";

import { InProcessMessenger, type Message } from "./index";
import type { IProtocol } from "../index";

interface TestProtocol extends IProtocol {
  ping: [string, string];
  echo: [{ value: string }, { value: string }];
  fail: [{ value: string }, { value: string }];
  notify: [{ value: string }, void];
}

function createMessenger() {
  return new InProcessMessenger<TestProtocol, TestProtocol>();
}

describe("InProcessMessenger.invoke", () => {
  it("routes messages to the registered handler and returns its result", () => {
    const messenger = createMessenger();
    messenger.on("ping", (message) => {
      expect(message.data).toBe("ping");
      return "pong";
    });

    expect(messenger.invoke("ping", "ping")).toBe("pong");
  });

  it("returns undefined when no handler is registered", () => {
    const messenger = createMessenger();

    const result = messenger.invoke("ping", "ping");

    expect(result).toBeUndefined();
  });

  it("preserves an explicit message ID and generates one when omitted", () => {
    const messenger = createMessenger();
    const seenIds: string[] = [];
    messenger.on("ping", (message) => {
      seenIds.push(message.messageId);
      return "pong";
    });

    messenger.invoke("ping", "ping", "fixed-id");
    messenger.invoke("ping", "ping");

    expect(seenIds[0]).toBe("fixed-id");
    expect(seenIds[1]).toBeTruthy();
    expect(seenIds[1]).not.toBe(seenIds[0]);
  });

  it("propagates handler errors to the caller", () => {
    const messenger = createMessenger();
    messenger.on("fail", () => {
      throw new Error("handler exploded");
    });

    expect(() => messenger.invoke("fail", { value: "x" })).toThrow(
      "handler exploded",
    );
  });
});

describe("InProcessMessenger.send", () => {
  it("delivers to the external listener and returns the message ID", () => {
    const messenger = createMessenger();
    const externalListener = vi.fn();
    messenger.externalOn("notify", externalListener);

    const messageId = messenger.send("notify", { value: "hello" });

    expect(externalListener).toHaveBeenCalledTimes(1);
    const delivered: Message<{ value: string }> =
      externalListener.mock.calls[0][0];
    expect(delivered.data).toEqual({ value: "hello" });
    expect(delivered.messageType).toBe("notify");
    expect(delivered.messageId).toBe(messageId);
  });

  it("uses an explicit message ID when provided", () => {
    const messenger = createMessenger();
    const externalListener = vi.fn();
    messenger.externalOn("notify", externalListener);

    const messageId = messenger.send("notify", { value: "hello" }, "id-1");

    expect(messageId).toBe("id-1");
    expect(externalListener.mock.calls[0][0].messageId).toBe("id-1");
  });

  it("is a no-op when the external side has no listener", () => {
    const messenger = createMessenger();

    expect(() => messenger.send("notify", { value: "hello" })).not.toThrow();
  });

  it("does not route to the owner-side handler", () => {
    const messenger = createMessenger();
    const ownListener = vi.fn();
    messenger.on("notify", ownListener);

    messenger.send("notify", { value: "hello" });

    expect(ownListener).not.toHaveBeenCalled();
  });
});

describe("InProcessMessenger.request", () => {
  it("resolves with the external listener's response", async () => {
    const messenger = createMessenger();
    messenger.externalOn("echo", async (message) => {
      expect(message.data).toEqual({ value: "abc" });
      return { value: "abc" };
    });

    await expect(messenger.request("echo", { value: "abc" })).resolves.toEqual({
      value: "abc",
    });
  });

  it("rejects when no external handler is registered", async () => {
    const messenger = createMessenger();

    await expect(messenger.request("echo", { value: "abc" })).rejects.toThrow(
      'No handler for message type "echo"',
    );
  });

  it("rejects with the handler's error", async () => {
    const messenger = createMessenger();
    messenger.externalOn("fail", () => {
      throw new Error("request failed");
    });

    await expect(messenger.request("fail", { value: "x" })).rejects.toThrow(
      "request failed",
    );
  });
});

describe("InProcessMessenger.externalRequest", () => {
  it("resolves with the owner-side handler's response", async () => {
    const messenger = createMessenger();
    messenger.on("echo", (message) => {
      expect(message.data).toEqual({ value: "abc" });
      return { value: "abc" };
    });

    await expect(
      messenger.externalRequest("echo", { value: "abc" }),
    ).resolves.toEqual({ value: "abc" });
  });

  it("throws when no owner-side handler is registered", () => {
    const messenger = createMessenger();

    expect(() => messenger.externalRequest("echo", { value: "abc" })).toThrow(
      'No handler for message type "echo"',
    );
  });

  it("throws when the owner-side handler throws synchronously", () => {
    const messenger = createMessenger();
    messenger.on("fail", () => {
      throw new Error("sync handler failure");
    });

    expect(() =>
      messenger.externalRequest("fail", { value: "x" }),
    ).toThrow("sync handler failure");
  });

  it("unwraps a promised handler response", async () => {
    const messenger = createMessenger();
    const listener = async (message: Message<{ value: string }>) => {
      const response = { value: message.data.value.toUpperCase() };
      return response;
    };
    messenger.on("echo", listener);

    await expect(
      messenger.externalRequest("echo", { value: "abc" }),
    ).resolves.toEqual({ value: "ABC" });
  });
});

describe("InProcessMessenger.on", () => {
  it("replaces the handler for a message type", () => {
    const messenger = createMessenger();
    const first = vi.fn(() => "first");
    const second = vi.fn(() => "second");
    messenger.on("ping", first);
    messenger.on("ping", second);

    expect(messenger.invoke("ping", "ping")).toBe("second");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
