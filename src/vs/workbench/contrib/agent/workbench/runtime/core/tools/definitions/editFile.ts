import { ToolPolicy } from "../../../services/terminal-security/index.js";
import { Tool } from "../..";
import { AgentError, AgentErrorReason } from "../../util/errors";
import { ResolvedPath, resolveInputPath } from "../../util/pathResolver";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../builtIn";
import { evaluateFileAccessPolicy } from "../policies/fileAccess";

export const NO_PARALLEL_TOOL_CALLING_INSTRUCTION =
  "You can edit several files in one turn, one call per file. The calls run one after another, so a later call sees earlier writes. Do not send two calls for the same file in one turn.";

const CHANGES_DESCRIPTION =
  "Any modifications to the file, showing only needed changes. Do NOT wrap this in a codeblock or write anything besides the code changes. In larger files, use brief language-appropriate placeholders for large unmodified sections, e.g. '// ... existing code ...'";

export const editFileTool: Tool = {
  type: "function",
  displayTitle: "Edit File",
  wouldLikeTo: "edit {{{ filepath }}}",
  isCurrently: "editing {{{ filepath }}}",
  hasAlready: "edited {{{ filepath }}}",
  group: BUILT_IN_GROUP_NAME,
  readonly: false,
  isInstant: false,
  function: {
    name: BuiltInToolNames.EditExistingFile,
    description: `Edit an existing file. Read it first if you do not already have its contents. ${NO_PARALLEL_TOOL_CALLING_INSTRUCTION}`,
    parameters: {
      type: "object",
      required: ["filepath", "changes"],
      properties: {
        filepath: {
          type: "string",
          description:
            "The path of the file to edit, relative to the root of the workspace.",
        },
        changes: {
          type: "string",
          description: CHANGES_DESCRIPTION,
        },
      },
    },
  },
  defaultToolPolicy: "allowedWithoutPermission",
  preprocessArgs: async (args, { ide }) => {
    const filepath = args.filepath;
    if (typeof filepath !== "string" || !filepath.trim()) {
      throw new AgentError(
        AgentErrorReason.FileNotFound,
        "A filepath is required to edit a file.",
      );
    }
    const resolvedPath = await resolveInputPath(ide, filepath);
    if (!resolvedPath) {
      throw new AgentError(
        AgentErrorReason.FileNotFound,
        `File "${filepath}" does not exist or is not accessible.`,
      );
    }
    return { resolvedPath };
  },
  evaluateToolCallPolicy: (
    basePolicy: ToolPolicy,
    _: Record<string, unknown>,
    processedArgs?: Record<string, unknown>,
  ): ToolPolicy => {
    const resolvedPath = processedArgs?.resolvedPath as
      | ResolvedPath
      | undefined;
    return resolvedPath
      ? evaluateFileAccessPolicy(basePolicy, resolvedPath.isWithinWorkspace)
      : basePolicy;
  },
  systemMessageDescription: {
    prefix: `To edit an EXISTING file, use the ${BuiltInToolNames.EditExistingFile} tool with
- filepath: the relative filepath to the file.
- changes: ${CHANGES_DESCRIPTION}
Only use this tool if you already know the contents of the file. Otherwise, use the ${BuiltInToolNames.ReadFile} or ${BuiltInToolNames.ReadCurrentlyOpenFile} tool to read it first.
For example:`,
    exampleArgs: [
      ["filepath", "path/to/the_file.ts"],
      [
        "changes",
        "// ... existing code ...\nfunction subtract(a: number, b: number): number {\n  return a - b;\n}\n// ... rest of code ...",
      ],
    ],
  },
};
