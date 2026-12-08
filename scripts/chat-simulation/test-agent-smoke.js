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
 * Usage: node scripts/chat-simulation/test-agent-smoke.js [--keep-data] [--extensions]
 *
 * --extensions additionally launches with built-in extensions enabled and
 * asserts the renderer/extension-host logs contain no missing-proxy,
 * unknown-service, or failed-contribution errors. This mode exists
 * because the default --disable-extensions launch cannot catch
 * extension-host API-factory breakage (which silently kills all
 * extension activation, e.g. welcome-page Clone/SSH buttons).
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

// The agent view lives in the secondary sidebar. The layout contribution no
// longer forces the auxiliary bar visible at startup, so the smoke opens the
// panel explicitly via the command palette (agent.openPanel) below.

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

/**
 * The Agent GUI webview is an out-of-process iframe target
 * (vscode-webview://...), not a Playwright page, so search frames.
 * @param {import('playwright').Browser} browser
 * @returns {Promise<{ frame: import('playwright').Frame, page: import('playwright').Page }>}
 */
async function findAgentWebviewFrame(browser) {
	const deadline = Date.now() + 30_000;
	while (Date.now() < deadline) {
		const pages = browser.contexts().flatMap(ctx => ctx.pages());
		for (const page of pages) {
			for (const frame of page.frames()) {
				const isAgentGui = await frame.evaluate(() =>
					!!document.querySelector('#root') &&
					!!Array.from(document.querySelectorAll('link, script')).some(el =>
						(el.getAttribute('src') || el.getAttribute('href') || '').includes('assets/index'))
				).catch(() => false);
				if (isAgentGui) {
					return { frame, page };
				}
			}
		}
		await new Promise(r => setTimeout(r, 500));
	}
	throw new Error('Timed out waiting for the Agent webview frame');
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
	const withExtensions = process.argv.includes('--extensions');
	const electronPath = getElectronPath();
	if (!fs.existsSync(electronPath)) {
		fail(`dev build not found at ${electronPath} — run ./scripts/setup.sh first`);
	}

	// Short tmp dir: Electron's main socket path
	// (<user-data-dir>/1.12-main.sock) must fit the 103-char sun_path limit;
	// a long TMPDIR + nested run dirs exceeded it and Electron exited with
	// ENOTSOCK before the workbench finished starting.
	const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'qsmoke-'));
	const userDataDir = path.join(tmpBase, 'user-data');
	const agentGlobalDir = path.join(tmpBase, 'agent-global');
	const logsDir = path.join(tmpBase, 'logs');
	const screenshotDir = path.join(tmpBase, 'screenshots');
	fs.mkdirSync(userDataDir, { recursive: true });
	fs.mkdirSync(logsDir, { recursive: true });
	fs.mkdirSync(screenshotDir, { recursive: true });
	seedAgentConfig(agentGlobalDir);
	console.log(`Agent smoke run: ${tmpBase}`);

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
		...(withExtensions ? [] : ['--disable-extensions']),
		'--enable-smoke-test-driver',
	];

	const { spawn, execSync } = require('child_process');
	const electronLogPath = path.join(logsDir, 'electron.log');
	const child = spawn(electronPath, args, {
		cwd: ROOT,
		env,
		stdio: ['ignore', fs.openSync(electronLogPath, 'w'), fs.openSync(electronLogPath, 'a')],
	});
	let exitedEarly = '';
	child.once('exit', (code, signal) => {
		exitedEarly = `Electron exited before the smoke finished (code=${code} signal=${signal})`;
		console.error(`[smoke] electron exited code=${code} signal=${signal} at ${new Date().toISOString()}; see ${path.join(logsDir, 'electron.log')}`);
	});

	try {
		await waitForCDP(port);
		pass('launched Code OSS with CDP');
		const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

		// -- Locate the Agent panel -------------------------------------------
		const workbench = await findWorkbenchPage(browser);
		pass('found workbench page');

		// Open the Agent panel explicitly; startup visibility is the user's
		// stored layout choice, not forced by the layout contribution.
		await workbench.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
		await workbench.waitForTimeout(800);
		await workbench.keyboard.type('Open Agent Panel');
		await workbench.waitForTimeout(800);
		await workbench.keyboard.press('Enter');
		pass('opened Agent panel (agent.openPanel via palette)');

		const { frame: agentFrame } = await findAgentWebviewFrame(browser);
		pass('found Agent webview frame');

		// A fresh profile shows the Quantum welcome onboarding overlay,
		// which intercepts pointer events over the panel. Walk it to
		// completion (Continue → Get Started) as a user would.
		for (let step = 0; step < 8; step++) {
			const action = await workbench.evaluate(() => {
				const overlay = document.querySelector('.onboarding-overlay');
				if (!overlay) {
					return 'gone';
				}
				const style = getComputedStyle(overlay);
				if (style.display === 'none' || style.visibility === 'hidden') {
					return 'gone';
				}
				const btn = Array.from(overlay.querySelectorAll('button')).find(b =>
					/continue|get started|finish|done/i.test(b.innerText || '') &&
					!b.classList.contains('is-hidden') &&
					b.offsetParent !== null);
				if (!btn) {
					return 'no-button';
				}
				btn.click();
				return `clicked:${btn.innerText.trim()}`;
			}).catch(() => 'gone');
			if (action === 'gone' || action === 'no-button') {
				break;
			}
			await workbench.waitForTimeout(1000);
		}
		pass('dismissed welcome onboarding (if present)');

		// The webview needs a moment to mount; wait for the main input.
		// Prefer the visible TipTap/ProseMirror editor: a generic textarea
		// selector matches ProseMirror's hidden textarea at the frame top,
		// whose click point lands under the host view header.
		const inputSelector = '.ProseMirror[contenteditable="true"]';
		try {
			await agentFrame.waitForSelector(inputSelector, { state: 'visible', timeout: 10_000 });
		} catch {
			await agentFrame.waitForSelector('textarea, [contenteditable="true"], input[type="text"]', { timeout: 30_000 });
		}
		pass('Agent input rendered');
		await workbench.screenshot({ path: path.join(screenshotDir, '01-agent-panel.png') });

		// -- Drive one agent turn ---------------------------------------------

		const input = (await agentFrame.$(inputSelector)) ?? await agentFrame.$('textarea, [contenteditable="true"], input[type="text"]');
		if (!input) {
			fail('Agent input not found');
		}
		await input.click();
		// Palette typing can leak into the freshly focused editor; start clean.
		await workbench.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
		await workbench.keyboard.press('Backspace');
		if (typeof input.pressSequentially === 'function') {
			await input.pressSequentially('Hello from the Agent smoke test', { delay: 15 });
		} else {
			await input.type('Hello from the Agent smoke test', { delay: 15 });
		}
		// Keyboard events go to the focused element (inside the webview
		// frame), dispatched via the owning workbench page.
		await workbench.keyboard.press('Enter');
		pass('sent user message');

		// MockLLM replies with "Test Completion" and the response renders in
		// the transcript area.
		const responseSelector = 'text=Test Completion';
		try {
			await agentFrame.waitForSelector(responseSelector, { timeout: 30_000 });
		} catch {
			const bodyText = await agentFrame.evaluate(() => document.body.innerText.slice(0, 2000));
			fail(`model response did not render. Webview text:\n${bodyText}`);
		}
		pass('model response rendered');
		await workbench.screenshot({ path: path.join(screenshotDir, '02-agent-turn.png') });

		if (withExtensions) {
			// Give built-in extensions a moment to activate, then assert the
			// logs are free of DI/proxy breakage. The extension host only
			// creates its API factory lazily on first activation, so a turn
			// passing with extensions disabled proves nothing here.
			await workbench.waitForTimeout(8000);
			const logFiles = [
				path.join(logsDir, 'window1', 'renderer.log'),
				path.join(logsDir, 'window1', 'exthost', 'exthost.log'),
			];
			const offenders = [];
			for (const logFile of logFiles) {
				if (!fs.existsSync(logFile)) {
					continue;
				}
				for (const line of fs.readFileSync(logFile, 'utf8').split('\n')) {
					if (/Missing proxy instance|UNKNOWN service|Unable to create workbench contribution|depends on UNKNOWN service/.test(line)) {
						offenders.push(`${path.basename(logFile)}: ${line.slice(0, 240)}`);
					}
				}
			}
			if (offenders.length > 0) {
				fail(`extension-enabled launch logged DI/proxy errors:\n${offenders.slice(0, 10).join('\n')}`);
			}
			pass('extension-enabled logs clean (no proxy/DI errors)');
		}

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
			fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
		}
	}
	process.exit(process.exitCode ?? 0);
}

void main();
