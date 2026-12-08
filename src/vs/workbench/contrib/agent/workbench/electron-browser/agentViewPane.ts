/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getWindow } from '../../../../../base/browser/dom.js';
import { generateUuid } from '../../../../../base/common/uuid.js';
import { URI } from '../../../../../base/common/uri.js';
import { INativeEnvironmentService } from '../../../../../platform/environment/common/environment.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../../platform/keybinding/common/keybinding.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IThemeService } from '../../../../../platform/theme/common/themeService.js';
import { IHoverService } from '../../../../../platform/hover/browser/hover.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { ViewPane } from '../../../../browser/parts/views/viewPane.js';
import { IViewletViewOptions } from '../../../../browser/parts/views/viewsViewlet.js';
import { IViewDescriptorService } from '../../../../common/views.js';
import { IOverlayWebview, IWebviewService, WebviewContentPurpose } from '../../../webview/browser/webview.js';
import { AGENT_GUI_VIEW_ID } from '../../shared/ids.js';
import { IAgentNativeService } from '../common/agentNativeService.js';
import { IAgentWorkbenchHost } from '../common/agentWorkbenchHost.js';
import { createAgentWebviewContent } from './agentWebviewContent.js';
import { AgentWebviewBridge } from './agentWebviewBridge.js';

export class AgentViewPane extends ViewPane {
	private webview: IOverlayWebview | undefined;
	private bodyContainer: HTMLElement | undefined;
	private readonly nonce = generateUuid();
	private guiReady = false;
	private activeSessionRestoreStarted = false;

