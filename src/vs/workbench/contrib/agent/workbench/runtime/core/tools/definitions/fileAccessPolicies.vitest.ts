import { describe, expect, it, vi } from "vitest";
import type { IDE } from "../..";
import { editFileTool } from "./editFile";
import { multiEditTool } from "./multiEdit";
import { singleFindAndReplaceTool } from "./singleFindAndReplace";

function makeIde() {
  return {
    fileExists: vi.fn().mockResolvedValue(true),
    getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
    resolveRealPath: vi.fn(async (uri: string) =>
      uri === "file:///workspace" ? uri : uri,
    ),
    readFile: vi.fn().mockResolvedValue("contents that require permission"),
  } as unknown as IDE;
}

describe("file edit access policies", () => {
  it("requires permission before editing a file outside the workspace", async () => {
    const ide = makeIde();
    const processedArgs = await editFileTool.preprocessArgs!(
      { filepath: "/tmp/external.ts", changes: "replacement" },
      { ide },
    );

    expect(
      editFileTool.evaluateToolCallPolicy!(
        "allowedWithoutPermission",
        { filepath: "/tmp/external.ts" },
        processedArgs,
      ),
    ).toBe("allowedWithPermission");
  });

  it("validates find-and-replace paths without reading file contents", async () => {
    const ide = makeIde();
    const args = {
      filepath: "/tmp/external.ts",
      old_string: "before",
      new_string: "after",
    };
    const processedArgs = await singleFindAndReplaceTool.preprocessArgs!(args, {
      ide,
    });

    expect(ide.readFile).not.toHaveBeenCalled();
    expect(
      singleFindAndReplaceTool.evaluateToolCallPolicy!(
        "allowedWithoutPermission",
        args,
        processedArgs,
      ),
    ).toBe("allowedWithPermission");
  });

  it("validates multi-edit paths without reading file contents", async () => {
    const ide = makeIde();
    const args = {
      filepath: "/tmp/external.ts",
      edits: [{ old_string: "before", new_string: "after" }],
    };
    const processedArgs = await multiEditTool.preprocessArgs!(args, { ide });

    expect(ide.readFile).not.toHaveBeenCalled();
    expect(
      multiEditTool.evaluateToolCallPolicy!(
        "allowedWithoutPermission",
        args,
        processedArgs,
      ),
    ).toBe("allowedWithPermission");
  });
});
