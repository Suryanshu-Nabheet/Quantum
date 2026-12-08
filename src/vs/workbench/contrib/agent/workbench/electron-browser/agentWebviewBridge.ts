/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface AgentWebviewBridgeOptions {
	/** Post a protocol message to the webview (sidebar pane or settings editor). */
	readonly postMessage: (message: unknown) => void | Promise<unknown>;
	/** Invoke the native runtime for a message the workbench host doesn't handle natively. */
	readonly invoke: (messageType: string, messageId: string, data: unknown) => Promise<unknown>;
	/** Try to handle a message natively on the workbench host. */
	readonly handleNative: (messageType: string, data: unknown) => { readonly handled: boolean; readonly value?: unknown };
	/** Ack sets whose ids swallow a response without invoking (core/workbench echoes). */
	readonly ackSets: ReadonlyArray<Set<string>>;
	/** Gate ack acceptance by message type (settings accepts only configUpdate). */
	readonly acceptAck?: (messageType: string) => boolean;
	/** Called after a successful runtime invoke (pane marks the runtime started). */
	readonly onInvokeSuccess?: () => void;
}

/**
 * Shared request/response plumbing for the Agent sidebar webview and the
 * settings editor webview: invocation-type tracking for runtime chunks,
 * capped ack sets, native-then-runtime dispatch, and done/error replies.
 * Surface-specific concerns (ready queueing, pending GUI requests, ack
 * gating) stay with the callers via the options above.
 */
export class AgentWebviewBridge {

	readonly invocationTypes = new Map<string, string>();

	constructor(private readonly options: AgentWebviewBridgeOptions) { }

	/** Track an outbound message id awaiting a GUI ack, evicting oldest at the cap. */
	trackAck(pending: Set<string>, messageId: string): void {
		if (pending.size >= 256) {
			const oldest = pending.values().next().value;
			if (oldest) {
				pending.delete(oldest);
			}
		}
		pending.add(messageId);
	}

	/**
	 * Handle one inbound webview message that is not a ready-signal or a
	 * pending GUI-request response (callers pre-check those). Returns true
	 * when the message was consumed (ack or invocation reply sent).
	 */
	async handleMessage(request: { messageType: string; messageId: string; data?: unknown }): Promise<boolean> {
		const { messageType, messageId, data } = request;
		if (!this.options.acceptAck || this.options.acceptAck(messageType)) {
			for (const ackSet of this.options.ackSets) {
				if (ackSet.delete(messageId)) {
					return true;
				}
			}
		}
		this.invocationTypes.set(messageId, messageType);
		try {
			const nativeRequest = this.options.handleNative(messageType, data);
			const result = nativeRequest.handled
				? await nativeRequest.value
				: await this.options.invoke(messageType, messageId, data);
			this.options.onInvokeSuccess?.();
			await this.options.postMessage({ messageType, messageId, data: { done: true, content: result, status: 'success' } });
		} catch (error) {
			await this.options.postMessage({
				messageType,
				messageId,
				data: { done: true, error: error instanceof Error ? error.message : String(error), status: 'error' },
			});
		} finally {
			this.invocationTypes.delete(messageId);
		}
		return true;
	}

	dispose(): void {
		this.invocationTypes.clear();
	}
}
