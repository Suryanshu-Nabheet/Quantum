import { useStore } from "react-redux";
import type { RootState } from "../redux/store";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { HostBridgeContext } from "../context/HostBridge";

import { FromCoreProtocol } from "agent/runtime/core/protocol";
import { useAppDispatch, useAppSelector } from "../redux/hooks";
import { setConfigLoading, setConfigResult } from "../redux/slices/configSlice";
import { setLastNonEditSessionEmpty } from "../redux/slices/editState";
import {
  initializeProfilePreferences,
  setProfiles,
  setSelectedProfile,
} from "../redux/slices/profilesSlice";
import {
  addContextItemsAtIndex,
  newSession,
  setHasReasoningEnabled,
  setIsSessionMetadataLoading,
} from "../redux/slices/sessionSlice";
import {
  closeSession,
  openSession,
  setActiveSession,
} from "../redux/slices/tabsSlice";
import { setTTSActive } from "../redux/slices/uiSlice";

import { modelSupportsReasoning } from "agent/runtime/core/llm/autodetect";
import { cancelStream } from "../redux/thunks/cancelStream";
import { handleApplyStateUpdate } from "../redux/thunks/handleApplyStateUpdate";
import { deleteSession, loadSession, refreshSessionMetadata } from "../redux/thunks/session";
import {
  setDocumentStylesFromTheme,
} from "../styles/theme";
import { setLocalStorage } from "../util/localStorage";
import { migrateLocalStorage } from "../util/migrateLocalStorage";
import { useWebviewListener } from "./useWebviewListener";

