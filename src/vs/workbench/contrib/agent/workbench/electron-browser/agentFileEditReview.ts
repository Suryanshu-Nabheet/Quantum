/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { VSBuffer } from '../../../../../base/common/buffer.js';
import { URI } from '../../../../../base/common/uri.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { ITextFileService } from '../../../../services/textfile/common/textfiles.js';
import type { ApplyState, ApplyToFilePayload } from '../runtime/core/index.js';

const MAX_AGENT_DIFF_FILE_BYTES = 1024 * 1024;

interface IAgentFileEdit {
	readonly resource: URI;
	readonly original: string;
	readonly modified: string;
	readonly toolCallId?: string;
	written: boolean;
	finishing?: boolean;
}

/**
 * Tracks Agent file edits between prepare (core computes the diff) and
 * accept/reject (workbench writes the final content), guarding against
 * concurrent external file changes. One instance per workbench host.
 */
export class AgentFileEditReview extends Disposable {
	private readonly preparingEdits = new Map<string, string | undefined>();
	private readonly fileEdits = new Map<string, IAgentFileEdit>();

	constructor(
		@IFileService private readonly fileService: IFileService,
		@ITextFileService private readonly textFileService: ITextFileService,
		@INotificationService private readonly notificationService: INotificationService,
	) {
		super();
	}

	isActive(streamId: string): boolean {
		return this.preparingEdits.has(streamId) || this.fileEdits.has(streamId);
	}

	async prepare(
		request: Partial<ApplyToFilePayload>,
		resolveFile: (filepath: string) => Promise<string>,
		prepareFile: (request: Partial<ApplyToFilePayload>) => Promise<{ filepath: string; original: string; modified: string }>,
		sendApplyState: (state: ApplyState) => void,
	): Promise<void> {
		// The caller validates the payload before delegating; assert the
		// invariant here so the destructured fields are guaranteed strings.
		if (!request.streamId || !request.filepath || !request.text) {
			throw new Error('Invalid Agent file edit.');
		}
		const { streamId, toolCallId, filepath } = request as typeof request & {
			streamId: string;
			filepath: string;
			text: string;
		};
		this.preparingEdits.set(streamId, toolCallId);
		sendApplyState({ streamId, toolCallId, filepath, status: 'streaming' });
		try {
			const result = await prepareFile(request);
			if (!this.preparingEdits.has(streamId)) {
				return;
			}
			const resource = URI.parse(result.filepath);
			this.fileEdits.set(streamId, { resource, original: result.original, modified: result.modified, toolCallId, written: false });
			sendApplyState({
				streamId, toolCallId, filepath: resource.toString(), status: 'done',
				originalFileContent: result.original, fileContent: result.modified,
				numDiffs: result.original === result.modified ? 0 : 1,
			});
		} catch (error) {
			if (this.preparingEdits.has(streamId) && !toolCallId) {
				const message = error instanceof Error ? error.message : String(error);
				sendApplyState({ streamId, filepath, status: 'closed', error: message });
				this.notificationService.error(message);
			}
			throw error;
		} finally {
			this.preparingEdits.delete(streamId);
		}
	}

	async finish(
		streamId: unknown,
		accept: boolean,
		resolveFile: (filepath: string) => Promise<string>,
		cancelApply: (streamId: string) => Promise<void>,
		sendApplyState: (state: ApplyState) => void,
	): Promise<void> {
		if (typeof streamId !== 'string') {
			throw new Error('An Agent file edit ID is required.');
		}
		const edit = this.fileEdits.get(streamId);
		if (!edit) {
			if (!accept && this.preparingEdits.has(streamId)) {
				const toolCallId = this.preparingEdits.get(streamId);
				this.preparingEdits.delete(streamId);
				await cancelApply(streamId);
				sendApplyState({ streamId, toolCallId, status: 'closed' });
			}
			return;
		}

		if (edit.finishing) {
			return;
		}
		edit.finishing = true;
		const filepath = edit.resource.toString();
		try {
			if (accept !== edit.written) {
				const resolved = await resolveFile(filepath);
				const current = await this.fileService.readFile(edit.resource, { limits: { size: MAX_AGENT_DIFF_FILE_BYTES } });
				const expected = edit.written ? edit.modified : edit.original;
				if (resolved !== filepath || this.textFileService.isDirty(edit.resource) || current.value.toString() !== expected) {
					throw new Error('The file changed after the edit was prepared. Review it again before applying changes.');
				}
				const contents = accept ? edit.modified : edit.original;
				if (contents !== expected) {
					await this.fileService.writeFile(edit.resource, VSBuffer.fromString(contents), { etag: current.etag, mtime: current.mtime });
				}
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (edit.toolCallId && !edit.written) {
				this.fileEdits.delete(streamId);
				sendApplyState({ streamId, toolCallId: edit.toolCallId, filepath, status: 'closed', error: message });
			} else {
				this.notificationService.error(message);
			}
			throw error;
		} finally {
			edit.finishing = false;
		}

		if (accept && edit.toolCallId && !edit.written) {
			for (const [priorId, prior] of this.fileEdits) {
				if (priorId !== streamId && prior.written && prior.resource.toString() === filepath) {
					this.fileEdits.delete(priorId);
				}
			}
			edit.written = true;
		} else {
			this.fileEdits.delete(streamId);
		}
		sendApplyState({ streamId, toolCallId: edit.toolCallId, filepath, status: 'closed', fileContent: edit.modified });
	}

	async revert(
		data: Record<string, unknown> | undefined,
		resolveFile: (filepath: string) => Promise<string>,
	): Promise<void> {
		if (typeof data?.filepath !== 'string' || typeof data.expectedContent !== 'string' ||
			(data.createdFile !== true && typeof data.originalContent !== 'string')) {
			throw new Error('Invalid Agent edit review.');
		}
		const resource = URI.parse(data.filepath);
		const filepath = resource.toString();
		const resolved = await resolveFile(filepath);
		const current = await this.fileService.readFile(resource, { limits: { size: MAX_AGENT_DIFF_FILE_BYTES } });
		if (resolved !== filepath || this.textFileService.isDirty(resource) || current.value.toString() !== data.expectedContent) {
			throw new Error('This file has changed since the Agent edited it. Review the current file before reverting.');
		}
		if (data.createdFile === true) {
			await this.fileService.del(resource, { useTrash: false });
		} else {
			await this.fileService.writeFile(resource, VSBuffer.fromString(data.originalContent as string), { etag: current.etag, mtime: current.mtime });
		}
		if (typeof data.streamId === 'string') {
			this.fileEdits.delete(data.streamId);
		}
	}
}
