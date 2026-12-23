/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* eslint-disable local/code-no-unexternalized-strings -- Build script messages are for the terminal. */
/**
 * Remove local Agent dependencies, caches, and generated runtime output.
 */
const fs = require("fs");
const path = require("path");

const { agentDir: root, repoRoot } = require("./paths");

const directories = [
	"node_modules",
	".npm-cache",
	"gui/node_modules",
	// Legacy source-local GUI output. Vite now writes to repo out/agent-gui.
	"gui/dist",
	// Legacy source-local output folders. Runtime output now lives in repo out/agent.
	"bin",
	"out",
	"webview",
	"build",
	"tmp",
	".agent-debug",
].map((d) => path.join(root, d));

directories.push(path.join(repoRoot, "out", "agent"));
directories.push(path.join(repoRoot, "out", "agent-gui"));

for (const dir of directories) {
	if (fs.existsSync(dir)) {
		fs.rmSync(dir, { recursive: true, force: true });
		console.log("Removed", path.relative(root, dir));
	}
}

const generatedFiles = [
	"agent_rc_schema.json",
	"agent-config-schema.json",
	"config_schema.json",
].map((f) => path.join(root, f));

for (const file of generatedFiles) {
	if (fs.existsSync(file)) {
		fs.rmSync(file, { force: true });
		console.log("Removed", path.relative(root, file));
	}
}

console.log("Clean complete.");
