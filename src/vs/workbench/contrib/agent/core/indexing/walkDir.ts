import ignore, { Ignore } from "ignore";

import type { FileType, IDE } from "..";

import { joinPathsToUri } from "../util/uri";
import { getGlobalAgentIgArray } from "./agentignore";
import { defaultIgnoreFileAndDir, gitIgArrayFromFile } from "./ignore";

export interface WalkerOptions {
  include?: "dirs" | "files" | "both";
  returnRelativeUrisPaths?: boolean;
  source?: string;
  overrideDefaultIgnores?: Ignore;
  recursive?: boolean;
  maxFiles?: number;
  maxDirs?: number;
  maxEntries?: number;
  deadlineMs?: number;
  abortSignal?: AbortSignal;
}

type Entry = [string, FileType];

const LIST_DIR_CACHE_TIME = 30_000; // 30 seconds
const IGNORE_FILE_CACHE_TIME = 30_000; // 30 seconds
/**
 * Entry caps for the module-singleton walk caches. They previously grew
 * without bound for the worker's lifetime (one entry per visited directory,
 * evicted only by the 30s access TTL or a full invalidate).
 */
const WALK_DIR_CACHE_MAX_ENTRIES = 500;

function setBoundedCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.set(key, value);
  while (cache.size > WALK_DIR_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    cache.delete(oldest);
  }
}

function touchCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.delete(key);
  cache.set(key, value);
}

// helper struct used for the DFS walk
type WalkableEntry = {
  name: string;
  relativeUriPath: string;
  uri: string;
  type: FileType;
  entry: Entry;
};

// helper struct used for the DFS walk
type WalkContext = {
  walkableEntry: WalkableEntry;
  ignoreContexts: IgnoreContext[];
};

type IgnoreContext = {
  ignore: Ignore;
  dirname: string;
};

class WalkDirCache {
  dirListCache: Map<
    string,
    {
      time: number;
      entries: Promise<[string, FileType][]>;
    }
  > = new Map();
  dirIgnoreCache: Map<
    string,
    {
      time: number;
      ignore: Promise<Ignore>;
    }
  > = new Map();
  // The super safe approach for now
  invalidate() {
    this.dirListCache.clear();
    this.dirIgnoreCache.clear();
  }
}
export const walkDirCache = new WalkDirCache();

class DFSWalker {
  constructor(
    private readonly uri: string,
    private readonly ide: IDE,
    private readonly options: WalkerOptions,
  ) {}

