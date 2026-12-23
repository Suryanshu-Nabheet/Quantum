import { SymbolWithRange } from "workbench/runtime/core/index.js";
import { useContext, useMemo } from "react";
import { HostBridgeContext } from "../../context/HostBridge";
import { ToolTip } from "../gui/Tooltip";

interface SymbolLinkProps {
  symbol: SymbolWithRange;
  content: string;
}

function SymbolLink({ symbol, content }: SymbolLinkProps) {
  const hostBridge = useContext(HostBridgeContext);

  function onClick() {
    hostBridge.post("showLines", {
      filepath: symbol.filepath,
      startLine: symbol.range.start.line,
      endLine: symbol.range.end.line,
    });
  }

  const processedContent = useMemo(() => {
    const content = symbol.content;
    // Truncate
    return content.length > 200 ? content.slice(0, 196) + "\n..." : content;
  }, [symbol]);

  return (
    <ToolTip
      place="top"
      className="m-0 p-0"
      content={
        (processedContent ?? symbol.filepath ?? "").slice(0, 500)
      }
    >
      <span
        className="mx-[0.1em] mb-[0.15em] inline-flex cursor-pointer flex-row items-center gap-[0.2rem] rounded-md align-middle hover:ring-1"
        onClick={onClick}
        data-tooltip-delay-show={500}
      >
        <code className="text-link align-middle">{content}</code>
      </span>
    </ToolTip>
  );
}

export default SymbolLink;
