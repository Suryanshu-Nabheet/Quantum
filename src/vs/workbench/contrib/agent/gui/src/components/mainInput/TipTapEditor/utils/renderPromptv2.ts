import { SlashCommandDescWithSource } from "workbench/runtime/core/index.js";
import { SUPPORTED_PROMPT_CONTEXT_PROVIDERS } from "workbench/runtime/core/promptFiles";
import { resolveRelativePathInDir } from "workbench/runtime/core/util/ideUtils";
import { IHostBridge } from "../../../../context/HostBridge";
import { GetContextRequest } from "./types";

export async function getPromptV2ContextRequests(
  hostBridge: IHostBridge,
  command: SlashCommandDescWithSource,
): Promise<GetContextRequest[]> {
  if (!command.prompt) {
    return [];
  }
  const workspaceDirs = await hostBridge.ide.getWorkspaceDirs();
  const visitedFiles = new Set<string>();
  if (command.sourceFile) {
    visitedFiles.add(command.sourceFile);
  }

  const contextRequests: GetContextRequest[] = [];

  async function addContextRequestsRecursive(promptBody: string) {
    // Files
    const templateMatches = promptBody.matchAll(/@([^\s]+)/g);
    for (const match of templateMatches) {
      const name = match[1];

      if (SUPPORTED_PROMPT_CONTEXT_PROVIDERS.includes(name)) {
        contextRequests.push({
          provider: name,
        });
        continue;
      }

      // Files
      const resolvedFileUri = await resolveRelativePathInDir(
        match[1],
        hostBridge.ide,
        workspaceDirs,
      );
      if (resolvedFileUri) {
        if (visitedFiles.has(resolvedFileUri)) {
          continue;
        }
        visitedFiles.add(resolvedFileUri);
        contextRequests.push({
          provider: "file",
          query: resolvedFileUri,
        });
      }
    }
  }
  await addContextRequestsRecursive(command.prompt);
  return contextRequests;
}
