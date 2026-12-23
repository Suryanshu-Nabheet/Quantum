import { validateMultiEdit } from "workbench/runtime/core/edit/searchAndReplace/multiEditValidation";
import { executeMultiFindAndReplace } from "workbench/runtime/core/edit/searchAndReplace/performReplace";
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

export const multiEditImpl: ClientToolImpl = async (
  args,
  toolCallId,
  extras,
) => {
  const { edits } = validateMultiEdit(args);

  return enqueueFileEdit(async () => {
    const fileUri = await validateSearchAndReplaceFilepath(
      args.filepath,
      extras.hostBridge.ide,
    );
    const editingFileContents = await readEditFile(fileUri, extras);
    const newFileContents = executeMultiFindAndReplace(
      editingFileContents,
      edits,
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
