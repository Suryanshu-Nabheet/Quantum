import { describe, expect, it, vi } from "vitest";
import type { IDE } from "..";
import { createNewFileTool } from "../tools/definitions/createNewFile";
import { readCurrentlyOpenFileTool } from "../tools/definitions/readCurrentlyOpenFile";
import { applyAgentAccessModes } from "../tools/policies/agentAccess";
import { resolveOutputPath } from "./pathResolver";

function makeIde(
  resolveRealPath: (uri: string) => Promise<string | undefined> = async (uri) =>
    uri.replace(/\/$/, "") === "file:///workspace"
      ? "file:///workspace"
      : undefined,
) {
  return {
    fileExists: vi.fn().mockResolvedValue(false),
    getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
    getCurrentFilePath: vi.fn().mockResolvedValue(undefined),
    getCurrentFile: vi.fn(),
    resolveRealPath: vi.fn(resolveRealPath),
  } as unknown as IDE;
}

describe("resolveOutputPath", () => {
  it("identifies a missing target inside the workspace", async () => {
    const ide = makeIde();

    const result = await resolveOutputPath(ide, "src/new-file.ts");

    expect(result.uri).toBe("file:///workspace/src/new-file.ts");
    expect(result.isWithinWorkspace).toBe(true);
  });

  it("identifies a missing relative target that escapes the workspace", async () => {
    const ide = makeIde();

    const result = await resolveOutputPath(ide, "../outside.ts");

    expect(result.uri).toBe("file:///outside.ts");
    expect(result.isWithinWorkspace).toBe(false);
    const policy = createNewFileTool.evaluateToolCallPolicy!(
      "allowedWithoutPermission",
      { filepath: "../outside.ts" },
      { resolvedPath: result },
    );
    expect(policy).toBe("allowedWithPermission");
    expect(
      applyAgentAccessModes(
        createNewFileTool.function.name,
        policy,
        "strict",
      ),
    ).toBe("disabled");
  });

  it("resolves a missing target through a symlinked parent", async () => {
    const ide = makeIde(async (uri) => {
      if (uri.replace(/\/$/, "") === "file:///workspace") {
        return "file:///workspace";
      }
      if (uri === "file:///workspace/linked/") {
        return "file:///outside/real-directory";
      }
      return undefined;
    });

    const result = await resolveOutputPath(ide, "linked/new-file.ts");

    expect(result.uri).toBe("file:///outside/real-directory/new-file.ts");
    expect(result.isWithinWorkspace).toBe(false);
  });

  it("checks the current file path without fetching its contents", async () => {
    const getCurrentFile = vi.fn();
    const ide = {
      ...makeIde(),
      getCurrentFilePath: vi.fn().mockResolvedValue({
        isUntitled: false,
        path: "file:///outside/current.ts",
      }),
      getCurrentFile,
    } as unknown as IDE;

    const processedArgs = await readCurrentlyOpenFileTool.preprocessArgs!(
      {},
      { ide },
    );
    const policy = readCurrentlyOpenFileTool.evaluateToolCallPolicy!(
      "allowedWithoutPermission",
      {},
      processedArgs,
    );

    expect(getCurrentFile).not.toHaveBeenCalled();
    expect(policy).toBe("allowedWithPermission");
    expect(
      applyAgentAccessModes(
        readCurrentlyOpenFileTool.function.name,
        policy,
        "strict",
      ),
    ).toBe("disabled");
  });
});
