import { ConfigResult } from "../../services/agent-config/index.js";

import { ProfileDescription } from "../config/ProfileLifecycleManager";
import type {
  BrowserSerializedAgentConfig,
  ContextItem,
  ContextItemWithId,
  ContextProviderName,
  Session,
} from "../index.js";

export type ToWebviewFromIdeOrCoreProtocol = {
  configUpdate: [
    {
      result: ConfigResult<BrowserSerializedAgentConfig>;
      profileId: string | null;
      profiles: ProfileDescription[];
    },
    void,
  ];
  getDefaultModelTitle: [undefined, string | undefined];
  refreshSubmenuItems: [
    {
      providers: "all" | ContextProviderName[];
    },
    void,
  ];
  didCloseFiles: [{ uris: string[] }, void];
  isAgentInputFocused: [undefined, boolean];
  addContextItem: [
    {
      historyIndex: number;
      item: ContextItemWithId;
    },
    void,
  ];
  setTTSActive: [boolean, void];
  getWebviewHistoryLength: [undefined, number];
  getCurrentSessionId: [undefined, string];

  sessionUpdate: [{ sessionInfo: Session }, void];
  toolCallPartialOutput: [
    { toolCallId: string; contextItems: ContextItem[] },
    void,
  ];
};
