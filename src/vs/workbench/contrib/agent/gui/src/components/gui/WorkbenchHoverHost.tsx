import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";

export type WorkbenchHoverPlacement = "top" | "bottom" | "left" | "right";

type HoverState = {
  id: number;
  content: ReactNode;
  anchor: DOMRect;
  placement: WorkbenchHoverPlacement;
  interactive?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
} | null;

type Listener = (state: HoverState) => void;

const POINTER_GAP = 6;
const VIEWPORT_PAD = 12;

class WorkbenchHoverManager {
  private state: HoverState = null;
  private listeners = new Set<Listener>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): HoverState => this.state;

  show(
    id: number,
    content: ReactNode,
    anchor: DOMRect,
    placement: WorkbenchHoverPlacement,
    options?: {
      interactive?: boolean;
      onMouseEnter?: () => void;
      onMouseLeave?: () => void;
    },
  ) {
    this.state = {
      id,
      content,
      anchor,
      placement,
      interactive: options?.interactive,
      onMouseEnter: options?.onMouseEnter,
      onMouseLeave: options?.onMouseLeave,
    };
    this.emit();
  }

  /** Only the tooltip that opened the hover can close it. */
  hide(id: number) {
    if (!this.state || this.state.id !== id) {
      return;
    }
    this.state = null;
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const workbenchHoverManager = new WorkbenchHoverManager();

function getHoverPosition(
  anchor: DOMRect,
  hoverWidth: number,
  hoverHeight: number,
  placement: WorkbenchHoverPlacement,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number; pointerClass: string; pointerOffset?: number } {
  const centerX = anchor.left + anchor.width / 2;
  const centerY = anchor.top + anchor.height / 2;

  let left: number;
  let top: number;
  let pointerClass: string;
  let effectivePlacement = placement;

  // Prefer the opposite side when the preferred placement would leave too little room.
  if (
    placement === "bottom" &&
    anchor.bottom + POINTER_GAP + hoverHeight > viewportHeight - VIEWPORT_PAD &&
    anchor.top - POINTER_GAP - hoverHeight >= VIEWPORT_PAD
  ) {
    effectivePlacement = "top";
  } else if (
    placement === "top" &&
    anchor.top - POINTER_GAP - hoverHeight < VIEWPORT_PAD &&
    anchor.bottom + POINTER_GAP + hoverHeight <= viewportHeight - VIEWPORT_PAD
  ) {
    effectivePlacement = "bottom";
  } else if (
    placement === "right" &&
    anchor.right + POINTER_GAP + hoverWidth > viewportWidth - VIEWPORT_PAD &&
    anchor.left - POINTER_GAP - hoverWidth >= VIEWPORT_PAD
  ) {
    effectivePlacement = "left";
  } else if (
    placement === "left" &&
    anchor.left - POINTER_GAP - hoverWidth < VIEWPORT_PAD &&
    anchor.right + POINTER_GAP + hoverWidth <= viewportWidth - VIEWPORT_PAD
  ) {
    effectivePlacement = "right";
  }

  switch (effectivePlacement) {
    case "bottom":
      left = centerX - hoverWidth / 2;
      top = anchor.bottom + POINTER_GAP;
      pointerClass = "workbench-hover-pointer top";
      break;
    case "left":
      left = anchor.left - hoverWidth - POINTER_GAP;
      top = centerY - hoverHeight / 2;
      pointerClass = "workbench-hover-pointer right";
      break;
    case "right":
      left = anchor.right + POINTER_GAP;
      top = centerY - hoverHeight / 2;
      pointerClass = "workbench-hover-pointer left";
      break;
    case "top":
    default:
      left = centerX - hoverWidth / 2;
      top = anchor.top - hoverHeight - POINTER_GAP;
      pointerClass = "workbench-hover-pointer bottom";
      break;
  }

  // Keep the hover fully inside the agent webview — never clip off the side panel.
  left = Math.max(
    VIEWPORT_PAD,
    Math.min(left, viewportWidth - hoverWidth - VIEWPORT_PAD),
  );
  top = Math.max(
    VIEWPORT_PAD,
    Math.min(top, viewportHeight - hoverHeight - VIEWPORT_PAD),
  );

  const isVertical = effectivePlacement === "top" || effectivePlacement === "bottom";
  const pointerOffset = isVertical
    ? Math.max(12, Math.min(Math.round(centerX - left) - 3, hoverWidth - 18))
    : Math.max(12, Math.min(Math.round(centerY - top) - 3, hoverHeight - 18));

  return { left, top, pointerClass, pointerOffset };
}

function MeasuredHover({
  content,
  anchor,
  placement,
  interactive,
  onMouseEnter,
  onMouseLeave,
}: NonNullable<HoverState>) {
  const hoverRef = useRef<HTMLDivElement>(null);
  // Start off-screen so shrink-to-fit is not constrained by a corner anchor.
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: VIEWPORT_PAD,
    top: -10_000,
  });
  const [pointerClass, setPointerClass] = useState(
    "workbench-hover-pointer bottom",
  );
  const [pointerOffset, setPointerOffset] = useState<number | undefined>(
    undefined,
  );
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const el = hoverRef.current;
    if (!el) {
      return;
    }

    // Natural size first (unconstrained). Corner anchors previously forced a
    // tiny shrink-to-fit width and overflow-wrap turned "Delete" into "Dele/te".
    const rect = el.getBoundingClientRect();
    const hoverWidth = Math.max(1, Math.ceil(rect.width));
    const hoverHeight = Math.max(1, Math.ceil(rect.height));
    const next = getHoverPosition(
      anchor,
      hoverWidth,
      hoverHeight,
      placement,
      window.innerWidth,
      window.innerHeight,
    );
    setPosition({ left: next.left, top: next.top });
    setPointerClass(next.pointerClass);
    setPointerOffset(next.pointerOffset);
    setReady(true);
  }, [anchor, content, placement]);

  const pointerStyle: React.CSSProperties | undefined =
    pointerOffset !== undefined
      ? pointerClass.includes("left") || pointerClass.includes("right")
        ? { top: pointerOffset }
        : { left: pointerOffset }
      : undefined;

  return (
    <div
      className={`agent-workbench-hover-anchor${interactive ? " interactive" : ""}`}
      style={{
        left: position.left,
        top: position.top,
        padding: interactive ? POINTER_GAP : 0,
        margin: interactive ? -POINTER_GAP : 0,
        visibility: ready ? "visible" : "hidden",
      }}
      onMouseEnter={interactive ? onMouseEnter : undefined}
      onMouseLeave={interactive ? onMouseLeave : undefined}
    >
      <div
        ref={hoverRef}
        className="monaco-hover workbench-hover compact with-pointer fade-in"
        role="tooltip"
        style={{ maxWidth: Math.max(120, window.innerWidth - VIEWPORT_PAD * 2) }}
      >
        <div className="hover-row markdown-hover">
          <div className="hover-contents">{content}</div>
        </div>
        <div className={pointerClass} style={pointerStyle} />
      </div>
    </div>
  );
}

export function WorkbenchHoverHost() {
  const state = useSyncExternalStore(
    workbenchHoverManager.subscribe,
    workbenchHoverManager.getSnapshot,
    workbenchHoverManager.getSnapshot,
  );

  if (!state) {
    return null;
  }

  return createPortal(
    <div className="agent-workbench-hover-layer">
      <MeasuredHover {...state} />
    </div>,
    document.body,
  );
}
