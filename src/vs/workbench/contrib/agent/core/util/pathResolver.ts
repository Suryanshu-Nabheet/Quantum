import { fileURLToPath, pathToFileURL } from "node:url";
import * as path from "path";
import * as URI from "uri-js";
import untildify from "untildify";
import { IDE } from "..";
import {
  inferResolvedUriFromRelativePath,
  resolveRelativePathInDir,
} from "./ideUtils";
import { findUriInDirs, joinEncodedUriPathSegmentToUri } from "./uri";
import { throwIfFileIsSecurityConcern } from "../indexing/ignore";

export interface ResolvedPath {
  uri: string;
  displayPath: string;
  isAbsolute: boolean;
  isWithinWorkspace: boolean;
}

async function resolvePath(
  ide: IDE,
  uri: string,
  displayPath: string,
  isAbsolute: boolean,
  allowMissing = false,
): Promise<ResolvedPath> {
  throwIfFileIsSecurityConcern(uri);
  const realUri = await ide.resolveRealPath?.(uri);
  if (realUri) {
    throwIfFileIsSecurityConcern(realUri);
  }

  const workspaceDirs = await ide.getWorkspaceDirs?.() ?? [];
  const workspaceRoots = await Promise.all(
    workspaceDirs.map(async (dir) => (await ide.resolveRealPath?.(dir)) ?? dir),
  );
  const canonicalUri =
    realUri ?? (await resolveThroughExistingParent(ide, uri)) ?? uri;
  if (canonicalUri !== uri) {
    throwIfFileIsSecurityConcern(canonicalUri);
  }
  const hasValidWorkspaceRoots =
    workspaceRoots.length > 0 &&
    workspaceRoots.every((root) => Boolean(URI.parse(root).scheme));
  const withinWorkspace = hasValidWorkspaceRoots
    ? findUriInDirs(canonicalUri, workspaceRoots).foundInDir !== null
    : !isAbsolute && canonicalUri === uri;

  return {
    uri: canonicalUri,
    displayPath: canonicalUri !== uri ? canonicalUri : displayPath,
    isAbsolute,
    isWithinWorkspace:
      withinWorkspace && (allowMissing || !isAbsolute || (await ide.fileExists(uri))),
  };
}

/** Resolve a missing target through its nearest existing parent to account for symlinks. */
async function resolveThroughExistingParent(
  ide: IDE,
  uri: string,
): Promise<string | undefined> {
  let candidate = uri;
  const suffix: string[] = [];
  const visited = new Set<string>();

  while (!visited.has(candidate)) {
    visited.add(candidate);
    const parent = URI.resolve(candidate, ".");
    if (parent === candidate) {
      return undefined;
    }

    const candidatePath = URI.parse(candidate).path ?? "";
    const segment = candidatePath.replace(/\/+$/, "").split("/").at(-1);
    if (segment) {
      suffix.unshift(segment);
    }

    const realParent = await ide.resolveRealPath?.(parent);
    if (realParent) {
      return suffix.length
        ? joinEncodedUriPathSegmentToUri(realParent, suffix.join("/"))
        : realParent;
    }

    candidate = parent;
  }

  return undefined;
}

export async function resolveInputPath(
  ide: IDE,
  inputPath: string,
): Promise<ResolvedPath | null> {
  const trimmedPath = inputPath.trim();

  // Handle file:// URIs
  if (trimmedPath.startsWith("file://")) {
    const displayPath = fileURLToPath(trimmedPath);
    return await resolvePath(ide, trimmedPath, displayPath, true);
  }

  // Expand tilde paths (handles ~/ and ~username/)
  const expandedPath = untildify(trimmedPath);

  // Check if it's an absolute path (including Windows paths)
  const isAbsolute =
    path.isAbsolute(expandedPath) ||
    // Windows network paths
    expandedPath.startsWith("\\\\") ||
    // Windows drive letters
    /^[a-zA-Z]:/.test(expandedPath);

  if (isAbsolute) {
    // Convert to file:// URI format
    const uri = pathToFileURL(expandedPath).href;
    return await resolvePath(ide, uri, expandedPath, true);
  }

  if (URI.parse(expandedPath).scheme) {
    return await resolvePath(ide, expandedPath, expandedPath, true);
  }

  // Handle relative paths...
  const workspaceUri = await resolveRelativePathInDir(expandedPath, ide);
  if (workspaceUri) {
    return await resolvePath(ide, workspaceUri, expandedPath, false);
  }

  return null;
}

/** Resolve a file creation target, including a target that does not exist yet. */
export async function resolveOutputPath(
  ide: IDE,
  inputPath: string,
): Promise<ResolvedPath> {
  const trimmedPath = inputPath.trim();
  if (!trimmedPath) {
    throw new Error("A file path is required.");
  }

  if (trimmedPath.startsWith("file://")) {
    return resolvePath(ide, trimmedPath, fileURLToPath(trimmedPath), true, true);
  }

  const expandedPath = untildify(trimmedPath);
  const isAbsolute =
    path.isAbsolute(expandedPath) ||
    expandedPath.startsWith("\\\\") ||
    /^[a-zA-Z]:/.test(expandedPath);

  if (isAbsolute) {
    return resolvePath(
      ide,
      pathToFileURL(expandedPath).href,
      expandedPath,
      true,
      true,
    );
  }

  if (URI.parse(expandedPath).scheme) {
    return resolvePath(ide, expandedPath, expandedPath, true, true);
  }

  const uri = await inferResolvedUriFromRelativePath(expandedPath, ide);
  return resolvePath(ide, uri, expandedPath, false, true);
}
