/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* eslint-disable local/code-no-unexternalized-strings -- Build script messages are for the terminal. */
const path = require("path");

const repoRoot = path.resolve(__dirname, "../..");
const agentDir = path.join(repoRoot, "src/vs/workbench/contrib/agent");
const agentDistDir = path.join(repoRoot, "out/agent");
const agentGuiDistDir = path.join(repoRoot, "out/agent-gui");

function agentDistPath(...parts) {
	return path.join(agentDistDir, ...parts);
}

module.exports = {
	repoRoot,
	agentDir,
	agentDistDir,
	agentGuiDistDir,
	agentDistPath,
};
