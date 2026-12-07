import { randomUUID } from "node:crypto";
import fs from "node:fs";

import { MCPServer, ModelConfig, ModelRole } from "agent-config";

import {
    salvageSharedConfig,
    sharedConfigSchema,
    SharedConfigSchema,
} from "../config/sharedConfig";

import { getGlobalContextFilePath } from "./paths";
import { withAgentStateLock, writeAtomically } from "./stateFile";

export type GlobalContextModelSelections = Partial<
  Record<ModelRole, string | null>
>;

export type GlobalContextType = {
  indexingPaused: boolean;
  lastSelectedProfileForWorkspace: {
    [workspaceIdentifier: string]: string | null;
  };
  selectedModelsByProfileId: {
    [profileId: string]: GlobalContextModelSelections;
  };

  hasShownUnsupportedPlatformWarning: boolean;
  showConfigUpdateToast: boolean;
  sharedConfig: SharedConfigSchema;
  shownDeprecatedProviderWarnings: { [providerTitle: string]: boolean };
  autoUpdateCli: boolean;

  /** Models configured through Settings (GUI). */
  guiModels: ModelConfig[];
  /** MCP servers configured through Settings (GUI). */
  guiMcpServers: MCPServer[];
  /** Rules configured through Settings (GUI). */
  guiRules: StoredGuiRule[];
  /** Slash-command prompts configured through Settings (GUI). */
  guiPrompts: StoredGuiPrompt[];
  hasMigratedLegacyGuiDefinitions: boolean;
};

export interface StoredGuiRule {
  id: string;
  name: string;
  rule: string;
  description?: string;
  globs?: string | string[];
  regex?: string | string[];
  alwaysApply?: boolean;
  invokable?: boolean;
}

export interface StoredGuiPrompt {
  id: string;
  name: string;
  prompt: string;
  description?: string;
  invokable?: boolean;
}

/**
 * Module-level read cache keyed by file path and validated per call by a
 * bigint-stat signature (ino + ns timestamps + size). Config loads call
 * `get` repeatedly across many transient `GlobalContext` instances; this
 * turns repeat reads into a stat + map lookup. Only clean main-file parses
 * are cached — corrupt contents always take the recovery path below, and
 * `update` (lock-held, uncached read) refreshes the entry after writing.
 */
const globalContextCache = new Map<
  string,
  { signature: string; context: Partial<GlobalContextType> }
>();

function statSignature(filepath: string): string | undefined {
  try {
    const stat = fs.statSync(filepath, { bigint: true });
    if (!stat.isFile()) {
      return undefined;
    }
    if (process.platform !== "win32" && (Number(stat.mode) & 0o077)) {
      try {
        fs.chmodSync(filepath, 0o600);
      } catch {
        // Best-effort permission hardening, matching readIfPresent.
      }
    }
    return `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    return undefined;
  }
}

function cloneContextValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  return structuredClone(value);
}

function readIfPresent(filepath: string): string | undefined {
  try {
    const fd = fs.openSync(filepath, "r");
    try {
      const stat = fs.fstatSync(fd);
      if (stat.isFile() && process.platform !== "win32" && (stat.mode & 0o077)) {
        fs.fchmodSync(fd, 0o600);
      }
      return fs.readFileSync(fd, "utf-8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

function parseContext(data: string | undefined): Partial<GlobalContextType> | undefined {
  if (data === undefined) {
    return undefined;
  }
  try {
    const value = JSON.parse(data);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

function salvageContext(data: string): Partial<GlobalContextType> {
  try {
    const match = data.match(/"sharedConfig"\s*:\s*({[^}]*})/);
    if (match) {
      const sharedConfig = salvageSharedConfig(JSON.parse(match[1]));
      if (Object.keys(sharedConfig).length > 0) {
        return { sharedConfig };
      }
    }
  } catch {
    // The original bytes are retained for manual recovery.
  }
  return {};
}

/**
 * Persists global Agent settings and retains the last readable version.
 */
export class GlobalContext {
  update<T extends keyof GlobalContextType>(
    key: T,
    value: GlobalContextType[T],
  ) {
    return withAgentStateLock(() => {
      const filepath = getGlobalContextFilePath();
      const data = readIfPresent(filepath);
      let context: Partial<GlobalContextType> = {};
      if (data !== undefined) {
        const parsed = parseContext(data);
        if (parsed) {
          writeAtomically(`${filepath}.bak`, data);
          context = parsed;
        } else {
          writeAtomically(`${filepath}.corrupt-${randomUUID()}`, data);
          context = parseContext(readIfPresent(`${filepath}.bak`)) ?? salvageContext(data);
          console.warn("Recovered Agent settings after preserving the corrupted file.");
        }
      }
      context[key] = value;
      writeAtomically(filepath, JSON.stringify(context, null, 2));
      const signature = statSignature(filepath);
      if (signature) {
        globalContextCache.set(filepath, {
          signature,
          context: structuredClone(context),
        });
      } else {
        globalContextCache.delete(filepath);
      }
    });
  }

  get<T extends keyof GlobalContextType>(
    key: T,
  ): GlobalContextType[T] | undefined {
    const filepath = getGlobalContextFilePath();
    const signature = statSignature(filepath);
    if (signature) {
      const cached = globalContextCache.get(filepath);
      if (cached && cached.signature === signature) {
        return cloneContextValue(cached.context[key]);
      }
    } else {
      globalContextCache.delete(filepath);
    }
    const data = readIfPresent(filepath);
    if (data !== undefined) {
      const context = parseContext(data);
      if (context) {
        if (signature) {
          globalContextCache.set(filepath, { signature, context });
        }
        return cloneContextValue(context[key]);
      }
      globalContextCache.delete(filepath);
      console.warn("Agent settings are corrupted. Reading from the recovery copy.");
      return (parseContext(readIfPresent(`${filepath}.bak`)) ?? salvageContext(data))[key];
    }
  }

  getSharedConfig(): SharedConfigSchema {
    const sharedConfig = this.get("sharedConfig") ?? {};
    const result = sharedConfigSchema.safeParse(sharedConfig);
    if (result.success) {
      return result.data;
    } else {
      // in case of damaged shared config, repair it
      // Attempt to salvage any values that are security concerns
      console.error("Failed to load shared config, salvaging...", result.error);
      const salvagedConfig = salvageSharedConfig(sharedConfig);
      this.update("sharedConfig", salvagedConfig);
      return salvagedConfig;
    }
  }

  updateSharedConfig(
    newValues: Partial<SharedConfigSchema>,
  ): SharedConfigSchema {
    return withAgentStateLock(() => {
      const currentSharedConfig = this.getSharedConfig();
      const updatedSharedConfig = { ...currentSharedConfig, ...newValues };
      this.update("sharedConfig", updatedSharedConfig);
      return updatedSharedConfig;
    });
  }

  updateSelectedModel(
    profileId: string,
    role: ModelRole,
    title: string | null,
  ): GlobalContextModelSelections {
    return withAgentStateLock(() => {
      const currentSelections = this.get("selectedModelsByProfileId") ?? {};
      const forProfile = currentSelections[profileId] ?? {};
      const newSelections = { ...forProfile, [role]: title };

      this.update("selectedModelsByProfileId", {
        ...currentSelections,
        [profileId]: newSelections,
      });
      return newSelections;
    });
  }
}
