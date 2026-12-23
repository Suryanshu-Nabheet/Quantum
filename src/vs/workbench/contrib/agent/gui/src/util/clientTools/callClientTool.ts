import { ContextItem, ToolCallState } from "workbench/runtime/core/index.js";
import { BuiltInToolNames } from "workbench/runtime/core/tools/builtIn";
import { AgentError, AgentErrorReason } from "workbench/runtime/core/util/errors";
import { IHostBridge } from "../../context/HostBridge";
import { AppThunkDispatch, RootState } from "../../redux/store";
import { editToolImpl } from "./editImpl";
import { multiEditImpl } from "./multiEditImpl";
import { singleFindAndReplaceImpl } from "./singleFindAndReplaceImpl";

export interface ClientToolExtras {
  getState: () => RootState;
  dispatch: AppThunkDispatch;
  hostBridge: IHostBridge;
  editPreview?: { filepath: string; contents: string };
}

interface ClientToolOutput {
  output: ContextItem[] | undefined;
  respondImmediately: boolean;
}

interface ClientToolResult extends ClientToolOutput {
  error?: AgentError;
}

export type ClientToolImpl = (
  args: any,
  toolCallId: string,
  extras: ClientToolExtras,
) => Promise<ClientToolOutput>;

export async function callClientTool(
  toolCallState: ToolCallState,
  extras: ClientToolExtras,
): Promise<ClientToolResult> {
  const { toolCall, parsedArgs, processedArgs } = toolCallState;
  if (typeof processedArgs?.fileUri === "string" &&
      typeof processedArgs.editingFileContents === "string") {
    extras = {
      ...extras,
      editPreview: { filepath: processedArgs.fileUri, contents: processedArgs.editingFileContents },
    };
  }
  try {
    let output: ClientToolOutput;
    switch (toolCall.function.name) {
      case BuiltInToolNames.EditExistingFile:
        output = await editToolImpl(parsedArgs, toolCall.id, extras);
        break;
      case BuiltInToolNames.SingleFindAndReplace:
        output = await singleFindAndReplaceImpl(
          parsedArgs,
          toolCall.id,
          extras,
        );
        break;
      case BuiltInToolNames.MultiEdit:
        output = await multiEditImpl(parsedArgs, toolCall.id, extras);
        break;
      default:
        throw new Error(`Invalid client tool name ${toolCall.function.name}`);
    }
    return output;
  } catch (e) {
    return {
      respondImmediately: true,
      error:
        e instanceof AgentError
          ? e
          : e instanceof Error
            ? new AgentError(AgentErrorReason.Unspecified, e.message)
            : new AgentError(AgentErrorReason.Unknown, String(e)),
      output: undefined,
    };
  }
}
