/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { observableValue, ObservableSet } from '../../../../../base/common/observable.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { AgentNetworkFilterService, IAgentNetworkFilterService } from '../../../../../platform/networkFilter/common/networkFilterService.js';
import { IChatOutputRendererService } from '../../../chat/browser/chatOutputItemRenderer.js';
import { IChatStatusItemChangeEvent, IChatStatusItemService, ChatStatusEntry } from '../../../chat/browser/chatStatus/chatStatusItemService.js';
import { IChatWidgetService } from '../../../chat/browser/chat.js';
import { LanguageModelsConfigurationService } from '../../../chat/browser/languageModelsConfigurationService.js';
import { ILanguageModelsConfigurationService } from '../../../chat/common/languageModelsConfiguration.js';
import { ChatContextPickService, IChatContextPickService } from '../../../chat/browser/attachments/chatContextPickService.js';
import { IChatInputNotification, IChatInputNotificationService } from '../../../chat/browser/widget/input/chatInputNotificationService.js';
import { IChatAgentService } from '../../../chat/common/participants/chatAgents.js';
import { IChatService } from '../../../chat/common/chatService/chatService.js';
import { ChatRequestToolReferenceEntry } from '../../../chat/common/attachments/chatVariableEntries.js';
import { IVariableReference } from '../../../chat/common/chatModes.js';
import { IChatEditingService, IChatEditingSession } from '../../../chat/common/editing/chatEditingService.js';
import { CodeMapperService, ICodeMapperService } from '../../../chat/common/editing/chatCodeMapperService.js';
import { ILanguageModelIgnoredFilesService, LanguageModelIgnoredFilesService } from '../../../chat/common/ignoredFiles.js';
import { ILanguageModelsService, LanguageModelsService } from '../../../chat/common/languageModels.js';
import { IChatModel } from '../../../chat/common/model/chatModel.js';
import {
	CountTokensCallback,
	IBeginToolCallOptions,
	ILanguageModelToolsService,
	IToolData,
	IToolImpl,
	IToolInvocation,
	IToolInvokedEvent,
	IToolResult,
	IToolSet,
	SpecedToolAliases,
	ToolDataSource,
	ToolProgress,
	ToolSet,
	toolMatchesModel,
	VSCodeToolReference,
} from '../../../chat/common/tools/languageModelToolsService.js';
import { IInlineChatSession, IInlineChatSessionService } from '../../../inlineChat/browser/inlineChatSessionService.js';
import { IStorageService } from '../../../../../platform/storage/common/storage.js';
import { EnablementModel } from '../../../chat/common/enablement.js';
import { IAgentPlugin, IAgentPluginService } from '../../../chat/common/plugins/agentPluginService.js';
import { IPluginInstallService } from '../../../chat/common/plugins/pluginInstallService.js';
import { IToolResultCompressor } from '../../../chat/common/tools/toolResultCompressor.js';
import { AgentSessionsService, IAgentSessionsService } from '../../../chat/browser/agentSessions/agentSessionsService.js';
import { ChatTodoListService, IChatTodoListService } from '../../../chat/common/tools/chatTodoListService.js';
import { ChatArtifactsService, IChatArtifactsService } from '../../../chat/common/tools/chatArtifactsService.js';
import { IPromptsService } from '../../../chat/common/promptSyntax/service/promptsService.js';
import { ICustomizationHarnessService, IHarnessDescriptor } from '../../../chat/common/customizationHarnessService.js';
import { ResourceSet } from '../../../../../base/common/map.js';
import { IChatDebugService } from '../../../chat/common/chatDebugService.js';
import { ChatDebugServiceImpl } from '../../../chat/common/chatDebugServiceImpl.js';

/**
 * Compatibility registrations for upstream chat services that core editor
 * features depend on transitively (task service, terminal decorations, SCM
 * quick diff, notebook cells, extension-host language-model proxies), while
 * the upstream Copilot chat/inlineChat surfaces themselves are not imported.
 * Real implementations are registered where they are self-contained
 * (language models, context picks, network filter, code mapper, ignored
 * files); chat-session/agent services are inert stubs whose observable
 * behavior matches the product's existing `disableUpstreamAI` posture
 * (no agents, no sessions, `isEnabled() === false`); the language-model
 * tools service is a functional in-memory registry because Quantum's own
 * browser tools are invoked through it.
 */

// ---------------------------------------------------------------------------
// Inline chat (stub: no sessions ever exist)
// ---------------------------------------------------------------------------

class InlineChatSessionServiceStub implements IInlineChatSessionService {

	declare readonly _serviceBrand: undefined;

	readonly onWillStartSession = Event.None;
	readonly onDidChangeSessions = Event.None;

	createSession(_editor: ICodeEditor): IInlineChatSession {
		throw new Error('Inline chat is not available in Quantum');
	}

