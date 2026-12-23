import { describe, expect, it } from "vitest";

import type { AgentConfig } from "..";
import {
  modifyAnyConfigWithSharedConfig,
  salvageSharedConfig,
  sharedConfigSchema,
  type SharedConfigSchema,
} from "./sharedConfig";

describe("sharedConfigSchema", () => {
  it("accepts a partial set of known keys", () => {
    const parsed = sharedConfigSchema.safeParse({
      fontSize: 14,
      maxAgentSteps: 100,
      queueMessages: "queue",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects out-of-range values", () => {
    expect(sharedConfigSchema.safeParse({ maxAgentSteps: 0 }).success).toBe(false);
    expect(sharedConfigSchema.safeParse({ maxAgentSteps: 5000 }).success).toBe(false);
    expect(sharedConfigSchema.safeParse({ queueMessages: "sometimes" }).success).toBe(false);
    expect(sharedConfigSchema.safeParse({ fontSize: "big" }).success).toBe(false);
  });
});

describe("salvageSharedConfig", () => {
  it("keeps only security-relevant keys from a damaged config", () => {
    const salvaged = salvageSharedConfig({
      disableSessionTitles: true,
      disableAutocompleteInFiles: ["/tmp/**"],
      fontSize: 900, // valid field, but not salvaged
      maxAgentSteps: 5,
    });

    expect(salvaged).toEqual({
      disableSessionTitles: true,
      disableAutocompleteInFiles: ["/tmp/**"],
    });
  });

  it("drops salvage keys whose values are invalid", () => {
    const salvaged = salvageSharedConfig({
      disableSessionTitles: "yes",
      disableAutocompleteInFiles: "not-a-list",
    });
    expect(salvaged).toEqual({});
  });
});

describe("modifyAnyConfigWithSharedConfig", () => {
  function makeConfig(): Pick<
    AgentConfig,
    "ui" | "experimental" | "tabAutocompleteOptions" | "disableSessionTitles"
  > {
    return {
      ui: {},
      experimental: {},
      tabAutocompleteOptions: {},
      disableSessionTitles: false,
    };
  }

  it("applies every shared preference to the matching config sections", () => {
    const shared: SharedConfigSchema = {
      useAutocompleteCache: true,
      useAutocompleteMultilineCompletions: "auto",
      disableAutocompleteInFiles: ["**/*.md"],
      modelTimeout: 5000,
      debounceDelay: 150,
      autocompleteFirstTokenMs: 700,
      codeBlockToolbarPosition: "bottom",
      fontSize: 15,
      codeWrap: true,
      displayRawMarkdown: true,
      showChatScrollbar: false,
      disableSessionTitles: true,
      showSessionTabs: true,
      resumeAfterToolRejection: false,
      queueMessages: "stop",
      readResponseTTS: true,
      onlyUseSystemMessageTools: true,
      maxAgentSteps: 42,
    };

    const result = modifyAnyConfigWithSharedConfig(makeConfig() as AgentConfig, shared);

    expect(result.tabAutocompleteOptions).toEqual({
      useCache: true,
      multilineCompletions: "auto",
      disableInFiles: ["**/*.md"],
      modelTimeout: 5000,
      debounceDelay: 150,
      showWhateverWeHaveAtXMs: 700,
    });
    expect(result.ui).toMatchObject({
      codeBlockToolbarPosition: "bottom",
      fontSize: 15,
      codeWrap: true,
      displayRawMarkdown: true,
      showChatScrollbar: false,
      showSessionTabs: true,
      resumeAfterToolRejection: false,
      queueMessages: "stop",
      readResponseTTS: true,
      maxAgentSteps: 42,
    });
    expect(result.experimental).toEqual({ onlyUseSystemMessageTools: true });
    expect(result.disableSessionTitles).toBe(true);
  });

  it("leaves config untouched for empty shared values", () => {
    const config = makeConfig();
    const result = modifyAnyConfigWithSharedConfig(config as AgentConfig, {});
    expect(result.ui).toEqual({});
    expect(result.tabAutocompleteOptions).toEqual({});
    expect(result.disableSessionTitles).toBe(false);
  });

  it("does not mutate the input config object", () => {
    const config = makeConfig();
    modifyAnyConfigWithSharedConfig(config as AgentConfig, { fontSize: 20 });
    expect(config.ui?.fontSize).toBeUndefined();
  });
});
