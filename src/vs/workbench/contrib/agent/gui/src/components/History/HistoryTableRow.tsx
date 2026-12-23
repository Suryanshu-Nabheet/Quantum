import {
  ArrowDownOnSquareIcon,
  PencilSquareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { BaseSessionMetadata } from "workbench/runtime/core/index.js";

import { getUriPathBasename } from "workbench/runtime/core/util/uri";
import React, { useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Input } from "..";
import { HostBridgeContext } from "../../context/HostBridge";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { exitEdit } from "../../redux/thunks/edit";
import {
  deleteSession,
  getSession,
  loadSession,
  updateSession,
} from "../../redux/thunks/session";
import { isShareSessionSupported } from "../../util";
import HeaderButtonWithToolTip from "../gui/HeaderButtonWithToolTip";
import { ToolTip } from "../gui/Tooltip";

const shareSessionSupported = isShareSessionSupported();

function isRemoteWorkspaceDirectory(uri: string | undefined): boolean {
  return !!uri && uri.includes("://") && !uri.startsWith("file:");
}

export function HistoryTableRow({
  sessionMetadata,
  index,
}: {
  sessionMetadata: BaseSessionMetadata;
  index: number;
}) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const hostBridge = useContext(HostBridgeContext);

  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sessionTitleEditValue, setSessionTitleEditValue] = useState(
    sessionMetadata.title,
  );
  const currentSessionId = useAppSelector((state) => state.session.id);

  useEffect(() => {
    setSessionTitleEditValue(sessionMetadata.title);
  }, [sessionMetadata]);

  const shareSession = async (sessionId: string) => {
    const response = await hostBridge.request("history/share", { id: sessionId });
    if (response.status === "error") {
      await hostBridge.ide.showToast("error", response.error);
    }
  };


  const handleKeyUp = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      if (sessionTitleEditValue !== sessionMetadata.title) {
        // Don't allow editing remote sessions


        // imperfect solution of loading session just to update it
        // but fine for now, pretty low latency
        const currentSession = await getSession(
          hostBridge,
          sessionMetadata.sessionId,
        );
        await dispatch(
          updateSession({
            ...currentSession,
            title: sessionTitleEditValue,
          }),
        );
      }
      setEditing(false);
    } else if (e.key === "Escape") {
      setSessionTitleEditValue(sessionMetadata.title);
      setEditing(false);
    }
  };

  return (
    <tr
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      data-testid={`history-row-${index}`}
      className="hover:bg-input relative mb-2 box-border flex w-full cursor-pointer overflow-hidden rounded-lg p-3"
      onClick={async () => {
        // Handle local sessions - load and navigate as before
        await dispatch(exitEdit({}));
        if (sessionMetadata.sessionId !== currentSessionId) {
          await dispatch(
            loadSession({
              sessionId: sessionMetadata.sessionId,
              saveCurrentSession: true,
            }),
          );
        }
        navigate("/");
      }}
    >
      <td className="flex-1 cursor-pointer space-y-1">
        {editing ? (
          <div>
            <Input
              type="text"
              className="w-full"
              ref={(titleInput) => titleInput && titleInput.focus()}
              value={sessionTitleEditValue}
              onChange={(e) => setSessionTitleEditValue(e.target.value)}
              onKeyUp={(e) => handleKeyUp(e)}
              onBlur={() => setEditing(false)}
            />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="line-clamp-1 break-all text-sm font-semibold">
              {sessionMetadata.title}
            </span>


            {sessionMetadata.messageCount !== undefined && (
              <ToolTip
                content={`${sessionMetadata.messageCount} message${
                  sessionMetadata.messageCount === 1 ? " is" : "s are"
                } present in this session`}
              >
                <span className="bg-vsc-background text-secondary-foreground ml-auto inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                  {sessionMetadata.messageCount}
                </span>
              </ToolTip>
            )}
          </div>
        )}

        <div className="text-description-muted flex">
          <span className="line-clamp-1 break-all text-xs">
            {getUriPathBasename(sessionMetadata.workspaceDirectory || "")}
          </span>
          {/* Uncomment to show the date */}
          {/* <span className="inline-block ml-auto">
                {date.toLocaleString("en-US", {
                  year: "2-digit",
                  month: "2-digit",
                  day: "2-digit",
                  hour: "numeric",
                  minute: "2-digit",
                  hour12: true,
                })}
              </span> */}
        </div>
      </td>

      {hovered && !editing && (
        <td className="bg-input absolute right-2 top-12 ml-auto flex -translate-y-1/2 transform items-center gap-x-1 rounded-full px-2 py-1 shadow-md">
          <>
			<HeaderButtonWithToolTip
              text="Edit"
              tooltipPlacement="left"
              onClick={async (e) => {
                e.stopPropagation();
                setEditing(true);
              }}
            >
              <PencilSquareIcon width="1em" height="1em" />
            </HeaderButtonWithToolTip>
            {shareSessionSupported &&
              !isRemoteWorkspaceDirectory(
                sessionMetadata.workspaceDirectory,
              ) && (
                <HeaderButtonWithToolTip
                  text="Save Chat as Markdown"
                  tooltipPlacement="left"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await shareSession(sessionMetadata.sessionId);
                  }}
                >
                  <ArrowDownOnSquareIcon width="1em" height="1em" />
                </HeaderButtonWithToolTip>
              )}
            <HeaderButtonWithToolTip
              text="Delete"
              tooltipPlacement="left"
              onClick={async (e) => {
                e.stopPropagation();
                await dispatch(deleteSession(sessionMetadata.sessionId));
              }}
            >
              <TrashIcon width="1em" height="1em" />
            </HeaderButtonWithToolTip>
          </>
        </td>
      )}
    </tr>
  );
}