	getSessionByTextModel(_uri: URI): undefined {
		return undefined;
	}

	getSessionBySessionUri(_uri: URI): undefined {
		return undefined;
	}
}

// ---------------------------------------------------------------------------
// Chat agents (stub: no agents registered; palette/task "Fix with AI"
// affordances key off getDefaultAgent/isEnabled and stay hidden)
// ---------------------------------------------------------------------------

class ChatAgentServiceStub implements IChatAgentService {

	declare readonly _serviceBrand: undefined;

	readonly onDidChangeAgents = Event.None;
	readonly onWillInvokeAgent = Event.None;
	readonly hasToolsAgent = false;

	registerAgent(..._args: any[]): IDisposable { return Disposable.None; }
	registerAgentImplementation(..._args: any[]): IDisposable { return Disposable.None; }
	registerDynamicAgent(..._args: any[]): IDisposable { return Disposable.None; }
	registerAgentCompletionProvider(..._args: any[]): IDisposable { return Disposable.None; }
	async getAgentCompletionItems(..._args: any[]): ReturnType<IChatAgentService['getAgentCompletionItems']> { return []; }
	registerChatParticipantDetectionProvider(..._args: any[]): IDisposable { return Disposable.None; }
	async detectAgentOrCommand(..._args: any[]): ReturnType<IChatAgentService['detectAgentOrCommand']> { return undefined; }
	hasChatParticipantDetectionProviders(): boolean { return false; }
	async invokeAgent(..._args: any[]): ReturnType<IChatAgentService['invokeAgent']> { throw new Error('Chat agents are not available in Quantum'); }
	setRequestTools(..._args: any[]): void { }
	setYieldRequested(..._args: any[]): void { }
	async getFollowups(..._args: any[]): ReturnType<IChatAgentService['getFollowups']> { return []; }
	async getChatTitle(..._args: any[]): ReturnType<IChatAgentService['getChatTitle']> { return undefined; }
	async getChatSummary(..._args: any[]): ReturnType<IChatAgentService['getChatSummary']> { return undefined; }
	getAgent(..._args: any[]): ReturnType<IChatAgentService['getAgent']> { return undefined; }
	getAgentByFullyQualifiedId(..._args: any[]): ReturnType<IChatAgentService['getAgentByFullyQualifiedId']> { return undefined; }
	getAgents(): ReturnType<IChatAgentService['getAgents']> { return []; }
	getActivatedAgents(): ReturnType<IChatAgentService['getActivatedAgents']> { return []; }
	getAgentsByName(..._args: any[]): ReturnType<IChatAgentService['getAgentsByName']> { return []; }
	agentHasDupeName(..._args: any[]): boolean { return false; }
	getDefaultAgent(..._args: any[]): ReturnType<IChatAgentService['getDefaultAgent']> { return undefined; }
	getContributedDefaultAgent(..._args: any[]): ReturnType<IChatAgentService['getContributedDefaultAgent']> { return undefined; }
	updateAgent(..._args: any[]): void { }
}

// ---------------------------------------------------------------------------
// Chat service (stub: upstream chat has no sessions in Quantum)
// ---------------------------------------------------------------------------

class ChatServiceStub implements IChatService {

	declare readonly _serviceBrand: undefined;

	transferredSessionResource: URI | undefined = undefined;

	readonly onDidSubmitRequest = Event.None;
	readonly onDidCreateModel = Event.None;
	readonly chatModels = observableValue(this, [] as Iterable<IChatModel>);
	readonly editingSessions: readonly IChatEditingSession[] = [];
	readonly onDidPerformUserAction = Event.None;
	readonly onDidReceiveQuestionCarouselAnswer = Event.None;
	readonly onDidDisposeSession = Event.None;
	readonly requestInProgressObs = observableValue(this, false);

