import fs from "fs";
import { IDE } from "..";
import { getGlobalAgentIgnorePath } from "../util/paths";
import { gitIgArrayFromFile } from "./ignore";

// Stat-validated memo: this file is read on every shouldIgnore/walk for its
// patterns, but it changes rarely. Signature uses bigint ns timestamps so
// same-size edits are still observed.
let cachedGlobalAgentIg:
  | { signature: string; patterns: string[] }
  | undefined;

export const getGlobalAgentIgArray = () => {
  const filepath = getGlobalAgentIgnorePath();
  try {
    const stat = fs.statSync(filepath, { bigint: true });
    const signature = `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`;
    if (cachedGlobalAgentIg?.signature === signature) {
      return cachedGlobalAgentIg.patterns;
    }
    const patterns = gitIgArrayFromFile(fs.readFileSync(filepath, "utf8"));
    cachedGlobalAgentIg = { signature, patterns };
    return patterns;
  } catch {
    return gitIgArrayFromFile(fs.readFileSync(filepath, "utf8"));
  }
};
