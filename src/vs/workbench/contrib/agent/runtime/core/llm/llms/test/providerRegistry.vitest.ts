/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { describe, expect, it } from 'vitest';
import { getLLMClass } from '../index';

describe('provider registry', () => {
	it('ignores unknown and inherited names and reuses loaded providers', async () => {
		const [unknown, inherited, first, second] = await Promise.all([
			getLLMClass('missing-provider'),
			getLLMClass('constructor'),
			getLLMClass('OpenAI'),
			getLLMClass('openai'),
		]);
		expect([unknown, inherited, first?.providerName, first === second]).toEqual([
			undefined, undefined, 'openai', true,
		]);
	});
});
