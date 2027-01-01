/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, EventType, reset } from '../../../../base/browser/dom.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { ISerializableView } from '../../../../base/browser/ui/grid/grid.js';
import { LayoutPriority } from '../../../../base/browser/ui/splitview/splitview.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { SIDE_BAR_BACKGROUND, SIDE_BAR_BORDER } from '../../../common/theme.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { Part } from '../../part.js';

export type AgentManagerSessionStatus = 'running' | 'done' | 'idle';

export interface IAgentManagerSessionItem {
	readonly id: string;
	readonly title: string;
	readonly dateCreated?: string;
	readonly isActive: boolean;
	readonly status?: AgentManagerSessionStatus;
}

const PINNED_IDS_STORAGE_KEY = 'quantum.agentManager.pinnedIds';

let activeAgentManagerPart: AgentManagerPart | undefined;

export function getAgentManagerPart(): AgentManagerPart | undefined {
	return activeAgentManagerPart;
}

export class AgentManagerPart extends Part implements ISerializableView {

	static readonly DEFAULT_WIDTH = 296;

	readonly priority: LayoutPriority = LayoutPriority.Low;
	readonly minimumWidth: number = 240;
	readonly maximumWidth: number = 440;
	readonly minimumHeight: number = 0;
	readonly maximumHeight: number = Number.POSITIVE_INFINITY;

	private readonly _onDidRequestNewAgent = this._register(new Emitter<void>());
	readonly onDidRequestNewAgent: Event<void> = this._onDidRequestNewAgent.event;

	private readonly _onDidSelectSession = this._register(new Emitter<string>());
	readonly onDidSelectSession: Event<string> = this._onDidSelectSession.event;

	private readonly _onDidDeleteSession = this._register(new Emitter<string>());
	readonly onDidDeleteSession: Event<string> = this._onDidDeleteSession.event;

	private listElement: HTMLElement | undefined;
	private footerElement: HTMLElement | undefined;
	private searchQuery = '';
	private pinnedIds = new Set<string>();
	private signature = '';
	private rowDisposables: (() => void)[] = [];
	private pendingSessions: readonly IAgentManagerSessionItem[] = [];

	constructor(
		@IThemeService themeService: IThemeService,
		@IStorageService private readonly _storageService: IStorageService,
		@IWorkbenchLayoutService layoutService: IWorkbenchLayoutService,
	) {
		super(Parts.AGENT_MANAGER_PART, { hasTitle: false }, themeService, _storageService, layoutService);
		this.loadPinnedIds();
		activeAgentManagerPart = this;
	}

