/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See applicable license information.
 *--------------------------------------------------------------------------------------------*/

import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { BrowserViewSharingState, IBrowserViewWorkbenchService } from '../../../browserView/common/browserView.js';
import type { AgentBrowserPageSummary } from '../common/agentBrowserBridge.js';

/** Map the browser view's sharing enum onto the agent-facing summary shape. */
export function toSharingState(state: BrowserViewSharingState): AgentBrowserPageSummary['sharingState'] {
	switch (state) {
		case BrowserViewSharingState.Shared:
			return 'shared';
		case BrowserViewSharingState.NotShared:
			return 'notShared';
		default:
			return 'unavailable';
	}
}

/** Summarize every known browser page for the agent (shared by both browser contributions). */
export function getOpenPageSummaries(editorService: IEditorService, browserViewService: IBrowserViewWorkbenchService): AgentBrowserPageSummary[] {
	const activeEditor = editorService.activeEditor;
	const pages: AgentBrowserPageSummary[] = [];

	for (const editor of browserViewService.getKnownBrowserViews().values()) {
		const model = editor.model;
		pages.push({
			id: editor.id,
			title: editor.getTitle(),
			url: editor.url ?? '',
			resource: editor.resource.toString(),
			sharingState: model ? toSharingState(model.sharingState) : 'unavailable',
			isActive: editor === activeEditor,
		});
	}

	return pages;
}
