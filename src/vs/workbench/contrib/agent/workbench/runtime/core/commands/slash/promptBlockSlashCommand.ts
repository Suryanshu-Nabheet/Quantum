import { Prompt } from "../../../services/agent-config/index.js";
import { SlashCommandWithSource } from "../..";

export function convertPromptBlockToSlashCommand(
  prompt: Prompt,
): SlashCommandWithSource {
  return {
    name: prompt.name,
    description: prompt.description ?? "",
    prompt: prompt.prompt,
    source: "quantum-settings-prompt",
    sourceFile: prompt.sourceFile,
  };
}
