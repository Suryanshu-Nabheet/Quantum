import { describe, expect, it } from "vitest";

import { convertPromptBlockToSlashCommand } from "./promptBlockSlashCommand";
import { convertRuleBlockToSlashCommand } from "./ruleBlockSlashCommand";

describe("convertPromptBlockToSlashCommand", () => {
  it("maps a stored prompt onto the slash-command shape", () => {
    const command = convertPromptBlockToSlashCommand({
      name: "release-notes",
      description: "Draft release notes",
      prompt: "Summarize the diff since the last tag.",
      sourceFile: "file:///ws/.agent/prompts/release.md",
    });

    expect(command).toEqual({
      name: "release-notes",
      description: "Draft release notes",
      prompt: "Summarize the diff since the last tag.",
      source: "quantum-settings-prompt",
      sourceFile: "file:///ws/.agent/prompts/release.md",
    });
  });

  it("defaults the description when omitted", () => {
    const command = convertPromptBlockToSlashCommand({
      name: "bare",
      prompt: "p",
    });

    expect(command.description).toBe("");
    expect(command.sourceFile).toBeUndefined();
  });
});

describe("convertRuleBlockToSlashCommand", () => {
  const baseRule = {
    description: "when to apply",
    source: "default-chat" as const,
    sourceFile: "file:///ws/.agent/rules/r.md",
    slug: "r",
  };

  it("uses the rule name when present", () => {
    const command = convertRuleBlockToSlashCommand({
      ...baseRule,
      name: "naming",
      rule: "Use descriptive names everywhere.",
    });

    expect(command.name).toBe("naming");
    expect(command.source).toBe("invokable-rule");
    expect(command.slug).toBe("r");
    expect(command.prompt).toBe("Use descriptive names everywhere.");
  });

  it("truncates long unnamed rules for the display name", () => {
    const longRule = "A".repeat(40);
    const command = convertRuleBlockToSlashCommand({
      ...baseRule,
      rule: longRule,
    });

    expect(command.name).toBe("A".repeat(20) + "...");
    expect(command.prompt).toBe(longRule);
  });

  it("keeps short unnamed rules verbatim", () => {
    const command = convertRuleBlockToSlashCommand({
      ...baseRule,
      rule: "short rule",
    });

    expect(command.name).toBe("short rule");
  });
});
