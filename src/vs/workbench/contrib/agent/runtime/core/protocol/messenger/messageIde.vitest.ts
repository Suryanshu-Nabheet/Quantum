import { describe, expect, it, vi } from "vitest";

import type { FromIdeProtocol } from "../index";
import type { ToIdeFromWebviewOrCoreProtocol } from "../ide";

import { MessageIde } from "./messageIde";

function createIdeBridge(
  request: <T extends keyof ToIdeFromWebviewOrCoreProtocol>(
    messageType: T,
    data: ToIdeFromWebviewOrCoreProtocol[T][0],
  ) => any,
  listeners: Map<string, (data: any) => any>,
) {
  const ide = new MessageIde(
    request,
    <T extends keyof FromIdeProtocol>(
      messageType: T,
      callback: (data: FromIdeProtocol[T][0]) => FromIdeProtocol[T][1],
    ) => {
      listeners.set(String(messageType), callback);
    },
  );
  return ide;
}

describe("MessageIde request mapping", () => {
  it("forwards method calls to the request bridge with typed payloads", async () => {
    const calls: Array<[string, unknown]> = [];
    const ide = createIdeBridge(
      async (messageType, data) => {
        calls.push([String(messageType), data]);
        return { path: `resolved:${messageType}` };
      },
      new Map(),
    );

    await expect(
      ide.readFile("/workspace/file.ts"),
    ).resolves.toEqual({ path: "resolved:readFile" });
    await ide.writeFile("/workspace/file.ts", "contents");
    await expect(
      ide.fileExists("/workspace/file.ts"),
    ).resolves.toEqual({ path: "resolved:fileExists" });
    await expect(ide.getWorkspaceDirs()).resolves.toEqual({
      path: "resolved:getWorkspaceDirs",
    });

    expect(calls).toEqual([
      ["readFile", { filepath: "/workspace/file.ts" }],
      ["writeFile", { path: "/workspace/file.ts", contents: "contents" }],
      ["fileExists", { filepath: "/workspace/file.ts" }],
      ["getWorkspaceDirs", undefined],
    ]);
  });

  it("passes parameters through for multi-argument methods", async () => {
    const calls: Array<[string, unknown]> = [];
    const ide = createIdeBridge((messageType, data) => {
      calls.push([String(messageType), data]);
      return [];
    }, new Map());

    await ide.showLines("/workspace/file.ts", 4, 12);
    await ide.readRangeInFile("/workspace/file.ts", {
      start: { line: 0, character: 0 },
      end: { line: 1, character: 0 },
    });
    await ide.getSearchResults("query", 50, true);
    await ide.getFileResults("*.ts", 10, { includeMedia: true });
    await ide.readFileAsDataUrl("/workspace/logo.png", 1024);
    await ide.runCommand("npm test", { terminalName: "test" });
    await ide.getGitHistory("/workspace", "HEAD", 20);
    await ide.invokeBrowserTool("click", { selector: "#submit" });

    expect(calls).toEqual([
      ["showLines", { filepath: "/workspace/file.ts", startLine: 4, endLine: 12 }],
      [
        "readRangeInFile",
        {
          filepath: "/workspace/file.ts",
          range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
        },
      ],
      ["getSearchResults", { query: "query", maxResults: 50, isRegExp: true }],
      ["getFileResults", { pattern: "*.ts", maxResults: 10, includeMedia: true }],
      ["readFileAsDataUrl", { filepath: "/workspace/logo.png", maxBytes: 1024 }],
      ["runCommand", { command: "npm test", options: { terminalName: "test" } }],
      ["getGitHistory", { dir: "/workspace", ref: "HEAD", limit: 20 }],
      ["invokeBrowserTool", { toolId: "click", parameters: { selector: "#submit" } }],
    ]);
  });
});

describe("MessageIde event subscription", () => {
  it("registers onDidChangeActiveTextEditor and forwards event data", async () => {
    const listeners = new Map<string, (data: any) => any>();
    const ide = createIdeBridge(() => undefined, listeners);

    const callback = vi.fn();
    ide.onDidChangeActiveTextEditor(callback);

    expect(listeners.size).toBe(1);
    listeners.get("didChangeActiveTextEditor")!({ filepath: "/a.ts" });
    expect(callback).toHaveBeenCalledWith("/a.ts");
  });
});
