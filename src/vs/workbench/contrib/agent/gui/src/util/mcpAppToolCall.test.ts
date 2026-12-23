import { Tool } from "workbench/runtime/core/index.js";
import { getToolNameFromMCPServer } from "workbench/runtime/core/tools/mcpToolName";
import { IHostBridge } from "../context/HostBridge";
import { RootState } from "../redux/store";
import { callMCPAppTool } from "./mcpAppToolCall";

import { describe, expect, it, vi } from "vitest";

const serverName = "Sample Server";
const appTool: Tool = {
  type: "function",
  function: { name: "sample_server_dashboard" },
  displayTitle: "Sample Server dashboard",
  readonly: false,
  group: serverName,
  originalFunctionName: "dashboard",
  defaultToolPolicy: "allowedWithPermission",
  uri: "mcp://server-id/dashboard",
};
const serverTool: Tool = {
  type: "function",
  function: { name: getToolNameFromMCPServer(serverName, "read_data") },
  displayTitle: "Sample Server read_data",
  readonly: false,
  group: serverName,
  originalFunctionName: "read_data",
  defaultToolPolicy: "allowedWithPermission",
  uri: "mcp://server-id/read_data",
};

function makeState(options: {
  tools?: Tool[];
  groupPolicy?: "include" | "exclude";
  toolPolicy?: "allowedWithoutPermission" | "allowedWithPermission" | "disabled";
} = {}): RootState {
  const tools = options.tools ?? [appTool, serverTool];
  return {
    config: { config: { tools } },
    ui: {
      agentAccessMode: "full",
      terminalAutoExecution: "allowlist",
      protectedFilePatterns: [],
      protectedPathsRequireReadApproval: true,
      toolSettings: options.toolPolicy
        ? { [serverTool.function.name]: options.toolPolicy }
        : {},
      toolGroupSettings: options.groupPolicy
        ? { [serverName]: options.groupPolicy }
        : {},
    },
  } as unknown as RootState;
}

function makeHostBridge(
  policy: "allowedWithoutPermission" | "allowedWithPermission" | "disabled",
) {
  const request = vi.fn(async (messageType: string) => {
    if (messageType === "tools/evaluatePolicy") {
      return { status: "success", content: { policy } };
    }
    return {
      status: "success",
      content: {
        contextItems: [
          { name: "Result", description: "", content: "read complete" },
        ],
      },
    };
  });
  return {
    bridge: { request } as unknown as IHostBridge,
    request,
  };
}

function makeOptions(
  state: RootState,
  hostBridge: IHostBridge,
  requestApproval: (approved: boolean) => Promise<boolean>,
) {
  return {
    appToolName: appTool.function.name,
    getState: () => state,
    hostBridge,
    requestApproval: vi.fn(async () => requestApproval(true)),
  };
}

describe("callMCPAppTool", () => {
  it("requires one-call approval before running a permission-gated tool", async () => {
    const { bridge } = makeHostBridge("allowedWithPermission");
    const order: string[] = [];
    const options = {
      appToolName: appTool.function.name,
      getState: () => makeState(),
      hostBridge: bridge,
      requestApproval: vi.fn(async () => {
        order.push("approved");
        return true;
      }),
    };
    const request = bridge.request as unknown as ReturnType<typeof vi.fn>;
    request.mockImplementation(async (messageType: string) => {
      order.push(messageType);
      if (messageType === "tools/evaluatePolicy") {
        return { status: "success", content: { policy: "allowedWithPermission" } };
      }
      return {
        status: "success",
        content: {
          contextItems: [
            { name: "Result", description: "", content: "read complete" },
          ],
        },
      };
    });

    const result = await callMCPAppTool(
      { name: "read_data", arguments: { key: "demo" } },
      options,
    );

    expect(result).toEqual({
      content: [{ type: "text", text: "read complete" }],
      isError: false,
    });
    expect(options.requestApproval).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "tools/evaluatePolicy",
      "approved",
      "tools/evaluatePolicy",
      "tools/call",
    ]);
  });

  it("runs without prompting when the current policy allows it", async () => {
    const { bridge, request } = makeHostBridge("allowedWithoutPermission");
    const options = makeOptions(makeState(), bridge, async () => true);

    await callMCPAppTool(
      { name: "read_data", arguments: {} },
      options,
    );

    expect(options.requestApproval).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([name]) => name)).toEqual([
      "tools/evaluatePolicy",
      "tools/call",
    ]);
  });

  it("does not run when the user denies a permission request", async () => {
    const { bridge, request } = makeHostBridge("allowedWithPermission");
    const options = {
      appToolName: appTool.function.name,
      getState: () => makeState(),
      hostBridge: bridge,
      requestApproval: vi.fn(async () => false),
    };

    await expect(
      callMCPAppTool({ name: "read_data", arguments: {} }, options),
    ).rejects.toThrow("Permission was denied");
    expect(request).toHaveBeenCalledOnce();
  });

  it("rechecks settings after the user approves", async () => {
    const { bridge, request } = makeHostBridge("allowedWithPermission");
    let state = makeState();
    const options = {
      appToolName: appTool.function.name,
      getState: () => state,
      hostBridge: bridge,
      requestApproval: vi.fn(async () => {
        state = makeState({ toolPolicy: "disabled" });
        return true;
      }),
    };

    await expect(
      callMCPAppTool({ name: "read_data", arguments: {} }, options),
    ).rejects.toThrow("is disabled");
    expect(request).toHaveBeenCalledOnce();
  });

  it("blocks disabled tools and excluded server groups", async () => {
    const disabled = makeHostBridge("allowedWithoutPermission");
    await expect(
      callMCPAppTool(
        { name: "read_data", arguments: {} },
        makeOptions(
          makeState({ toolPolicy: "disabled" }),
          disabled.bridge,
          async () => true,
        ),
      ),
    ).rejects.toThrow("is disabled");
    expect(disabled.request).not.toHaveBeenCalled();

    const excluded = makeHostBridge("allowedWithoutPermission");
    await expect(
      callMCPAppTool(
        { name: "read_data", arguments: {} },
        makeOptions(
          makeState({ groupPolicy: "exclude" }),
          excluded.bridge,
          async () => true,
        ),
      ),
    ).rejects.toThrow("are disabled");
    expect(excluded.request).not.toHaveBeenCalled();
  });

  it("rejects tools belonging to another MCP server", async () => {
    const otherServerTool = {
      ...serverTool,
      uri: "mcp://other-server/read_data",
    };
    const { bridge, request } = makeHostBridge("allowedWithoutPermission");

    await expect(
      callMCPAppTool(
        { name: "read_data", arguments: {} },
        makeOptions(
          makeState({ tools: [appTool, otherServerTool] }),
          bridge,
          async () => true,
        ),
      ),
    ).rejects.toThrow("not available to this MCP app");
    expect(request).not.toHaveBeenCalled();
  });

  it("returns tool execution errors to the MCP app", async () => {
    const { bridge } = makeHostBridge("allowedWithoutPermission");
    const request = bridge.request as unknown as ReturnType<typeof vi.fn>;
    request.mockImplementation(async (messageType: string) => {
      if (messageType === "tools/evaluatePolicy") {
        return { status: "success", content: { policy: "allowedWithoutPermission" } };
      }
      return {
        status: "success",
        content: { contextItems: [], errorMessage: "Tool failed" },
      };
    });

    await expect(
      callMCPAppTool(
        { name: "read_data", arguments: {} },
        makeOptions(makeState(), bridge, async () => true),
      ),
    ).resolves.toEqual({
      content: [{ type: "text", text: "Tool failed" }],
      isError: true,
    });
  });
});
