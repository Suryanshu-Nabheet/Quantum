import {
  AgentSettings,
  ConfigResult,
  ConfigValidationError,
  ModelRole,
  ResolvedAgentSettings,
} from "../../../services/agent-config/index.js";

import {
  AgentConfig,
  IDE,
  IdeInfo,
  IdeSettings,
  ILLMLogger,
  InternalMcpOptions,
} from "../..";
import { MCPManagerSingleton } from "../../context/mcp/MCPManagerSingleton";

import { GlobalContext } from "../../util/GlobalContext";
import { modifyAnyConfigWithSharedConfig } from "../sharedConfig";

import { convertPromptBlockToSlashCommand } from "../../commands/slash/promptBlockSlashCommand";

import { getBaseToolDefinitions } from "../../tools";
import { loadConfigContextProviders } from "../loadContextProviders";
import {
  getGuiRules,
  migrateLegacyGuiConfigIfNeeded,
  quantumSettingsMcpUri,
  quantumSettingsPromptUri,
  quantumSettingsRuleUri,
} from "../util";
import {
  convertBlockRuleToAgentRule,
  convertMcpConfigToInternalMcpOptions,
} from "./convert";
import { llmsFromModelConfig } from "./models";

function loadAgentSettingsFromStorage(
  override?: AgentSettings,
): ConfigResult<AgentSettings> {
  if (override) {
    return {
      config: override,
      errors: [],
      configLoadInterrupted: false,
    };
  }

  const globalContext = new GlobalContext();
  const config: AgentSettings = {
    name: "Settings",
    version: "1.0.0",
    models: globalContext.get("guiModels") ?? [],
    mcpServers: (globalContext.get("guiMcpServers") ?? []).map((server) => ({
      ...server,
      sourceFile: quantumSettingsMcpUri(server.name),
    })),
    rules: getGuiRules().map((rule) => ({
      name: rule.name,
      rule: rule.rule,
      description: rule.description,
      globs: rule.globs,
      regex: rule.regex,
      alwaysApply: rule.alwaysApply,
      invokable: rule.invokable,
      sourceFile: quantumSettingsRuleUri(rule.id),
    })),
    prompts: (globalContext.get("guiPrompts") ?? []).map((prompt) => ({
      name: prompt.name,
      description: prompt.description,
      prompt: prompt.prompt,
      invokable: prompt.invokable ?? true,
      sourceFile: quantumSettingsPromptUri(prompt.id),
    })),
    context: [],
  };

  return {
    config,
    errors: [],
    configLoadInterrupted: false,
  };
}

function sanitizeAgentSettings(
  agentSettings: AgentSettings,
): ResolvedAgentSettings {
  return {
    ...agentSettings,
    data: agentSettings.data?.filter((k) => !!k),
    context: agentSettings.context?.filter((k) => !!k),
    docs: agentSettings.docs?.filter((k) => !!k) as any,
    mcpServers: agentSettings.mcpServers?.filter((k) => !!k),
    models: agentSettings.models?.filter((k) => !!k),
    prompts: agentSettings.prompts?.filter((k) => !!k),
    rules: agentSettings.rules?.filter((k) => !!k).map((k) => k!),
  };
}

