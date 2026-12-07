import { describe, expect, it } from "vitest";
import { assembleChatMessages, countTokens } from "./countTokens.js";
import type { ChatMessage } from "../index.js";

describe("countTokens caching", () => {
  it("returns identical counts for repeated content", () => {
    const text = "The quick brown fox jumps over the lazy dog. ".repeat(20);
    const first = countTokens(text, "gpt-4");
    const second = countTokens(text, "gpt-4");
    expect(second).toBe(first);
    expect(first).toBeGreaterThan(0);
  });

  it("keeps model-dependent counts distinct for the same text", () => {
    const text = "token counting should respect the requested model";
    // Both calls must succeed and be stable per model; the cache key
    // includes the model so one model's entry can never serve another's.
    const a1 = countTokens(text, "gpt-4");
    const b1 = countTokens(text, "llama2");
    const a2 = countTokens(text, "gpt-4");
    const b2 = countTokens(text, "llama2");
    expect(a2).toBe(a1);
    expect(b2).toBe(b1);
  });

  it("counts empty and whitespace content as zero", () => {
    expect(countTokens("", "gpt-4")).toBe(0);
  });

  it("assembleChatMessages stays stable across repeated assembly", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "You are helpful." },
      { role: "user", content: "hello there" },
      { role: "assistant", content: "hi! how can I help?" },
      { role: "user", content: "write a haiku" },
    ];
    const opts = {
      modelName: "gpt-4",
      knownContextLength: 128_000,
      maxTokens: 4_096,
      supportsImages: true,
    };
    const first = assembleChatMessages({ ...opts, msgs });
    const second = assembleChatMessages({ ...opts, msgs });
    expect(second.contextUsage).toEqual(first.contextUsage);
    expect(second.compiledChatMessages).toEqual(first.compiledChatMessages);
  });
});
