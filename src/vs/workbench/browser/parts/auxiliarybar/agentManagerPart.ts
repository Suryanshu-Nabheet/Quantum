/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, EventType, reset } from '../../../../base/browser/dom.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { ISerializableView } from '../../../../base/browser/ui/grid/grid.js';
import { LayoutPriority } from '../../../../base/browser/ui/splitview/splitview.js';
import { IStorageService } from '../../../../platform/storage/common/storage.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { SIDE_BAR_BACKGROUND, SIDE_BAR_BORDER } from '../../../common/theme.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { Part } from '../../part.js';

export interface IAgentManagerSessionItem {
	readonly id: string;
	readonly title: string;
	readonly dateCreated?: string;
	readonly isActive: boolean;
}

let activeAgentManagerPart: AgentManagerPart | undefined;

export function getAgentManagerPart(): AgentManagerPart | undefined {
	return activeAgentManagerPart;
}

export class AgentManagerPart extends Part implements ISerializableView {

	static readonly DEFAULT_WIDTH = 220;

	readonly priority: LayoutPriority = LayoutPriority.Low;
	readonly minimumWidth: number = 180;
	readonly maximumWidth: number = 360;
	readonly minimumHeight: number = 0;
	readonly maximumHeight: number = Number.POSITIVE_INFINITY;

	private readonly _onDidRequestNewAgent = this._register(new Emitter<void>());
	readonly onDidRequestNewAgent: Event<void> = this._onDidRequestNewAgent.event;

	private readonly _onDidSelectSession = this._register(new Emitter<string>());
	readonly onDidSelectSession: Event<string> = this._onDidSelectSession.event;

	private readonly _onDidDeleteSession = this._register(new Emitter<string>());
	readonly onDidDeleteSession: Event<string> = this._onDidDeleteSession.event;

	private listElement: HTMLElement | undefined;
	private signature = '';
	private rowDisposables: (() => void)[] = [];
	private pendingSessions: readonly IAgentManagerSessionItem[] = [];

	constructor(
		@IThemeService themeService: IThemeService,
		@IStorageService storageService: IStorageService,
		@IWorkbenchLayoutService layoutService: IWorkbenchLayoutService,
	) {
		super(Parts.AGENT_MANAGER_PART, { hasTitle: false }, themeService, storageService, layoutService);
		activeAgentManagerPart = this;
	}

	protected override createContentArea(parent: HTMLElement): HTMLElement {
		this.element = parent;
		parent.classList.add('agent-manager-sidebar');
		parent.setAttribute('role', 'complementary');
		parent.setAttribute('aria-label', 'Agent Manager');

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

		const listEl = document.createElement('div');
		listEl.className = 'agent-manager-list';
		this.listElement = listEl;

		parent.append(newBtn, listEl);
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

	private renderSessions(sessions: readonly IAgentManagerSessionItem[]): void {
		const listEl = this.listElement;
		if (!listEl) {
			return;
		}
		const signature = JSON.stringify(sessions);
		if (signature === this.signature && listEl.isConnected) {
			return;
		}
		this.signature = signature;
		this.clearRowListeners();

		if (sessions.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'agent-manager-empty';
			empty.textContent = 'No conversations yet';
			reset(listEl, empty);
			return;
		}

		const startOfToday = new Date();
		startOfToday.setHours(0, 0, 0, 0);
		const todayMs = startOfToday.getTime();
		const today: IAgentManagerSessionItem[] = [];
		const older: IAgentManagerSessionItem[] = [];
		for (const s of sessions) {
			const ts = s.dateCreated ? Date.parse(s.dateCreated) : NaN;
			if (!Number.isFinite(ts) || ts >= todayMs) {
				today.push(s);
			} else {
				older.push(s);
			}
		}

		const nodes: HTMLElement[] = [];
		const appendGroup = (label: string, items: IAgentManagerSessionItem[]) => {
			if (items.length === 0) {
				return;
			}
			const heading = document.createElement('div');
			heading.className = 'agent-manager-section-label';
			heading.textContent = label;
			nodes.push(heading);

			for (const item of items) {
				const row = document.createElement('div');
				row.className = item.isActive ? 'agent-manager-row is-active' : 'agent-manager-row';
				row.setAttribute('role', 'button');
				row.title = item.title;

				const titleEl = document.createElement('span');
				titleEl.className = 'agent-manager-row-title';
				titleEl.textContent = item.title;

				const ageEl = document.createElement('span');
				ageEl.className = 'agent-manager-row-age';
				ageEl.textContent = this.formatRelativeAge(item.dateCreated);

				const delEl = document.createElement('span');
				delEl.className = 'agent-manager-row-delete codicon codicon-close';
				delEl.setAttribute('role', 'button');
				delEl.setAttribute('aria-label', `Delete ${item.title}`);

				row.append(titleEl, ageEl, delEl);

				const onRowClick = addDisposableListener(row, EventType.CLICK, () => {
					this._onDidSelectSession.fire(item.id);
				});
				const onDelClick = addDisposableListener(delEl, EventType.CLICK, (e: MouseEvent) => {
					e.stopPropagation();
					this._onDidDeleteSession.fire(item.id);
				});
				this.rowDisposables.push(() => onRowClick.dispose(), () => onDelClick.dispose());
				nodes.push(row);
			}
		};

		appendGroup('Today', today);
		appendGroup('Older', older);
		reset(listEl, ...nodes);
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
