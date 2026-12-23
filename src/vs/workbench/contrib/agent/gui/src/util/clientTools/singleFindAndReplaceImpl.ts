import { validateSingleEdit } from "workbench/runtime/core/edit/searchAndReplace/findAndReplaceUtils";
import { executeFindAndReplace } from "workbench/runtime/core/edit/searchAndReplace/performReplace";
import { validateSearchAndReplaceFilepath } from "workbench/runtime/core/edit/searchAndReplace/validateArgs";
import { v4 as uuid } from "uuid";
import { applyForEditTool } from "../../redux/thunks/handleApplyStateUpdate";
import {
  driverOwnsToolBatch,
  enqueueFileEdit,
  waitForFileEditToSettle,
} from "../../redux/util";
import { ClientToolImpl } from "./callClientTool";
import { readEditFile } from "./readEditFile";

export const singleFindAndReplaceImpl: ClientToolImpl = async (
  args,
  toolCallId,
  extras,
) => {
  const { oldString, newString, replaceAll } = validateSingleEdit(
    args.old_string,
    args.new_string,
    args.replace_all,
  );

  return enqueueFileEdit(async () => {
    const fileUri = await validateSearchAndReplaceFilepath(
      args.filepath,
      extras.hostBridge.ide,
    );
    const editingFileContents = await readEditFile(fileUri, extras);
    const newFileContents = executeFindAndReplace(
      editingFileContents,
      oldString,
      newString,
      replaceAll ?? false,
      0,
    );

    const streamId = uuid();
    void extras.dispatch(
      applyForEditTool({
        streamId,
        toolCallId,
        text: newFileContents,
        filepath: fileUri,
        isSearchAndReplace: true,
        expectedOriginalContent: editingFileContents,
      }),
    );
    if (driverOwnsToolBatch()) {
      await waitForFileEditToSettle(extras.getState, toolCallId);
    }

    return {
      respondImmediately: false,
      output: undefined,
    };
  });
};
