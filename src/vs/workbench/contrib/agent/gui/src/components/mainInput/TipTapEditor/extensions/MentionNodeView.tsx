import { NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { useContext, useMemo } from "react";
import styled from "styled-components";
import { HostBridgeContext } from "../../../../context/HostBridge";
import { ToolTip } from "../../../gui/Tooltip";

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

export function MentionNodeView({ node }: NodeViewProps) {
  const hostBridge = useContext(HostBridgeContext);
  const label: string = node.attrs.label ?? node.attrs.id ?? "";
  const itemType: string | null = node.attrs.itemType ?? null;
  const content: string | null = node.attrs.content ?? null;

  const isConsoleLogs = itemType === "browserConsoleLogs" && !!content;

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
          @{label}
        </span>
      </NodeViewWrapper>
    );
  }

  const displayLabel =
    lineCount > 1 ? `@${label} (${lineCount})` : `@${label}`;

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
          {displayLabel}
        </span>
      </ToolTip>
    </NodeViewWrapper>
  );
}
