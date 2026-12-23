import { describe, expect, it } from "vitest";

import type {
	ChatHistoryItem,
	ModelDescription,
	RuleWithSource,
	Tool,
	ToolCallState,
} from "../../index.js";
import { RulePolicies } from "../rules/types.js";
import { getBaseSystemMessage, NO_TOOL_WARNING } from "./baseSystemMessage.js";
import { constructMessages } from "./constructMessages.js";
import {
	getModelDisplayId,
	getProviderDisplayName,
} from "./modelIdentity.js";

const KNOWN_PROVIDERS = [
	{ id: "openai", title: "OpenAI" },
	{ id: "zai", title: "Z.ai" },
];

const noRules: RuleWithSource[] = [];
const noPolicies: RulePolicies = {};

function model(overrides: Partial<ModelDescription> = {}): ModelDescription {
	return {
		title: "Test Model",
		provider: "openai",
		underlyingProviderName: "openai",
		model: "gpt-test",
		capabilities: [],
		...overrides,
	} as ModelDescription;
}

describe("getBaseSystemMessage", () => {
	it("uses the agent-mode base message and appends the identity block", () => {
		const message = getBaseSystemMessage(
			"agent",
			model(),
			[{ type: "function", function: { name: "read_file" } } as Tool],
			"",
			KNOWN_PROVIDERS,
		);

		expect(message).toContain("Test Model");
		expect(message).not.toContain(NO_TOOL_WARNING);
	});

	it("warns when agent mode has no tools", () => {
		const message = getBaseSystemMessage("agent", model(), [], "", KNOWN_PROVIDERS);

		expect(message).toContain(NO_TOOL_WARNING);
	});

	it("does not warn in chat mode without tools", () => {
		const message = getBaseSystemMessage("chat", model(), [], "", KNOWN_PROVIDERS);

		expect(message).not.toContain(NO_TOOL_WARNING);
	});

	it("reveals the provider display name only when asked", () => {
		const asking = getBaseSystemMessage(
			"chat",
			model(),
			[],
			"which provider am I using?",
			KNOWN_PROVIDERS,
		);
		const notAsking = getBaseSystemMessage("chat", model(), [], "hello", KNOWN_PROVIDERS);

		expect(asking).toContain("OpenAI");
		expect(notAsking).not.toContain("OpenAI");
	});

	it("reveals the raw model id only when asked for an identifier", () => {
		const asking = getBaseSystemMessage(
			"chat",
			model(),
			[],
			"what is the exact model identifier?",
			KNOWN_PROVIDERS,
		);
		const notAsking = getBaseSystemMessage("chat", model(), [], "hello", KNOWN_PROVIDERS);

		expect(asking).toContain("gpt-test");
		expect(notAsking).not.toContain("gpt-test");
	});
});

describe("getModelDisplayId / getProviderDisplayName", () => {
	it("formats slug-like model names for display", () => {
		expect(getModelDisplayId({ model: "gpt-4o-mini", title: "" })).toBe("GPT 4o Mini");
	});

	it("prefers a human title when present", () => {
		expect(getModelDisplayId({ model: "gpt-4o-mini", title: "My Fast Model" })).toBe(
			"My Fast Model",
		);
	});

	it("resolves known providers by table and formats unknown ones", () => {
		expect(getProviderDisplayName("openai", KNOWN_PROVIDERS)).toBe("OpenAI");
		expect(getProviderDisplayName("some-new-host", [])).toBe("Some New Host");
		expect(getProviderDisplayName(undefined, [])).toBe("Provider");
	});
});

describe("constructMessages", () => {
	function item(message: ChatHistoryItem["message"], extra: Partial<ChatHistoryItem> = {}): ChatHistoryItem {
		return { message, contextItems: [], ...extra };
	}

	it("places rules and the base message in the system role", () => {
		const rules: RuleWithSource[] = [
			{
				name: "tabs",
				rule: "Use tabs, not spaces.",
				source: "default-chat",
				alwaysApply: true,
			},
		];

		const result = constructMessages(
			[item({ role: "user", content: "hello" })],
			"BASE",
			rules,
			noPolicies,
		);

		const system = result.messages[0];
		expect(system?.role).toBe("system");
		if (system?.role === "system") {
			expect(system.content).toContain("BASE");
			expect(system.content).toContain("Applicable rules");
			expect(system.content).toContain("Use tabs, not spaces.");
		}
		expect(result.messages[1]?.role).toBe("user");
	});

	it("resumes from the newest conversation summary", () => {
		const history: ChatHistoryItem[] = [
			item({ role: "user", content: "old" }),
			item({ role: "assistant", content: "old answer" }, { conversationSummary: "Summary of old work." }),
			item({ role: "user", content: "new" }),
		];

		const result = constructMessages(history, "BASE", noRules, noPolicies);

		const system = result.messages[0];
		expect(system?.role).toBe("system");
		if (system?.role === "system") {
			expect(system.content).toContain("Previous conversation summary:");
			expect(system.content).toContain("Summary of old work.");
		}
		expect(result.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("old"))).toBe(false);
		expect(result.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("new"))).toBe(true);
	});

	it("renders tool-call states as tool messages with terminal status", () => {
		const toolCallState: ToolCallState = {
			toolCallId: "call-1",
			toolCall: { id: "call-1", type: "function", function: { name: "run_terminal_command", arguments: "{}" } },
			status: "done",
			parsedArgs: {},
			output: [
				{ name: "Terminal", description: "d", content: "build ok", status: "exit code 0" },
			],
		};
		const history: ChatHistoryItem[] = [
			item({ role: "user", content: "run the build" }),
			item({ role: "assistant", content: "", toolCalls: [] }, { toolCallStates: [toolCallState] }),
		];

		const result = constructMessages(history, "BASE", noRules, noPolicies);

		const toolMessage = result.messages.find((m) => m.role === "tool");
		expect(toolMessage).toBeDefined();
		if (toolMessage?.role === "tool") {
			expect(toolMessage.toolCallId).toBe("call-1");
			expect(toolMessage.content).toContain("build ok");
		}
	});

	it("marks errored calls without output with the error placeholder", () => {
		const toolCallState: ToolCallState = {
			toolCallId: "call-2",
			toolCall: { id: "call-2", type: "function", function: { name: "read_file", arguments: "{}" } },
			status: "errored",
			parsedArgs: {},
		};
		const history: ChatHistoryItem[] = [
			item({ role: "user", content: "read" }),
			item({ role: "assistant", content: "" }, { toolCallStates: [toolCallState] }),
		];

		const result = constructMessages(history, "BASE", noRules, noPolicies);

		const toolMessage = result.messages.find((m) => m.role === "tool");
		if (toolMessage?.role === "tool") {
			expect(toolMessage.content).toBe("There was an error calling the tool.");
		}
	});
});
