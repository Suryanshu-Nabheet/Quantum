/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// @ts-check

/**
 * Quantum Agent desktop smoke test.
 *
 * Launches the dev build (Code OSS) with an isolated user-data dir and a
 * seeded Agent global dir whose only model is the built-in `mock` provider,
 * opens the Agent panel, drives one full agent turn (user message → model
 * response rendered), and captures screenshots as proof.
 *
 * Prerequisites: a compiled build (`npm run compile` / `./scripts/setup.sh`)
 * and the agent artifacts (`node scripts/build-packages.js`, `npm run
 * build:webview`, `npm run esbuild` in src/vs/workbench/contrib/agent —
 * `./scripts/setup.sh` runs all of these).
 *
 * Usage: node scripts/chat-simulation/test-agent-smoke.js [--keep-data]
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const { getElectronPath } = require('./common/utils');

const ROOT = path.join(__dirname, '..', '..');

/** @returns {Promise<string>} JSON text from a URL. */
function getJson(url) {
	return new Promise((resolve, reject) => {
		const req = http.get(url, res => {
			let body = '';
			res.on('data', chunk => { body += chunk; });
			res.on('end', () => resolve(body));
		});
		req.on('error', reject);
		req.setTimeout(2000, () => { req.destroy(); reject(new Error('timeout')); });
	});
}

/** @param {number} port @param {number} timeoutMs */
async function waitForCDP(port, timeoutMs = 60_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			await getJson(`http://127.0.0.1:${port}/json/version`);
			return;
		} catch {
			await new Promise(r => setTimeout(r, 500));
		}
	}
	throw new Error(`Timed out waiting for CDP on port ${port}`);
}

// The agent view lives in the secondary sidebar; AgentLayoutContribution
// un-hides the auxiliary bar at startup so the panel is visible by default.

/** @returns {never} */
function fail(message) {
	console.error(`\nAGENT SMOKE FAILED: ${message}`);
	process.exitCode = 1;
	throw new Error(message);
}

function pass(message) {
	console.log(`  ok  ${message}`);
}

/**
 * Seed an isolated AGENT_GLOBAL_DIR with a mock-provider model so the
 * Agent is chat-ready without any API keys or network access.
 * @param {string} agentGlobalDir
 */
function seedAgentConfig(agentGlobalDir) {
	fs.mkdirSync(path.join(agentGlobalDir, 'index'), { recursive: true });
	fs.mkdirSync(path.join(agentGlobalDir, 'sessions'), { recursive: true });
	const globalContext = {
		guiModels: [{
			name: 'Mock Chat',
			model: 'mock-model',
			provider: 'mock',
			roles: ['chat', 'edit', 'apply', 'subagent'],
		}],
		selectedModelsByProfileId: {
			local: {
				chat: 'Mock Chat',
				edit: 'Mock Chat',
				apply: 'Mock Chat',
				subagent: 'Mock Chat',
				autocomplete: null,
				embed: null,
				rerank: null,
			},
		},
	};
	fs.writeFileSync(
		path.join(agentGlobalDir, 'index', 'globalContext.json'),
		JSON.stringify(globalContext, null, 2),
	);
}

/** @param {import('playwright').Browser} browser */
async function findAgentWebviewPage(browser) {
	// The Agent GUI is its own webview target with the Vite bundle loaded.
	const deadline = Date.now() + 30_000;
	while (Date.now() < deadline) {
		const pages = browser.contexts().flatMap(ctx => ctx.pages());
		for (const page of pages) {
			const isAgentGui = await page.evaluate(() =>
				!!document.querySelector('#root') &&
				!!Array.from(document.querySelectorAll('link, script')).some(el =>
					(el.getAttribute('src') || el.getAttribute('href') || '').includes('assets/index'))
			).catch(() => false);
			if (isAgentGui) {
				return page;
			}
		}
		await new Promise(r => setTimeout(r, 500));
	}
	throw new Error('Timed out waiting for the Agent webview page');
}

/** @param {import('playwright').Browser} browser */
async function findWorkbenchPage(browser) {
	const deadline = Date.now() + 60_000;
	while (Date.now() < deadline) {
		const pages = browser.contexts().flatMap(ctx => ctx.pages());
		for (const page of pages) {
			const hasWorkbench = await page.evaluate(() =>
				// @ts-ignore
				!!globalThis.driver?.whenWorkbenchRestored || !!document.querySelector('.monaco-workbench')
			).catch(() => false);
			if (hasWorkbench) {
				return page;
			}
		}
		await new Promise(r => setTimeout(r, 500));
	}
	throw new Error('Timed out waiting for the workbench page');
}

