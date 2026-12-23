import { ChatCompletionCreateParams } from "openai/resources/index";
import { describe, expect, it } from "vitest";

import { OpenAIApi } from "./OpenAI.js";

const OFFICIAL_BASE = "https://api.openai.com/v1/";

describe("OpenAIApi.modifyChatBody", () => {
  function officialApi(): OpenAIApi {
    return new OpenAIApi({
      provider: "openai",
      apiBase: OFFICIAL_BASE,
      apiKey: "test-key",
    });
  }

  function gatewayApi(): OpenAIApi {
    return new OpenAIApi({
      provider: "openai",
      apiBase: "https://openrouter.ai/api/v1/",
      apiKey: "test-key",
    });
  }

  it("moves max_tokens to max_completion_tokens for o-series models", () => {
    const api = officialApi();
    const body: ChatCompletionCreateParams = {
      model: "o3-mini",
      max_tokens: 1024,
      messages: [{ role: "user", content: "hi" }],
    };

    api.modifyChatBody(body);

    expect(body.max_tokens).toBeUndefined();
    expect(body.max_completion_tokens).toBe(1024);
  });

  it("does not clobber max_completion_tokens when the caller already moved it", () => {
    // BaseLLM providers run their own modifyChatBody before delegating here;
    // the token limit must survive the second pass.
    const api = officialApi();
    const body: ChatCompletionCreateParams = {
      model: "o3-mini",
      max_completion_tokens: 2048,
      messages: [{ role: "user", content: "hi" }],
    };

    api.modifyChatBody(body);

    expect(body.max_completion_tokens).toBe(2048);
    expect(body.max_tokens).toBeUndefined();
  });

  it("keeps parallel_tool_calls false on the official API", () => {
    const api = officialApi();
    const body: ChatCompletionCreateParams = {
      model: "gpt-4o",
      tools: [
        {
          type: "function",
          function: { name: "noop", parameters: { type: "object" } },
        },
      ],
      messages: [{ role: "user", content: "hi" }],
    };

    api.modifyChatBody(body);

    expect(body.parallel_tool_calls).toBe(false);
  });

  it("forces parallel_tool_calls true on gateway APIs", () => {
    const api = gatewayApi();
    const body: ChatCompletionCreateParams = {
      model: "gpt-4o",
      tools: [
        {
          type: "function",
          function: { name: "noop", parameters: { type: "object" } },
        },
      ],
      messages: [{ role: "user", content: "hi" }],
    };

    api.modifyChatBody(body);

    expect(body.parallel_tool_calls).toBe(true);
  });

  it("detects the official API regardless of trailing slashes and casing", () => {
    for (const apiBase of [
      "https://api.openai.com/v1",
      "https://api.openai.com/v1/",
      "https://API.OPENAI.COM/v1/",
    ]) {
      const api = new OpenAIApi({
        provider: "openai",
        apiBase,
        apiKey: "test-key",
      });
      const body: ChatCompletionCreateParams = {
        model: "gpt-4o",
        tools: [
          {
            type: "function",
            function: { name: "noop", parameters: { type: "object" } },
          },
        ],
        messages: [{ role: "user", content: "hi" }],
      };

      api.modifyChatBody(body);

      expect(body.parallel_tool_calls).toBe(false);
    }
  });
});
