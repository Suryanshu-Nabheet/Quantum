/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* eslint-disable local/code-no-unexternalized-strings -- Build script messages are for the terminal. */
const fs = require("fs");
const path = require("path");
const { agentDir, repoRoot, agentDistPath } = require("./paths");

function findModulePath(name) {
	return [
		path.join(agentDir, "core/node_modules", name),
		path.join(agentDir, "node_modules", name),
		path.join(repoRoot, "node_modules", name),
	].find((candidate) => fs.existsSync(candidate));
}

function copyNativeRuntime() {
	const source = findModulePath("onnxruntime-node/bin");
	if (!source) {
		console.warn("[agent] onnxruntime-node binaries not installed");
		return;
	}

	const target =
		process.env.AGENT_BUILD_TARGET ||
		process.env.AGENT_VSCODE_TARGET ||
		process.env.VSCODE_TARGET ||
		`${process.platform}-${process.arch}`;
	const [platform, arch] = target.split("-");
	const sourceDir = path.join(source, "napi-v3", platform, arch);
	if (!fs.existsSync(sourceDir)) {
		console.warn(`[agent] onnxruntime-node binaries unavailable for ${target}`);
		return;
	}

	const destination = agentDistPath("bin", "napi-v3", platform, arch);
	fs.rmSync(destination, { recursive: true, force: true });
	fs.cpSync(sourceDir, destination, { recursive: true, dereference: true });
	if (platform === "linux") {
		for (const file of [
			"libonnxruntime_providers_cuda.so",
			"libonnxruntime_providers_shared.so",
			"libonnxruntime_providers_tensorrt.so",
		]) {
			fs.rmSync(path.join(destination, file), { force: true });
		}
	}
}

function copyRuntimeFiles() {
	fs.mkdirSync(agentDistPath("out"), { recursive: true });
	for (const file of [
		"llamaTokenizerWorkerPool.mjs",
		"llamaTokenizer.mjs",
		"tiktokenWorkerPool.mjs",
	]) {
		fs.copyFileSync(
			path.join(agentDir, "core/llm", file),
			agentDistPath("out", file),
		);
	}
	fs.copyFileSync(
		path.join(agentDir, "core/util/start_ollama.sh"),
		agentDistPath("out/start_ollama.sh"),
	);

	const workerpool = findModulePath("workerpool");
	if (!workerpool) {
		throw new Error("Agent workerpool dependency is missing");
	}
	const destination = agentDistPath("out/node_modules/workerpool");
	fs.rmSync(destination, { recursive: true, force: true });
	fs.mkdirSync(destination, { recursive: true });
	fs.copyFileSync(
		path.join(workerpool, "package.json"),
		path.join(destination, "package.json"),
	);
	fs.cpSync(path.join(workerpool, "src"), path.join(destination, "src"), {
		recursive: true,
	});

	const jsdom = findModulePath("jsdom/lib/jsdom/living/xhr/xhr-sync-worker.js");
	if (jsdom) {
		fs.copyFileSync(jsdom, agentDistPath("out/xhr-sync-worker.js"));
	}
}

copyNativeRuntime();
copyRuntimeFiles();
console.log("[agent] Runtime assets copied");
