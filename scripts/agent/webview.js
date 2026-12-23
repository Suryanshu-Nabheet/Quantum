/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* eslint-disable local/code-no-unexternalized-strings -- Build script messages are for the terminal. */
const fs = require("fs");
const path = require("path");
const { repoRoot, agentGuiDistDir, agentDistPath } = require("./paths");

function copyGuiDistToWebview() {
	for (const asset of ["index.js", "index.css"]) {
		if (!fs.existsSync(path.join(agentGuiDistDir, "assets", asset))) {
			throw new Error(`Missing Agent GUI asset: ${asset}`);
		}
	}

	const webviewDir = agentDistPath("webview");
	fs.rmSync(webviewDir, { recursive: true, force: true });
	fs.cpSync(agentGuiDistDir, webviewDir, { recursive: true });
	fs.cpSync(
		path.join(repoRoot, "extensions/quantum-theme/file-icons/icons"),
		path.join(webviewDir, "quantum-file-icons/icons"),
		{ recursive: true },
	);
	console.log("[agent] Copied GUI to out/agent/webview");
}

module.exports = { copyGuiDistToWebview };