  // walk is a depth-first search implementation
  public async *walk(): AsyncGenerator<string> {
    const start = Date.now();
    let ignoreFileTime = 0;
    let ignoreTime = 0;
    let listDirTime = 0;
    let dirs = 0;
    let yieldedFiles = 0;
    let yieldedDirs = 0;
    let yieldedEntries = 0;
    let listDirCacheHits = 0;
    let ignoreCacheHits = 0;

    let section = Date.now();
    const defaultAndGlobalIgnores = ignore()
      .add(this.options.overrideDefaultIgnores ?? defaultIgnoreFileAndDir)
      .add(getGlobalAgentIgArray());
    ignoreFileTime += Date.now() - section;

    const stack: { walkableEntry: WalkableEntry; ignoreContexts: IgnoreContext[] }[] =
      [
        {
          walkableEntry: {
            name: this.uri,
            relativeUriPath: "",
            uri: this.uri,
            type: 2 as FileType.Directory,
            entry: ["", 2 as FileType.Directory],
          },
          ignoreContexts: [],
        },
      ];

    const visited = new Set<string>();
    const shouldStop = () =>
      this.options.abortSignal?.aborted ||
      (this.options.deadlineMs !== undefined &&
        Date.now() - start >= this.options.deadlineMs) ||
      (this.options.maxEntries !== undefined &&
        yieldedEntries >= this.options.maxEntries);

    while (stack.length > 0) {
      if (shouldStop()) {
        break;
      }
      const cur = stack.pop()!;
      if (visited.has(cur.walkableEntry.uri)) {
        continue;
      }
      visited.add(cur.walkableEntry.uri);

      // Only directories will be added to the stack
      dirs++;
      if (
        this.options.maxDirs !== undefined &&
        dirs > this.options.maxDirs
      ) {
        break;
      }

      section = Date.now();
      let entries: [string, FileType][] = [];
      const cachedListdir = walkDirCache.dirListCache.get(
        cur.walkableEntry.uri,
      );
      if (
        cachedListdir &&
        cachedListdir.time > Date.now() - LIST_DIR_CACHE_TIME
      ) {
        touchCacheEntry(
          walkDirCache.dirListCache,
          cur.walkableEntry.uri,
          cachedListdir,
        );
        entries = await cachedListdir.entries;
        listDirCacheHits++;
      } else {
        const promise = this.ide.listDir(cur.walkableEntry.uri);
        setBoundedCacheEntry(walkDirCache.dirListCache, cur.walkableEntry.uri, {
          time: Date.now(),
          entries: promise,
        });
        entries = await promise;
      }
      listDirTime += Date.now() - section;

      section = Date.now();
      let newIgnore: Ignore;
      const cachedIgnore = walkDirCache.dirIgnoreCache.get(
        cur.walkableEntry.uri,
      );
      if (
        cachedIgnore &&
        cachedIgnore.time > Date.now() - IGNORE_FILE_CACHE_TIME
      ) {
        touchCacheEntry(
          walkDirCache.dirIgnoreCache,
          cur.walkableEntry.uri,
          cachedIgnore,
        );
        newIgnore = await cachedIgnore.ignore;
        ignoreCacheHits++;
      } else {
        const ignorePromise = getIgnoreContext(
          cur.walkableEntry.uri,
          entries,
          this.ide,
          defaultAndGlobalIgnores,
        );
        setBoundedCacheEntry(
          walkDirCache.dirIgnoreCache,
          cur.walkableEntry.uri,
          {
            time: Date.now(),
            ignore: ignorePromise,
          },
        );
        newIgnore = await ignorePromise;
      }

      const ignoreContexts = [
        ...cur.ignoreContexts,
        {
          ignore: newIgnore,
          dirname: cur.walkableEntry.relativeUriPath,
        },
      ];
      ignoreFileTime += Date.now() - section;

      for (const entry of entries) {
        if (shouldStop()) {
          break;
        }
        if (this.entryIsSymlink(entry)) {
          // If called from the root, a symlink either links to a real file in this repository,
          // and therefore will be walked OR it links to something outside of the repository and
          // we do not want to index it
          continue;
        }
        const walkableEntry = {
          name: entry[0],
          relativeUriPath: `${cur.walkableEntry.relativeUriPath}${cur.walkableEntry.relativeUriPath ? "/" : ""}${entry[0]}`,
          uri: joinPathsToUri(cur.walkableEntry.uri, entry[0]),
          type: entry[1],
          entry: entry,
        };

        let relPath = walkableEntry.relativeUriPath;
        if (this.entryIsDirectory(entry)) {
          relPath = `${relPath}/`;
        } else {
          if (this.options.include === "dirs") {
            continue;
          }
        }
        let shouldIgnore = false;
        for (const ig of ignoreContexts) {
          if (shouldIgnore) {
            continue;
          }
          // remove the directory name and path separator from the match path, unless this an ignore file
          // in the root directory
          const prefixLength =
            ig.dirname.length === 0 ? 0 : ig.dirname.length + 1;
          // The ignore library expects a path relative to the ignore file location
          const matchPath = relPath.substring(prefixLength);
          section = Date.now();
          if (ig.ignore.ignores(matchPath)) {
            shouldIgnore = true;
          }
          ignoreTime += Date.now() - section;
        }
        if (shouldIgnore) {
          continue;
        }

        if (this.entryIsDirectory(entry)) {
          if (this.options.recursive) {
            stack.push({
              walkableEntry,
              ignoreContexts,
            });
          }
          if (this.options.include !== "files") {
            if (
              this.options.maxDirs !== undefined &&
              yieldedDirs >= this.options.maxDirs
            ) {
              continue;
            }
            // if yielding dirs or both, walker includes relative paths
            const trailingSlash = this.options.include === "dirs" ? "" : "/";
            yieldedDirs++;
            yieldedEntries++;
            if (this.options.returnRelativeUrisPaths) {
              yield walkableEntry.relativeUriPath + trailingSlash;
            } else {
              yield walkableEntry.uri + trailingSlash;
            }
          }
        } else if (this.options.include !== "dirs") {
          if (
            this.options.maxFiles !== undefined &&
            yieldedFiles >= this.options.maxFiles
          ) {
            continue;
          }
          yieldedFiles++;
          yieldedEntries++;
          if (this.options.returnRelativeUrisPaths) {
            yield walkableEntry.relativeUriPath;
          } else {
            yield walkableEntry.uri;
          }
        }
      }
    }
    // console.log(
    //   `Walk Dir Result:\nSource: ${this.options.source ?? "unknown"}\nDir: ${this.uri}\nDuration: ${Date.now() - start}ms:\n\tList dir: ${listDirTime}ms (${listDirCacheHits}/${dirs} cache hits)\n\tIgnore files: ${ignoreFileTime}ms (${ignoreCacheHits}/${dirs} cache hits)\n\tIgnoring: ${ignoreTime}ms`,
    // );
  }

