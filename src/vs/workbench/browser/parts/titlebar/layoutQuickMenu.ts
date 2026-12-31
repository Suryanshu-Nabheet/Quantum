/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, EventType } from '../../../../base/browser/dom.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { onUnexpectedError } from '../../../../base/common/errors.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { Position, positionToString } from '../../../services/layout/browser/layoutService.js';

export const enum LayoutQuickMenuMode {
	Agent = 'agent',
	Editor = 'editor',
}

interface IModeOptionBinding {
	readonly mode: LayoutQuickMenuMode;
	readonly element: HTMLElement;
}

export class LayoutQuickMenuWidget extends Disposable {

	private readonly _disposables = this._register(new DisposableStore());
	private readonly _modeOptions: IModeOptionBinding[] = [];
	private _onRequestClose: (() => void) | undefined;
	private _modeChangeHandler: ((mode: LayoutQuickMenuMode) => void) | undefined;
	private _menuRoot: HTMLElement | undefined;

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ICommandService private readonly commandService: ICommandService,
		@IKeybindingService private readonly keybindingService: IKeybindingService,
	) {
		super();
	}

	setOnRequestClose(callback: () => void): void {
		this._onRequestClose = callback;
	}

	setModeChangeHandler(handler: (mode: LayoutQuickMenuMode) => void): void {
		this._modeChangeHandler = handler;
	}

	get isDisposed(): boolean {
		return this._store.isDisposed;
	}

	getMenuRoot(): HTMLElement | undefined {
		return this._menuRoot;
	}

	render(parent: HTMLElement): void {
		clearNode(parent);
		this._disposables.clear();
		this._modeOptions.length = 0;
		this._menuRoot = undefined;

		const container = append(parent, $('.layout-quick-menu'));
		this._menuRoot = container;
		this._renderModeGrid(container);
		append(container, $('.layout-quick-menu__divider'));
		this._renderFooter(container);
		this._registerRefreshListeners();
	}

	private _registerRefreshListeners(): void {
		this._disposables.add(this.configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('workbench.sideBar.location')) {
				this.refreshModeSelection();
			}
		}));
	}

	refreshModeSelection(): void {
		if (this._store.isDisposed) {
			return;
		}

		const selectedMode = this._detectActiveMode();
		for (const { mode, element } of this._modeOptions) {
			element.classList.toggle('is-selected', mode === selectedMode);
		}
	}

	private _detectActiveMode(): LayoutQuickMenuMode {
		return this._getSideBarLocation() === Position.RIGHT
			? LayoutQuickMenuMode.Agent
			: LayoutQuickMenuMode.Editor;
	}

	private _renderModeGrid(container: HTMLElement): void {
		const grid = append(container, $('.layout-quick-menu__mode-grid'));
		const selectedMode = this._detectActiveMode();

		const modes: { mode: LayoutQuickMenuMode; label: string; render: (parent: HTMLElement) => void }[] = [
			{ mode: LayoutQuickMenuMode.Agent, label: localize('layoutQuickMenu.agent', "Agent"), render: p => this._renderAgentPreview(p) },
			{ mode: LayoutQuickMenuMode.Editor, label: localize('layoutQuickMenu.editor', "Editor"), render: p => this._renderEditorPreview(p) },
		];

		grid.style.gridTemplateColumns = `repeat(${modes.length}, 1fr)`;

		for (const { mode, label, render } of modes) {
			const option = append(grid, $('.layout-quick-menu__mode-option'));
			this._modeOptions.push({ mode, element: option });
			if (selectedMode === mode) {
				option.classList.add('is-selected');
			}
			render(append(option, $('.layout-quick-menu__mode-icon-container')));
			append(option, $('span.layout-quick-menu__mode-label')).textContent = label;
			this._disposables.add(addDisposableListener(option, EventType.POINTER_DOWN, e => {
				e.stopPropagation();
			}));
			this._disposables.add(addDisposableListener(option, EventType.CLICK, e => {
				e.stopPropagation();
				e.preventDefault();
				for (const { element } of this._modeOptions) {
					element.classList.remove('is-selected');
				}
				option.classList.add('is-selected');
				this._modeChangeHandler?.(mode);
			}));
		}
	}

	private _renderFooter(container: HTMLElement): void {
		const section = append(container, $('.layout-quick-menu__section.layout-quick-menu__footer'));
		this._renderFooterLink(
			section,
			localize('layoutQuickMenu.quantumSettings', "Settings"),
			'agent.openConfigPage',
			Codicon.settingsGear,
		);
		this._renderFooterLink(
			section,
			localize('layoutQuickMenu.editorSettings', "VS Code Settings"),
			'workbench.action.openSettings',
			Codicon.settings,
		);
	}

	private _renderFooterLink(section: HTMLElement, label: string, commandId: string, icon: ThemeIcon): void {
		const link = append(section, $('button.layout-quick-menu__footer-link'));
		const left = append(link, $('.layout-quick-menu__row-left'));
		const iconEl = append(left, $('span.layout-quick-menu__icon'));
		iconEl.classList.add(...ThemeIcon.asClassNameArray(icon));
		append(left, $('span.layout-quick-menu__label')).textContent = label;

		const keybinding = this.keybindingService.lookupKeybinding(commandId);
		if (keybinding?.getLabel()) {
			append(link, $('span.layout-quick-menu__keybinding')).textContent = keybinding.getLabel() ?? '';
		}

		link.title = label;
		this._disposables.add(addDisposableListener(link, EventType.CLICK, e => {
			e.stopPropagation();
			void this.commandService.executeCommand(commandId);
			this._onRequestClose?.();
		}));
	}

	private _getSideBarLocation(): Position {
		const location = this.configurationService.getValue<string>('workbench.sideBar.location') ?? 'left';
		return location === 'right' ? Position.RIGHT : Position.LEFT;
	}

	private async _setSideBarLocation(position: Position): Promise<void> {
		const value = positionToString(position);
		if (this.configurationService.getValue<string>('workbench.sideBar.location') !== value) {
			await this.configurationService.updateValue('workbench.sideBar.location', value);
		}
	}

	async applyLayoutMode(mode: LayoutQuickMenuMode): Promise<void> {
		if (this._store.isDisposed) {
			return;
		}

		try {
			switch (mode) {
				case LayoutQuickMenuMode.Agent:
					await this._setSideBarLocation(Position.RIGHT);
					break;
				case LayoutQuickMenuMode.Editor:
				default:
					await this._setSideBarLocation(Position.LEFT);
					break;
			}
		} catch (error) {
			onUnexpectedError(error);
		}
	}

	private _renderAgentPreview(parent: HTMLElement): void {
		const inner = append(append(append(parent, $('.layout-preview-icon__container')), $('.layout-preview-icon__wrapper')), $('.layout-preview-icon__inner.layout-preview-icon__inner--agent'));
		append(inner, $('.layout-preview-icon__bubble'));
		append(inner, $('.layout-preview-icon__bubble'));
		append(inner, $('.layout-preview-icon__pill'));
	}

	private _renderEditorPreview(parent: HTMLElement): void {
		const inner = append(append(append(parent, $('.layout-preview-icon__container')), $('.layout-preview-icon__wrapper')), $('.layout-preview-icon__inner.layout-preview-icon__inner--editor'));
		const sidebar = append(inner, $('.layout-preview-icon__editor-sidebar'));
		append(sidebar, $('.layout-preview-icon__editor-sidebar-line'));
		append(sidebar, $('.layout-preview-icon__editor-sidebar-line'));
		const content = append(inner, $('.layout-preview-icon__editor-content'));
		this._renderCodeRows(append(content, $('.layout-preview-icon__editor-panel')), 2);
		append(append(append(content, $('.layout-preview-icon__editor-chat')), $('.layout-preview-icon__editor-chat-line')), $('.layout-preview-icon__editor-chat-token.layout-preview-icon__editor-chat-token--wide'));
	}

	private _renderCodeRows(parent: HTMLElement, count = 2): void {
		const rows: { indent?: number; tokens: string[] }[] = [
			{ tokens: ['layout-preview-icon__editor-token--green', 'layout-preview-icon__editor-token--gray', 'layout-preview-icon__editor-token--gold'] },
			{ indent: 1, tokens: ['layout-preview-icon__editor-token--gray-wide'] },
		];

		for (let i = 0; i < Math.min(count, rows.length); i++) {
			const row = rows[i];
			const rowEl = append(parent, $(`.layout-preview-icon__editor-row${row.indent ? `.layout-preview-icon__editor-row--indent-${row.indent}` : ''}`));
			for (const tokenClass of row.tokens) {
				append(rowEl, $(`.layout-preview-icon__editor-token.${tokenClass}`));
			}
		}
	}
}
