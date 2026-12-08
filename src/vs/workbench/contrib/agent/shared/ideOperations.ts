/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Single source of truth for IDE operation names crossing the
 * webview/core → workbench-host boundary. The protocol type in
 * `core/protocol/ide.ts` carries the per-op payload shapes; the workbench
 * host derives its native-operation set from this list, and a compile-time
 * assertion there fails the build if the two drift apart.
 */
export const IDE_OPERATIONS = [
	'getIdeInfo',
	'resolveRealPath',
	'getWorkspaceDirs',
	'writeFile',
	'removeFile',
	'showVirtualFile',
	'openAgentPlan',
	'updateAgentPlan',
	'openFile',
	'openUrl',
	'runCommand',
	'getSearchResults',
	'getFileResults',
	'readFileAsDataUrl',
	'saveFile',
	'fileExists',
	'readFile',
	'getProblems',
	'getOpenFiles',
	'getCurrentFile',
	'getCurrentFilePath',
	'getPinnedFiles',
	'showLines',
	'readRangeInFile',
	'getDiff',
	'getClipboardContent',
	'getTerminalContents',
	'getDebugLocals',
	'getTopLevelCallStackSources',
	'getAvailableThreads',
	'isWorkspaceRemote',
	'getUniqueId',
	'readSecrets',
	'writeSecrets',
	'getIdeSettings',
	'getBranch',
	'getRepoName',
	'showToast',
	'getGitRootPath',
	'getGitRefs',
	'getGitHistory',
	'getGitCommitContext',
	'listDir',
	'getFileStats',
	'gotoDefinition',
	'gotoTypeDefinition',
	'getSignatureHelp',
	'getReferences',
	'getDocumentSymbols',
	'getBrowserPages',
	'getBrowserPageContext',
	'ensureBrowserPageShared',
	'invokeBrowserTool',
	'notifyAgentBrowserSubmit',
] as const;

export type IdeOperation = (typeof IDE_OPERATIONS)[number];
