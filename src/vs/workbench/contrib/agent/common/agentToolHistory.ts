/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { ChatHistoryItem, ToolCallState } from '../runtime/core/index.js';

/** Returns the tool calls belonging to the current assistant response. */
export function findCurrentToolCalls(history: readonly ChatHistoryItem[]): ToolCallState[] {
	let seenAssistant = false;
	for (let i = history.length - 1; i >= 0; i--) {
		const item = history[i];
		if (item.message.role === 'user') {
			return [];
		}
		if (item.message.role === 'assistant' || item.message.role === 'thinking') {
			seenAssistant = true;
			if (item.toolCallStates?.length) {
				return item.toolCallStates;
			}
		} else if (seenAssistant) {
			return [];
		}
	}
	return [];
}

/** Finds a tool call even when its assistant response is no longer current. */
export function findToolCall(history: readonly ChatHistoryItem[], toolCallId: string): ToolCallState | undefined {
	for (let i = history.length - 1; i >= 0; i--) {
		const call = history[i].toolCallStates?.find(state => state.toolCallId === toolCallId);
		if (call) {
			return call;
		}
	}
	return undefined;
}

/** A turn can resume only after every call on the current response has settled. */
export function canResumeAfterToolCall(
	history: readonly ChatHistoryItem[],
	toolCallId: string,
	resumeAfterRejection: boolean | undefined,
): boolean {
	if (!findCurrentToolCalls(history).some(call => call.toolCallId === toolCallId)) {
		return false;
	}
	const index = history.findLastIndex(item =>
		item.message.role === 'assistant' && item.toolCallStates?.some(call => call.toolCallId === toolCallId)
	);
	const assistant = history[index];
	return !!assistant
		&& !history.slice(index + 1).some(item => item.message.role === 'assistant' || item.message.role === 'user')
		&& (assistant.toolCallStates ?? []).every(call =>
			call.status === 'done' || call.status === 'errored' || (resumeAfterRejection && call.status === 'canceled')
		);
}
