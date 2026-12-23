/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as monaco from 'monaco-editor-core';

// Firefox can report a failed dynamic import if the page closes while the
// editor worker is still starting. Track the bootstrap handshake for tests.
const workerStarts = [];
const NativeWorker = self.Worker;
self.Worker = class extends NativeWorker {
	constructor(...args) {
		super(...args);
		const started = new Promise((resolve, reject) => {
			this.addEventListener('message', event => {
				if (event.data?.type === 'vscode-worker-ready') {
					resolve();
				}
			});
			this.addEventListener('error', reject, { once: true });
		});
		// The test awaits this promise during cleanup.
		started.catch(() => {});
		workerStarts.push(started);
	}
};
window.waitForEditorWorkers = () => Promise.all(workerStarts);

self.MonacoEnvironment = {
	getWorkerUrl: function (moduleId, label) {
		return './editorWebWorkerMain.bundle.js';
	}
};

window.instance = monaco.editor.create(document.getElementById('container'), {
	value: [
		'from banana import *',
		'',
		'class Monkey:',
		'	# Bananas the monkey can eat.',
		'	capacity = 10',
		'	def eat(self, N):',
		'		\'\'\'Make the monkey eat N bananas!\'\'\'',
		'		capacity = capacity - N*banana.size',
		'',
		'	def feeding_frenzy(self):',
		'		eat(9.25)',
		'		return "Yum yum"',
	].join('\n'),
	language: 'python'
});
