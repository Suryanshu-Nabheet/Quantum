import type { Tool } from "workbench/runtime/core/index.js";
import { getToolNameFromMCPServer } from "workbench/runtime/core/tools/mcpToolName";
import { generateOpenAIToolCallId } from "workbench/runtime/core/tools/systemMessageTools/systemToolUtils";
import type { IHostBridge } from "../context/HostBridge";
import { DEFAULT_TOOL_SETTING } from "../redux/slices/uiSlice";
import type { ToolGroupPolicies } from "../redux/slices/uiSlice";
import type { RootState } from "../redux/store";

export interface MCPAppToolApprovalRequest {
  tool: Tool;
  serverName: string;
  arguments: Record<string, unknown>;
}

interface MCPAppToolCallParams {
  name: string;
  arguments: Record<string, unknown>;
}

function parseToolCallParams(params: unknown): MCPAppToolCallParams {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new Error("The MCP app sent invalid tool call parameters.");
  }

  const candidate = params as Record<string, unknown>;
  const args = candidate.arguments ?? {};
  if (
    typeof candidate.name !== "string" ||
    !candidate.name.trim() ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args)
  ) {
    throw new Error("The MCP app sent an invalid tool name or arguments.");
  }

  return {
    name: candidate.name,
    arguments: args as Record<string, unknown>,
  };
}

function isMcpTool(tool: Tool | undefined): tool is Tool & { uri: string } {
  return typeof tool?.uri === "string" && tool.uri.startsWith("mcp://");
}

function findAppTool(state: RootState, appToolName: string): Tool & { uri: string } {
  const tool = state.config.config.tools.find(
    (candidate) => candidate.function.name === appToolName,
  );
  if (!isMcpTool(tool)) {
    throw new Error("This MCP app is no longer connected.");
  }
  return tool;
}

function findServerTool(
  state: RootState,
  appTool: Tool & { uri: string },
  requestedName: string,
): Tool | undefined {
  const name = getToolNameFromMCPServer(appTool.group, requestedName);
  const appServerId = new URL(appTool.uri).host;

  return state.config.config.tools.find((candidate) => {
    if (
      candidate.function.name !== name ||
      candidate.group !== appTool.group ||
      candidate.originalFunctionName !== requestedName ||
      !isMcpTool(candidate)
    ) {
      return false;
    }
    return new URL(candidate.uri).host === appServerId;
  });
}

function getBasePolicy(state: RootState, tool: Tool) {
  return (
    state.ui.toolSettings[tool.function.name] ??
    tool.defaultToolPolicy ??
    DEFAULT_TOOL_SETTING
  );
}

function isServerGroupEnabled(
  groupSettings: ToolGroupPolicies,
  serverName: string,
): boolean {
  return groupSettings[serverName] !== "exclude";
}

export async function callMCPAppTool(
  params: unknown,
  options: {
    appToolName: string;
    getState: () => RootState;
    hostBridge: IHostBridge;
    requestApproval: (
      request: MCPAppToolApprovalRequest,
    ) => Promise<boolean>;
  },
): Promise<{
  content: { type: "text"; text: string }[];
  isError: boolean;
}> {
  const parsed = parseToolCallParams(params);
  let approvalGranted = false;

  // Settings can change while the approval dialog is open. Recheck current
  // tool availability and policy after every user decision before execution.
  while (true) {
    const state = options.getState();
    const appTool = findAppTool(state, options.appToolName);
    if (getBasePolicy(state, appTool) === "disabled") {
      throw new Error(`Tool "${appTool.displayTitle}" is disabled.`);
    }
    const serverTool = findServerTool(state, appTool, parsed.name);
    if (!serverTool) {
      throw new Error(`Tool "${parsed.name}" is not available to this MCP app.`);
    }
    if (!isServerGroupEnabled(state.ui.toolGroupSettings, appTool.group)) {
      throw new Error(`Tools from "${appTool.group}" are disabled.`);
    }

    const basePolicy = getBasePolicy(state, serverTool);
    if (basePolicy === "disabled") {
      throw new Error(`Tool "${serverTool.displayTitle}" is disabled.`);
    }

    const policyResult = await options.hostBridge.request(
      "tools/evaluatePolicy",
      {
        toolName: serverTool.function.name,
        basePolicy,
        parsedArgs: parsed.arguments,
        agentAccessMode: state.ui.agentAccessMode,
        terminalAutoExecution: state.ui.terminalAutoExecution,
        protectedFilePatterns: state.ui.protectedFilePatterns,
        protectedPathsRequireReadApproval:
          state.ui.protectedPathsRequireReadApproval,
      },
    );
    if (policyResult.status === "error") {
      throw new Error(`Could not check permission for ${serverTool.displayTitle}.`);
    }

    const policy = policyResult.content.policy;
    if (policy === "disabled") {
      throw new Error(`Tool "${serverTool.displayTitle}" is blocked by policy.`);
    }
    if (policy === "allowedWithPermission" && !approvalGranted) {
      approvalGranted = await options.requestApproval({
        tool: serverTool,
        serverName: appTool.group,
        arguments: parsed.arguments,
      });
      if (!approvalGranted) {
        throw new Error(`Permission was denied for ${serverTool.displayTitle}.`);
      }
      continue;
    }

    const result = await options.hostBridge.request("tools/call", {
      toolCall: {
        function: {
          name: serverTool.function.name,
          arguments: JSON.stringify(parsed.arguments),
        },
        id: generateOpenAIToolCallId(),
        type: "function",
      },
    });
    if (result.status === "error") {
      throw new Error(`Could not run ${serverTool.displayTitle}: ${result.error}`);
    }
    if (result.content.errorMessage) {
      return {
        content: [{ type: "text", text: result.content.errorMessage }],
        isError: true,
      };
    }

    return {
      content: result.content.contextItems.map((item) => ({
        type: "text",
        text: item.content,
      })),
      isError: false,
    };
  }
}