	isEnabled(): boolean { return false; }
	hasSessions(): boolean { return false; }
	startNewLocalSession(..._args: any[]): ReturnType<IChatService['startNewLocalSession']> { throw new Error('Chat sessions are not available in Quantum'); }
	getSession(..._args: any[]): ReturnType<IChatService['getSession']> { return undefined; }
	acquireExistingSession(..._args: any[]): ReturnType<IChatService['acquireExistingSession']> { return undefined; }
	async acquireOrLoadSession(..._args: any[]): ReturnType<IChatService['acquireOrLoadSession']> { return undefined; }
	loadSessionFromData(..._args: any[]): ReturnType<IChatService['loadSessionFromData']> { throw new Error('Chat sessions are not available in Quantum'); }
	getChatModelReferenceDebugInfo(..._args: any[]): ReturnType<IChatService['getChatModelReferenceDebugInfo']> { return { totalModels: 0, totalReferences: 0, models: [] }; }
	async sendRequest(..._args: any[]): ReturnType<IChatService['sendRequest']> { throw new Error('Chat sessions are not available in Quantum'); }
	getSessionTitle(..._args: any[]): ReturnType<IChatService['getSessionTitle']> { return undefined; }
	setSessionTitle(..._args: any[]): void { }
	appendProgress(..._args: any[]): void { }
	async resendRequest(..._args: any[]): ReturnType<IChatService['resendRequest']> { }
	async adoptRequest(..._args: any[]): ReturnType<IChatService['adoptRequest']> { }
	async removeRequest(..._args: any[]): ReturnType<IChatService['removeRequest']> { }
	async cancelCurrentRequestForSession(..._args: any[]): ReturnType<IChatService['cancelCurrentRequestForSession']> { }
	migrateRequests(..._args: any[]): void { }
	setYieldRequested(..._args: any[]): void { }
	removePendingRequest(..._args: any[]): void { }
	setPendingRequests(..._args: any[]): void { }
	processPendingRequests(..._args: any[]): void { }
	addCompleteRequest(..._args: any[]): void { }
	setChatSessionTitle(..._args: any[]): void { }
	async getLocalSessionHistory(..._args: any[]): ReturnType<IChatService['getLocalSessionHistory']> { return []; }
	async clearAllHistoryEntries(..._args: any[]): ReturnType<IChatService['clearAllHistoryEntries']> { }
	async removeHistoryEntry(..._args: any[]): ReturnType<IChatService['removeHistoryEntry']> { }
	getChatStorageFolder(): URI { return URI.from({ scheme: 'inMemory', path: '/quantum-chat' }); }
	logChatIndex(..._args: any[]): void { }
	async getLiveSessionItems(..._args: any[]): ReturnType<IChatService['getLiveSessionItems']> { return []; }
	async getHistorySessionItems(..._args: any[]): ReturnType<IChatService['getHistorySessionItems']> { return []; }
	async getMetadataForSession(..._args: any[]): ReturnType<IChatService['getMetadataForSession']> { return undefined; }
	notifyUserAction(..._args: any[]): void { }
	notifyQuestionCarouselAnswer(..._args: any[]): void { }
	async transferChatSession(..._args: any[]): ReturnType<IChatService['transferChatSession']> { }
	async activateDefaultAgent(..._args: any[]): ReturnType<IChatService['activateDefaultAgent']> { }
	setSaveModelsEnabled(..._args: any[]): void { }
	async waitForModelDisposals(..._args: any[]): ReturnType<IChatService['waitForModelDisposals']> { }
}

// ---------------------------------------------------------------------------
// Chat editing (stub: SCM quick-diff only observes editingSessionsObs)
// ---------------------------------------------------------------------------

class ChatEditingServiceStub implements IChatEditingService {

	declare readonly _serviceBrand: undefined;

	readonly editingSessionsObs = observableValue(this, [] as readonly IChatEditingSession[]);

	startOrContinueGlobalEditingSession(..._args: any[]): ReturnType<IChatEditingService['startOrContinueGlobalEditingSession']> { throw new Error('Chat editing is not available in Quantum'); }
	getEditingSession(..._args: any[]): ReturnType<IChatEditingService['getEditingSession']> { return undefined; }
	createEditingSession(..._args: any[]): ReturnType<IChatEditingService['createEditingSession']> { throw new Error('Chat editing is not available in Quantum'); }
	transferEditingSession(..._args: any[]): ReturnType<IChatEditingService['transferEditingSession']> { throw new Error('Chat editing is not available in Quantum'); }
	registerEditingSessionProvider(..._args: any[]): IDisposable { return Disposable.None; }
}

// ---------------------------------------------------------------------------
// Chat widget (stub: no widgets exist; reveal/open resolve undefined)
// ---------------------------------------------------------------------------

class ChatWidgetServiceStub implements IChatWidgetService {

	declare readonly _serviceBrand: undefined;

	readonly lastFocusedWidget = undefined;
	readonly onDidAddWidget = Event.None;
	readonly onDidBackgroundSession = Event.None;
	readonly onDidChangeFocusedWidget = Event.None;
	readonly onDidChangeFocusedSession = Event.None;

	async reveal(..._args: any[]): ReturnType<IChatWidgetService['reveal']> { return false; }
	async revealWidget(..._args: any[]): ReturnType<IChatWidgetService['revealWidget']> { return undefined; }
	getAllWidgets(): ReturnType<IChatWidgetService['getAllWidgets']> { return []; }
	getWidgetByInputUri(..._args: any[]): ReturnType<IChatWidgetService['getWidgetByInputUri']> { return undefined; }
	async openSession(..._args: any[]): ReturnType<IChatWidgetService['openSession']> { return undefined; }
	getWidgetBySessionResource(..._args: any[]): ReturnType<IChatWidgetService['getWidgetBySessionResource']> { return undefined; }
	getWidgetsByLocations(..._args: any[]): ReturnType<IChatWidgetService['getWidgetsByLocations']> { return []; }
	register(..._args: any[]): IDisposable { return Disposable.None; }
}

