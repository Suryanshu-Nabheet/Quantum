import { createAsyncThunk } from "@reduxjs/toolkit";
import StreamErrorDialog from "../../pages/gui/StreamError";
import { setDialogMessage, setShowDialog } from "../slices/uiSlice";
import { ThunkApiType } from "../store";
import { cancelStream } from "./cancelStream";
import {
  flushDebouncedSessionSave,
  scheduleDebouncedSessionSave,
} from "../util/debouncedSessionSave";

export const streamThunkWrapper = createAsyncThunk<
  void,
  () => Promise<void>,
  ThunkApiType
>("chat/streamWrapper", async (runStream, { dispatch, getState }) => {
  const streamSessionId = getState().session.id;

  try {
    await runStream();
    const state = getState();
    if (state.session.id !== streamSessionId || state.session.isInEdit) {
      return;
    }
    if (state.session.isStreaming) {
      scheduleDebouncedSessionSave(dispatch);
    } else {
      await flushDebouncedSessionSave(dispatch);
    }
  } catch (e) {
    // The driver owns retries for individual model turns. Repeating this
    // wrapper would also repeat any tools already executed by the stream.
    if (getState().session.id !== streamSessionId) {
      return;
    }
    await dispatch(cancelStream(streamSessionId));
    dispatch(setDialogMessage(<StreamErrorDialog error={e} />));
    dispatch(setShowDialog(true));
  }
});
