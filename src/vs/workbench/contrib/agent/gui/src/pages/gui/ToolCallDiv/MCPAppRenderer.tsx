import {
  McpUiResourceCsp,
  McpUiResourcePermissions,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps";

import {
  AppBridge,
  buildAllowAttribute,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { ToolCallState } from "workbench/runtime/core/index.js";
import { renderContextItems } from "workbench/runtime/core/util/messageContent";
import { useStore } from "react-redux";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { HostBridgeContext } from "../../../context/HostBridge";
import { useAppDispatch } from "../../../redux/hooks";
import type { RootState } from "../../../redux/store";
import { streamResponseThunk } from "../../../redux/thunks/streamResponse";
import { CHAT_UI_TEXT_CLASS } from "../../../styles/chatLayout";
import {
  callMCPAppTool,
  type MCPAppToolApprovalRequest,
} from "../../../util/mcpAppToolCall";

/**
 * Build a CSP meta tag content string from McpUiResourceCsp configuration.
 * This allows the iframe to make network requests to the specified domains.
 */
function buildCspMetaContent(csp: McpUiResourceCsp | undefined): string {
  const resourceDomains = csp?.resourceDomains ?? [];
  const connectDomains = csp?.connectDomains ?? [];

  // Combine all external domains for resource loading
  const allDomains = [...new Set([...resourceDomains, ...connectDomains])];

  const defaultSrc = [
    "'self'",
    "'unsafe-inline'",
    "'unsafe-eval'",
    "blob:",
    "data:",
    ...allDomains,
  ].join(" ");
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    "'unsafe-eval'",
    "blob:",
    ...allDomains,
  ].join(" ");
  const styleSrc = ["'self'", "'unsafe-inline'", ...allDomains].join(" ");
  const imgSrc = ["'self'", "blob:", "data:", ...allDomains].join(" ");
  const fontSrc = ["'self'", "data:", ...allDomains].join(" ");
  const connectSrc = ["'self'", "blob:", "data:", ...allDomains].join(" ");
  const mediaSrc = ["'self'", "blob:", "data:", ...allDomains].join(" ");
  const frameSrc = ["'self'", "blob:", "data:", ...allDomains].join(" ");
  const workerSrc = ["'self'", "blob:", ...allDomains].join(" ");

  const directives = [
    `default-src ${defaultSrc}`,
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    `img-src ${imgSrc}`,
    `font-src ${fontSrc}`,
    `connect-src ${connectSrc}`,
    `media-src ${mediaSrc}`,
    `frame-src ${frameSrc}`,
    `worker-src ${workerSrc}`,
  ];

  return directives.join("; ");
}

/**
 * MCP App renderer using AppBridge with srcdoc iframe.
 * VS Code webviews have restrictive CSP that blocks iframe src URLs,
 * so we embed HTML directly via srcdoc and use AppBridge for the protocol.
 *
 * Handles MCP UI resource metadata:
 * - `permissions`: Sets iframe `allow` attribute (camera, microphone, geolocation, clipboard-write)
 * - `csp`: Passes CSP config to the app via sendSandboxResourceReady
 * - `prefersBorder`: Controls iframe border styling
 *
 * Note on permissions: We properly set the iframe's `allow` attribute based on
 * the MCP resource metadata. However, VS Code's webview runs in a sandboxed
 * Electron context with its own Permissions-Policy that doesn't allow delegating
 * sensitive permissions (microphone, camera, etc.) to nested iframes. This is a
 * VS Code/Electron security limitation that cannot be overridden from extensions.
 */
export function McpAppRenderer({
  toolCallState,
}: {
  toolCallState: ToolCallState;
}) {
  const hostBridge = useContext(HostBridgeContext);
  const dispatch = useAppDispatch();
  const reduxStore = useStore<RootState>();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const appBridgeRef = useRef<AppBridge | null>(null);
  const approvalResolvers = useRef(
    new Map<number, (approved: boolean) => void>(),
  );
  const nextApprovalId = useRef(0);
  const [iframeHeight, setIframeHeight] = useState(300);
  const [isInitialized, setIsInitialized] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<
    (MCPAppToolApprovalRequest & { id: number })[]
  >([]);

  const html = toolCallState.mcpUiState?.content.text;
  const uiMeta = toolCallState.mcpUiState?.content._meta?.ui;
  const toolInput = toolCallState.parsedArgs;
  const toolResult = toolCallState.output;

  // Extract metadata from the MCP UI resource
  const csp: McpUiResourceCsp | undefined = uiMeta?.csp;
  const permissions: McpUiResourcePermissions | undefined = uiMeta?.permissions;
  const prefersBorder = uiMeta?.prefersBorder ?? true;

  const [permissionWarningDismissed, setPermissionWarningDismissed] =
    useState(false);

  const requestMcpAppApproval = useCallback(
    (request: MCPAppToolApprovalRequest) =>
      new Promise<boolean>((resolve) => {
        const id = ++nextApprovalId.current;
        approvalResolvers.current.set(id, resolve);
        setPendingApprovals((pending) => [...pending, { ...request, id }]);
      }),
    [],
  );

  const resolveMcpAppApproval = useCallback(
    (id: number, approved: boolean) => {
      const resolve = approvalResolvers.current.get(id);
      if (!resolve) return;
      approvalResolvers.current.delete(id);
      setPendingApprovals((pending) => pending.filter((item) => item.id !== id));
      resolve(approved);
    },
    [],
  );

  useEffect(
    () => () => {
      for (const resolve of approvalResolvers.current.values()) {
        resolve(false);
      }
      approvalResolvers.current.clear();
    },
    [],
  );

  const restrictedPermissions = useMemo(() => {
    const restricted: string[] = [];
    if (permissions?.microphone) restricted.push("microphone");
    if (permissions?.camera) restricted.push("camera");
    if (permissions?.geolocation) restricted.push("geolocation");
    return restricted;
  }, [permissions]);

  const hasRestrictedPermissions = restrictedPermissions.length > 0;

  const sandboxAttribute = useMemo(() => {
    // SECURITY: Do NOT add 'allow-same-origin' together with 'allow-scripts'.
    // This combination allows untrusted MCP HTML to access the parent webview
    // via window.parent, defeating iframe sandboxing. Communication via
    // PostMessageTransport works without same-origin access.
    const sandboxPermissions = [
      "allow-scripts", // Required for MCP app JavaScript execution
      "allow-forms", // Allow form submissions within the iframe
    ];
    return sandboxPermissions.join(" ");
  }, []);

  const allowAttribute = useMemo(() => {
    const attr = buildAllowAttribute(permissions);
    return attr || undefined;
  }, [permissions]);

  useEffect(() => {
    const bridge = new AppBridge(
      null,
      { name: "Agent", version: "1.0.0" },
      {
        openLinks: {},
        logging: {},
        message: { text: {} },
        updateModelContext: { text: {}, structuredContent: {} },
        serverTools: {},
      },
    );

    bridge.onsizechange = (params: { width?: number; height?: number }) => {
      if (params.height !== undefined) {
        setIframeHeight(Math.min(Math.max(params.height + 20, 100), 800));
      }
    };

    bridge.oninitialized = () => {
      setIsInitialized(true);
    };

    bridge.onopenlink = async (params: { url: string }) => {
      if (params.url) {
        hostBridge.post("openUrl", params.url);
      }
      return {};
    };

    bridge.onmessage = async (params: { role: string; content: unknown[] }) => {
      const text = params.content
        .filter((item: any) => item.type === "text" && item.text)
        .map((item: any) => item.text)
        .join("\n");

      if (!text) {
        console.warn(
          "[McpAppRenderer] onMessage received with no text content",
        );
        return {};
      }

      const editorState = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text }],
          },
        ],
      };

      void dispatch(
        streamResponseThunk({
          editorState,
          modifiers: { noContext: true },
        }),
      );

      return {};
    };

    bridge.oncalltool = (params) =>
      callMCPAppTool(params, {
        appToolName: toolCallState.toolCall.function.name,
        getState: () => reduxStore.getState(),
        hostBridge,
        requestApproval: requestMcpAppApproval,
      });

    bridge.onlistresources = async () => {
      return { resources: [] };
    };

    bridge.onreadresource = async (params: { uri: string }) => {
      return {
        contents: [
          {
            uri: params.uri,
            mimeType: "text/plain",
            text: "MCP resource reads from the app UI are not wired in the sidebar. Attach resources with @ mentions instead.",
          },
        ],
      };
    };

    bridge.onloggingmessage = (params: {
      level: string;
      logger?: string;
      data: unknown;
    }) => {
      const logFn =
        params.level === "error" || params.level === "critical"
          ? console.error
          : params.level === "warning"
            ? console.warn
            : console.log;
      logFn(
        `[MCP App${params.logger ? ` - ${params.logger}` : ""}]`,
        params.data,
      );

      // If the MCP app reports an error, hide the UI rather than
      // showing broken/confusing content
      if (params.level === "error" || params.level === "critical") {
        setError(new Error(String(params.data)));
      }
    };

    bridge.onupdatemodelcontext = async () => {
      return {};
    };

    appBridgeRef.current = bridge;

    return () => {
      appBridgeRef.current = null;
    };
  }, [
    hostBridge,
    dispatch,
    reduxStore,
    requestMcpAppApproval,
    toolCallState.toolCall.function.name,
  ]);

  // Connect bridge to iframe when it loads
  const handleIframeLoad = useCallback(async () => {
    const iframe = iframeRef.current;
    const bridge = appBridgeRef.current;
    if (!iframe?.contentWindow || !bridge) return;

    try {
      const transport = new PostMessageTransport(
        iframe.contentWindow,
        iframe.contentWindow,
      );

      await bridge.connect(transport);

      if (html) {
        await bridge.sendSandboxResourceReady({
          html,
          csp,
          permissions,
        });
      }
    } catch (err) {
      console.error("[Agent] Failed to connect bridge to MCP App UI:", err);
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [html, csp, permissions]);

  useEffect(() => {
    const bridge = appBridgeRef.current;
    if (!bridge || !isInitialized || !toolInput) return;
    try {
      void bridge.sendToolInput({ arguments: toolInput });
    } catch (err) {
      console.warn("[McpAppRenderer] Failed to send tool input:", err);
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [isInitialized, toolInput]);

  useEffect(() => {
    const bridge = appBridgeRef.current;
    if (!bridge || !isInitialized || !toolResult) return;
    try {
      void bridge.sendToolResult({
        content: toolResult.map((o) => ({
          type: "text" as const,
          text: o.content,
        })),
      });
    } catch (err) {
      console.warn("[McpAppRenderer] Failed to send tool result:", err);
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [isInitialized, toolResult]);

  if (!toolCallState.mcpUiState || !html) {
    return null;
  }

  if (error) {
    return (
      <div
        className={`bg-input text-description w-full p-4 ${CHAT_UI_TEXT_CLASS} ${
          prefersBorder ? "border-input rounded border" : ""
        }`}
        role="alert"
      >
        <p className="text-foreground font-medium">Tool view unavailable</p>
      </div>
    );
  }

  const cspMetaContent = buildCspMetaContent(csp);
  const activeApproval = pendingApprovals[0];
  const approvalArguments = activeApproval
    ? JSON.stringify(activeApproval.arguments, null, 2) ?? "{}"
    : "";

  const srcdoc = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${cspMetaContent}">
  <style>
    html, body {
      margin: 0;
      padding: 0;
    }
    /* Minimal scrollbar styling */
    ::-webkit-scrollbar {
      width: 8px;
      height: 8px;
    }
    ::-webkit-scrollbar-track {
      background: transparent;
    }
    ::-webkit-scrollbar-thumb {
      background: rgba(128, 128, 128, 0.4);
      border-radius: 4px;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: rgba(128, 128, 128, 0.6);
    }
    ::-webkit-scrollbar-corner {
      background: transparent;
    }
    /* Firefox */
    html {
      scrollbar-width: thin;
      scrollbar-color: rgba(128, 128, 128, 0.4) transparent;
    }
  </style>
</head>
<body>
${html}
</body>
</html>`;

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <iframe
        ref={iframeRef}
        srcDoc={srcdoc}
        sandbox={sandboxAttribute}
        allow={allowAttribute}
        onLoad={handleIframeLoad}
        className={`bg-input w-full ${
          prefersBorder ? "border-input rounded border" : "border-none"
        }`}
        style={{ height: iframeHeight }}
        title={`MCP App - ${toolCallState.toolCall.function.name}`}
      />

      {hasRestrictedPermissions && !permissionWarningDismissed && (
        <div
          className={`absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/85 p-5 ${
            prefersBorder ? "rounded" : ""
          }`}
        >
          <div className="max-w-[25rem] text-center">
            <div className="mb-3 text-2xl">️</div>
            <p className="text-foreground mb-2 text-sm font-medium">
              Limited Functionality
            </p>
            <p className={`text-description mb-4 ${CHAT_UI_TEXT_CLASS} leading-relaxed`}>
              This app requires{" "}
              <strong className="text-foreground">
                {restrictedPermissions.join(", ")}
              </strong>{" "}
              access, which is not currently supported. Some features may not
              work.
            </p>
            <button
              onClick={() => setPermissionWarningDismissed(true)}
              className={`bg-primary text-primary-foreground hover:bg-primary-hover cursor-pointer rounded border-none px-4 py-2 ${CHAT_UI_TEXT_CLASS} font-medium`}
            >
              Proceed Anyway
            </button>
          </div>
        </div>
      )}

      {activeApproval && (
        <div
          aria-describedby="mcp-app-tool-approval-details"
          aria-labelledby="mcp-app-tool-approval-title"
          aria-modal="true"
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 p-4"
          role="alertdialog"
        >
          <div className="bg-editor border-input max-h-full w-full max-w-xl overflow-auto rounded border p-4">
            <h2
              className="text-foreground mb-2 text-sm font-semibold"
              id="mcp-app-tool-approval-title"
            >
              Allow MCP tool call?
            </h2>
            <p className={`text-description mb-3 ${CHAT_UI_TEXT_CLASS}`}>
              <span className="text-foreground font-medium">
                {activeApproval.tool.displayTitle}
              </span>{" "}
              from <span className="text-foreground">{activeApproval.serverName}</span>
              wants to run once.
            </p>
            <pre
              className="bg-input text-description mb-4 max-h-48 overflow-auto rounded p-3 text-xs"
              id="mcp-app-tool-approval-details"
            >
              {approvalArguments.length > 3_000
                ? `${approvalArguments.slice(0, 3_000)}\n…`
                : approvalArguments}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                className={`border-input text-foreground hover:bg-input cursor-pointer rounded border px-3 py-1.5 ${CHAT_UI_TEXT_CLASS}`}
                onClick={() => resolveMcpAppApproval(activeApproval.id, false)}
                type="button"
              >
                Deny
              </button>
              <button
                className={`bg-primary text-primary-foreground hover:bg-primary-hover cursor-pointer rounded px-3 py-1.5 ${CHAT_UI_TEXT_CLASS}`}
                onClick={() => resolveMcpAppApproval(activeApproval.id, true)}
                type="button"
              >
                Allow once
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