// ---------------------------------------------------------------------------
// Chat status items + input notifications (functional mini-implementations;
// semantics mirror the upstream in-memory services)
// ---------------------------------------------------------------------------

class ChatStatusItemServiceCompat extends Disposable implements IChatStatusItemService {

	declare readonly _serviceBrand: undefined;

	private readonly _entries = new Map<string, ChatStatusEntry>();
	private readonly _onDidChange = this._register(new Emitter<IChatStatusItemChangeEvent>());
	readonly onDidChange = this._onDidChange.event;

	setOrUpdateEntry(entry: ChatStatusEntry): void {
		const isUpdate = this._entries.has(entry.id);
		this._entries.set(entry.id, entry);
		if (isUpdate) {
			this._onDidChange.fire({ entry });
		}
	}

	deleteEntry(id: string): void {
		this._entries.delete(id);
	}

	getEntries(): Iterable<ChatStatusEntry> {
		return this._entries.values();
	}
}

class ChatInputNotificationServiceCompat extends Disposable implements IChatInputNotificationService {

	declare readonly _serviceBrand: undefined;

	private readonly _notifications = new Map<string, IChatInputNotification>();
	private readonly _dismissed = new Set<string>();
	private readonly _insertionOrder = new Map<string, number>();
	private _counter = 0;
	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	setNotification(notification: IChatInputNotification): void {
		this._notifications.set(notification.id, notification);
		this._dismissed.delete(notification.id);
		this._insertionOrder.set(notification.id, ++this._counter);
		this._onDidChange.fire();
	}

	deleteNotification(id: string): void {
		this._notifications.delete(id);
		this._dismissed.delete(id);
		this._insertionOrder.delete(id);
		this._onDidChange.fire();
	}

	dismissNotification(id: string): void {
		if (this._notifications.has(id)) {
			this._dismissed.add(id);
			this._onDidChange.fire();
		}
	}

	getActiveNotification(): IChatInputNotification | undefined {
		let best: IChatInputNotification | undefined;
		for (const notification of this._notifications.values()) {
			if (this._dismissed.has(notification.id)) {
				continue;
			}
			if (!best
				|| notification.severity > best.severity
				|| (notification.severity === best.severity
					&& (this._insertionOrder.get(notification.id) ?? 0) > (this._insertionOrder.get(best.id) ?? 0))) {
				best = notification;
			}
		}
		return best;
	}

	handleMessageSent(): void {
		let changed = false;
		for (const notification of this._notifications.values()) {
			if (notification.autoDismissOnMessage && !this._dismissed.has(notification.id)) {
				this._dismissed.add(notification.id);
				changed = true;
			}
		}
		if (changed) {
			this._onDidChange.fire();
		}
	}
}

// ---------------------------------------------------------------------------
// Chat output renderer (stub: output rendering belongs to the removed chat
// surface; registrations are accepted and rendering rejects)
// ---------------------------------------------------------------------------

class ChatOutputRendererServiceStub implements IChatOutputRendererService {

	declare readonly _serviceBrand: undefined;

	registerRenderer(..._args: any[]): IDisposable { return Disposable.None; }
	hasCodeBlockRenderer(..._args: any[]): boolean { return false; }
	async renderOutputPart(..._args: any[]): ReturnType<IChatOutputRendererService['renderOutputPart']> { throw new Error('Chat output rendering is not available in Quantum'); }
	async renderCodeBlock(..._args: any[]): ReturnType<IChatOutputRendererService['renderCodeBlock']> { throw new Error('Chat output rendering is not available in Quantum'); }
}

// ---------------------------------------------------------------------------
// Language model tools (functional in-memory registry)
// ---------------------------------------------------------------------------

class LanguageModelToolsServiceCompat extends Disposable implements ILanguageModelToolsService {

	declare readonly _serviceBrand: undefined;

	readonly vscodeToolSet: ToolSet;
	readonly executeToolSet: ToolSet;
	readonly readToolSet: ToolSet;
	readonly agentToolSet: ToolSet;

	private readonly _onDidChangeTools = this._register(new Emitter<void>());
	readonly onDidChangeTools = this._onDidChangeTools.event;
	private readonly _onDidPrepareToolCallBecomeUnresponsive = this._register(new Emitter<{ readonly sessionResource: URI; readonly toolData: IToolData }>());
	readonly onDidPrepareToolCallBecomeUnresponsive = this._onDidPrepareToolCallBecomeUnresponsive.event;
	private readonly _onDidInvokeTool = this._register(new Emitter<IToolInvokedEvent>());
	readonly onDidInvokeTool = this._onDidInvokeTool.event;