	private loadPinnedIds(): void {
		const raw = this._storageService.get(PINNED_IDS_STORAGE_KEY, StorageScope.PROFILE);
		if (!raw) {
			return;
		}
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				this.pinnedIds = new Set(parsed.filter((id): id is string => typeof id === 'string'));
			}
		} catch {
			this.pinnedIds = new Set();
		}
	}

	private savePinnedIds(): void {
		this._storageService.store(
			PINNED_IDS_STORAGE_KEY,
			JSON.stringify(Array.from(this.pinnedIds)),
			StorageScope.PROFILE,
			StorageTarget.USER
		);
	}

	private togglePin(sessionId: string): void {
		if (this.pinnedIds.has(sessionId)) {
			this.pinnedIds.delete(sessionId);
		} else {
			this.pinnedIds.add(sessionId);
		}
		this.savePinnedIds();
		this.signature = '';
		this.renderSessions(this.pendingSessions);
	}

	protected override createContentArea(parent: HTMLElement): HTMLElement {
		this.element = parent;
		parent.classList.add('agent-manager-sidebar');
		parent.setAttribute('role', 'complementary');
		parent.setAttribute('aria-label', 'Agent Manager');

		// Fixed non-scrolling header
		const header = document.createElement('div');
		header.className = 'agent-manager-header';

		const newBtn = document.createElement('button');
		newBtn.type = 'button';
		newBtn.className = 'agent-manager-new-btn';
		const plusIcon = document.createElement('span');
		plusIcon.className = 'codicon codicon-add';
		const newLabel = document.createElement('span');
		newLabel.textContent = 'New Agent';
		newBtn.append(plusIcon, newLabel);
		this._register(addDisposableListener(newBtn, EventType.CLICK, () => {
			this._onDidRequestNewAgent.fire();
		}));

		const searchWrap = document.createElement('div');
		searchWrap.className = 'agent-manager-search';
		const searchIcon = document.createElement('span');
		searchIcon.className = 'codicon codicon-search agent-manager-search-icon';
		const searchInput = document.createElement('input');
		searchInput.type = 'text';
		searchInput.className = 'agent-manager-search-input';
		searchInput.placeholder = 'Search agents...';
		searchInput.setAttribute('aria-label', 'Search agents');
		const clearBtn = document.createElement('span');
		clearBtn.className = 'codicon codicon-close agent-manager-search-clear';
		clearBtn.setAttribute('role', 'button');
		clearBtn.setAttribute('aria-label', 'Clear search');
		clearBtn.style.display = 'none';
		searchWrap.append(searchIcon, searchInput, clearBtn);

		this._register(addDisposableListener(searchInput, EventType.INPUT, () => {
			this.searchQuery = searchInput.value;
			clearBtn.style.display = this.searchQuery ? 'inline-flex' : 'none';
			this.signature = '';
			this.renderSessions(this.pendingSessions);
		}));

		this._register(addDisposableListener(clearBtn, EventType.CLICK, () => {
			searchInput.value = '';
			this.searchQuery = '';
			clearBtn.style.display = 'none';
			searchInput.focus();
			this.signature = '';
			this.renderSessions(this.pendingSessions);
		}));

		header.append(newBtn, searchWrap);

		const listEl = document.createElement('div');
		listEl.className = 'agent-manager-list';
		this.listElement = listEl;

		const footerEl = document.createElement('div');
		footerEl.className = 'agent-manager-footer';
		this.footerElement = footerEl;

		parent.append(header, listEl, footerEl);
		this.updateStyles();

		if (this.pendingSessions.length > 0) {
			this.renderSessions(this.pendingSessions);
		}
		return parent;
	}

	override updateStyles(): void {
		super.updateStyles();
		const container = this.getContainer();
		if (container) {
			container.style.backgroundColor = this.getColor(SIDE_BAR_BACKGROUND) ?? '';
			container.style.borderRightColor = this.getColor(SIDE_BAR_BORDER) ?? '';
		}
	}

	setSessions(sessions: readonly IAgentManagerSessionItem[]): void {
		this.pendingSessions = sessions;
		this.renderSessions(sessions);
	}

	private clearRowListeners(): void {
		for (const dispose of this.rowDisposables) {
			dispose();
		}
		this.rowDisposables = [];
	}

	private formatRelativeAge(dateCreated?: string): string {
		if (!dateCreated) {
			return '';
		}
		const ts = Date.parse(dateCreated);
		if (!Number.isFinite(ts)) {
			return '';
		}
		const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
		if (diffSec < 60) {
			return 'now';
		}
		const diffMin = Math.floor(diffSec / 60);
		if (diffMin < 60) {
			return `${diffMin}m`;
		}
		const diffHr = Math.floor(diffMin / 60);
		if (diffHr < 24) {
			return `${diffHr}h`;
		}
		const diffDay = Math.floor(diffHr / 24);
		return `${diffDay}d`;
	}

	private createStatusIcon(status: AgentManagerSessionStatus | undefined): HTMLElement {
		const icon = document.createElement('span');
		if (status === 'running') {
			icon.className = 'agent-manager-row-status is-running codicon codicon-loading codicon-modifier-spin';
			icon.title = 'Running';
		} else if (status === 'done') {
			icon.className = 'agent-manager-row-status is-done';
			icon.title = 'Completed';
		} else {
			icon.className = 'agent-manager-row-status is-idle';
			icon.title = 'New agent';
		}
		return icon;
	}

	private applyRowState(
		entry: { row: HTMLElement; statusEl: HTMLElement; titleEl: HTMLElement; ageEl: HTMLElement },
		item: IAgentManagerSessionItem,
		isPinnedGroup: boolean
	): void {
		const { row, statusEl, titleEl, ageEl } = entry;
		row.classList.toggle('is-active', item.isActive);
		row.classList.toggle('is-pinned', isPinnedGroup);
		row.title = item.title;
		if (item.status === 'running') {
			statusEl.className = 'agent-manager-row-status is-running codicon codicon-loading codicon-modifier-spin';
			statusEl.title = 'Running';
		} else if (item.status === 'done') {
			statusEl.className = 'agent-manager-row-status is-done';
			statusEl.title = 'Completed';
		} else {
			statusEl.className = 'agent-manager-row-status is-idle';
			statusEl.title = 'New agent';
		}
		if (titleEl.textContent !== item.title) {
			titleEl.textContent = item.title;
		}
		const nextAge = this.formatRelativeAge(item.dateCreated);
		if (ageEl.textContent !== nextAge) {
			ageEl.textContent = nextAge;
		}
	}

	private structureSignature = '';
	private rowById = new Map<string, { row: HTMLElement; statusEl: HTMLElement; titleEl: HTMLElement; ageEl: HTMLElement }>();

	private updateFooter(total: number, filteredCount: number, pinnedCount: number, isFiltered: boolean): void {
		const footer = this.footerElement;
		if (!footer) {
			return;
		}
		if (total === 0) {
			footer.style.display = 'none';
			return;
		}
		footer.style.display = 'flex';
		const label = isFiltered
			? `${filteredCount} of ${total} agents`
			: total === 1
				? '1 agent'
				: `${total} agents`;
		const left = document.createElement('span');
		left.textContent = label;
		if (pinnedCount > 0 && !isFiltered) {
			const right = document.createElement('span');
			right.className = 'agent-manager-footer-pinned';
			right.textContent = `${pinnedCount} pinned`;
			reset(footer, left, right);
		} else {
			reset(footer, left);
		}
	}

	private renderSessions(sessions: readonly IAgentManagerSessionItem[]): void {
		const listEl = this.listElement;
		if (!listEl) {
			return;
		}
		const query = this.searchQuery.trim().toLowerCase();
		const pinnedKey = Array.from(this.pinnedIds).sort().join(',');
		const runningKey = sessions.filter(s => s.status === 'running').map(s => s.id).join(',');
		const signature = `${query}|${pinnedKey}|${runningKey}|${JSON.stringify(sessions)}`;
		if (signature === this.signature && listEl.isConnected) {
			return;
		}
		this.signature = signature;

		const filtered = query
			? sessions.filter(s => s.title.toLowerCase().includes(query))
			: sessions;

		const pinnedCount = sessions.reduce((acc, s) => acc + (this.pinnedIds.has(s.id) ? 1 : 0), 0);
		this.updateFooter(sessions.length, filtered.length, pinnedCount, Boolean(query));

		// Fast in-place update when order/grouping hasn't changed (no DOM churn, no scroll jitter)
		const structureSig = `${query}|${pinnedKey}|${runningKey}|${filtered.map(s => s.id).join(',')}`;
		if (structureSig === this.structureSignature && this.rowById.size === filtered.length && filtered.length > 0 && listEl.isConnected) {
			for (const item of filtered) {
				const existingRow = this.rowById.get(item.id);
				if (existingRow) {
					this.applyRowState(existingRow, item, this.pinnedIds.has(item.id));
				}
			}
			return;
		}

		this.structureSignature = structureSig;
		this.rowById.clear();
		this.clearRowListeners();

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'agent-manager-empty';
			empty.textContent = query ? 'No matching agents' : 'No agents yet';
			reset(listEl, empty);
			return;
		}

		const now = Date.now();
		const oneDayMs = 24 * 60 * 60 * 1000;
		const sevenDaysMs = 7 * oneDayMs;
		const pinned: IAgentManagerSessionItem[] = [];
		const running: IAgentManagerSessionItem[] = [];
		const recent: IAgentManagerSessionItem[] = [];
		const thisWeek: IAgentManagerSessionItem[] = [];
		const older: IAgentManagerSessionItem[] = [];
		for (const s of filtered) {
			if (this.pinnedIds.has(s.id)) {
				pinned.push(s);
				continue;
			}
			if (s.status === 'running') {
				running.push(s);
				continue;
			}
			const ts = s.dateCreated ? Date.parse(s.dateCreated) : NaN;
			if (!Number.isFinite(ts) || now - ts < oneDayMs) {
				recent.push(s);
			} else if (now - ts < sevenDaysMs) {
				thisWeek.push(s);
			} else {
				older.push(s);
			}
		}

		// Avoid a redundant heading when everything sits in a single unpinned group (no pointless "TODAY" label).
		const hasMultipleTimeGroups = [recent, thisWeek, older].filter(g => g.length > 0).length > 1;
		const showRecentHeading = hasMultipleTimeGroups || pinned.length > 0 || running.length > 0;

		const sections: HTMLElement[] = [];
		const appendGroup = (label: string | undefined, items: IAgentManagerSessionItem[], isPinnedGroup: boolean) => {
			if (items.length === 0) {
				return;
			}
			const section = document.createElement('div');
			section.className = label ? 'agent-manager-section' : 'agent-manager-section is-unlabeled';

			if (label) {
				const heading = document.createElement('div');
				heading.className = 'agent-manager-section-label';
				const headingText = document.createElement('span');
				headingText.textContent = label;
				const countEl = document.createElement('span');
				countEl.className = 'agent-manager-section-count';
				countEl.textContent = String(items.length);
				heading.append(headingText, countEl);
				section.append(heading);
			}

			for (const item of items) {
				const row = document.createElement('div');
				const classes = ['agent-manager-row'];
				if (item.isActive) {
					classes.push('is-active');
				}
				if (isPinnedGroup) {
					classes.push('is-pinned');
				}
				row.className = classes.join(' ');
				row.setAttribute('role', 'button');
				row.title = item.title;

				const statusIcon = this.createStatusIcon(item.status);

				const titleEl = document.createElement('span');
				titleEl.className = 'agent-manager-row-title';
				titleEl.textContent = item.title;

				const metaWrap = document.createElement('span');
				metaWrap.className = 'agent-manager-row-meta';

				const ageEl = document.createElement('span');
				ageEl.className = 'agent-manager-row-age';
				ageEl.textContent = this.formatRelativeAge(item.dateCreated);

				const actionsWrap = document.createElement('span');
				actionsWrap.className = 'agent-manager-row-actions';

				const pinEl = document.createElement('span');
				pinEl.className = isPinnedGroup
					? 'agent-manager-row-action agent-manager-row-pin is-pinned codicon codicon-pinned'
					: 'agent-manager-row-action agent-manager-row-pin codicon codicon-pin';
				pinEl.setAttribute('role', 'button');
				pinEl.setAttribute('aria-label', isPinnedGroup ? `Unpin ${item.title}` : `Pin ${item.title}`);
				pinEl.title = isPinnedGroup ? 'Unpin' : 'Pin';

				const delEl = document.createElement('span');
				delEl.className = 'agent-manager-row-action agent-manager-row-delete codicon codicon-close';
				delEl.setAttribute('role', 'button');
				delEl.setAttribute('aria-label', `Delete ${item.title}`);
				delEl.title = 'Delete';

				actionsWrap.append(pinEl, delEl);
				metaWrap.append(ageEl, actionsWrap);
				row.append(statusIcon, titleEl, metaWrap);

				const onRowClick = addDisposableListener(row, EventType.CLICK, () => {
					this._onDidSelectSession.fire(item.id);
				});
				const onPinClick = addDisposableListener(pinEl, EventType.CLICK, (e: MouseEvent) => {
					e.stopPropagation();
					this.togglePin(item.id);
				});
				const onDelClick = addDisposableListener(delEl, EventType.CLICK, (e: MouseEvent) => {
					e.stopPropagation();
					if (this.pinnedIds.delete(item.id)) {
						this.savePinnedIds();
					}
					this._onDidDeleteSession.fire(item.id);
				});
				this.rowDisposables.push(
					() => onRowClick.dispose(),
					() => onPinClick.dispose(),
					() => onDelClick.dispose(),
				);
				this.rowById.set(item.id, { row, statusEl: statusIcon, titleEl, ageEl });
				section.append(row);
			}

			sections.push(section);
		};

		appendGroup('Pinned', pinned, true);
		appendGroup('Running', running, false);
		appendGroup(showRecentHeading ? 'Recent' : undefined, recent, false);
		appendGroup('Last 7 days', thisWeek, false);
		appendGroup('Older', older, false);
		reset(listEl, ...sections);
	}

	toJSON(): object {
		return {
			type: Parts.AGENT_MANAGER_PART
		};
	}

	override dispose(): void {
		if (activeAgentManagerPart === this) {
			activeAgentManagerPart = undefined;
		}
		this.clearRowListeners();
		super.dispose();
	}
}