  private entryIsDirectory(entry: Entry) {
    return (entry[1] & (2 as FileType.Directory)) !== 0;
  }

  private entryIsSymlink(entry: Entry) {
    return (entry[1] & (64 as FileType.SymbolicLink)) !== 0;
  }

  private entryIsFile(entry: Entry) {
    return (entry[1] & (1 as FileType.File)) !== 0;
  }
}

const defaultOptions: WalkerOptions = {
  include: "files",
  returnRelativeUrisPaths: false,
  recursive: true,
};

export async function* walkDirAsync(
  path: string,
  ide: IDE,
  _optionOverrides?: WalkerOptions,
): AsyncGenerator<string> {
  const options = { ...defaultOptions, ..._optionOverrides };
  yield* new DFSWalker(path, ide, options).walk();
}

export async function walkDir(
  uri: string,
  ide: IDE,
  _optionOverrides?: WalkerOptions,
): Promise<string[]> {
  let urisOrRelativePaths: string[] = [];
  for await (const p of walkDirAsync(uri, ide, _optionOverrides)) {
    urisOrRelativePaths.push(p);
  }
  return urisOrRelativePaths;
}

export async function walkDirs(
  ide: IDE,
  _optionOverrides?: WalkerOptions,
  dirs?: string[], // Can pass dirs to prevent duplicate calls
): Promise<string[]> {
  const workspaceDirs = dirs ?? (await ide.getWorkspaceDirs());
  const results: string[] = [];
  for (const dir of workspaceDirs) {
    if (_optionOverrides?.abortSignal?.aborted) {
      break;
    }
    const maxEntries = _optionOverrides?.maxEntries;
    const remaining =
      maxEntries === undefined ? undefined : maxEntries - results.length;
    if (remaining !== undefined && remaining <= 0) {
      break;
    }
    results.push(
      ...(await walkDir(dir, ide, {
        ..._optionOverrides,
        maxEntries: remaining,
      })),
    );
  }
  return results;
}

export async function getIgnoreContext(
  currentDir: string,
  currentDirEntries: Entry[],
  ide: IDE,
  defaultAndGlobalIgnores: Ignore,
) {
  const dirFiles = currentDirEntries
    .filter(([_, entryType]) => (entryType & (1 as FileType.File)) !== 0)
    .map(([name, _]) => name);

  // Find ignore files and get ignore arrays from their contexts
  // These are done separately so that .agentignore can override .gitignore
  const gitIgnoreFile = dirFiles.find((name) => name === ".gitignore");
  const agentIgnoreFile = dirFiles.find(
    (name) => name === ".agentignore",
  );

  const getGitIgnorePatterns = async () => {
    if (gitIgnoreFile) {
      const contents = await ide.readFile(`${currentDir}/.gitignore`);
      return gitIgArrayFromFile(contents);
    }
    return [];
  };
  const getAgentIgnorePatterns = async () => {
    if (agentIgnoreFile) {
      const contents = await ide.readFile(`${currentDir}/.agentignore`);
      return gitIgArrayFromFile(contents);
    }
    return [];
  };

  const ignoreArrays = await Promise.all([
    getGitIgnorePatterns(),
    getAgentIgnorePatterns(),
  ]);

  if (ignoreArrays[0].length === 0 && ignoreArrays[1].length === 0) {
    return defaultAndGlobalIgnores;
  }

  // Note precedence here!
  const ignoreContext = ignore()
    .add(ignoreArrays[0]) // gitignore
    .add(defaultAndGlobalIgnores) // default file/folder ignores followed by global .agentignore - this is combined for speed
    .add(ignoreArrays[1]); // local .agentignore

  return ignoreContext;
}
