/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../base/common/uri.js';
import { extUri, relativePath } from '../../../../../base/common/resources.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { linesDiffComputers } from '../../../../../editor/common/diff/linesDiffComputers.js';
import { ISCMRepository, ISCMResource, ISCMService } from '../../../scm/common/scm.js';

export const MAX_AGENT_DIFF_FILES = 100;
export const MAX_AGENT_DIFF_BYTES = 900 * 1024;
export const MAX_AGENT_DIFF_FILE_BYTES = 1024 * 1024;
const AGENT_DIFF_CONCURRENCY = 8;

/** Resolves the SCM repository owning a path, falling back to repository roots. */
export function getSCMRepository(scmService: ISCMService, uri: URI): ISCMRepository | undefined {
	const repository = scmService.getRepository(uri);
	if (repository) {
		return repository;
	}

	for (const candidate of scmService.repositories) {
		if (candidate.provider.isHidden !== true && extUri.isEqual(candidate.provider.rootUri, uri)) {
			return candidate;
		}
	}

	return undefined;
}

/** Builds unified-diff patches for workspace changes, bounded by count and size. */
export async function getWorkspaceDiff(
	scmService: ISCMService,
	fileService: IFileService,
	includeUnstaged: boolean,
): Promise<string[]> {
	const resources: Array<{ root: URI; resource: ISCMResource; groupId: string }> = [];
	for (const repository of scmService.repositories) {
		const root = repository.provider.rootUri;
		if (!root) {
			continue;
		}
		for (const group of repository.provider.groups) {
			const staged = /staged/i.test(`${group.id} ${group.label}`);
			if (!includeUnstaged && !staged) {
				continue;
			}
			for (const resource of group.resources) {
				resources.push({ root, resource, groupId: group.id });
			}
		}
	}
	const results: string[] = [];
	let size = 0;
	for (let index = 0; index < Math.min(resources.length, MAX_AGENT_DIFF_FILES); index += AGENT_DIFF_CONCURRENCY) {
		const batch = await Promise.all(resources.slice(index, index + AGENT_DIFF_CONCURRENCY).map(item => createResourceDiff(fileService, item.root, item.resource, item.groupId)));
		for (const patch of batch) {
			if (!patch) { continue; }
			const patchSize = new TextEncoder().encode(patch).byteLength;
			if (size + patchSize > MAX_AGENT_DIFF_BYTES) { return results; }
			results.push(patch);
			size += patchSize;
		}
	}
	return results;
}

async function createResourceDiff(
	fileService: IFileService,
	root: URI,
	resource: ISCMResource,
	groupId: string,
): Promise<string | undefined> {
	const modifiedUri = resource.sourceUri;
	const relative = relativePath(root, modifiedUri) ?? modifiedUri.path;
	const deleted = !!resource.decorations.strikeThrough || /delete/i.test(`${resource.contextValue ?? ''} ${groupId}`);
	const added = !resource.multiDiffEditorOriginalUri && !deleted || /untracked|added/i.test(`${resource.contextValue ?? ''} ${groupId}`);
	let original = '';
	let modified = '';
	try {
		if (!added && !deleted) {
			const originalUri = resource.multiDiffEditorOriginalUri ?? await resource.resourceGroup.provider.getOriginalResource(modifiedUri) ?? undefined;
			if (!originalUri) {
				return undefined;
			}
			original = (await fileService.readFile(originalUri, { limits: { size: MAX_AGENT_DIFF_FILE_BYTES } })).value.toString();
		}
		if (!deleted) {
			modified = (await fileService.readFile(modifiedUri, { limits: { size: MAX_AGENT_DIFF_FILE_BYTES } })).value.toString();
		}
	} catch {
		return undefined;
	}

	const originalLines = original.split(/\r?\n/);
	const modifiedLines = modified.split(/\r?\n/);
	if (original.endsWith('\n')) { originalLines.pop(); }
	if (modified.endsWith('\n')) { modifiedLines.pop(); }
	const changes = linesDiffComputers.getDefault().computeDiff(originalLines, modifiedLines, {
		ignoreTrimWhitespace: false,
		maxComputationTimeMs: 1000,
		computeMoves: false,
	}).changes;
	const lines = [`diff --git a/${relative} b/${relative}`, `--- ${added ? '/dev/null' : `a/${relative}`}`, `+++ ${deleted ? '/dev/null' : `b/${relative}`}`];
	if (added && modifiedLines.length) {
		lines.push(`@@ -0,0 +1,${modifiedLines.length} @@`, ...modifiedLines.map(line => `+${line}`));
	} else if (deleted && originalLines.length) {
		lines.push(`@@ -1,${originalLines.length} +0,0 @@`, ...originalLines.map(line => `-${line}`));
	} else {
		let previousOriginalEnd = 0;
		let previousModifiedEnd = 0;
		for (const change of changes) {
			const originalStart = Math.max(previousOriginalEnd, change.original.startLineNumber - 4);
			const modifiedStart = Math.max(previousModifiedEnd, change.modified.startLineNumber - 4);
			const originalEnd = Math.min(originalLines.length, change.original.endLineNumberExclusive + 2);
			const modifiedEnd = Math.min(modifiedLines.length, change.modified.endLineNumberExclusive + 2);
			const hunk: string[] = [];
			for (let index = originalStart; index < change.original.startLineNumber - 1; index++) { hunk.push(` ${originalLines[index]}`); }
			for (let index = change.original.startLineNumber - 1; index < change.original.endLineNumberExclusive - 1; index++) { hunk.push(`-${originalLines[index]}`); }
			for (let index = change.modified.startLineNumber - 1; index < change.modified.endLineNumberExclusive - 1; index++) { hunk.push(`+${modifiedLines[index]}`); }
			for (let index = change.original.endLineNumberExclusive - 1; index < originalEnd; index++) { hunk.push(` ${originalLines[index]}`); }
			const originalCount = originalEnd - originalStart;
			const modifiedCount = modifiedEnd - modifiedStart;
			lines.push(`@@ -${originalStart + 1},${originalCount} +${modifiedStart + 1},${modifiedCount} @@`, ...hunk);
			previousOriginalEnd = originalEnd;
			previousModifiedEnd = modifiedEnd;
		}
	}
	return lines.length > 3 ? lines.join('\n') : undefined;
}