	constructor(
		options: IViewletViewOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService private readonly agentConfigurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@IWebviewService private readonly webviewService: IWebviewService,
		@INativeEnvironmentService private readonly environmentService: INativeEnvironmentService,
		@IAgentNativeService private readonly agentService: IAgentNativeService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IEditorService private readonly editorService: IEditorService,
		@IAgentWorkbenchHost private readonly agentWorkbenchHost: IAgentWorkbenchHost,
	) {
		super(options, keybindingService, contextMenuService, agentConfigurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
		this.bridge = new AgentWebviewBridge({
			postMessage: (message) => this.webview?.postMessage(message),
			invoke: (messageType, messageId, data) => this.agentService.invoke({ id: messageId, messageType, data }),
			handleNative: (messageType, data) => this.agentWorkbenchHost.handleGuiRequest(messageType, data),
			ackSets: [this.pendingCoreMessageAcks, this.pendingWorkbenchGuiAcks],
			onInvokeSuccess: () => { this.runtimeStarted = true; },
		});
		this._register(agentService.registerGuiRequestHandler((messageType, data) => this.requestGui(messageType, data)));
		this._register(agentService.registerGuiMessageSender((messageType, data) => {
			const messageId = generateUuid();
			this.bridge.trackAck(this.pendingWorkbenchGuiAcks, messageId);
			this.postOrQueueGuiMessage({ messageType, data, messageId });
		}));
		this._register(this.editorService.onDidActiveEditorChange(() => {
			const resource = this.editorService.activeEditor?.resource;
			if (this.runtimeStarted && resource) {
				void this.agentService.invoke({ id: generateUuid(), messageType: 'files/opened', data: { uris: [resource.toString()] } });
			}
		}));
		this._register(this.agentConfigurationService.onDidChangeConfiguration(event => {
			if (this.runtimeStarted && event.affectsConfiguration('agent')) {
				void this.agentService.invoke({ id: generateUuid(), messageType: 'config/ideSettingsUpdate', data: {} });
			}
		}));
		this._register(agentService.onDidReceiveCoreMessage(message => this.postCoreMessageToGui(message)));
		this._register(agentService.onDidReceiveRuntimeChunk(chunk => {
			const messageType = this.bridge.invocationTypes.get(chunk.messageId);
			if (messageType && chunk.contents.length > 0) {
				// Forward the worker's coalesced batch as a single webview
				// message; the webview buffers each logical chunk in order.
				this.postOrQueueGuiMessage({
					messageType,
					messageId: chunk.messageId,
					data: { done: false, contents: chunk.contents, status: 'success' },
				});
			}
		}));
		this._register(this.onDidChangeBodyVisibility(() => this.updateVisibility()));
	}

	private readonly bridge: AgentWebviewBridge;
	private readonly pendingCoreMessageAcks = new Set<string>();
	private readonly pendingWorkbenchGuiAcks = new Set<string>();
	private readonly queuedGuiMessages: unknown[] = [];
	private runtimeStarted = false;
	private readonly pendingGuiRequests = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> }>();

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		this.bodyContainer = container;
		this.createWebview();
		this.layoutWebview();
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.layoutWebview();
	}

	override focus(): void {
		super.focus();
		this.webview?.focus();
	}

	override dispose(): void {
		for (const request of this.pendingGuiRequests.values()) {
			clearTimeout(request.timeout);
			request.reject(new Error('Agent view closed before the request completed.'));
		}
		this.pendingGuiRequests.clear();
		this.bridge.dispose();
		this.pendingCoreMessageAcks.clear();
		this.pendingWorkbenchGuiAcks.clear();
		this.guiReady = false;
		this.webview?.release(this);
		this.webview?.dispose();
		this.webview = undefined;
		super.dispose();
	}

	private createWebview(): void {
		if (this.webview) {
			return;
		}
		const guiRoot = URI.file(`${this.environmentService.agentRuntimePath}/webview`);
		const webview = this.webviewService.createWebviewOverlay({
			providedViewType: AGENT_GUI_VIEW_ID,
			title: this.title,
			options: { purpose: WebviewContentPurpose.WebviewView, retainContextWhenHidden: true },
			contentOptions: {
				allowScripts: true,
				localResourceRoots: [guiRoot],
			},
			extension: undefined,
		});
		this.webview = this._register(webview);
		this._register(webview.onMessage(event => void this.handleGuiMessage(event.message)));
		webview.setHtml(createAgentWebviewContent({
			guiRoot,
			nonce: this.nonce,
			title: 'Quantum Agent',
			workspacePaths: this.workspaceContextService.getWorkspace().folders.map(folder => folder.uri.toString()),
			page: 'sidebar',
		}));
		this.updateVisibility();
	}

	private async handleGuiMessage(message: unknown): Promise<void> {
		if (!message || typeof message !== 'object') {
			return;
		}
		const request = message as { messageType?: unknown; messageId?: unknown; data?: unknown };
		if (typeof request.messageType !== 'string' || typeof request.messageId !== 'string') {
			return;
		}
		if (request.messageType === 'agentGuiReady') {
			this.guiReady = true;
			for (const queued of this.queuedGuiMessages.splice(0)) {
				void this.webview?.postMessage(queued);
			}
			if (!this.activeSessionRestoreStarted) {
				this.activeSessionRestoreStarted = true;
				void this.restoreActiveSession();
			}
			return;
		}
		const pending = this.pendingGuiRequests.get(request.messageId);
		if (pending) {
			this.pendingGuiRequests.delete(request.messageId);
			clearTimeout(pending.timeout);
			const response = request.data as { done?: boolean; content?: unknown; error?: string } | undefined;
			if (response?.error) {
				pending.reject(new Error(response.error));
			} else if (response?.done !== false) {
				pending.resolve(response?.content);
			}
			return;
		}
		await this.bridge.handleMessage({ messageType: request.messageType, messageId: request.messageId, data: request.data });
	}

	private async restoreActiveSession(): Promise<void> {
		let session: unknown;
		try {
			session = await this.agentWorkbenchHost.restoreActiveSession();
			this.runtimeStarted = true;
		} catch (error) {
			console.error('[Agent] Failed to restore the active session:', error);
		}
		this.agentService.sendGuiMessage('loadAgentSession', { session });
	}

	private postCoreMessageToGui(message: unknown): void {
		const messageId = (message as { messageId?: unknown } | undefined)?.messageId;
		if (typeof messageId === 'string') {
			this.bridge.trackAck(this.pendingCoreMessageAcks, messageId);
		}
		this.postOrQueueGuiMessage(message);
	}

	private requestGui(messageType: string, data: unknown): Promise<unknown> {
		const webview = this.webview;
		if (!webview) {
			return Promise.reject(new Error('Agent GUI is not available.'));
		}
		const messageId = generateUuid();
		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				this.pendingGuiRequests.delete(messageId);
				reject(new Error(`Agent GUI request timed out: ${messageType}`));
			}, 15_000);
			this.pendingGuiRequests.set(messageId, { resolve, reject, timeout });
			this.postOrQueueGuiMessage({ messageType, data, messageId });
		});
	}

	private postOrQueueGuiMessage(message: unknown): void {
		if (this.webview && this.guiReady) {
			void this.webview.postMessage(message);
		} else {
			this.queuedGuiMessages.push(message);
		}
	}

	private updateVisibility(): void {
		if (!this.webview) {
			return;
		}
		if (this.isBodyVisible()) {
			this.webview.claim(this, getWindow(this.element), this.scopedContextKeyService);
		} else {
			this.webview.release(this);
		}
	}

	private layoutWebview(): void {
		if (this.bodyContainer && this.webview) {
			this.webview.setAnchorElement(this.bodyContainer, this.bodyContainer);
		}
	}
}
