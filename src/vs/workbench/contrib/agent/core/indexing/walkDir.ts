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

let standardIgnoreDefaults: Ignore | undefined;
let standardIgnoreDefaultsBuiltAt = 0;

/**
 * Shared standard defaults (built-in ignores + global .agentignore),
 * rebuilt at most once per IGNORE_FILE_CACHE_TIME. Callers that pass a
 * custom override (e.g. lsTool) must not reuse this instance — their
 * contexts are cached separately keyed by the override object identity.
 */
export function getStandardIgnoreDefaults(): Ignore {
  const now = Date.now();
  if (
    !standardIgnoreDefaults ||
    now - standardIgnoreDefaultsBuiltAt > IGNORE_FILE_CACHE_TIME
  ) {
    standardIgnoreDefaults = ignore()
      .add(defaultIgnoreFileAndDir)
      .add(getGlobalAgentIgArray());
    standardIgnoreDefaultsBuiltAt = now;
  }
  return standardIgnoreDefaults;
}

class WalkDirCache {
  dirListCache: Map<
    string,
    {
      time: number;
      entries: Promise<[string, FileType][]>;
    }
  > = new Map();
  // Keyed by the defaults Ignore instance identity: different walks pass
  // different overrides (lsTool passes an empty Ignore), and sharing one
  // context across them would leak one walk's rules into another.
  dirIgnoreCache: WeakMap<
    Ignore,
    Map<
      string,
      {
        time: number;
        ignore: Promise<Ignore>;
      }
    >
  > = new WeakMap();
  // The super safe approach for now
  invalidate() {
    this.dirListCache.clear();
    this.dirIgnoreCache = new WeakMap();
    standardIgnoreDefaults = undefined;
    standardIgnoreDefaultsBuiltAt = 0;
  }
}

function getIgnoreCacheFor(defaults: Ignore): Map<
  string,
  { time: number; ignore: Promise<Ignore> }
> {
  let cache = walkDirCache.dirIgnoreCache.get(defaults);
  if (!cache) {
    cache = new Map();
    walkDirCache.dirIgnoreCache.set(defaults, cache);
  }
  return cache;
}
export const walkDirCache = new WalkDirCache();

/**
 * Cached directory listing shared by the DFS walker and `shouldIgnore`
 * (which previously did an uncached IPC listDir per ancestor per file).
 * Entries expire after LIST_DIR_CACHE_TIME and are dropped by
 * `walkDirCache.invalidate()` on workspace file events.
 */
export async function getCachedListDir(
  ide: IDE,
  dirUri: string,
): Promise<[string, FileType][]> {
  const cached = walkDirCache.dirListCache.get(dirUri);
  if (cached && cached.time > Date.now() - LIST_DIR_CACHE_TIME) {
    touchCacheEntry(walkDirCache.dirListCache, dirUri, cached);
    return cached.entries;
  }
  const promise = ide.listDir(dirUri);
  setBoundedCacheEntry(walkDirCache.dirListCache, dirUri, {
    time: Date.now(),
    entries: promise,
  });
  return promise;
}

/** Cached ignore context for a directory; see `getCachedListDir`. */
export async function getCachedIgnoreContext(
  ide: IDE,
  dirUri: string,
  entries: [string, FileType][],
  defaultAndGlobalIgnores: Ignore,
): Promise<Ignore> {
  const cache = getIgnoreCacheFor(defaultAndGlobalIgnores);
  const cached = cache.get(dirUri);
  if (cached && cached.time > Date.now() - IGNORE_FILE_CACHE_TIME) {
    touchCacheEntry(cache, dirUri, cached);
    return cached.ignore;
  }
  const promise = getIgnoreContext(dirUri, entries, ide, defaultAndGlobalIgnores);
  setBoundedCacheEntry(cache, dirUri, {
    time: Date.now(),
    ignore: promise,
  });
  return promise;
}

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

    let section = Date.now();
    const defaultAndGlobalIgnores = this.options.overrideDefaultIgnores
      ? ignore()
          .add(this.options.overrideDefaultIgnores)
          .add(getGlobalAgentIgArray())
      : getStandardIgnoreDefaults();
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
      const entries = await getCachedListDir(this.ide, cur.walkableEntry.uri);
      listDirTime += Date.now() - section;

      section = Date.now();
      const newIgnore = await getCachedIgnoreContext(
        this.ide,
        cur.walkableEntry.uri,
        entries,
        defaultAndGlobalIgnores,
      );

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
    //   `Walk Dir Result:\nSource: ${this.options.source ?? "unknown"}\nDir: ${this.uri}\nDuration: ${Date.now() - start}ms:\n\tList dir: ${listDirTime}ms\n\tIgnore files: ${ignoreFileTime}ms\n\tIgnoring: ${ignoreTime}ms`,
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
