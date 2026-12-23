import { describe, expect, it, vi } from "vitest";

import type { ToolExtras } from "../..";
import { AgentError, AgentErrorReason } from "../../util/errors";
import { createNewFileImpl } from "./createNewFile";
import { readCurrentlyOpenFileImpl } from "./readCurrentlyOpenFile";
import { readFileImpl } from "./readFile";
import { throwIfFileExceedsHalfOfContext } from "./readFileLimit";

function makeExtras(ide: Record<string, unknown>, extras: Partial<ToolExtras> = {}): ToolExtras {
  return {
    ide: ide as unknown as ToolExtras["ide"],
    llm: {} as ToolExtras["llm"],
    fetch: vi.fn(),
    config: { selectedModelByRole: { chat: null } } as unknown as ToolExtras["config"],
    tool: { displayTitle: "t" } as ToolExtras["tool"],
    ...extras,
  };
}

describe("readFileImpl", () => {
  it("returns the file content as a context item", async () => {
    const extras = makeExtras({
      fileExists: vi.fn().mockResolvedValue(true),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
      readFile: vi.fn().mockResolvedValue("hello world"),
    });

    const items = await readFileImpl(
      { filepath: "file:///workspace/src/main.ts" },
      extras,
    );

    expect(items).toHaveLength(1);
    expect(items[0].content).toBe("hello world");
    expect(items[0].name).toBe("main.ts");
  });

  it("surfaces a FileNotFound error when a relative path cannot be resolved", async () => {
    const extras = makeExtras({
      fileExists: vi.fn().mockResolvedValue(false),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
      listDir: vi.fn().mockResolvedValue([["unrelated", 1]]),
      readFile: vi.fn(),
    });

    await expect(
      readFileImpl({ filepath: "not-in-workspace.ts" }, extras),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AgentError);
      expect((error as AgentError).reason).toBe(AgentErrorReason.FileNotFound);
      return true;
    });
    expect(extras.ide.readFile).not.toHaveBeenCalled();
  });
});

describe("throwIfFileExceedsHalfOfContext", () => {
  it("passes when no model is configured", async () => {
    await expect(
      throwIfFileExceedsHalfOfContext("/p", "content", null),
    ).resolves.toBeUndefined();
  });

  it("rejects files larger than half the model context", async () => {
    // A one-token string scaled far past half of a tiny context window.
    const model = {
      title: "test-model",
      contextLength: 2,
    } as never;

    await expect(
      throwIfFileExceedsHalfOfContext("/p", "a".repeat(200), model),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AgentError);
      expect((error as AgentError).reason).toBe(AgentErrorReason.FileTooLarge);
      return true;
    });
  });
});

describe("createNewFileImpl", () => {
  it("writes, opens, and saves a new file", async () => {
    const ide = {
      fileExists: vi.fn().mockResolvedValue(false),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
      getCurrentFile: vi.fn().mockResolvedValue(undefined),
      writeFile: vi.fn().mockResolvedValue(undefined),
      openFile: vi.fn().mockResolvedValue(undefined),
      saveFile: vi.fn().mockResolvedValue(undefined),
      listDir: vi.fn().mockResolvedValue([["src", 2]]),
    };

    const items = await createNewFileImpl(
      { filepath: "src/new-file.ts", contents: "export {};" },
      makeExtras(ide),
    );

    expect(ide.writeFile).toHaveBeenCalledWith(
      "file:///workspace/src/new-file.ts",
      "export {};",
    );
    expect(ide.openFile).toHaveBeenCalled();
    expect(ide.saveFile).toHaveBeenCalled();
    expect(items[0].content).toContain("created");
  });

  it("refuses to overwrite an existing file", async () => {
    const ide = {
      fileExists: vi.fn().mockResolvedValue(true),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
      getCurrentFile: vi.fn().mockResolvedValue(undefined),
      writeFile: vi.fn(),
    };

    await expect(
      createNewFileImpl(
        { filepath: "file:///workspace/exists.ts", contents: "x" },
        makeExtras(ide),
      ),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AgentError);
      expect((error as AgentError).reason).toBe(AgentErrorReason.FileAlreadyExists);
      return true;
    });
    expect(ide.fileExists).toHaveBeenCalled();
  });
});

describe("readCurrentlyOpenFileImpl", () => {
  it("returns the open editor contents fenced with the relative path", async () => {
    const extras = makeExtras({
      getCurrentFile: vi.fn().mockResolvedValue({
        isUntitled: false,
        path: "file:///workspace/src/app.ts",
        contents: "const x = 1;",
      }),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
      resolveRealPath: vi.fn().mockResolvedValue(undefined),
    });

    const items = await readCurrentlyOpenFileImpl({}, extras);

    expect(items).toHaveLength(1);
    expect(items[0].content).toContain("const x = 1;");
    expect(items[0].content).toContain("src/app.ts");
    expect(items[0].name).toBe("Current file: app.ts");
  });

  it("reports when no editor is open", async () => {
    const extras = makeExtras({
      getCurrentFile: vi.fn().mockResolvedValue(undefined),
      getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
    });

    const items = await readCurrentlyOpenFileImpl({}, extras);

    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("No Current File");
    expect(items[0].content).toContain("no files currently open");
  });
});
