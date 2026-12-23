import { describe, expect, it, vi } from "vitest";

import { stringifyMcpPrompt } from "./mcpSlashCommand";

type PromptMessage = Parameters<typeof stringifyMcpPrompt>[0]["messages"][number];

function makePrompt(messages: PromptMessage[]): { messages: PromptMessage[] } {
  return { messages };
}

describe("stringifyMcpPrompt", () => {
  it("wraps each text message in role tags read from the content", () => {
    const prompt = makePrompt([
      {
        role: "user",
        content: { type: "text", text: "What changed?", role: "user" },
      } as unknown as PromptMessage,
      {
        role: "assistant",
        content: {
          type: "text",
          text: "Two files changed.",
          role: "assistant",
        },
      } as unknown as PromptMessage,
    ]);

    const result = stringifyMcpPrompt(prompt);

    // Messages concatenate directly; the separator is the closing role tag.
    expect(result).toBe(
      "<user/>\nWhat changed?\n<user/><assistant/>\nTwo files changed.\n<assistant/>",
    );
  });

  it("reads the role from message metadata when the content lacks one", () => {
    const prompt = makePrompt([
      {
        role: "user",
        content: {
          type: "text",
          text: "meta role",
          _meta: { role: "system" },
        },
      } as PromptMessage,
    ]);

    const result = stringifyMcpPrompt(prompt);

    expect(result).toContain("<system/>");
  });

  it("defaults the role to assistant when none is present", () => {
    const prompt = makePrompt([
      {
        content: { type: "text", text: "no role" },
      } as unknown as PromptMessage,
    ]);

    const result = stringifyMcpPrompt(prompt);

    expect(result).toContain("<assistant/>");
  });

  it("warns and skips non-text content", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const prompt = makePrompt([
      {
        role: "user",
        content: { type: "image", data: "..." } as unknown as PromptMessage["content"],
      } as unknown as PromptMessage,
      {
        role: "user",
        content: { type: "text", text: "kept" },
      },
    ]);

    const result = stringifyMcpPrompt(prompt);

    expect(result).toBe("<assistant/>\nkept\n<assistant/>");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("image content is not yet supported"),
    );
    warn.mockRestore();
  });
});