function ParallelListeners() {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const hostBridge = useContext(HostBridgeContext);
  const history = useAppSelector((store) => store.session.history);
  const isInEdit = useAppSelector((store) => store.session.isInEdit);
  const selectedProfileId = useAppSelector(
    (store) => store.profiles.selectedProfileId,
  );
  const reasoningSettings = useAppSelector(
    (store) => store.ui.reasoningSettings,
  );
  const hasDoneInitialConfigLoad = useRef(false);

  // Load symbols for chat on any session change
  const sessionId = useAppSelector((state) => state.session.id);
  const sessionTitle = useAppSelector((state) => state.session.title);
  const isStreaming = useAppSelector((state) => state.session.isStreaming);
  const allSessionMetadata = useAppSelector(
    (state) => state.session.allSessionMetadata,
  );
  const openSessionIds = useAppSelector((state) => state.tabs.openSessionIds);
  const activeSessionId = useAppSelector((state) => state.tabs.activeSessionId);
  const initialSessionId = useRef(sessionId);
  const sessionCacheRef = useRef<Map<string, any>>(new Map());
  const lastSyncedTabsRef = useRef<string>("");
  const lastSyncedManagerRef = useRef<string>("");

  const handleConfigUpdate = useCallback(
    async (isInitial: boolean, result: FromCoreProtocol["configUpdate"][0]) => {
      const {
        result: configResult,
        profileId,
        profiles,
      } = result;
      if (isInitial && hasDoneInitialConfigLoad.current) {
        return;
      }
      if (configResult.configLoadInterrupted) {
        dispatch(
          setConfigResult({
            config: undefined,
            errors: [
              {
                fatal: true,
                message:
                  "Failed to load Settings. Check ~/.agent/index/globalContext.json and reload.",
              },
            ],
            configLoadInterrupted: true,
          }),
        );
        return;
      }
      hasDoneInitialConfigLoad.current = true;
      dispatch(setSelectedProfile(profileId));
      if (profiles?.length) {
        dispatch(setProfiles(profiles));
      }
      dispatch(setConfigResult(configResult));

      const isNewProfileId = profileId && profileId !== selectedProfileId;

      if (isNewProfileId) {
        dispatch(
          initializeProfilePreferences({
            defaultSlashCommands: [],
            profileId,
          }),
        );
      }

      // Perform any actions needed with the config
      if (configResult.config?.ui?.fontSize) {
        setLocalStorage("fontSize", configResult.config.ui.fontSize);
        document.body.style.fontSize = `${configResult.config.ui.fontSize}px`;
      }

      const chatModel = configResult.config?.selectedModelByRole.chat;
      const supportsReasoning = modelSupportsReasoning(chatModel);
      const isReasoningDisabled =
        chatModel?.completionOptions?.reasoning === false;
      const wasReasoningPreviouslyEnabled = chatModel?.title
        ? reasoningSettings[chatModel.title] !== false
        : true;
      dispatch(
        setHasReasoningEnabled(
          supportsReasoning &&
            !isReasoningDisabled &&
            wasReasoningPreviouslyEnabled,
        ),
      );
    },
    [dispatch, hasDoneInitialConfigLoad, selectedProfileId, reasoningSettings],
  );

  // Load config from the IDE
  useLayoutEffect(() => {
    let cancelled = false;

    async function initialLoadConfig() {
      dispatch(setConfigLoading(true));
      try {
        const result = await hostBridge.request(
          "config/getSerializedProfileInfo",
          undefined,
        );
        if (!cancelled && result.status === "success") {
          await handleConfigUpdate(true, result.content);
        }
        if (!cancelled && result.status === "error") {
          dispatch(
            setConfigResult({
              config: undefined,
              errors: [
                {
                  fatal: true,
                  message: result.error || "Failed to load Agent settings.",
                },
              ],
              configLoadInterrupted: true,
            }),
          );
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load Agent settings:", error);
          dispatch(
            setConfigResult({
              config: undefined,
              errors: [
                {
                  fatal: true,
                  message:
                    error instanceof Error
                      ? error.message
                      : "Failed to load Agent settings.",
                },
              ],
              configLoadInterrupted: true,
            }),
          );
        }
      } finally {
        if (!cancelled) {
          dispatch(setConfigLoading(false));
        }
      }
    }

    void initialLoadConfig();
    return () => {
      cancelled = true;
    };
  }, [hostBridge]);

  // The workbench restores the active session for the current workspace.
  // Load metadata separately for the History UI.
  useEffect(() => {
    let cancelled = false;

    async function restoreHistory() {
      dispatch(setIsSessionMetadataLoading(true));
      try {
        const refreshResult = dispatch(refreshSessionMetadata({}));
        if (
          refreshResult &&
          typeof refreshResult.unwrap === "function"
        ) {
          await refreshResult.unwrap();
        }
      } catch (error) {
        console.error("Failed to list saved chat sessions:", error);
      }

      if (!cancelled) {
        dispatch(setIsSessionMetadataLoading(false));
      }
    }

    void restoreHistory();
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  useWebviewListener(
    "configUpdate",
    async (update) => {
      if (!update) {
        return;
      }
      await handleConfigUpdate(false, update);
    },
    [handleConfigUpdate],
  );

  // ON LOAD
  useEffect(() => {
    // Override persisted state
    void dispatch(cancelStream());
  }, []);

  // IDE event listeners
  useWebviewListener(
    "getWebviewHistoryLength",
    async () => {
      return history.length;
    },
    [history],
  );

  useWebviewListener(
    "getCurrentSessionId",
    async () => {
      return sessionId;
    },
    [sessionId],
  );

  useWebviewListener("setInactive", async () => {
    void dispatch(cancelStream());
  });

  useWebviewListener("loadAgentSession", async (data) => {
    const session = store.getState().session;
    if (data.session && session.id === initialSessionId.current &&
        session.history.length === 0 && !session.isStreaming) {
      dispatch(newSession(data.session));
    }
  }, [dispatch, store]);

  useWebviewListener("setTTSActive", async (status) => {
    dispatch(setTTSActive(status));
  });

  useWebviewListener("addContextItem", async (data) => {
    dispatch(
      addContextItemsAtIndex({
        index: data.historyIndex,
        contextItems: [data.item],
      }),
    );
  });


  useWebviewListener(
    "updateApplyState",
    async (state) => {
      void dispatch(handleApplyStateUpdate(state));
    },
    [],
  );

  useEffect(() => {
    if (!isInEdit) {
      dispatch(setLastNonEditSessionEmpty(history.length === 0));
    }
  }, [isInEdit, history]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }
    sessionCacheRef.current.set(sessionId, {
      sessionId,
      title: sessionTitle,
      workspaceDirectory: "",
      history,
    });
  }, [sessionId, sessionTitle, history]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }
    dispatch(openSession(sessionId));
  }, [dispatch, sessionId]);

  useEffect(() => {
    if (openSessionIds.length === 0) {
      return;
    }
    const safeMetadata = Array.isArray(allSessionMetadata) ? allSessionMetadata : [];
    const tabs = openSessionIds.map((id) => {
      const meta = safeMetadata.find((m) => m.sessionId === id);
      const cached = sessionCacheRef.current.get(id);
      const rawTitle =
        id === sessionId
          ? sessionTitle || meta?.title || cached?.title
          : cached?.title || meta?.title;
      const title =
        !rawTitle || rawTitle === "New Session" ? "New Agent" : rawTitle;
      return {
        id,
        title,
        isActive: id === activeSessionId,
      };
    });
    const serialized = JSON.stringify(tabs);
    if (serialized === lastSyncedTabsRef.current) {
      return;
    }
    lastSyncedTabsRef.current = serialized;
    hostBridge.post("syncAgentTabs" as any, { tabs } as any);
  }, [openSessionIds, activeSessionId, sessionId, sessionTitle, allSessionMetadata, hostBridge]);

  useEffect(() => {
    const seen = new Set<string>();
    const sessions: {
      id: string;
      title: string;
      dateCreated?: string;
      isActive: boolean;
      status: "running" | "done" | "idle";
    }[] = [];
    const safeMetadata = Array.isArray(allSessionMetadata) ? allSessionMetadata : [];
    if (sessionId) {
      const meta = safeMetadata.find((m) => m.sessionId === sessionId);
      const rawTitle = sessionTitle || meta?.title;
      const status: "running" | "done" | "idle" = isStreaming
        ? "running"
        : history.length > 0
          ? "done"
          : "idle";
      sessions.push({
        id: sessionId,
        title: !rawTitle || rawTitle === "New Session" ? "New Agent" : rawTitle,
        dateCreated: meta?.dateCreated,
        isActive: true,
        status,
      });
      seen.add(sessionId);
    }
    for (const meta of safeMetadata) {
      if (seen.has(meta.sessionId)) {
        continue;
      }
      seen.add(meta.sessionId);
      const rawTitle = meta.title;
      const hasHistory = Boolean(rawTitle && rawTitle !== "New Session");
      sessions.push({
        id: meta.sessionId,
        title: !rawTitle || rawTitle === "New Session" ? "New Agent" : rawTitle,
        dateCreated: meta.dateCreated,
        isActive: meta.sessionId === sessionId,
        status: hasHistory ? "done" : "idle",
      });
    }
    const serialized = JSON.stringify(sessions);
    if (serialized === lastSyncedManagerRef.current) {
      return;
    }
    lastSyncedManagerRef.current = serialized;
    hostBridge.post("syncAgentManager" as any, { sessions } as any);
  }, [sessionId, sessionTitle, isStreaming, history.length, allSessionMetadata, hostBridge]);

  const snapshotCurrentSession = useCallback(() => {
    const s = store.getState().session;
    if (!s.id) {
      return;
    }
    sessionCacheRef.current.set(s.id, {
      sessionId: s.id,
      title: s.title,
      workspaceDirectory: "",
      history: s.history,
    });
  }, [store]);

  const switchToTab = useCallback(
    async (targetId: string) => {
      if (targetId === store.getState().session.id) {
        dispatch(setActiveSession(targetId));
        return;
      }
      snapshotCurrentSession();
      dispatch(setActiveSession(targetId));

      const cached = sessionCacheRef.current.get(targetId);
      if (cached) {
        // Instant 0ms switch from in-memory snapshot.
        dispatch(newSession(cached));
        return;
      }
      await dispatch(
        loadSession({
          sessionId: targetId,
          saveCurrentSession: store.getState().session.history.length > 0,
        }),
      );
    },
    [dispatch, snapshotCurrentSession, store],
  );

  useWebviewListener(
    "selectAgentTab",
    async (data) => {
      const targetId = data?.sessionId;
      if (!targetId || targetId === activeSessionId) {
        return;
      }
      await switchToTab(targetId);
    },
    [activeSessionId, switchToTab],
  );

  useWebviewListener(
    "closeAgentTab",
    async (data) => {
      const targetId = data?.sessionId;
      if (!targetId) {
        return;
      }
      const wasActive = targetId === activeSessionId;
      const next = openSessionIds.filter((s) => s !== targetId);
      sessionCacheRef.current.delete(targetId);
      dispatch(closeSession(targetId));
      if (!wasActive) {
        return;
      }
      if (!next.length) {
        dispatch(newSession());
        return;
      }
      const neighbour =
        next[Math.min(openSessionIds.indexOf(targetId), next.length - 1)];
      await switchToTab(neighbour);
    },
    [dispatch, activeSessionId, openSessionIds, switchToTab],
  );

  useWebviewListener(
    "deleteAgentSession",
    async (data) => {
      const targetId = data?.sessionId;
      if (!targetId) {
        return;
      }
      sessionCacheRef.current.delete(targetId);
      dispatch(closeSession(targetId));
      await dispatch(deleteSession(targetId));
    },
    [dispatch],
  );

  useEffect(() => {
    migrateLocalStorage(dispatch);
  }, []);

  return <></>;
}

export default ParallelListeners;
