import { beforeEach, describe, expect, it } from "vitest";

import type { AgentConfig, ILLM } from "..";
import { LLMConfigurationStatuses } from "../llm/constants";
import { GlobalContext } from "../util/GlobalContext";
import { rectifySelectedModelsFromGlobalContext } from "./selectedModels";

function makeModel(title: string, status = LLMConfigurationStatuses.VALID): ILLM {
  return {
    title,
    getConfigurationStatus: () => status,
  } as unknown as ILLM;
}

function makeConfig(modelsByRole: Partial<AgentConfig["modelsByRole"]>): AgentConfig {
  return {
    modelsByRole: {
      autocomplete: [],
      apply: [],
      chat: [],
      edit: [],
      embed: [],
      rerank: [],
      subagent: [],
      ...modelsByRole,
    },
    selectedModelByRole: {},
  } as unknown as AgentConfig;
}

describe("rectifySelectedModelsFromGlobalContext", () => {
  beforeEach(() => {
    const globalContext = new GlobalContext();
    globalContext.update("selectedModelsByProfileId", {});
  });

  it("falls back to the first model per role when nothing is selected", () => {
    const chat = makeModel("Chat A");
    const embed = makeModel("Embed B");
    const config = makeConfig({ chat: [chat], embed: [embed] });

    const result = rectifySelectedModelsFromGlobalContext(config, "local");

    expect(result.selectedModelByRole.chat).toBe(chat);
    expect(result.selectedModelByRole.embed).toBe(embed);
    // Roles with no models resolve to null (assigned during the loop).
    expect(result.selectedModelByRole.autocomplete).toBeNull();

    // The fallback is persisted back to the global context; roles without
    // models persist as null.
    const stored = new GlobalContext().get("selectedModelsByProfileId");
    expect(stored?.local).toMatchObject({
      chat: "Chat A",
      embed: "Embed B",
      autocomplete: null,
    });
  });

  it("keeps an existing selection when the title still exists", () => {
    const first = makeModel("First");
    const preferred = makeModel("Preferred");
    const config = makeConfig({ chat: [first, preferred] });
    new GlobalContext().update("selectedModelsByProfileId", {
      local: { chat: "Preferred" },
    });

    const result = rectifySelectedModelsFromGlobalContext(config, "local");

    expect(result.selectedModelByRole.chat).toBe(preferred);
  });

  it("falls back when the stored selection no longer exists", () => {
    const chat = makeModel("Only Model");
    const config = makeConfig({ chat: [chat] });
    new GlobalContext().update("selectedModelsByProfileId", {
      local: { chat: "Deleted Model" },
    });

    const result = rectifySelectedModelsFromGlobalContext(config, "local");

    expect(result.selectedModelByRole.chat).toBe(chat);
    const stored = new GlobalContext().get("selectedModelsByProfileId");
    expect(stored?.local?.chat).toBe("Only Model");
  });

  it("leaves the apply role unset when the apply model is not configured", () => {
    const broken = makeModel("No Key", LLMConfigurationStatuses.MISSING_API_KEY);
    const config = makeConfig({ apply: [broken] });

    const result = rectifySelectedModelsFromGlobalContext(config, "local");

    expect(result.selectedModelByRole.apply).toBeUndefined();
  });

  it("scopes selections per profile id", () => {
    const chat = makeModel("Chat A");
    const config = makeConfig({ chat: [chat] });
    new GlobalContext().update("selectedModelsByProfileId", {
      otherProfile: { chat: "Something Else" },
    });

    rectifySelectedModelsFromGlobalContext(config, "local");

    const stored = new GlobalContext().get("selectedModelsByProfileId");
    expect(stored?.local?.chat).toBe("Chat A");
    expect(stored?.otherProfile?.chat).toBe("Something Else");
  });

  it("does not mutate the input config", () => {
    const config = makeConfig({ chat: [makeModel("Chat A")] });

    rectifySelectedModelsFromGlobalContext(config, "local");

    expect(config.selectedModelByRole.chat).toBeUndefined();
  });

  it("stores no entry for a role skipped by the apply validity check", () => {
    const broken = makeModel("No Key", LLMConfigurationStatuses.MISSING_API_KEY);
    const config = makeConfig({ apply: [broken] });

    rectifySelectedModelsFromGlobalContext(config, "local");

    const stored = new GlobalContext().get("selectedModelsByProfileId");
    // The skipped role never enters selectedModelByRole, so the persisted
    // selection map has no apply key at all.
    expect(stored?.local).not.toHaveProperty("apply");
  });
});