	private readonly _changeScheduler = this._register(new RunOnceScheduler(() => this._onDidChangeTools.fire(), 250));
	private readonly _tools = new Map<string, IToolData>();
	private readonly _impls = new Map<string, IToolImpl>();
	private readonly _toolSets = new ObservableSet<IToolSet>();
	private readonly _toolSetList = new Set<IToolSet>();
	readonly toolSets = this._toolSets.observable;

	constructor(
		@IContextKeyService private readonly _contextKeyService: IContextKeyService,
	) {
		super();
		this.vscodeToolSet = this._register(this.createToolSet(
			ToolDataSource.Internal, 'vscode', VSCodeToolReference.vscode,
			{ icon: ThemeIcon.fromId(Codicon.vscode.id), description: 'Use VS Code features' },
		));
		this.executeToolSet = this._register(this.createToolSet(
			ToolDataSource.Internal, 'execute', SpecedToolAliases.execute,
			{ icon: ThemeIcon.fromId(Codicon.terminal.id), description: 'Execute code and applications on your machine' },
		));
		this.readToolSet = this._register(this.createToolSet(
			ToolDataSource.Internal, 'read', SpecedToolAliases.read,
			{ icon: ThemeIcon.fromId(Codicon.book.id), description: 'Read files in your workspace' },
		));
		this.agentToolSet = this._register(this.createToolSet(
			ToolDataSource.Internal, 'agent', SpecedToolAliases.agent,
			{ icon: ThemeIcon.fromId(Codicon.agent.id), description: 'Delegate tasks to other agents' },
		));
		this._register(this._contextKeyService.onDidChangeContext(() => this._scheduleChange()));
	}

	private _scheduleChange(): void {
		this._changeScheduler.schedule();
	}

	createToolSet(source: ToolDataSource, id: string, referenceName: string, options?: { icon?: ThemeIcon; description?: string; legacyFullNames?: string[] }): ToolSet & IDisposable {
		const that = this;
		const result = new class extends ToolSet implements IDisposable {
			dispose(): void {
				if (that._toolSetList.has(result)) {
					this._tools.clear();
					that._toolSetList.delete(result);
					that._toolSets.delete(result);
					that._scheduleChange();
				}
			}
		}(id, referenceName, options?.icon ?? Codicon.tools, source, options?.description, options?.legacyFullNames, this._contextKeyService);
		this._toolSetList.add(result);
		this._toolSets.add(result);
		return result;
	}

	registerToolData(toolData: IToolData): IDisposable {
		this._tools.set(toolData.id, toolData);
		this._scheduleChange();
		return toDisposable(() => {
			if (this._tools.get(toolData.id) === toolData) {
				this._tools.delete(toolData.id);
			}
			this._scheduleChange();
		});
	}

	registerToolImplementation(id: string, tool: IToolImpl): IDisposable {
		this._impls.set(id, tool);
		return toDisposable(() => {
			if (this._impls.get(id) === tool) {
				this._impls.delete(id);
			}
		});
	}

	registerTool(toolData: IToolData, tool: IToolImpl): IDisposable {
		const store = new DisposableStore();
		store.add(this.registerToolData(toolData));
		store.add(this.registerToolImplementation(toolData.id, tool));
		return store;
	}

	private _filteredTools(model: Parameters<ILanguageModelToolsService['getTools']>[0]): IToolData[] {
		return [...this._tools.values()].filter(toolData =>
			toolMatchesModel(toolData, model) && this._contextKeyService.contextMatchesRules(toolData.when));
	}

	getTools(model: Parameters<ILanguageModelToolsService['getTools']>[0]): Iterable<IToolData> {
		return this._filteredTools(model);
	}

	observeTools(model: Parameters<ILanguageModelToolsService['observeTools']>[0]): ReturnType<ILanguageModelToolsService['observeTools']> {
		const obs = observableValue(this, this._filteredTools(model));
		this._register(this.onDidChangeTools(() => obs.set(this._filteredTools(model), undefined)));
		return obs;
	}

	getAllToolsIncludingDisabled(): Iterable<IToolData> {
		return this._tools.values();
	}

	getTool(id: string): IToolData | undefined {
		return this._tools.get(id);
	}

	getToolByName(name: string): IToolData | undefined {
		for (const tool of this._tools.values()) {
			if (tool.toolReferenceName === name) {
				return tool;
			}
		}
		return undefined;
	}

	beginToolCall(_options: IBeginToolCallOptions): ReturnType<ILanguageModelToolsService['beginToolCall']> {
		return undefined;
	}

	async updateToolStream(..._args: any[]): Promise<void> { }

	async invokeTool(invocation: IToolInvocation, countTokens: CountTokensCallback, token: CancellationToken): Promise<IToolResult> {
		const impl = this._impls.get(invocation.toolId);
		if (!impl) {
			throw new Error(`Tool ${invocation.toolId} is not registered`);
		}
		this._onDidInvokeTool.fire({
			toolId: invocation.toolId,
			sessionResource: undefined,
			requestId: undefined,
			subagentInvocationId: undefined,
		});
		const progress: ToolProgress = { report: () => { } };
		return impl.invoke(invocation, countTokens, progress, token);
	}

