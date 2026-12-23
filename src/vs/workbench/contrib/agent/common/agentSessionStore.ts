/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type {
	ApplyState,
	ChatHistoryItem,
	ChatMessage,
	ContextItem,
	ContextWindowUsage,
	PromptLog,
	RuleMetadata,
	Tool,
	ToolCall,
	ToolCallDelta,
	ToolCallState,
} from '../runtime/core/index.js';

/**
 * History item with the webview's message id extension. The id is additive
 * to the core contract and survives the native store.
 */
export type AgentChatHistoryItemWithMessageId = ChatHistoryItem & {
	message: ChatMessage & { id: string };
};

/**
 * The session operations the agent turn driver performs. Everything else in
 * the webview session slice is UI projection and stays out of this contract.
 *
 * Phase note: the webview Redux store is the first implementation; a native
 * workbench store implements the same interface when the driver moves into
 * the runtime worker. The driver code must not know which one it talks to.
 */
export interface IAgentSessionStore {
	/** Streaming state the driver reads between phases. */
	readonly session: {
		readonly id: string;
		readonly history: readonly AgentChatHistoryItemWithMessageId[];
		readonly isStreaming: boolean;
		/** Bumped when the user stops; an in-flight driver must not continue. */
		readonly streamEpoch: number;
		/** Controller for the active stream; the driver passes it to providers and the system-tool interceptor. */
		readonly streamAborter: AbortController;
		readonly todos: readonly import('../runtime/core/index.js').TodoItem[];
		readonly mode: string;
		readonly hasReasoningEnabled: boolean | undefined;
		readonly planBrief: import('../runtime/core/index.js').PlanBrief | undefined;
		readonly isPruned: boolean | undefined;
	};

	/** Agent configuration the driver reads once per turn. */
	readonly config: {
		readonly selectedChatModel: import('../runtime/core/index.js').ModelDescription | null | undefined;
		readonly tools: readonly Tool[];
		readonly ui: import('../runtime/core/index.js').AgentUIConfig | undefined;
	};

	// -- Driver writes ------------------------------------------------------

	/** Mark the turn active before a stream starts. */
	setActive(): void;
	/** Clear streaming when the driver exits without another scheduled turn. */
	setInactive(): void;
	/** Show a turn-level error message in the transcript header. */
	setInlineErrorMessage(message: 'out-of-context' | 'max-agent-steps' | undefined): void;
	/** Record the current tool/LLM round for step limits and approvals. */
	setAgentStepDepth(depth: number): void;
	/** Context window telemetry from the last assembleChat call. */
	setContextUsage(usage: {
		percentage: number | undefined;
		usage: ContextWindowUsage | undefined;
	}): void;
	/** Record pruning so the UI can offer compaction. */
	setIsPruned(pruned: boolean): void;
	/** Append the final prompt/completion pair of a finished stream. */
	addPromptCompletionPair(log: PromptLog[]): void;
	/** Fold one streamed chunk into the live assistant message. */
	streamUpdate(chunks: ChatMessage[]): void;
	/** Mark a tool call errored, with optional rendered output. */
	errorToolCall(toolCallId: string, output?: ContextItem[]): void;
	/** Attach rendered output items to a tool call without changing its status. */
	updateToolCallOutput(toolCallId: string, contextItems: ContextItem[]): void;
	/** Mark generating tool calls as ready for execution. */
	setToolGenerated(toolCallId: string): void;
	/** Reset which code block the accept-all flow is pointing at. */
	resetNextCodeBlockToApplyIndex(): void;
	/** Record which rules were applied at the current user message. */
	setAppliedRulesAtIndex(appliedRuleIndex: number, appliedRules: RuleMetadata[]): void;
	/** Recover a markdown-json tool call from the last assistant message. */
	recoverMarkdownJsonToolCallOnLastAssistant(recovered: ToolCallDelta): void;
}

/**
 * Minimal ports the driver needs besides the session store: the request
 * bridge to core and a clock for retry backoff. Injectable so worker-side
 * implementations pass their own.
 */
export interface IAgentDriverPorts {
	requestCore<TRequest, TResponse>(messageType: string, data: TRequest, options?: { signal?: AbortSignal }): Promise<TResponse>;
	streamChat(options: {
		messages: ChatMessage[];
		completionOptions: import('../runtime/core/index.js').LLMFullCompletionOptions;
		title: string;
		legacySlashCommandData?: unknown;
	}): AsyncGenerator<ChatMessage[], PromptLog | undefined>;
}

export type { ApplyState, ChatHistoryItem, ChatMessage, ContextItem, ToolCall, ToolCallDelta, ToolCallState };
