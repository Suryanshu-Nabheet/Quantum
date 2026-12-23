/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* eslint-disable local/code-no-unexternalized-strings -- Build script messages are for the terminal. */
const path = require("path");
const fs = require("fs");

const {
	agentDistPath,
	agentDir: agentRoot,
	repoRoot: ideRoot,
} = require("./paths");
const esbuild = require(require.resolve("esbuild", { paths: [agentRoot] }));

const flags = process.argv.slice(2);

const baseConfig = {
	bundle: true,
	absWorkingDir: agentRoot,
	external: ["esbuild", "./xhr-sync-worker.js"],
	format: "cjs",
	platform: "node",
	alias: {
		zod: path.join(agentRoot, "node_modules/zod"),
		"web-streams-polyfill": path.join(
			agentRoot,
			"node_modules/web-streams-polyfill",
		),
		"bignumber.js": path.join(agentRoot, "node_modules/bignumber.js"),
	},
	nodePaths: [path.join(agentRoot, "node_modules")],
	minify: flags.includes("--minify"),
	sourcemap: flags.includes("--sourcemap"),
	// Dev/watch builds emit the bundle graph for `esbuild:visualize`. The
	// packaged (minified) runtime stays map-free per the runtime constraints.
	metafile: !flags.includes("--minify"),
	loader: {
		".node": "file",
	},

	// To allow import.meta.path for transformers.js
	// https://github.com/evanw/esbuild/issues/1492#issuecomment-893144483
	inject: [path.join(__dirname, "importMetaUrl.js")],
	define: { "import.meta.url": "importMetaUrl" },
	supported: { "dynamic-import": false },
	plugins: [],
};

const nativeRuntimeConfig = {
	...baseConfig,
	entryPoints: ["workbench/runtime/AgentRuntime.ts"],
	outfile: agentDistPath("runtime", "AgentRuntime.js"),
};

const nativeRuntimeWorkerConfig = {
	...baseConfig,
	entryPoints: ["workbench/runtime/agentRuntimeWorker.ts"],
	outfile: agentDistPath("runtime", "agentRuntimeWorker.js"),
	external: [...baseConfig.external, "./AgentRuntime"],
	plugins: [],
};

// The IDE package is ESM, while esbuild emits this native Node worker as CJS.
// Give the bundled runtime its own explicit package boundary so Node does not
// reinterpret the worker and its shared runtime as ESM at startup.
const runtimePackagePath = agentDistPath("runtime", "package.json");
fs.mkdirSync(path.dirname(runtimePackagePath), { recursive: true });
fs.writeFileSync(
	runtimePackagePath,
	JSON.stringify({ type: "commonjs" }, null, 2) + "\n",
);

void (async () => {
	// Build the native workbench runtime only. Agent is not an extension host
	// entry point and must never emit an extension.js or extension manifest.
	const writeMetafiles = (results) => {
		if (!baseConfig.metafile) {
			return;
		}
		const metaPath = agentDistPath("meta");
		fs.mkdirSync(metaPath, { recursive: true });
		const merged = {
			inputs: {},
			outputs: {},
		};
		for (const result of results) {
			Object.assign(merged.inputs, result.metafile.inputs);
			Object.assign(merged.outputs, result.metafile.outputs);
		}
		fs.writeFileSync(
			path.join(metaPath, "esbuild.json"),
			JSON.stringify(merged, null, 2) + "\n",
		);
	};

	if (flags.includes("--watch")) {
		const contexts = await Promise.all([
			esbuild.context(nativeRuntimeConfig),
			esbuild.context(nativeRuntimeWorkerConfig),
		]);
		await Promise.all(contexts.map((context) => context.watch()));
	} else {
		const results = await Promise.all([
			esbuild.build(nativeRuntimeConfig),
			esbuild.build(nativeRuntimeWorkerConfig),
		]);
		writeMetafiles(results);
	}
})();
