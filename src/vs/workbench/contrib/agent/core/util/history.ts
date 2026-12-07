import * as fs from "fs";

import { BaseSessionMetadata, Session } from "../index.js";
import { ListHistoryOptions } from "../protocol/core.js";

import { withAgentStateLock, writeAtomically } from "./stateFile.js";
import { NEW_SESSION_TITLE } from "./constants.js";
import {
  getSessionFilePath,
  getSessionsFolderPath,
  getSessionsListPath,
} from "./paths.js";
function safeParseArray<T>(
  value: string,
  errorMessage: string = "Error parsing array",
): T[] | undefined {
  try {
    return JSON.parse(value) as T[];
  } catch (e: any) {
    console.warn(`${errorMessage}: ${e}`);
    return undefined;
  }
}

export class HistoryManager {
  list(options: ListHistoryOptions): BaseSessionMetadata[] {
    const filepath = getSessionsListPath();
    if (!fs.existsSync(filepath)) {
      return [];
    }
    const content = fs.readFileSync(filepath, "utf8");

    let sessions = safeParseArray<BaseSessionMetadata>(content) ?? [];
    sessions = sessions
      .filter((session: any) => {
        // Filter out old format
        return typeof session.session_id !== "string";
        // Reverse to show newest first; sessions.json is chronological by creation
      })
      .reverse();

    // Workspace filter applies before limit/offset so paging counts only
    // matching sessions (restoreActiveSession previously lost workspaces
    // whose newest session fell outside the global newest-100 window).
    if (options.workspaceDirectories?.length) {
      const dirs = new Set(options.workspaceDirectories);
      sessions = sessions.filter((session) =>
        dirs.has(session.workspaceDirectory),
      );
    }

    // Apply limit and offset
    if (options.limit) {
      const offset = options.offset || 0;
      sessions = sessions.slice(offset, offset + options.limit);
    }

    return sessions;
  }

  delete(sessionId: string) {
    return withAgentStateLock(() => {
      // Delete a session
      const sessionFile = getSessionFilePath(sessionId);
      if (!fs.existsSync(sessionFile)) {
        throw new Error(`Session file ${sessionFile} does not exist`);
      }
      fs.unlinkSync(sessionFile);

      // Read and update the sessions list
      const sessionsListFile = getSessionsListPath();
      const sessionsListRaw = fs.readFileSync(sessionsListFile, "utf-8");
      let sessionsList =
        safeParseArray<BaseSessionMetadata>(
          sessionsListRaw,
          "Error parsing sessions.json",
        ) ?? [];

      sessionsList = sessionsList.filter(
        (session) => session.sessionId !== sessionId,
      );

      // Compact JSON: pretty-printing inflated every save's stringify+write.
      writeAtomically(sessionsListFile, JSON.stringify(sessionsList));
    });
  }

  clearAll() {
    return withAgentStateLock(() => {
      fs.rmSync(getSessionsFolderPath(), { recursive: true, force: true });
    });
  }

  load(sessionId: string): Session {
    try {
      const sessionFile = getSessionFilePath(sessionId);
      if (!fs.existsSync(sessionFile)) {
        throw new Error(`Session file ${sessionFile} does not exist`);
      }
      const session: Session = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
      session.sessionId = sessionId;
      return session;
    } catch (e) {
      console.log(`Error loading session: ${e}`);
      return {
        history: [],
        title: NEW_SESSION_TITLE,
        workspaceDirectory: "",
        sessionId: sessionId,
      };
    }
  }

  save(session: Session) {
    return withAgentStateLock(() => {
      // Save the main session json file
      // Explicitely rewriting here to influence the written key order in the file!
      // e.g. id at the top, history next, etc.
      const orderedSession: Session = {
        sessionId: session.sessionId,
        title: session.title,
        workspaceDirectory: session.workspaceDirectory,
        history: session.history,
      };
      if (session.mode) {
        orderedSession.mode = session.mode;
      }
      if (session.chatModelTitle !== undefined) {
        orderedSession.chatModelTitle = session.chatModelTitle;
      }
      if (session.usage !== undefined) {
        orderedSession.usage = session.usage;
      }
      if (session.todos !== undefined) {
        orderedSession.todos = session.todos;
      }
      if (session.planBrief !== undefined) {
        orderedSession.planBrief = session.planBrief;
      }
      if (session.reviewEdits?.length) {
        orderedSession.reviewEdits = session.reviewEdits;
      }

      writeAtomically(
        getSessionFilePath(session.sessionId),
        JSON.stringify(orderedSession),
      );

      // Read and update the sessions list
      const sessionsListFilePath = getSessionsListPath();
      try {
        const rawSessionsList = fs.readFileSync(sessionsListFilePath, "utf-8");

        let sessionsList: BaseSessionMetadata[];
        try {
          sessionsList = JSON.parse(rawSessionsList);
        } catch (e) {
          if (rawSessionsList.trim() === "") {
            writeAtomically(sessionsListFilePath, JSON.stringify([]));
            sessionsList = [];
          } else {
            throw e;
          }
        }

        let found = false;
        const messageCount = session.history.filter(
          (item) => item.message.role === "assistant",
        ).length;
        for (const sessionMetadata of sessionsList) {
          if (sessionMetadata.sessionId === session.sessionId) {
            sessionMetadata.title = session.title;
            sessionMetadata.workspaceDirectory = session.workspaceDirectory;
            sessionMetadata.messageCount = messageCount;
            found = true;
            break;
          }
        }

        if (!found) {
          const sessionMetadata: BaseSessionMetadata = {
            sessionId: session.sessionId,
            title: session.title,
            dateCreated: String(Date.now()),
            workspaceDirectory: session.workspaceDirectory,
            messageCount,
          };
          sessionsList.push(sessionMetadata);
        }

        writeAtomically(
          sessionsListFilePath,
          JSON.stringify(sessionsList),
        );
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new Error(
            `It looks like there is a JSON formatting error in your sessions.json file (${sessionsListFilePath}). Please fix this before creating a new session.`,
          );
        }
        throw new Error(
          `It looks like there is a validation error in your sessions.json file (${sessionsListFilePath}). Please fix this before creating a new session. Error: ${error}`,
        );
      }
    });
  }
}

const historyManager = new HistoryManager();

export default historyManager;
