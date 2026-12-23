import { ModelDescription } from "workbench/runtime/core/index.js";
import { getProviderDisplayName } from "../../util/modelDisplay";

/** Deduplicate the same provider model when it appears under multiple roles. */
export function uniqueModelsByProviderAndModel(
  modelsByRole: Record<string, ModelDescription[] | undefined>,
): ModelDescription[] {
  const byIdentity = new Map<string, ModelDescription>();
  for (const models of Object.values(modelsByRole)) {
    for (const model of models ?? []) {
      const provider = (
        model.underlyingProviderName || model.provider || "unknown"
      )
        .trim()
        .toLowerCase();
      const modelId = model.model?.trim() || `title:${model.title}`;
      const identity = JSON.stringify([provider, modelId]);
      if (!byIdentity.has(identity)) {
        byIdentity.set(identity, model);
      }
    }
  }
  return Array.from(byIdentity.values()).sort((a, b) =>
    a.title.localeCompare(b.title),
  );
}

export interface ConfiguredProviderGroup {
  providerId: string;
  displayName: string;
  models: ModelDescription[];
  /** Representative model for configure (prefers one with an API key). */
  credentialModel: ModelDescription;
}

/** Group expanded models into provider cards for the Models page. */
export function groupModelsByProvider(
  models: ModelDescription[],
): ConfiguredProviderGroup[] {
  const byProvider = new Map<string, ModelDescription[]>();
  for (const model of models) {
    const id = (model.underlyingProviderName || model.provider || "unknown")
      .trim()
      .toLowerCase();
    const list = byProvider.get(id) ?? [];
    list.push(model);
    byProvider.set(id, list);
  }

  return Array.from(byProvider.entries())
    .map(([providerId, groupModels]) => {
      const credentialModel =
        groupModels.find((m) => m.hasApiKey || !!m.apiKeyLocation) ??
        groupModels[0];
      return {
        providerId,
        displayName: getProviderDisplayName(
          credentialModel.underlyingProviderName || credentialModel.provider,
        ),
        models: groupModels,
        credentialModel,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Preserve configured provider cards when live discovery returns no models. */
export function includeEmptyConfiguredProviders(
  groups: ConfiguredProviderGroup[],
  configuredModels: ModelDescription[] = [],
): ConfiguredProviderGroup[] {
  const byProvider = new Map(groups.map((group) => [group.providerId, group]));
  for (const model of configuredModels) {
    const id = (model.underlyingProviderName || model.provider || "unknown")
      .trim()
      .toLowerCase();
    const existingGroup = byProvider.get(id);
    if (existingGroup) {
      // Configure the saved provider credentials, not one of its discovered
      // child models. This keeps edits scoped to the provider configuration.
      existingGroup.credentialModel = model;
      continue;
    }
    byProvider.set(id, {
      providerId: id,
      displayName: getProviderDisplayName(
        model.underlyingProviderName || model.provider,
      ),
      models: [],
      credentialModel: model,
    });
  }
  return Array.from(byProvider.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );
}
