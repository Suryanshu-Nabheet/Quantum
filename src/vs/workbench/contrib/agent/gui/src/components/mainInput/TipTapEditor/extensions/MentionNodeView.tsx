import {
  CommandLineIcon,
  FolderIcon,
  GlobeAltIcon,
} from "@heroicons/react/24/outline";
import { NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { useContext, useMemo } from "react";
import styled from "styled-components";
import { HostBridgeContext } from "../../../../context/HostBridge";
import FileIcon from "../../../FileIcon";
import { ToolTip } from "../../../gui/Tooltip";
import { NAMED_ICONS } from "../../icons";

const HoverBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: min(520px, calc(100vw - 32px));
`;

const HoverHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 11px;
  font-weight: 600;
  opacity: 0.85;
  padding-bottom: 4px;
  border-bottom: 1px solid
    var(--vscode-editorHoverWidget-border, rgba(128, 128, 128, 0.25));
`;

const HoverPre = styled.pre`
  margin: 0;
  padding: 0;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 280px;
  overflow: auto;
  user-select: text;
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
`;

const FILE_EXT_RE = /\.[a-z0-9]{1,8}$/i;

function renderMentionIcon(
  label: string,
  itemType: string | null,
  id: string | null,
): React.ReactNode {
  if (itemType === "browserConsoleLogs") {
    return <CommandLineIcon className="h-[13px] w-[13px]" />;
  }
  if (itemType === "folder") {
    return <FolderIcon className="h-[13px] w-[13px]" />;
  }
  if (itemType === "file" || FILE_EXT_RE.test(label)) {
    return <FileIcon height="13px" width="13px" filename={label} />;
  }

  const key =
    itemType === "contextProvider"
      ? (id ?? label).toLowerCase()
      : (itemType ?? id ?? label).toLowerCase();

  if (key === "browser" || label.toLowerCase() === "browser") {
    return <GlobeAltIcon className="h-[13px] w-[13px]" />;
  }

  const Icon = NAMED_ICONS[key] ?? (id ? NAMED_ICONS[id.toLowerCase()] : undefined);
  if (Icon) {
    return <Icon className="h-[13px] w-[13px]" />;
  }

  return null;
}

export function MentionNodeView({ node }: NodeViewProps) {
  const hostBridge = useContext(HostBridgeContext);
  const rawLabel: string = node.attrs.label ?? node.attrs.id ?? "";
  const label = rawLabel.startsWith("@") ? rawLabel.slice(1) : rawLabel;
  const id: string | null = node.attrs.id ?? null;
  const itemType: string | null = node.attrs.itemType ?? null;
  const content: string | null = node.attrs.content ?? null;

  const isConsoleLogs = itemType === "browserConsoleLogs" && !!content;

  const icon = useMemo(
    () => renderMentionIcon(label, itemType, id),
    [label, itemType, id],
  );

  const lineCount = useMemo(() => {
    if (!isConsoleLogs || !content) {
      return 0;
    }
    return content.split(/\r?\n/).filter((line) => line.trim().length > 0)
      .length;
  }, [isConsoleLogs, content]);

  if (!isConsoleLogs || !content) {
    return (
      <NodeViewWrapper as="span" className="mention-node-view">
        <span className="mention" data-type="mention">
          {icon && <span className="mention-icon">{icon}</span>}
          <span>{label}</span>
        </span>
      </NodeViewWrapper>
    );
  }

  const displayLabel = lineCount > 1 ? `${label} (${lineCount})` : label;

  const hoverContent = (
    <HoverBody>
      <HoverHeader>
        <span>{label}</span>
        <span>{lineCount === 1 ? "1 line" : `${lineCount} lines`}</span>
      </HoverHeader>
      <HoverPre>{content}</HoverPre>
    </HoverBody>
  );

  return (
    <NodeViewWrapper as="span" className="mention-node-view">
      <ToolTip content={hoverContent} place="top" delayShow={180} clickable>
        <span
          className="mention mention-interactive"
          data-type="mention"
          data-testid="console-logs-mention"
          onClick={(e) => {
            e.stopPropagation();
            hostBridge.post("showVirtualFile", {
              content,
              name: label,
            });
          }}
        >
          {icon && <span className="mention-icon">{icon}</span>}
          <span>{displayLabel}</span>
        </span>
      </ToolTip>
    </NodeViewWrapper>
  );
}
