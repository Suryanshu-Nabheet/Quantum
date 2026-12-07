import ignore from "ignore";
import type { FileType, IDE } from "../";
import { findUriInDirs, getUriPathBasename } from "../util/uri";
import { getGlobalAgentIgArray } from "./agentignore";
import { defaultIgnoreFileAndDir } from "./ignore";
import { getCachedIgnoreContext, getCachedListDir } from "./walkDir";

/*
    Process:
    1. Check global/default ignores
    2. Walk UP tree from file, checking ignores at each level

    Symlink handling may be incomplete.
*/
export async function shouldIgnore(
  fileUri: string,
  ide: IDE,
  rootDirCandidates?: string[],
): Promise<boolean> {
  const rootDirUris = rootDirCandidates ?? (await ide.getWorkspaceDirs());
  const { foundInDir: rootDir, uri } = findUriInDirs(fileUri, rootDirUris);

  if (!rootDir) {
    return true;
  }

  const defaultAndGlobalIgnores = ignore()
    .add(defaultIgnoreFileAndDir)
    .add(getGlobalAgentIgArray());

  let currentDir = uri;
  let directParent = true;
  let fileType = 1 as FileType.File as FileType;
  while (currentDir !== rootDir) {
    // Go to parent dir of file
    const splitUri = currentDir.split("/");
    splitUri.pop();
    currentDir = splitUri.join("/");

    // Get all files in the dir (cached; shared with the walker cache)
    const dirEntries = await getCachedListDir(ide, currentDir);

    // Check if the file is a symbolic link, ignore if so
    if (directParent) {
      directParent = false;
      const baseName = getUriPathBasename(fileUri);
      const entry = dirEntries.find(([name, _]) => name === baseName);
      if (entry) {
        fileType = entry[1];
        if (fileType === (64 as FileType.SymbolicLink)) {
          return true;
        }
      }
    }

    const ignoreContext = await getCachedIgnoreContext(
      ide,
      currentDir,
      dirEntries,
      defaultAndGlobalIgnores,
    );

    let relativePath = uri.substring(currentDir.length + 1);
    if (fileType === (2 as FileType.Directory)) {
      relativePath += "/";
    }

    if (ignoreContext.ignores(relativePath)) {
      return true;
    }
  }

  return false;
}
