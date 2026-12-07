/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../../base/common/event.js';
import { URI } from '../../../../../base/common/uri.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { InstantiationType, registerSingleton } from '../../../../../platform/instantiation/common/extensions.js';
import { IInlineChatSession, IInlineChatSessionService } from '../../../inlineChat/browser/inlineChatSessionService.js';

/**
 * Compatibility registrations for upstream services Quantum depends on
 * transitively but whose contributions are no longer imported. Each stub
 * here is inert by design: every `createSession` caller in the tree belongs
 * to the removed inline-chat surface itself, and remaining subscribers
 * (empty-editor hints, notebook cell view models) only observe events or
 * look up sessions, which correctly report "none".
 */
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

registerSingleton(IInlineChatSessionService, InlineChatSessionServiceStub, InstantiationType.Delayed);
