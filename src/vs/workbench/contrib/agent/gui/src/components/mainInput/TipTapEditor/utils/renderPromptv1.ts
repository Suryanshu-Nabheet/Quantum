import {
  ContextProviderName,
  RangeInFile,
  SlashCommandDescWithSource,
} from "workbench/runtime/core/index.js";
import { SUPPORTED_PROMPT_CONTEXT_PROVIDERS } from "workbench/runtime/core/promptFiles";
import { renderTemplatedString } from "workbench/runtime/core/util/handlebars/renderTemplatedString";
import { resolveRelativePathInDir } from "workbench/runtime/core/util/ideUtils";
import { IHostBridge } from "../../../../context/HostBridge";

export async function getRenderedV1Prompt(
  hostBridge: IHostBridge,
  command: SlashCommandDescWithSource,
  userInput: string,
  selectedCode: RangeInFile[],
): Promise<string> {
  if (!command.prompt) {
    return "";
  }
  const handleBarHelpers = SUPPORTED_PROMPT_CONTEXT_PROVIDERS.map(
    (name: ContextProviderName): [string, Handlebars.HelperDelegate] => [
      name,
      async (helperContext: any) => {
        const response = await hostBridge.request("context/getContextItems", {
          fullInput: userInput,
          name,
          query: "",
          selectedCode,
          isInAgentMode: false,
        });
        if (response.status === "success") {
          return response.content.map((item) => item.content).join("\n\n");
        } else {
          throw new Error(
            `Failed to get context items from provider "${name}": ${response.error}`,
          );
        }
      },
    ],
  );
  const workspaceDirs = await hostBridge.ide.getWorkspaceDirs();
  const getUriFromPath = (path: string) => {
    return resolveRelativePathInDir(path, hostBridge.ide, workspaceDirs);
  };
  const handlebars = (await import("handlebars")).default;
  let rendered = await renderTemplatedString(
    handlebars,
    command.prompt,
    { input: userInput },
    handleBarHelpers,
    hostBridge.ide.readFile.bind(hostBridge.ide),
    getUriFromPath,
  );
  // For prompt file append the input if it isn't rendered
  if (!rendered.includes(userInput)) {
    rendered = rendered + `\n\n${userInput}`;
  }
  return rendered.trim();
}
