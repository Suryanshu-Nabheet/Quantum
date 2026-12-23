import { ConfigResult, ConfigValidationError } from "../../services/agent-config/index.js";

import {
    AgentConfig,
    BrowserSerializedAgentConfig,
    IContextProvider,
    IDE,
    IdeSettings,
    ILLMLogger,
} from "../index.js";
import { GlobalContext } from "../util/GlobalContext.js";

import EventEmitter from "node:events";

import { Logger } from "../util/Logger.js";
import { LoadAssistantFilesOptions } from "./loadLocalAssistants.js";
import LocalProfileLoader from "./profile/LocalProfileLoader.js";

import {
    ProfileDescription,
    ProfileLifecycleManager,
} from "./ProfileLifecycleManager.js";

export type { ProfileDescription };


type ConfigUpdateFunction = (payload: ConfigResult<AgentConfig>) => void;

export class ConfigHandler {
  private readonly globalContext = new GlobalContext();
  private isDisposed = false;
  private providerModelsReloadTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly onProviderModelsChanged = () => {
    if (this.isDisposed || this.providerModelsReloadTimer) {
      return;
    }
    this.providerModelsReloadTimer = setTimeout(() => {
      this.providerModelsReloadTimer = undefined;
      void this.reloadConfig("Provider model discovery updated").catch(
        (error) => {
          Logger.error("Failed to reload config after model discovery:", error);
        },
      );
    }, 50);
  };
  private globalLocalProfileManager: ProfileLifecycleManager;

  public profiles: ProfileLifecycleManager[] = [];
  currentProfile: ProfileLifecycleManager | null;
  totalConfigReloads: number = 0;

  public isInitialized: Promise<void>;
  private initter: EventEmitter;
  private initializationPromise: Promise<void> | undefined;
  private reloadInFlight:
    | Promise<ConfigResult<AgentConfig>>
    | undefined;
  private pendingReload:
    | { reason: string; injectErrors?: ConfigValidationError[] }
    | undefined;

  cascadeAbortController: AbortController;
  private abortCascade() {
    this.cascadeAbortController.abort();
    this.cascadeAbortController = new AbortController();
  }

  constructor(
    private readonly ide: IDE,
    private llmLogger: ILLMLogger,
  ) {

    // This profile manager will always be available
    this.globalLocalProfileManager = this.createGlobalLocalProfileManager();

    this.currentProfile = null;
    this.profiles = [];

    this.initter = new EventEmitter();
    this.isInitialized = new Promise((resolve) => {
      this.initter.on("init", resolve);
    });

    this.cascadeAbortController = new AbortController();
  }

  private workspaceDirs: string[] | null = null;

  private createGlobalLocalProfileManager(): ProfileLifecycleManager {
    return new ProfileLifecycleManager(
      new LocalProfileLoader(
        this.ide,
        this.llmLogger,
        undefined,
        this.onProviderModelsChanged,
      ),
      this.ide,
    );
  }

  async getWorkspaceId() {
    if (!this.workspaceDirs) {
      this.workspaceDirs = await this.ide.getWorkspaceDirs();
    }
    return this.workspaceDirs.join("&");
  }


