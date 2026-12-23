import { ToolPolicy } from "../../../services/terminal-security/index.js";
import { Tool } from "../..";
import { ResolvedPath, resolveOutputPath } from "../../util/pathResolver";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../builtIn";
import { evaluateFileAccessPolicy } from "../policies/fileAccess";

export const readCurrentlyOpenFileTool: Tool = {
  type: "function",
  displayTitle: "Read Currently Open File",
  wouldLikeTo: "read the current file",
  isCurrently: "reading the current file",
  hasAlready: "read the current file",
  readonly: true,
  isInstant: true,
  group: BUILT_IN_GROUP_NAME,
  function: {
    name: BuiltInToolNames.ReadCurrentlyOpenFile,
    description:
      "Read the currently open file in the IDE. If the user seems to be referring to a file that you can't see, or is requesting an action on content that seems missing, try using this tool.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  defaultToolPolicy: "allowedWithoutPermission",
  preprocessArgs: async (_, { ide }) => {
    if (!ide.getCurrentFilePath) {
      return { pathResolutionFailed: true };
    }
    const currentFile = await ide.getCurrentFilePath();
    if (!currentFile) {
      return {};
    }
    if (currentFile.isUntitled) {
      return {
        resolvedPath: {
          uri: currentFile.path,
          displayPath: currentFile.path,
          isAbsolute: true,
          isWithinWorkspace: false,
        } satisfies ResolvedPath,
      };
    }
    return {
      resolvedPath: await resolveOutputPath(ide, currentFile.path),
    };
  },
  evaluateToolCallPolicy: (
    basePolicy: ToolPolicy,
    _: Record<string, unknown>,
    processedArgs?: Record<string, unknown>,
  ): ToolPolicy => {
    if (processedArgs?.pathResolutionFailed) {
      return "disabled";
    }
    const resolvedPath = processedArgs?.resolvedPath as
      | ResolvedPath
      | undefined;
    return resolvedPath
      ? evaluateFileAccessPolicy(basePolicy, resolvedPath.isWithinWorkspace)
      : basePolicy;
  },
  systemMessageDescription: {
    prefix: `To view the user's currently open file, use the ${BuiltInToolNames.ReadCurrentlyOpenFile} tool.
If the user is asking about a file and you don't see any code, use this to check the current file`,
  },
  toolCallIcon: "DocumentTextIcon",
};
