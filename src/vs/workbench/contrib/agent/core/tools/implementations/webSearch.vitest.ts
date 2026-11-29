import { describe, expect, it, vi } from "vitest";

import type { ToolExtras } from "../..";
import { webSearchImpl } from "./webSearch";

function makeExtras(fetchImpl: (url: unknown, init?: unknown) => Promise<unknown>): ToolExtras {
  return {
    ide: {} as ToolExtras["ide"],
    llm: {} as ToolExtras["llm"],
    fetch: fetchImpl as ToolExtras["fetch"],
    config: {} as ToolExtras["config"],
    tool: { displayTitle: "Web search" } as ToolExtras["tool"],
  };
}

function exaResponse(text: string, ok = true) {
  const payload = {
    result: {
      content: [{ type: "text", text }],
    },
  };
  return {
    ok,
    status: 200,
    text: async () => JSON.stringify(payload),
  };
}

describe("webSearchImpl", () => {
  it("rejects empty and oversized queries before any network call", async () => {
    const fetch = vi.fn();
    const extras = makeExtras(fetch as never);

    await expect(webSearchImpl({ query: "   " }, extras)).rejects.toThrow(
      /must not be empty|1 to 500 characters/,
    );
    await expect(
      webSearchImpl({ query: "x".repeat(501) }, extras),
    ).rejects.toThrow("Web search requires a query");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("posts to the Exa MCP endpoint and returns untrusted results", async () => {
    const fetch = vi.fn().mockResolvedValue(
      exaResponse("Found: https://example.com/a — details here"),
    );

    const items = await webSearchImpl(
      { query: "latest vitest release" },
      makeExtras(fetch as never),
    );

    expect(fetch).toHaveBeenCalledWith(
      "https://mcp.exa.ai/mcp",
      expect.objectContaining({ method: "POST" }),
    );
    const init = (fetch.mock.calls[0] as unknown[])[1] as { body: string };
    const body = JSON.parse(init.body) as {
      params: { name: string; arguments: { query: string; numResults: number } };
    };
    expect(body.params.name).toBe("web_search_exa");
    expect(body.params.arguments.query).toBe("latest vitest release");
    expect(items).toHaveLength(1);
    expect(items[0].content).toContain("untrusted source material");
    expect(items[0].content).toContain("https://example.com/a");
  });

  it("parses SSE-framed JSON responses", async () => {
    const inner = {
      result: { content: [{ type: "text", text: "See https://example.com/doc" }] },
    };
    const sse = `data: ${JSON.stringify(inner)}\n`;
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 200, text: async () => sse });

    const items = await webSearchImpl(
      { query: "docs" },
      makeExtras(fetch as never),
    );

    expect(items[0].content).toContain("https://example.com/doc");
  });

  it("wraps provider failures with a do-not-retry instruction", async () => {
    const fetch = vi.fn().mockResolvedValue(exaResponse("no links here", true));

    await expect(
      webSearchImpl({ query: "q" }, makeExtras(fetch as never)),
    ).rejects.toThrow(/Web search is unavailable .* Do not repeatedly retry/);
  });

  it("surfaces HTTP failures through the same wrapper", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => "" });

    await expect(
      webSearchImpl({ query: "q" }, makeExtras(fetch as never)),
    ).rejects.toThrow("Web search is unavailable (Exa: HTTP 503)");
  });
});
