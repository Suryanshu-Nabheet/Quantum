/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

const serialTools = new Set([
	'single_find_and_replace',
	'multi_edit',
	'edit_existing_file',
	'create_new_file',
	'run_terminal_command',
]);

let activeBatches = 0;

export function isSerialAgentTool(name: string | undefined): boolean {
	return !!name && serialTools.has(name);
}

/** Whether the turn driver owns continuation while tools are running. */
export function driverOwnsToolBatch(): boolean {
	return activeBatches > 0;
}

/** Run independent calls together, with writes and terminal calls as barriers. */
export async function runAgentToolBatch(
	calls: readonly { toolCallId: string; name?: string }[],
	run: (toolCallId: string) => Promise<void>,
	finish: () => Promise<void>,
): Promise<void> {
	if (!calls.length) {
		return;
	}
	activeBatches++;
	try {
		let index = 0;
		while (index < calls.length) {
			const call = calls[index];
			if (isSerialAgentTool(call.name)) {
				await run(call.toolCallId);
				index++;
				continue;
			}
			const group: Promise<void>[] = [];
			while (index < calls.length && !isSerialAgentTool(calls[index].name)) {
				group.push(run(calls[index++].toolCallId));
			}
			await Promise.all(group);
		}
		await finish();
	} finally {
		activeBatches--;
	}
}