export async function buildAgentConfigFromGui(options: {
  agentSettings: AgentSettings;
  ide: IDE;
  ideInfo: IdeInfo;
  uniqueId: string;
  llmLogger: ILLMLogger;
  onProviderModelsChanged?: () => void;
}): Promise<{ config: AgentConfig; errors: ConfigValidationError[] }> {
  const {
    agentSettings,
    ide,
    ideInfo,
    uniqueId,
    llmLogger,
    onProviderModelsChanged,
  } = options;

  const localErrors: ConfigValidationError[] = [];

  const agentConfig: AgentConfig = {
    slashCommands: [],
    tools: getBaseToolDefinitions(),
    mcpServerStatuses: [],
    contextProviders: [],
    modelsByRole: {
      chat: [],
      edit: [],
      apply: [],
      embed: [],
      autocomplete: [],
      rerank: [],
      subagent: [],
    },
    configuredModels: [],
    selectedModelByRole: {
      chat: null,
      edit: null,
      apply: null,
      embed: null,
      autocomplete: null,
      rerank: null,
      subagent: null,
    },
    rules: [],
    requestOptions: { ...agentSettings.requestOptions },
  };

  const config = sanitizeAgentSettings(agentSettings);

  // Keep provider configuration visible even when live model discovery finds
  // nothing. In particular, a stopped local server should show zero available
  // models, not disappear or acquire a bundled placeholder model.
  agentConfig.configuredModels = (config.models ?? []).map((model) => {
    const env = model.env ?? {};
    return {
      title: model.name,
      provider: model.provider,
      underlyingProviderName: model.provider,
      model: model.model,
      apiKey: model.apiKey,
      apiBase: model.apiBase,
      roles: model.roles,
      deployment:
        typeof env.deployment === "string" ? env.deployment : undefined,
      apiVersion:
        typeof env.apiVersion === "string" ? env.apiVersion : undefined,
      apiType:
        env.apiType === "openai" || env.apiType === "azure"
          ? env.apiType
          : undefined,
      deploymentId:
        typeof env.deploymentId === "string" ? env.deploymentId : undefined,
      projectId: typeof env.projectId === "string" ? env.projectId : undefined,
      region: typeof env.region === "string" ? env.region : undefined,
      profile: typeof env.profile === "string" ? env.profile : undefined,
      accountId: typeof env.accountId === "string" ? env.accountId : undefined,
    };
  });

  for (const rule of config.rules ?? []) {
    agentConfig.rules.push(convertBlockRuleToAgentRule(rule));
  }

  config.prompts?.forEach((prompt) => {
    try {
      const slashCommand = convertPromptBlockToSlashCommand(prompt);
      agentConfig.slashCommands?.push(slashCommand);
    } catch (e) {
      localErrors.push({
        message: `Error loading prompt ${prompt.name}: ${e instanceof Error ? e.message : e}`,
        fatal: false,
      });
    }
  });

  const defaultModelRoles: ModelRole[] = [
    "chat",
    "apply",
    "edit",
    "autocomplete",
  ];
  const configuredModels = (config.models ?? []).map((model) => ({
    ...model,
    roles: model.roles ?? defaultModelRoles,
  }));
  const loadedModels: Array<{
    model: (typeof configuredModels)[number];
    llms: Awaited<ReturnType<typeof llmsFromModelConfig>>;
    failed: boolean;
    error?: unknown;
  }> = new Array(configuredModels.length);
  let nextModelIndex = 0;
  const loadModelWorker = async () => {
    while (nextModelIndex < configuredModels.length) {
      const index = nextModelIndex++;
      const model = configuredModels[index];
      try {
        loadedModels[index] = {
          model,
          llms: await llmsFromModelConfig({
            model,
            uniqueId,
            llmLogger,
            config: agentConfig,
            onModelsChanged: onProviderModelsChanged,
          }),
          failed: false,
        };
      } catch (error) {
        loadedModels[index] = { model, llms: [], error, failed: true };
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(4, configuredModels.length) },
      () => loadModelWorker(),
    ),
  );

  for (const { model, llms, error, failed } of loadedModels) {
    if (failed) {
      localErrors.push({
        fatal: false,
        message: `Failed to load model:\nName: ${model.name}\nModel: ${model.model}\nProvider: ${model.provider}\n${error instanceof Error ? error.message : error}`,
      });
    }
    if (model.roles?.includes("chat")) {
      agentConfig.modelsByRole.chat.push(...llms);
    }
    if (model.roles?.includes("apply")) {
      agentConfig.modelsByRole.apply.push(...llms);
    }
    if (model.roles?.includes("edit")) {
      agentConfig.modelsByRole.edit.push(...llms);
    }
    if (model.roles?.includes("autocomplete")) {
      agentConfig.modelsByRole.autocomplete.push(...llms);
    }
    if (model.roles?.includes("embed")) {
      if (model.provider === "transformers.js") {
        // Keep the ONNX/runtime dependency out of normal chat startup. It is
        // only needed when a user explicitly configures local embeddings.
        const { default: TransformersJsEmbeddingsProvider } = await import(
          "../../llm/llms/TransformersJsEmbeddingsProvider"
        );
        agentConfig.modelsByRole.embed.push(
          new TransformersJsEmbeddingsProvider(),
        );
      } else {
        agentConfig.modelsByRole.embed.push(...llms);
      }
    }
    if (model.roles?.includes("rerank")) {
      agentConfig.modelsByRole.rerank.push(...llms);
    }
    if (model.roles?.includes("subagent")) {
      agentConfig.modelsByRole.subagent.push(...llms);
    }
  }

  if (config.models?.some((model) => model.provider === "free-trial")) {
    localErrors.push({
      fatal: false,
      message:
        "Model provider 'free-trial' is no longer supported, will be ignored.",
    });
  }

  const { providers, errors: contextErrors } = loadConfigContextProviders(
    config.context,
    ideInfo.ideType,
  );
  agentConfig.contextProviders = providers;
  localErrors.push(...contextErrors);

  const mcpManager = MCPManagerSingleton.getInstance();
  const mcpOptions: InternalMcpOptions[] = (config.mcpServers ?? []).map(
    (server) =>
      convertMcpConfigToInternalMcpOptions(server, config.requestOptions),
  );
  mcpManager.setConnections(mcpOptions, true, { ide });

  return { config: agentConfig, errors: localErrors };
}

export async function loadAgentConfigFromGui(options: {
  ide: IDE;
  ideSettings: IdeSettings;
  ideInfo: IdeInfo;
  uniqueId: string;
  llmLogger: ILLMLogger;
  overrideAgentSettings?: AgentSettings;
  onProviderModelsChanged?: () => void;
}): Promise<ConfigResult<AgentConfig>> {
  const {
    ide,
    ideInfo,
    uniqueId,
    llmLogger,
    overrideAgentSettings,
    onProviderModelsChanged,
  } = options;

  if (!overrideAgentSettings) {
    await migrateLegacyGuiConfigIfNeeded(ide);
  }

  const settingsResult = loadAgentSettingsFromStorage(overrideAgentSettings);

  if (!settingsResult.config || settingsResult.configLoadInterrupted) {
    return {
      errors: settingsResult.errors,
      config: undefined,
      configLoadInterrupted: true,
    };
  }

  const { config: agentConfig, errors: localErrors } =
    await buildAgentConfigFromGui({
      agentSettings: settingsResult.config,
      ide,
      ideInfo,
      uniqueId,
      llmLogger,
      onProviderModelsChanged,
    });

  const sharedConfig = new GlobalContext().getSharedConfig();
  const withShared = modifyAnyConfigWithSharedConfig(agentConfig, sharedConfig);

  return {
    config: withShared,
    errors: [...(settingsResult.errors ?? []), ...localErrors],
    configLoadInterrupted: false,
  };
}
