/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, EventType, getWindow, reset } from '../../../../base/browser/dom.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { URI } from '../../../../base/common/uri.js';
import { INativeEnvironmentService } from '../../../../platform/environment/common/environment.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IWorkbenchThemeService } from '../../../services/themes/common/workbenchThemeService.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { getAgentManagerPart, IAgentManagerSessionItem } from '../../../browser/parts/auxiliarybar/agentManagerPart.js';
import { ViewPane } from '../../../browser/parts/views/viewPane.js';
import { IViewletViewOptions } from '../../../browser/parts/views/viewsViewlet.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { IOverlayWebview, IWebviewService, WebviewContentPurpose } from '../../webview/browser/webview.js';
import { AGENT_GUI_VIEW_ID } from '../shared/ids.js';
import { IAgentNativeService } from '../common/agentNativeService.js';
import { IAgentWorkbenchHost } from '../common/agentWorkbenchHost.js';
import { createAgentWebviewContent } from './agentWebviewContent.js';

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
		@IWorkbenchThemeService private readonly workbenchThemeService: IWorkbenchThemeService,
	) {
		super(options, keybindingService, contextMenuService, agentConfigurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
		this._register(agentService.registerGuiRequestHandler((messageType, data) => this.requestGui(messageType, data)));
		this._register(agentService.registerGuiMessageSender((messageType, data) => {
			const messageId = generateUuid();
			this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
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
			const messageType = this.invocationTypes.get(chunk.messageId);
			if (messageType) {
				for (const content of chunk.contents) {
					this.postOrQueueGuiMessage({
						messageType,
						messageId: chunk.messageId,
						data: { done: false, content, status: 'success' },
					});
				}
			}
		}));
		this._register(this.onDidChangeBodyVisibility(() => this.updateVisibility()));
		this._register(this.workbenchThemeService.onDidColorThemeChange(() => {
			if (this.guiReady) {
				this.sendActiveThemeToGui();
			}
		}));
		const agentManager = getAgentManagerPart();
		if (agentManager) {
			this._register(agentManager.onDidRequestNewAgent(() => {
				this.agentService.sendGuiMessage('newSession', undefined);
			}));
			this._register(agentManager.onDidSelectSession(sessionId => {
				const messageId = generateUuid();
				this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
				this.postOrQueueGuiMessage({ messageType: 'selectAgentTab', messageId, data: { sessionId } });
			}));
			this._register(agentManager.onDidDeleteSession(sessionId => {
				const messageId = generateUuid();
				this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
				this.postOrQueueGuiMessage({ messageType: 'deleteAgentSession', messageId, data: { sessionId } });
			}));
		}
	}

	private getActiveColorThemePayload(): { rules: { token: string; foreground: string }[] } {
		const colorTheme = this.workbenchThemeService.getColorTheme();
		const rules: { token: string; foreground: string }[] = [];
		for (const rule of colorTheme.tokenColors) {
			const foreground = rule.settings?.foreground;
			if (!foreground || !rule.scope) {
				continue;
			}
			const scopes = Array.isArray(rule.scope) ? rule.scope : [rule.scope];
			for (const scope of scopes) {
				rules.push({ token: scope, foreground });
			}
		}
		return { rules };
	}

	private sendActiveThemeToGui(): void {
		const messageId = generateUuid();
		this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
		this.postOrQueueGuiMessage({
			messageType: 'setTheme',
			messageId,
			data: { theme: this.getActiveColorThemePayload() },
		});
	}

	private readonly invocationTypes = new Map<string, string>();
	private readonly pendingCoreMessageAcks = new Set<string>();
	private readonly pendingWorkbenchGuiAcks = new Set<string>();
	private readonly queuedGuiMessages: unknown[] = [];
	private headerTabsElement: HTMLElement | undefined;
	private headerTabsSignature = '';
	private headerTabsDisposables: (() => void)[] = [];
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

	private clearHeaderTabsListeners(): void {
		for (const dispose of this.headerTabsDisposables) {
			dispose();
		}
		this.headerTabsDisposables = [];
	}

	private renderHeaderTabs(tabs: readonly { id: string; title: string; isActive: boolean }[]): void {
		const signature = JSON.stringify(tabs);
		if (signature === this.headerTabsSignature && this.headerTabsElement?.isConnected) {
			return;
		}
		this.headerTabsSignature = signature;
		const titleLabel = this.element.closest('.part.auxiliarybar')?.querySelector(':scope > .title > .title-label') as HTMLElement | null;
		if (!titleLabel) {
			return;
		}
		this.clearHeaderTabsListeners();
		if (!this.headerTabsElement) {
			this.headerTabsElement = document.createElement('div');
			this.headerTabsElement.className = 'agent-header-tabs';
			this.headerTabsElement.setAttribute('role', 'tablist');
			this.headerTabsElement.setAttribute('aria-label', 'Agent Sessions');
			reset(titleLabel, this.headerTabsElement);
		}
		const container = this.headerTabsElement;
		const items: HTMLElement[] = [];
		for (const tab of tabs) {
			const tabEl = document.createElement('div');
			tabEl.className = tab.isActive ? 'agent-header-tab is-active' : 'agent-header-tab';
			tabEl.setAttribute('role', 'tab');
			tabEl.setAttribute('aria-selected', String(tab.isActive));
			tabEl.setAttribute('tabindex', tab.isActive ? '0' : '-1');
			tabEl.title = tab.title;

			const labelEl = document.createElement('span');
			labelEl.className = 'agent-header-tab-label';
			labelEl.textContent = tab.title;
			tabEl.appendChild(labelEl);

			const closeEl = document.createElement('span');
			closeEl.className = 'agent-header-tab-close codicon codicon-close';
			closeEl.setAttribute('role', 'button');
			closeEl.setAttribute('aria-label', `Close ${tab.title}`);
			tabEl.appendChild(closeEl);

			const onTabClick = addDisposableListener(tabEl, EventType.CLICK, () => {
				if (!tab.isActive) {
					const messageId = generateUuid();
					this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
					this.postOrQueueGuiMessage({ messageType: 'selectAgentTab', messageId, data: { sessionId: tab.id } });
				}
			});
			const onAuxClick = addDisposableListener(tabEl, EventType.AUXCLICK, (e: MouseEvent) => {
				if (e.button === 1) {
					e.preventDefault();
					e.stopPropagation();
					const messageId = generateUuid();
					this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
					this.postOrQueueGuiMessage({ messageType: 'closeAgentTab', messageId, data: { sessionId: tab.id } });
				}
			});
			const onCloseClick = addDisposableListener(closeEl, EventType.CLICK, (e: MouseEvent) => {
				e.stopPropagation();
				const messageId = generateUuid();
				this.trackMessageAck(this.pendingWorkbenchGuiAcks, messageId);
				this.postOrQueueGuiMessage({ messageType: 'closeAgentTab', messageId, data: { sessionId: tab.id } });
			});
			this.headerTabsDisposables.push(() => onTabClick.dispose(), () => onAuxClick.dispose(), () => onCloseClick.dispose());
			items.push(tabEl);
		}
		reset(container, ...items);
	}

	override dispose(): void {
		this.clearHeaderTabsListeners();
		this.headerTabsElement = undefined;
		this.headerTabsSignature = '';
		for (const request of this.pendingGuiRequests.values()) {
			clearTimeout(request.timeout);
			request.reject(new Error('Agent view closed before the request completed.'));
		}
		this.pendingGuiRequests.clear();
		this.invocationTypes.clear();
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
			fullColorTheme: this.getActiveColorThemePayload(),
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
			this.sendActiveThemeToGui();
			for (const queued of this.queuedGuiMessages.splice(0)) {
				void this.webview?.postMessage(queued);
			}
			if (!this.activeSessionRestoreStarted) {
				this.activeSessionRestoreStarted = true;
				void this.restoreActiveSession();
			}
			return;
		}
		if (request.messageType === 'syncAgentTabs') {
			const payload = request.data as { tabs?: { id: string; title: string; isActive: boolean }[] } | undefined;
			if (Array.isArray(payload?.tabs)) {
				this.renderHeaderTabs(payload.tabs);
			}
			return;
		}
		if (request.messageType === 'syncAgentManager') {
			const payload = request.data as { sessions?: IAgentManagerSessionItem[] } | undefined;
			if (Array.isArray(payload?.sessions)) {
				getAgentManagerPart()?.setSessions(payload.sessions);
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
		if (this.pendingCoreMessageAcks.delete(request.messageId)) {
			return;
		}
		if (this.pendingWorkbenchGuiAcks.delete(request.messageId)) {
			return;
		}
		this.invocationTypes.set(request.messageId, request.messageType);
		try {
			const nativeRequest = this.agentWorkbenchHost.handleGuiRequest(request.messageType, request.data);
			const result = nativeRequest.handled
				? await nativeRequest.value
				: await this.agentService.invoke({ id: request.messageId, messageType: request.messageType, data: request.data });
			this.runtimeStarted = true;
			await this.webview?.postMessage({ messageType: request.messageType, messageId: request.messageId, data: { done: true, content: result, status: 'success' } });
		} catch (error) {
			await this.webview?.postMessage({
				messageType: request.messageType,
				messageId: request.messageId,
				data: { done: true, error: error instanceof Error ? error.message : String(error), status: 'error' },
			});
		} finally {
			this.invocationTypes.delete(request.messageId);
		}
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
			this.trackMessageAck(this.pendingCoreMessageAcks, messageId);
		}
		this.postOrQueueGuiMessage(message);
	}

	private trackMessageAck(pending: Set<string>, messageId: string): void {
		if (pending.size >= 256) {
			const oldest = pending.values().next().value;
			if (oldest) {
				pending.delete(oldest);
			}
		}
		pending.add(messageId);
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