  private ensureInitialized(reason: string = "Config handler initialization"): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = this.cascadeInit(reason).catch((error) => {
        // Initialization must be retryable after a transient filesystem, workspace,
        // or provider failure. A rejected promise cached here permanently bricks
        // the agent for the lifetime of the extension host.
        this.initializationPromise = undefined;
        throw error;
      });
    }
    return this.initializationPromise;
  }

  private async cascadeInit(reason: string) {
    const signal = this.cascadeAbortController.signal;
    this.workspaceDirs = null; 

    this.globalLocalProfileManager = this.createGlobalLocalProfileManager();

    try {
      const localProfiles = await this.getLocalProfiles({
        includeGlobal: true,
        includeWorkspace: true,
      });
      
      this.profiles = localProfiles;
      
      const workspaceId = await this.getWorkspaceId();
      const selectedProfiles = this.globalContext.get("lastSelectedProfileForWorkspace") ?? {};
      const currentSelection = selectedProfiles[workspaceId];
      
      const fallback = localProfiles.length > 0 ? localProfiles[0] : null;
      
      if (currentSelection) {
        const match = localProfiles.find(p => p.profileDescription.id === currentSelection);
        this.currentProfile = match || fallback;
      } else {
        this.currentProfile = fallback;
      }

      if (this.currentProfile) {
        this.globalContext.update("lastSelectedProfileForWorkspace", {
          ...selectedProfiles,
          [workspaceId]: this.currentProfile.profileDescription.id,
        });
      }

      if (signal.aborted) {
        return;
      }

      await this.reloadConfig(reason);
    } catch (e) {
      if (!signal.aborted) {
        this.initter.emit("init");
        throw e;
      }
    }
  }

  getSerializedProfiles(): ProfileDescription[] {
    return this.profiles.map((p) => p.profileDescription);
  }

  async getLocalProfiles(options: LoadAssistantFilesOptions) {
    /** Single local profile backed by Settings (globalContext.json). */
    const localProfiles: ProfileLifecycleManager[] = [];

    if (options.includeGlobal) {
      localProfiles.push(this.globalLocalProfileManager);
    }

    return localProfiles;
  }

  //////////////////
  // External actions that can cause a cascading config refresh
  // Should not be used internally
  //////////////////
  async refreshAll(reason?: string) {
    this.abortCascade();
    this.initializationPromise = undefined;
    await this.ensureInitialized(reason ?? "External refresh all");
  }

  // Ide settings change: refresh session and cascade refresh from the top
  async updateIdeSettings(ideSettings: IdeSettings) {
    this.abortCascade();
    this.initializationPromise = undefined;
    await this.ensureInitialized("IDE settings update");
  }

  async setSelectedProfileId(profileId: string) {
    if (this.currentProfile && profileId === this.currentProfile.profileDescription.id) {
      return;
    }
    const profile = this.profiles.find(p => p.profileDescription.id === profileId);
    if (!profile) {
      throw new Error(`Profile ${profileId} not found`);
    }

    const workspaceId = await this.getWorkspaceId();
    const selectedProfiles = this.globalContext.get("lastSelectedProfileForWorkspace") ?? {};
    this.globalContext.update("lastSelectedProfileForWorkspace", {
      ...selectedProfiles,
      [workspaceId]: profileId,
    });

    this.currentProfile = profile;
    await this.reloadConfig("Selected profile changed");
  }

  // Bottom level of cascade: refresh the current profile
  // IMPORTANT - must always refresh when switching profiles
  // Because of e.g. MCP singleton and docs service using things from config
  // Could improve this
  async reloadConfig(reason: string, injectErrors?: ConfigValidationError[]) {
    if (!this.currentProfile) {
      await this.ensureInitialized(reason);
    }

    // Configuration can be triggered by file watchers, MCP refreshes, settings
    // changes, and authentication events at the same time. Keep only the latest
    // request while one load is active so bursts do not create a reload backlog.
    this.pendingReload = { reason, injectErrors };
    if (!this.reloadInFlight) {
      this.reloadInFlight = this.drainReloads();
    }
    return this.reloadInFlight;
  }

  private async drainReloads(): Promise<ConfigResult<AgentConfig>> {
    let result: ConfigResult<AgentConfig> = {
      config: undefined,
      errors: undefined,
      configLoadInterrupted: true,
    };

    try {
      while (this.pendingReload) {
        const request = this.pendingReload;
        this.pendingReload = undefined;
        result = await this.reloadConfigNow(request.reason, request.injectErrors);
      }
      return result;
    } finally {
      this.reloadInFlight = undefined;
      // A request can arrive between the final loop check and cleanup. Start a
      // new drain without allowing that request to get stranded.
      if (this.pendingReload) {
        this.reloadInFlight = this.drainReloads();
      }
    }
  }

  private async reloadConfigNow(reason: string, injectErrors?: ConfigValidationError[]) {
    this.totalConfigReloads += 1;
    if (!this.currentProfile) {
      const out = {
        config: undefined,
        errors: injectErrors,
        configLoadInterrupted: true,
      };
      this.notifyConfigListeners(out);
      return out;
    }

    for (const profile of this.profiles) {
      if (profile.profileDescription.id !== this.currentProfile.profileDescription.id) {
        profile.clearConfig();
      }
    }

    const {
      config,
      errors = [],
      configLoadInterrupted,
    } = await this.currentProfile.reloadConfig(this.additionalContextProviders);

    if (injectErrors) {
      errors.unshift(...injectErrors);
    }

    this.notifyConfigListeners({ config, errors, configLoadInterrupted });
    this.initter.emit("init");

    if (errors.length) {
      Logger.error("Errors loading config: ", errors);
    }

    return {
      config,
      errors: errors.length ? errors : undefined,
      configLoadInterrupted,
    };
  }

  // Listeners setup - can listen to current profile updates
  private notifyConfigListeners(result: ConfigResult<AgentConfig>) {
    for (const listener of this.updateListeners) {
      listener(result);
    }
  }

  private updateListeners: ConfigUpdateFunction[] = [];

  onConfigUpdate(listener: ConfigUpdateFunction) {
    this.updateListeners.push(listener);
  }

  dispose(): void {
    this.isDisposed = true;
    if (this.providerModelsReloadTimer) {
      clearTimeout(this.providerModelsReloadTimer);
      this.providerModelsReloadTimer = undefined;
    }
    this.abortCascade();
    this.initializationPromise = undefined;
    this.pendingReload = undefined;
    this.updateListeners = [];
  }

  // Methods for loading (without reloading) config
  // Serialized for passing to GUI
  // Load for just awaiting current config load promise for the profile
  async getSerializedConfig(): Promise<
    ConfigResult<BrowserSerializedAgentConfig>
  > {
    await this.ensureInitialized();
    if (!this.currentProfile) {
      return {
        config: undefined,
        errors: undefined,
        configLoadInterrupted: true,
      };
    }
    return await this.currentProfile.getSerializedConfig(
      this.additionalContextProviders,
    );
  }

  async loadConfig(): Promise<ConfigResult<AgentConfig>> {
    await this.ensureInitialized();
    if (!this.currentProfile) {
      return {
        config: undefined,
        errors: undefined,
        configLoadInterrupted: true,
      };
    }
    const config = await this.currentProfile.loadConfig(
      this.additionalContextProviders,
    );
    return config;
  }

  async openConfigProfile(
    _profileId?: string,
    _element?: { sourceFile?: string },
  ) {
    // Models and settings are managed in Settings (GUI).
  }

  // Ancient method of adding custom providers through vs code
  private additionalContextProviders: IContextProvider[] = [];
  registerCustomContextProvider(contextProvider: IContextProvider) {
    this.additionalContextProviders.push(contextProvider);
    void this.reloadConfig("Custom context provider registered");
  }
  /**
   * Retrieves the titles of additional context providers that are of type "submenu".
   *
   * @returns {string[]} An array of titles of the additional context providers that have a description type of "submenu".
   */
  getAdditionalSubmenuContextProviders(): string[] {
    return this.additionalContextProviders
      .filter((provider) => provider.description.type === "submenu")
      .map((provider) => provider.description.title);
  }
}