	cancelToolCallsForRequest(..._args: any[]): void { }

	flushToolUpdates(): void { }

	getToolSetsForModel(model: Parameters<ILanguageModelToolsService['getToolSetsForModel']>[0]): Iterable<IToolSet> {
		void model;
		return this._toolSetList;
	}

	getToolSet(id: string): IToolSet | undefined {
		for (const toolSet of this._toolSetList) {
			if (toolSet.id === id) {
				return toolSet;
			}
		}
		return undefined;
	}

	getToolSetByName(name: string): IToolSet | undefined {
		for (const toolSet of this._toolSetList) {
			if (toolSet.referenceName === name) {
				return toolSet;
			}
		}
		return undefined;
	}

	getFullReferenceNames(): Iterable<string> {
		const result: string[] = [];
		for (const toolSet of this._toolSetList) {
			result.push(this.getFullReferenceName(toolSet));
		}
		for (const tool of this._tools.values()) {
			result.push(this.getFullReferenceName(tool));
		}
		return result;
	}

	getFullReferenceName(tool: IToolData | IToolSet, toolSet?: IToolSet): string {
		if (isToolSetCompat(tool)) {
			return tool.source.type === 'mcp' ? `${tool.referenceName}/*` : tool.referenceName;
		}
		const toolName = (tool as IToolData).toolReferenceName ?? (tool as IToolData).displayName;
		if (toolSet) {
			return `${toolSet.referenceName}/${toolName}`;
		}
		const source = (tool as IToolData).source;
		if (source.type === 'extension') {
			return `${source.extensionId.value.toLowerCase()}/${toolName}`;
		}
		return toolName;
	}

	getToolByFullReferenceName(fullReferenceName: string): IToolData | IToolSet | undefined {
		for (const toolSet of this._toolSetList) {
			if (this.getFullReferenceName(toolSet) === fullReferenceName) {
				return toolSet;
			}
		}
		for (const tool of this._tools.values()) {
			if (this.getFullReferenceName(tool) === fullReferenceName) {
				return tool;
			}
		}
		return undefined;
	}

	getDeprecatedFullReferenceNames(): Map<string, Set<string>> {
		return new Map();
	}

	toToolAndToolSetEnablementMap(fullReferenceNames: readonly string[], model: Parameters<ILanguageModelToolsService['toToolAndToolSetEnablementMap']>[1]): ReturnType<ILanguageModelToolsService['toToolAndToolSetEnablementMap']> {
		const result = new Map<IToolData | IToolSet, boolean>();
		for (const name of fullReferenceNames) {
			const resolved = this.getToolByFullReferenceName(name) ?? this.getToolByName(name) ?? this.getToolSetByName(name);
			if (!resolved) {
				continue;
			}
			if (!isToolSetCompat(resolved) && !toolMatchesModel(resolved, model)) {
				continue;
			}
			result.set(resolved, true);
		}
		return result;
	}

	toFullReferenceNames(map: Parameters<ILanguageModelToolsService['toFullReferenceNames']>[0]): string[] {
		const result: string[] = [];
		for (const [item, enabled] of map) {
			if (enabled) {
				result.push(this.getFullReferenceName(item));
			}
		}
		return result;
	}

	toToolReferences(variableReferences: readonly IVariableReference[]): ChatRequestToolReferenceEntry[] {
		const result: ChatRequestToolReferenceEntry[] = [];
		for (const ref of variableReferences) {
			const name = (ref as { name?: string }).name ?? (ref as { id?: string }).id;
			if (!name) {
				continue;
			}
			const resolved = this.getToolByFullReferenceName(name) ?? this.getToolByName(name) ?? this.getToolSetByName(name);
			if (resolved) {
				result.push({ reference: resolved } as unknown as ChatRequestToolReferenceEntry);
			}
		}
		return result;
	}
}


function isToolSetCompat(obj: IToolData | IToolSet): obj is IToolSet {
	return !!(obj as IToolSet).getTools;
}

// ---------------------------------------------------------------------------
// Plugins / tool-result compression (stubs: no plugin marketplace in
// Quantum; compression passes results through unmodified, which the
// interface contract explicitly supports via `undefined`)
// ---------------------------------------------------------------------------

class PluginInstallServiceStub implements IPluginInstallService {

	declare readonly _serviceBrand: undefined;

