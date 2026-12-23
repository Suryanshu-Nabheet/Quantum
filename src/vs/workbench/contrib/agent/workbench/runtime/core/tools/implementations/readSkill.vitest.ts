import { describe, expect, it, vi } from "vitest";

import type { ToolExtras } from "../..";
import { AgentError, AgentErrorReason } from "../../util/errors";
import { readSkillImpl } from "./readSkill";

function skillFrontmatter(name: string, description: string): string {
  return `---
name: ${name}
description: ${description}
---

${name} instructions.`;
}

function makeExtras(ide: Record<string, unknown>): ToolExtras {
  return {
    ide: ide as unknown as ToolExtras["ide"],
    llm: {} as ToolExtras["llm"],
    fetch: vi.fn(),
    config: {} as ToolExtras["config"],
    tool: { displayTitle: "t" } as ToolExtras["tool"],
  };
}

/** IDE fake serving a skills tree through listDir/readFile. */
function makeIdeWithSkills(files: Record<string, string>) {
  const uris = Object.keys(files);
  // listDir returns [name, FileType][] where 1 = file, 2 = directory.
  // Each file contributes itself to its parent dir and a directory entry to
  // every ancestor, keyed by the ancestor's full URI.
  const dirIndex = new Map<string, Array<[string, number]>>();
  for (const uri of uris) {
    let parent = uri;
    let child = "";
    while (parent.includes("/")) {
      const slash = parent.lastIndexOf("/");
      const name = parent.slice(slash + 1);
      if (!name) {
        break;
      }
      if (child) {
        const entries = dirIndex.get(parent) ?? [];
        if (!entries.some(([n]) => n === child)) {
          entries.push([child, uri.endsWith(child) ? 1 : 2]);
          dirIndex.set(parent, entries);
        }
      }
      child = name;
      parent = parent.slice(0, slash);
    }
  }
  return {
    getWorkspaceDirs: vi.fn().mockResolvedValue(["file:///workspace"]),
    fileExists: vi.fn().mockImplementation(async (uri: string) =>
      uris.includes(uri) || dirIndex.has(uri),
    ),
    readFile: vi.fn().mockImplementation(async (uri: string) => files[uri] ?? ""),
    listDir: vi.fn().mockImplementation(async (uri: string) =>
      dirIndex.get(uri) ?? [],
    ),
    getFileStats: vi.fn().mockResolvedValue({}),
  };
}

describe("readSkillImpl", () => {
  it("returns the skill content and lists its supporting files", async () => {
    const ide = makeIdeWithSkills({
      "file:///workspace/.claude/skills/deploy/SKILL.md": skillFrontmatter(
        "deploy",
        "How to deploy the service",
      ),
    });

    const items = await readSkillImpl({ skillName: "deploy" }, makeExtras(ide));

    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("Skill: deploy");
    expect(items[0].content).toContain("deploy instructions.");
  });

  it("fails with SkillNotFound and lists available skills", async () => {
    const ide = makeIdeWithSkills({
      "file:///workspace/.claude/skills/deploy/SKILL.md": skillFrontmatter(
        "deploy",
        "How to deploy the service",
      ),
    });

    await expect(
      readSkillImpl({ skillName: "missing" }, makeExtras(ide)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AgentError);
      expect((error as AgentError).reason).toBe(AgentErrorReason.SkillNotFound);
      expect((error as AgentError).message).toContain("deploy");
      return true;
    });
  });
});
