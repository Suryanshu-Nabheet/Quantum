/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		globals: true,
		testTimeout: 10000,
		include: ['workbench/runtime/services/**/*.{test,vitest}.{ts,js}'],
		exclude: ['**/*.live.test.ts', '**/node_modules/**'],
	},
});