	async installPlugin(..._args: any[]): ReturnType<IPluginInstallService['installPlugin']> { }
	async installPluginFromSource(..._args: any[]): ReturnType<IPluginInstallService['installPluginFromSource']> { }
	validatePluginSource(..._args: any[]): ReturnType<IPluginInstallService['validatePluginSource']> { return 'Plugin installation is not available in Quantum'; }
	async installPluginFromValidatedSource(..._args: any[]): ReturnType<IPluginInstallService['installPluginFromValidatedSource']> { return { success: false, message: 'Plugin installation is not available in Quantum' }; }
	async updatePlugin(..._args: any[]): ReturnType<IPluginInstallService['updatePlugin']> { return false; }
	async updateAllPlugins(..._args: any[]): ReturnType<IPluginInstallService['updateAllPlugins']> { return { updatedNames: [], failedNames: [] }; }
	getPluginInstallUri(..._args: any[]): URI { return URI.from({ scheme: 'inMemory', path: '/quantum-plugins' }); }
}

class AgentPluginServiceStub extends Disposable implements IAgentPluginService {

	declare readonly _serviceBrand: undefined;

	readonly plugins = observableValue(this, [] as readonly IAgentPlugin[]);
	readonly enablementModel: EnablementModel;

	constructor(
		@IStorageService storageService: IStorageService,
	) {
		super();
		this.enablementModel = this._register(new EnablementModel('quantum.agentPlugins', storageService));
	}
}

class ToolResultCompressorStub implements IToolResultCompressor {

	declare readonly _serviceBrand: undefined;

	registerFilter(..._args: any[]): void { }
	registerCache(..._args: any[]): void { }
	maybeCompress(..._args: any[]): ReturnType<IToolResultCompressor['maybeCompress']> { return undefined; }
}

// ---------------------------------------------------------------------------
// Prompts / customization harness (stubs: prompt-file surfaces belong to the
// removed chat UI; extension registration calls are accepted and dropped,
// queries resolve empty. These exist so the restored
// MainThreadChatAgents2 customer constructs — excising it broke extension
// activation because its ext-host counterpart is created unconditionally
// during API-factory creation and git.clone activation touches that proxy.)
// ---------------------------------------------------------------------------

class PromptsServiceStub extends Disposable implements IPromptsService {

	declare readonly _serviceBrand: undefined;

	readonly onDidChangeSlashCommands = Event.None;
	readonly onDidChangeCustomAgents = Event.None;
	readonly onDidChangeInstructions = Event.None;
	readonly onDidChangeSkills = Event.None;
	readonly onDidChangeHooks = Event.None;

	getParsedPromptFile(..._args: any[]): ReturnType<IPromptsService['getParsedPromptFile']> { throw new Error('Prompt files are not available in Quantum'); }
	async listPromptFiles(..._args: any[]): ReturnType<IPromptsService['listPromptFiles']> { return []; }
	async listPromptFilesForStorage(..._args: any[]): ReturnType<IPromptsService['listPromptFilesForStorage']> { return []; }
	async getSourceFolders(..._args: any[]): ReturnType<IPromptsService['getSourceFolders']> { return []; }
	async getResolvedSourceFolders(..._args: any[]): ReturnType<IPromptsService['getResolvedSourceFolders']> { return []; }
	isValidSlashCommandName(..._args: any[]): boolean { return false; }
	async resolvePromptSlashCommand(..._args: any[]): ReturnType<IPromptsService['resolvePromptSlashCommand']> { return undefined; }
	async getPromptSlashCommands(..._args: any[]): ReturnType<IPromptsService['getPromptSlashCommands']> { return []; }
	async getPromptSlashCommandName(..._args: any[]): ReturnType<IPromptsService['getPromptSlashCommandName']> { return ''; }
	async getCustomAgents(..._args: any[]): ReturnType<IPromptsService['getCustomAgents']> { return []; }
	async parseNew(..._args: any[]): ReturnType<IPromptsService['parseNew']> { throw new Error('Prompt files are not available in Quantum'); }
	registerContributedFile(..._args: any[]): IDisposable { return Disposable.None; }
	getPromptLocationLabel(..._args: any[]): string { return ''; }
	async listNestedAgentMDs(..._args: any[]): ReturnType<IPromptsService['listNestedAgentMDs']> { return []; }
	async listAgentInstructions(..._args: any[]): ReturnType<IPromptsService['listAgentInstructions']> { return []; }
	getAgentFileURIFromModeFile(..._args: any[]): ReturnType<IPromptsService['getAgentFileURIFromModeFile']> { return undefined; }
	getDisabledPromptFiles(..._args: any[]): ResourceSet { return new ResourceSet(); }
	setDisabledPromptFiles(..._args: any[]): void { }
	registerPromptFileProvider(..._args: any[]): IDisposable { return Disposable.None; }
	async findAgentSkills(..._args: any[]): ReturnType<IPromptsService['findAgentSkills']> { return undefined; }
	async getHooks(..._args: any[]): ReturnType<IPromptsService['getHooks']> { return undefined; }
	async getInstructionFiles(..._args: any[]): ReturnType<IPromptsService['getInstructionFiles']> { return []; }
	async getDiscoveryInfo(..._args: any[]): ReturnType<IPromptsService['getDiscoveryInfo']> { return {} as unknown as ReturnType<IPromptsService['getDiscoveryInfo']>; }
}

