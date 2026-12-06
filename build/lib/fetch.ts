/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import es from 'event-stream';
import VinylFile from 'vinyl';
import log from 'fancy-log';
import ansiColors from 'ansi-colors';
import crypto from 'crypto';
import { Stream } from 'stream';

export interface IFetchOptions {
	base?: string;
	nodeFetchOptions?: RequestInit;
	verbose?: boolean;
	checksumSha256?: string;
}

export function fetchUrls(urls: string[] | string, options: IFetchOptions): es.ThroughStream {
	if (options === undefined) {
		options = {};
	}

	if (typeof options.base !== 'string' && options.base !== null) {
		options.base = '/';
	}

	if (!Array.isArray(urls)) {
		urls = [urls];
	}

	return es.readArray(urls).pipe(es.map<string, VinylFile | void>((data: string, cb) => {
		const url = [options.base, data].join('');
		fetchUrl(url, options).then(file => {
			cb(undefined, file);
		}, error => {
			cb(error);
		});
	}));
}

export async function fetchUrl(url: string, options: IFetchOptions, retries = 10, retryDelay = 1000): Promise<VinylFile> {
	const verbose = !!options.verbose || !!process.env['CI'] || !!process.env['BUILD_ARTIFACTSTAGINGDIRECTORY'] || !!process.env['GITHUB_WORKSPACE'];
	try {
		let startTime = 0;
		if (verbose) {
			log(`Start fetching ${ansiColors.magenta(url)}${retries !== 10 ? ` (${10 - retries} retry)` : ''}`);
			startTime = new Date().getTime();
		}
		const controller = new AbortController();
		let timeout = setTimeout(() => controller.abort(), 30 * 1000);
		try {
			const response = await fetch(url, {
				...options.nodeFetchOptions,
				signal: controller.signal
			});
			if (verbose) {
				log(`Fetch completed: Status ${response.status}. Took ${ansiColors.magenta(`${new Date().getTime() - startTime} ms`)}`);
			}
			if (response.ok && (response.status >= 200 && response.status < 300)) {
				// Reset timeout for body download - large files need more time
				clearTimeout(timeout);
				timeout = setTimeout(() => controller.abort(), 5 * 60 * 1000);
				const contents = Buffer.from(await response.arrayBuffer());
				if (options.checksumSha256) {
					const actualSHA256Checksum = crypto.createHash('sha256').update(contents).digest('hex');
					if (actualSHA256Checksum !== options.checksumSha256) {
						throw new Error(`Checksum mismatch for ${ansiColors.cyan(url)} (expected ${options.checksumSha256}, actual ${actualSHA256Checksum}))`);
					} else if (verbose) {
						log(`Verified SHA256 checksums match for ${ansiColors.cyan(url)}`);
					}
				} else if (verbose) {
					log(`Skipping checksum verification for ${ansiColors.cyan(url)} because no expected checksum was provided`);
				}
				if (verbose) {
					log(`Fetched response body buffer: ${ansiColors.magenta(`${(contents as Buffer).byteLength} bytes`)}`);
				}
				return new VinylFile({
					cwd: '/',
					base: options.base,
					path: url,
					contents
				});
			}
			let err = `Request ${ansiColors.magenta(url)} failed with status code: ${response.status}`;
			if (response.status === 403) {
				err += ' (you may be rate limited)';
			}
			throw new Error(err);
		} finally {
			clearTimeout(timeout);
		}
	} catch (e) {
		if (verbose) {
			log(`Fetching ${ansiColors.cyan(url)} failed: ${e}`);
		}
		if (retries > 0 && !(e instanceof Error && e.message.includes('failed with status code: 403'))) {
			await new Promise(resolve => setTimeout(resolve, retryDelay));
			return fetchUrl(url, options, retries - 1, retryDelay);
		}
		throw e;
	}
}

const ghApiHeaders: Record<string, string> = {
	Accept: 'application/vnd.github.v3+json',
	'User-Agent': 'VSCode Build',
};
const githubToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (githubToken) {
	ghApiHeaders.Authorization = `Bearer ${githubToken}`;
}
const ghDownloadHeaders = {
	...ghApiHeaders,
	Accept: 'application/octet-stream',
};

export interface IGitHubAssetOptions {
	version: string;
	name: string | ((name: string) => boolean);
	checksumSha256?: string;
	verbose?: boolean;
}

/**
 * @param repo for example `Microsoft/vscode`
 * @param version for example `16.17.1` - must be a valid releases tag
 * @param assetName for example (name) => name === `win-x64-node.exe` - must be an asset that exists
 * @returns a stream with the asset as file
 */
export function fetchGithub(repo: string, options: IGitHubAssetOptions): Stream {
	const repository = repo.replace(/^\/|\/$/g, '');
	const tag = `v${options.version}`;
	const assetFilter = typeof options.name === 'string' ? (name: string) => name === options.name : options.name;
	const output = es.through();

	void (async () => {
		let assetUrl: string;
		try {
			const release = await fetchUrl(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`, {
				verbose: options.verbose,
				nodeFetchOptions: { headers: ghApiHeaders }
			});
			const asset = JSON.parse(release.contents!.toString()).assets.find((asset: { name: string }) => assetFilter(asset.name));
			if (!asset) {
				throw new Error(`Could not find asset in release of ${repo} @ ${options.version}`);
			}
			assetUrl = asset.url;
		} catch (error) {
			if (!(error instanceof Error && error.message.includes('failed with status code: 403'))) {
				throw error;
			}

			log(`GitHub API returned 403 for ${repo} @ ${options.version}; looking up release assets on github.com`);
			const releasePage = await fetchUrl(`https://github.com/${repository}/releases/expanded_assets/${encodeURIComponent(tag)}`, {
				verbose: options.verbose,
				nodeFetchOptions: { headers: { 'User-Agent': 'VSCode Build' } }
			});
			const links = [...releasePage.contents!.toString().matchAll(/href=["']([^"']+)["']/g)];
			const asset = links
				.map(([, href]) => new URL(href, 'https://github.com'))
				.find(url => {
					const assetName = decodeURIComponent(url.pathname.split('/').pop() || '');
					return url.origin === 'https://github.com'
						&& url.pathname.startsWith(`/${repository}/releases/download/${tag}/`)
						&& assetFilter(assetName);
				});
			if (!asset) {
				throw new Error(`Could not find matching asset in GitHub release page for ${repo} @ ${options.version}`);
			}
			assetUrl = asset.toString();
		}

		const file = await fetchUrl(assetUrl, {
			nodeFetchOptions: {
				headers: assetUrl.startsWith('https://api.github.com/') ? ghDownloadHeaders : { 'User-Agent': 'VSCode Build' }
			},
			verbose: options.verbose,
			checksumSha256: options.checksumSha256
		});
		output.write(file);
		output.end();
	})().catch(error => output.emit('error', error));

	return output;
}
