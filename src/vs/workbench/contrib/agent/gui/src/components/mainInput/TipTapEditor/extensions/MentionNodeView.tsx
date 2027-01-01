import {
  CommandLineIcon,
  CursorArrowRaysIcon,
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

// -- Shared Hover Card Primitives -------------------------------------------

const HoverCard = styled.div`
  display: flex;
  flex-direction: column;
  width: min(320px, calc(100vw - 40px));
  max-height: 300px;
  overflow: auto;
  padding: 2px 4px;
  user-select: text;
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
  font-size: 11px;
  line-height: 1.45;
`;

const HoverSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 0;

  & + & {
    border-top: 1px solid
      color-mix(in srgb, var(--vscode-editorHoverWidget-border, #888) 40%, transparent);
  }
`;

const SectionLabel = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--vscode-descriptionForeground, var(--vscode-foreground));
  opacity: 0.85;
`;

const MonoBlock = styled.pre`
  margin: 0;
  padding: 0;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
`;

// -- Console Logs Hover UI ---------------------------------------------------

type LogLevel = "error" | "warn" | "info" | "debug" | "log";

interface ParsedLogEntry {
  level: LogLevel;
  message: string;
}

const LOG_LEVEL_RE = /^\[(error|warn|warning|info|debug|log)\]\s*(.*)$/i;

function parseConsoleLogs(content: string): ParsedLogEntry[] {
  const lines = content.split(/\r?\n/);
  const entries: ParsedLogEntry[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }
    const match = trimmed.match(LOG_LEVEL_RE);
    if (match) {
      const rawLevel = match[1].toLowerCase();
      const level: LogLevel =
        rawLevel === "warning" ? "warn" : (rawLevel as LogLevel);
      entries.push({ level, message: match[2] || "" });
    } else if (entries.length > 0) {
      entries[entries.length - 1].message += `\n${trimmed}`;
    } else {
      entries.push({ level: "log", message: trimmed });
    }
  }

  return entries;
}

const LEVEL_COLORS: Record<LogLevel, string> = {
  error: "var(--vscode-errorForeground, #f48771)",
  warn: "var(--vscode-editorWarning-foreground, #cca700)",
  info: "var(--vscode-editorInfo-foreground, #75beff)",
  debug: "var(--vscode-descriptionForeground, #999)",
  log: "var(--vscode-foreground, #ccc)",
};

const LogCounts = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-transform: none;
  letter-spacing: 0;
  font-weight: 500;
`;

const LogCountBadge = styled.span<{ $color: string }>`
  color: ${(p) => p.$color};
  font-size: 10px;
`;

const LogRow = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 0;

  & + & {
    border-top: 1px solid
      color-mix(in srgb, var(--vscode-editorHoverWidget-border, #888) 28%, transparent);
  }
`;

const LogLevelTag = styled.span<{ $level: LogLevel }>`
  flex-shrink: 0;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  line-height: 1.5;
  padding: 0 4px;
  border-radius: 3px;
  margin-top: 1px;
  color: ${(p) => LEVEL_COLORS[p.$level]};
  background-color: color-mix(in srgb, ${(p) => LEVEL_COLORS[p.$level]} 14%, transparent);
`;

const LogMessage = styled.pre`
  margin: 0;
  padding: 0;
  min-width: 0;
  flex: 1;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
`;

function ConsoleLogsHover({
  entries,
}: {
  entries: ParsedLogEntry[];
}) {
  const counts = useMemo(() => {
    const map = { error: 0, warn: 0, info: 0, log: 0, debug: 0 };
    for (const e of entries) {
      map[e.level] += 1;
    }
    return map;
  }, [entries]);

  return (
    <HoverCard>
      <HoverSection>
        <SectionLabel>
          <span>Console Logs</span>
          <LogCounts>
            {counts.error > 0 && (
              <LogCountBadge $color={LEVEL_COLORS.error}>
                {counts.error} {counts.error === 1 ? "error" : "errors"}
              </LogCountBadge>
            )}
            {counts.warn > 0 && (
              <LogCountBadge $color={LEVEL_COLORS.warn}>
                {counts.warn} warn
              </LogCountBadge>
            )}
            {counts.info + counts.log + counts.debug > 0 && (
              <LogCountBadge $color="var(--vscode-descriptionForeground, #999)">
                {counts.info + counts.log + counts.debug} log
              </LogCountBadge>
            )}
          </LogCounts>
        </SectionLabel>
        <div>
          {entries.map((entry, idx) => (
            <LogRow key={idx}>
              <LogLevelTag $level={entry.level}>{entry.level}</LogLevelTag>
              <LogMessage>{entry.message}</LogMessage>
            </LogRow>
          ))}
        </div>
      </HoverSection>
    </HoverCard>
  );
}

// -- Browser Element Hover UI ------------------------------------------------

interface ParsedElementContext {
  elementName?: string;
  url?: string;
  htmlPath?: string;
  openingTag?: string;
  attributes: Array<{ name: string; value: string }>;
  dimensions?: string;
}

const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;

function parseElementContext(content: string): ParsedElementContext {
  const elementMatch = content.match(/^Element:\s*(.+)$/m);
  const urlMatch = content.match(/^URL:\s*(.+)$/m);
  const pathMatch = content.match(/^HTML Path:\s*(.+)$/m);
  const htmlMatch = content.match(/Outer HTML:\s*```html\s*([\s\S]*?)```/i);
  const dimsMatch = content.match(
    /Dimensions:\s*\n((?:-\s*.+\n?)+)/m,
  );

  let openingTag: string | undefined;
  const attributes: Array<{ name: string; value: string }> = [];

  if (htmlMatch?.[1]) {
    const rawHtml = htmlMatch[1].trim();
    const tagMatch = rawHtml.match(/^<[\w:-]+(?:\s[^>]*)?>/);
    openingTag = tagMatch ? tagMatch[0] : rawHtml.split("\n")[0];

    if (openingTag) {
      let attr: RegExpExecArray | null;
      ATTR_RE.lastIndex = 0;
      while ((attr = ATTR_RE.exec(openingTag)) !== null) {
        attributes.push({ name: attr[1], value: attr[2] });
      }
    }
  }

  let dimensions: string | undefined;
  if (dimsMatch?.[1]) {
    const dims = new Map<string, string>();
    for (const line of dimsMatch[1].split(/\r?\n/)) {
      const m = line.match(/^-\s*(\w+):\s*(.+)$/);
      if (m) {
        dims.set(m[1], m[2].trim());
      }
    }
    const w = dims.get("width");
    const h = dims.get("height");
    if (w && h) {
      dimensions = `${w.replace("px", "")} × ${h}`;
    }
  }

  return {
    elementName: elementMatch?.[1]?.trim(),
    url: urlMatch?.[1]?.trim(),
    htmlPath: pathMatch?.[1]?.trim(),
    openingTag,
    attributes,
    dimensions,
  };
}

const ElementTagCode = styled(MonoBlock)`
  color: var(--vscode-textLink-foreground, #4daafc);
`;

const AttrGrid = styled.div`
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: 12px;
  row-gap: 3px;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 11px;
`;

const AttrKey = styled.span`
  color: var(--vscode-textLink-foreground, #4daafc);
  opacity: 0.9;
`;

const AttrVal = styled.span`
  word-break: break-word;
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
`;

const PathBlock = styled(MonoBlock)`
  font-size: 10.5px;
  color: var(--vscode-descriptionForeground, var(--vscode-foreground));
  max-height: 88px;
  overflow: auto;
`;

const DimText = styled.span`
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: 10px;
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
  opacity: 0.8;
`;

function BrowserElementHover({ parsed }: { parsed: ParsedElementContext }) {
  return (
    <HoverCard>
      {(parsed.openingTag || parsed.elementName) && (
        <HoverSection>
          <SectionLabel>
            <span>Element</span>
            {parsed.dimensions && <DimText>{parsed.dimensions}</DimText>}
          </SectionLabel>
          <ElementTagCode>
            {parsed.openingTag || parsed.elementName}
          </ElementTagCode>
        </HoverSection>
      )}
      {parsed.htmlPath && (
        <HoverSection>
          <SectionLabel>
            <span>Path</span>
          </SectionLabel>
          <PathBlock>{parsed.htmlPath}</PathBlock>
        </HoverSection>
      )}
      {parsed.attributes.length > 0 && (
        <HoverSection>
          <SectionLabel>
            <span>Attributes</span>
          </SectionLabel>
          <AttrGrid>
            {parsed.attributes.slice(0, 8).map((attr) => (
              <div key={attr.name} style={{ display: "contents" }}>
                <AttrKey>{attr.name}:</AttrKey>
                <AttrVal>{attr.value}</AttrVal>
              </div>
            ))}
          </AttrGrid>
        </HoverSection>
      )}
    </HoverCard>
  );
}

// -- Icon Mapping ------------------------------------------------------------

const FILE_EXT_RE = /\.[a-z0-9]{1,8}$/i;

function renderMentionIcon(
  label: string,
  itemType: string | null,
  id: string | null,
): React.ReactNode {
  if (itemType === "browserConsoleLogs") {
    return <CommandLineIcon className="h-[13px] w-[13px]" />;
  }
  if (itemType === "browserElement") {
    return <CursorArrowRaysIcon className="h-[13px] w-[13px]" />;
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

  const Icon =
    NAMED_ICONS[key] ?? (id ? NAMED_ICONS[id.toLowerCase()] : undefined);
  if (Icon) {
    return <Icon className="h-[13px] w-[13px]" />;
  }

  return null;
}

// -- Mention NodeView --------------------------------------------------------

export function MentionNodeView({ node }: NodeViewProps) {
  const hostBridge = useContext(HostBridgeContext);
  const rawLabel: string = node.attrs.label ?? node.attrs.id ?? "";
  const label = rawLabel.startsWith("@") ? rawLabel.slice(1) : rawLabel;
  const id: string | null = node.attrs.id ?? null;
  const itemType: string | null = node.attrs.itemType ?? null;
  const content: string | null = node.attrs.content ?? null;

  const isConsoleLogs = itemType === "browserConsoleLogs" && !!content;
  const isBrowserElement = itemType === "browserElement" && !!content;

  const icon = useMemo(
    () => renderMentionIcon(label, itemType, id),
    [label, itemType, id],
  );

  const logEntries = useMemo(
    () => (isConsoleLogs && content ? parseConsoleLogs(content) : []),
    [isConsoleLogs, content],
  );

  const parsedElement = useMemo(
    () => (isBrowserElement && content ? parseElementContext(content) : null),
    [isBrowserElement, content],
  );

  if (isConsoleLogs && content) {
    const displayLabel =
      logEntries.length > 1 ? `${label} (${logEntries.length})` : label;

    return (
      <NodeViewWrapper as="span" className="mention-node-view">
        <ToolTip
          content={<ConsoleLogsHover entries={logEntries} />}
          place="top"
          delayShow={160}
          clickable
        >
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

  if (isBrowserElement && content && parsedElement) {
    const displayLabel = label.startsWith("<") ? label : `<${label}>`;

    return (
      <NodeViewWrapper as="span" className="mention-node-view">
        <ToolTip
          content={<BrowserElementHover parsed={parsedElement} />}
          place="top"
          delayShow={160}
          clickable
        >
          <span
            className="mention mention-interactive"
            data-type="mention"
            data-testid="browser-element-mention"
            onClick={(e) => {
              e.stopPropagation();
              hostBridge.post("showVirtualFile", {
                content,
                name: displayLabel,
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

  return (
    <NodeViewWrapper as="span" className="mention-node-view">
      <span className="mention" data-type="mention">
        {icon && <span className="mention-icon">{icon}</span>}
        <span>{label}</span>
      </span>
    </NodeViewWrapper>
  );
}