class CustomizationHarnessServiceStub implements ICustomizationHarnessService {

	declare readonly _serviceBrand: undefined;

	private readonly _activeHarness = observableValue(this, 'vscode');
	readonly activeHarness = this._activeHarness;

	private readonly _defaultDescriptor: IHarnessDescriptor = {
		id: 'vscode',
		label: 'Quantum',
		icon: ThemeIcon.fromId(Codicon.vscode.id),
		getStorageSourceFilter: () => ({ sources: ['user', 'local', 'extension', 'plugin', 'builtin'] }),
	};

	readonly availableHarnesses = observableValue(this, [this._defaultDescriptor] as readonly IHarnessDescriptor[]);

	readonly onDidChangeSlashCommands = Event.None;
	readonly onDidChangeCustomAgents = Event.None;

	findHarnessById(sessionType: string): IHarnessDescriptor | undefined {
		return sessionType === this._defaultDescriptor.id ? this._defaultDescriptor : undefined;
	}

	setActiveHarness(sessionType: string): void {
		if (sessionType === this._defaultDescriptor.id) {
			this._activeHarness.set(sessionType, undefined);
		}
	}

	getStorageSourceFilter(..._args: any[]): ReturnType<ICustomizationHarnessService['getStorageSourceFilter']> {
		return { sources: ['user', 'local', 'extension', 'plugin', 'builtin'] };
	}

	getActiveDescriptor(): IHarnessDescriptor {
		return this._defaultDescriptor;
	}

	registerExternalHarness(..._args: any[]): IDisposable { return Disposable.None; }

	async getSlashCommands(..._args: any[]): ReturnType<ICustomizationHarnessService['getSlashCommands']> { return []; }
	async getCustomAgents(..._args: any[]): ReturnType<ICustomizationHarnessService['getCustomAgents']> { return []; }
	async resolvePromptSlashCommand(..._args: any[]): ReturnType<ICustomizationHarnessService['resolvePromptSlashCommand']> { return undefined; }
}

// ---------------------------------------------------------------------------
// Registrations
// ---------------------------------------------------------------------------

registerSingleton(IInlineChatSessionService, InlineChatSessionServiceStub, InstantiationType.Delayed);
registerSingleton(IChatAgentService, ChatAgentServiceStub, InstantiationType.Delayed);
registerSingleton(IChatService, ChatServiceStub, InstantiationType.Delayed);
registerSingleton(IChatEditingService, ChatEditingServiceStub, InstantiationType.Delayed);
registerSingleton(IChatWidgetService, ChatWidgetServiceStub, InstantiationType.Delayed);
registerSingleton(IChatStatusItemService, ChatStatusItemServiceCompat, InstantiationType.Delayed);
registerSingleton(IChatInputNotificationService, ChatInputNotificationServiceCompat, InstantiationType.Delayed);
registerSingleton(IChatOutputRendererService, ChatOutputRendererServiceStub, InstantiationType.Delayed);
registerSingleton(ILanguageModelToolsService, LanguageModelToolsServiceCompat, InstantiationType.Delayed);

// Real self-contained implementations (previously registered by chat.shared).
registerSingleton(IChatContextPickService, ChatContextPickService, InstantiationType.Delayed);
registerSingleton(IAgentNetworkFilterService, AgentNetworkFilterService, InstantiationType.Delayed);
registerSingleton(ICodeMapperService, CodeMapperService, InstantiationType.Delayed);
registerSingleton(ILanguageModelIgnoredFilesService, LanguageModelIgnoredFilesService, InstantiationType.Delayed);
registerSingleton(ILanguageModelsConfigurationService, LanguageModelsConfigurationService, InstantiationType.Delayed);
registerSingleton(ILanguageModelsService, LanguageModelsService, InstantiationType.Delayed);
registerSingleton(IAgentSessionsService, AgentSessionsService, InstantiationType.Delayed);
registerSingleton(IPluginInstallService, PluginInstallServiceStub, InstantiationType.Delayed);
registerSingleton(IAgentPluginService, AgentPluginServiceStub, InstantiationType.Delayed);
registerSingleton(IToolResultCompressor, ToolResultCompressorStub, InstantiationType.Delayed);
registerSingleton(IChatTodoListService, ChatTodoListService, InstantiationType.Delayed);
registerSingleton(IPromptsService, PromptsServiceStub, InstantiationType.Delayed);
registerSingleton(ICustomizationHarnessService, CustomizationHarnessServiceStub, InstantiationType.Delayed);
registerSingleton(IChatArtifactsService, ChatArtifactsService, InstantiationType.Delayed);
registerSingleton(IChatDebugService, ChatDebugServiceImpl, InstantiationType.Delayed);

