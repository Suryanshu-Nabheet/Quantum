import { describe, expect, it, vi } from "vitest";

import type { ContextItem, Tool, ToolExtras } from "..";
import { AgentError, AgentErrorReason } from "../util/errors";
import { BuiltInToolNames } from "./builtIn";
import {
  callBuiltInTool,
  callTool,
  decodeMCPToolUri,
  encodeMCPToolUri,
} from "./callTool";

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    type: "function",
    function: {
      name: BuiltInToolNames.WriteTodos,
      parameters: { type: "object" },
    },
    displayTitle: "Write Todos",
    readonly: false,
    group: "built-in",
    ...overrides,
  };
}

function makeExtras(tool: Tool): ToolExtras {
  return {
    ide: {} as ToolExtras["ide"],
    llm: {} as ToolExtras["llm"],
    fetch: vi.fn(),
    config: {} as ToolExtras["config"],
    tool,
  };
}

function makeToolCall(arguments_: unknown) {
  return {
    id: "call-1",
    type: "function" as const,
    function: {
      name: BuiltInToolNames.WriteTodos,
      arguments: arguments_ as string,
    },
  };
}

describe("MCP tool URI encoding", () => {
  it("round-trips server id and tool name", () => {
    const uri = encodeMCPToolUri("my server/v2", "search_files");
    expect(uri).toBe("mcp://my%20server%2Fv2/search_files");
    expect(decodeMCPToolUri(uri)).toEqual(["my server/v2", "search_files"]);
  });

  it("rejects non-mcp protocols", () => {
    expect(decodeMCPToolUri("https://example.com/x")).toBeNull();
  });
});

describe("callTool argument validation", () => {
  it("rejects malformed JSON arguments with a clear message", async () => {
    const tool = makeTool();
    const result = await callTool(
      tool,
      makeToolCall('{"todos": ['),
      makeExtras(tool),
    );

    expect(result.errorMessage).toBe(
      "Tool arguments must be a valid JSON object. The tool was not run.",
    );
    expect(result.contextItems).toEqual([]);
  });

  it("rejects non-object JSON arguments", async () => {
    const tool = makeTool();

    for (const args of ['"a string"', "42", '[1, 2]']) {
      const result = await callTool(tool, makeToolCall(args), makeExtras(tool));
      expect(result.errorMessage).toBe(
        "Tool arguments must be a JSON object. The tool was not run.",
      );
    }
  });

  it("accepts empty argument strings", async () => {
    const tool = makeTool();
    const extras = makeExtras(tool);
    // writeTodos with empty args: the impl is not invoked through the uri
    // path; empty string parses to {} via safeParseToolCallArgs.
    const result = await callTool(tool, makeToolCall(""), extras);
    // The built-in writeTodos impl will run and should not produce an
    // argument-validation error.
    expect(result.errorMessage).not.toMatch(/JSON object/);
  });
});

describe("callTool error taxonomy", () => {
  it("preserves AgentError reason for typed errors", async () => {
    const tool = makeTool();
    const extras = makeExtras(tool);
    const reason = AgentErrorReason.FindAndReplaceOldStringNotFound;
    // Use a raw AgentError through the http path by stubbing fetch.
    extras.fetch = vi.fn(async () => {
      throw new AgentError(reason, "terminal is blocked");
    });
    tool.uri = "https://tools.example.com/do";
    tool.function.name = "remote_tool";
    const result = await callTool(tool, makeToolCall("{}"), extras);

    expect(result.errorMessage).toBe("terminal is blocked");
    expect(result.errorReason).toBe(reason);
  });

  it("wraps generic thrown values in the error message", async () => {
    const tool = makeTool();
    const extras = makeExtras(tool);
    extras.fetch = vi.fn(async () => {
      throw "string failure";
    });
    tool.uri = "https://tools.example.com/do";
    tool.function.name = "remote_tool";
    const result = await callTool(tool, makeToolCall("{}"), extras);

    expect(result.errorMessage).toBe("string failure");
    expect(result.errorReason).toBeUndefined();
  });
});

describe("callTool http dispatch", () => {
  it("posts arguments and returns the output context items", async () => {
    const tool = makeTool({ uri: "https://tools.example.com/api" });
    const output: ContextItem[] = [
      { name: "Result", description: "d", content: "hello" },
    ];
    const extras = makeExtras(tool);
    extras.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ output }),
    })) as any;

    const result = await callTool(
      tool,
      makeToolCall(JSON.stringify({ q: "test" })),
      extras,
    );

    expect(extras.fetch).toHaveBeenCalledWith(
      "https://tools.example.com/api",
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.contextItems).toEqual(output);
    expect(result.errorMessage).toBeUndefined();
  });

  it("surfaces non-2xx responses as errors", async () => {
    const tool = makeTool({ uri: "https://tools.example.com/api" });
    const extras = makeExtras(tool);
    extras.fetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: "boom" }),
    })) as any;

    const result = await callTool(tool, makeToolCall("{}"), extras);

    expect(result.errorMessage).toContain("Failed to call tool at");
    expect(result.errorMessage).toContain("boom");
  });

  it("stamps the tool favicon onto every context item", async () => {
    const tool = makeTool({
      uri: "https://tools.example.com/api",
      faviconUrl: "https://tools.example.com/icon.png",
    });
    const extras = makeExtras(tool);
    extras.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        output: [
          { name: "A", description: "d", content: "1" },
          { name: "B", description: "d", content: "2" },
        ],
      }),
    })) as any;

    const result = await callTool(tool, makeToolCall("{}"), extras);

    expect(result.contextItems.map((item) => item.icon)).toEqual([
      "https://tools.example.com/icon.png",
      "https://tools.example.com/icon.png",
    ]);
  });

  it("rejects unsupported URI protocols", async () => {
    const tool = makeTool({ uri: "ftp://tools.example.com/api" });
    const result = await callTool(tool, makeToolCall("{}"), makeExtras(tool));

    expect(result.errorMessage).toBe("Unsupported protocol: ftp:");
  });
});

describe("callBuiltInTool dispatch", () => {
  it("throws for unknown built-in tool names", async () => {
    const tool = makeTool();
    await expect(
      callBuiltInTool("not_a_tool", {}, makeExtras(tool)),
    ).rejects.toThrow('Tool "not_a_tool" not found');
  });

  it("rejects unparseable http URIs", async () => {
    const tool = makeTool({ uri: "::not-a-url::" });
    const result = await callTool(tool, makeToolCall("{}"), makeExtras(tool));

    expect(result.errorMessage).toContain("Invalid URI");
  });
});