async function main() {
	const keepData = process.argv.includes('--keep-data');
	const electronPath = getElectronPath();
	if (!fs.existsSync(electronPath)) {
		fail(`dev build not found at ${electronPath} — run ./scripts/setup.sh first`);
	}

	const runId = `agent-smoke-${Date.now()}`;
	const tmpBase = path.join(os.tmpdir(), 'quantum-agent-smoke');
	const userDataDir = path.join(tmpBase, runId, 'user-data');
	const agentGlobalDir = path.join(tmpBase, runId, 'agent-global');
	const logsDir = path.join(tmpBase, runId, 'logs');
	const screenshotDir = path.join(tmpBase, runId, 'screenshots');
	fs.mkdirSync(userDataDir, { recursive: true });
	fs.mkdirSync(logsDir, { recursive: true });
	fs.mkdirSync(screenshotDir, { recursive: true });
	seedAgentConfig(agentGlobalDir);
	console.log(`Agent smoke run: ${path.join(tmpBase, runId)}`);

	// -- Launch --------------------------------------------------------------

	const { chromium } = require('playwright');
	const port = 19322;
	const env = {
		...process.env,
		NODE_ENV: 'development',
		VSCODE_DEV: '1',
		VSCODE_CLI: '1',
		AGENT_GLOBAL_DIR: agentGlobalDir,
	};
	// Chromium switches must precede the app path argument.
	const args = [
		`--remote-debugging-port=${port}`,
		ROOT,
		'--skip-release-notes',
		'--skip-welcome',
		'--disable-telemetry',
		'--disable-updates',
		'--disable-workspace-trust',
		`--user-data-dir=${userDataDir}`,
		`--logsPath=${logsDir}`,
		'--disable-extensions',
		'--enable-smoke-test-driver',
	];

	const { spawn, execSync } = require('child_process');
	const child = spawn(electronPath, args, {
		cwd: ROOT,
		env,
		stdio: ['ignore', 'ignore', 'ignore'],
	});
	let exitedEarly = '';
	child.once('exit', (code, signal) => { exitedEarly = `Electron exited before the smoke finished (code=${code} signal=${signal})`; });

	try {
		await waitForCDP(port);
		pass('launched Code OSS with CDP');
		const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

		// -- Locate the Agent panel -------------------------------------------
		// AgentLayoutContribution opens the auxiliary bar (Agent's home) at
		// startup, so the panel should already be visible in a fresh profile.

		const workbench = await findWorkbenchPage(browser);
		pass('found workbench page');

		const agentPage = await findAgentWebviewPage(browser);
		pass('found Agent webview page');

		// The webview needs a moment to mount; wait for the main input.
		const inputSelector = 'textarea, [contenteditable="true"], input[type="text"]';
		await agentPage.waitForSelector(inputSelector, { timeout: 30_000 });
		pass('Agent input rendered');
		await agentPage.screenshot({ path: path.join(screenshotDir, '01-agent-panel.png') });

		// -- Drive one agent turn ---------------------------------------------

		const input = await agentPage.$(inputSelector);
		if (!input) {
			fail('Agent input not found');
		}
		await input.click();
		await input.type('Hello from the Agent smoke test', { delay: 15 });
		await agentPage.keyboard.press('Enter');
		pass('sent user message');

		// MockLLM replies with "Test Completion" and the response renders in
		// the transcript area.
		const responseSelector = 'text=Test Completion';
		try {
			await agentPage.waitForSelector(responseSelector, { timeout: 30_000 });
		} catch {
			const bodyText = await agentPage.evaluate(() => document.body.innerText.slice(0, 2000));
			fail(`model response did not render. Webview text:\n${bodyText}`);
		}
		pass('model response rendered');
		await agentPage.screenshot({ path: path.join(screenshotDir, '02-agent-turn.png') });

		await browser.close().catch(() => { });
		console.log(`\nAGENT SMOKE PASSED — screenshots in ${screenshotDir}`);
	} catch (err) {
		/** @type {any} */
		const e = err;
		const reason = exitedEarly || e.message || e;
		console.error(`agent smoke error: ${reason}`);
		process.exitCode = 1;
	} finally {
		// Ensure the Electron instance is gone even on failure.
		try { child.kill('SIGTERM'); } catch { }
		try { execSync(`pkill -9 -P ${child.pid}`, { stdio: 'ignore' }); } catch { }
		try {
			if (child.pid) {
				execSync(`kill -9 ${child.pid} 2>/dev/null`, { stdio: 'ignore' });
			}
		} catch { }
		if (!keepData) {
			// Screenshots are the proof; keep the run dir only when asked.
			fs.rmSync(path.join(tmpBase, runId, 'user-data'), { recursive: true, force: true, maxRetries: 3 });
		}
	}
	process.exit(process.exitCode ?? 0);
}

void main();
