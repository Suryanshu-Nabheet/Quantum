import type {
	ChatHistoryItem,
	ChatMessage,
	ContextItem,
	ContextItemWithId,
	RuleMetadata,
	RuleWithSource,
	ToolResultChatMessage,
	UserChatMessage,
} from "../../index.js";
import { chatMessageIsEmpty } from "../messages.js";
import { getSystemMessageWithRules } from "../rules/getSystemMessageWithRules.js";
import type { RulePolicies } from "../rules/types.js";
import { BuiltInToolNames } from "../../tools/builtIn.js";
import {
	CANCELLED_TOOL_CALL_MESSAGE,
	ERRORED_TOOL_CALL_OUTPUT_MESSAGE,
	NO_TOOL_CALL_OUTPUT_MESSAGE,
} from "../../tools/constants.js";
import { convertToolCallStatesToSystemCallsAndOutput } from "../../tools/systemMessageTools/convertSystemTools.js";
import type { SystemMessageToolsFramework } from "../../tools/systemMessageTools/types.js";
import { findLast, findLastIndex } from "../../util/findLast.js";
import {
	normalizeToMessageParts,
	renderContextItems,
	renderContextItemsWithStatus,
} from "../../util/messageContent.js";

interface MessageWithContextItems {
	ctxItems: ContextItemWithId[];
	message: ChatMessage;
}

/** Pure projection of tool-call output into context items, no UI dependency. */
export function toolCallStateToContextItems(
	toolCallState: { output?: ContextItem[]; toolCallId: string } | undefined,
): ContextItemWithId[] {
	if (!toolCallState) {
		return [];
	}
	return (
		toolCallState.output?.map((ctxItem) => ({
			...ctxItem,
			id: {
				providerTitle: "toolCall",
				itemId: toolCallState.toolCallId,
			},
		})) ?? []
	);
}

export function constructMessages(
	history: ChatHistoryItem[],
	baseSystemMessage: string | undefined,
	availableRules: RuleWithSource[],
	rulePolicies: RulePolicies,
	useSystemToolsFramework?: SystemMessageToolsFramework,
): {
	messages: ChatMessage[];
	appliedRules: RuleMetadata[];
	appliedRuleIndex: number;
} {
	// Find the most recent conversation summary and filter history accordingly
	let summaryContent = "";
	let filteredHistory = history;

	for (let i = history.length - 1; i >= 0; i--) {
		const summary = history[i].conversationSummary;
		if (summary) {
			summaryContent = summary;
			// Only include messages that come AFTER the message with the summary
			filteredHistory = history.slice(i + 1);
			break;
		}
	}

	const historyCopy = [...filteredHistory];

	const msgs: MessageWithContextItems[] = [];
	let appliedRuleIndex = -1;
	let index = -1;
	for (const item of historyCopy) {
		index++;
		if (
			item.message.role === "system" ||
			item.message.role === "tool" ||
			chatMessageIsEmpty(item.message)
		) {
			// Tool messages will be re-inserted
			continue;
		}

		if (item.message.role === "user") {
			appliedRuleIndex = index;
			// Gather context items for user messages
			let content = normalizeToMessageParts(item.message);

			const ctxItemParts = item.contextItems
				.flatMap((ctxItem) => {
					const text = ctxItem.content?.trim() ?? "";
					if (!text) {
						return [];
					}
					// Image files attached via @ Files are stored as data URLs.
					if (text.startsWith("data:image/")) {
						return [
							{
								type: "imageUrl" as const,
								imageUrl: { url: text },
							},
							{
								type: "text" as const,
								text: `Image: ${ctxItem.name}${ctxItem.description ? ` (${ctxItem.description})` : ""}\n`,
							},
						];
					}
					return [
						{
							type: "text" as const,
							text: `${ctxItem.content}\n`,
						},
					];
				});

			content = [...ctxItemParts, ...content];
			msgs.push({
				ctxItems: item.contextItems,
				message: {
					...item.message,
					content,
				},
			});
		} else if (item.message.role === "thinking") {
			msgs.push({
				ctxItems: item.contextItems,
				message: item.message,
			});
		} else if (item.message.role === "assistant") {
			// When using system message tools, convert tool calls/states to text content
			if (item.toolCallStates?.length && useSystemToolsFramework) {
				const { userMessage, assistantMessage } =
					convertToolCallStatesToSystemCallsAndOutput(
						item.message,
						item.toolCallStates ?? [],
						useSystemToolsFramework,
					);
				msgs.push({
					message: assistantMessage,
					ctxItems: [],
				});
				msgs.push({
					message: userMessage,
					ctxItems: [],
				});
				continue;
			}

			msgs.push({
				ctxItems: item.contextItems,
				message: item.message,
			});

			// Add a tool message for each tool call
			if (item.toolCallStates?.length) {
				// If the assistant message has tool calls, we need to insert tool messages
				for (const toolCallState of item.toolCallStates) {
					const { output, status, toolCall } = toolCallState;
					let content: string = NO_TOOL_CALL_OUTPUT_MESSAGE;

					if (status === "canceled") {
						content = CANCELLED_TOOL_CALL_MESSAGE;
					} else if (output) {
						if (
							toolCall.function?.name == BuiltInToolNames.RunTerminalCommand
						) {
							// Add status for tools containing detailed status outcomes per context item
							content = renderContextItemsWithStatus(output);
						} else {
							content = renderContextItems(output);
						}
					} else if (toolCallState.status === "errored") {
						content = ERRORED_TOOL_CALL_OUTPUT_MESSAGE;
					}

					msgs.push({
						ctxItems: toolCallStateToContextItems(toolCallState),
						message: {
							role: "tool",
							content,
							toolCallId: toolCall.id!,
						},
					});
				}
			}
		}
	}

	// Some rules only apply to the last user or tool message
	const lastUserOrToolMsg = findLast(
		msgs,
		(item) => item.message.role === "user" || item.message.role === "tool",
	)?.message as UserChatMessage | ToolResultChatMessage;

	// Some rules apply to all context items since the last user message, inclusively
	const lastUserMsgIndex = findLastIndex(
		msgs,
		(item) => item.message.role === "user",
	);
	const itemsBackToLastUserMessage = msgs
		.slice(lastUserMsgIndex, msgs.length)
		.filter(
			(item) => item.message.role === "tool" || item.message.role === "user",
		);
	const rulesContextItems = itemsBackToLastUserMessage
		.map((item) => item.ctxItems)
		.flat();

	const { rulesText, appliedRules } = getSystemMessageWithRules({
		baseSystemMessage,
		availableRules,
		userMessage: lastUserOrToolMsg,
		contextItems: rulesContextItems,
		rulePolicies,
	});

	// Keep rules in the system role. Putting them into the user message makes
	// the model interpret repository instructions as text the user just said.
	let finalSystemMessage = baseSystemMessage ?? "";
	if (summaryContent) {
		finalSystemMessage = finalSystemMessage
			? `${finalSystemMessage}\n\nPrevious conversation summary:\n\n ${summaryContent}`
			: `Previous conversation summary:\n\n ${summaryContent}`;
	}

	if (rulesText.trim()) {
		finalSystemMessage = finalSystemMessage.trim()
			? `${finalSystemMessage}\n\nApplicable rules:\n\n${rulesText}`
			: `Applicable rules:\n\n${rulesText}`;
	}

	if (finalSystemMessage.trim()) {
		msgs.unshift({
			ctxItems: [],
			message: {
				role: "system",
				content: finalSystemMessage,
			},
		});
	}

	const messages = msgs.map((m) => m.message);
	return {
		messages,
		appliedRules,
		appliedRuleIndex,
	};
}
