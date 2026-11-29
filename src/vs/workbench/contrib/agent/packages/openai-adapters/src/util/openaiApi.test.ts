import { describe, expect, it } from "vitest";

import { isOfficialOpenAiApi } from "./openaiApi.js";

describe("isOfficialOpenAiApi", () => {
  it("matches the canonical base with and without a trailing slash", () => {
    expect(isOfficialOpenAiApi("https://api.openai.com/v1/")).toBe(true);
    expect(isOfficialOpenAiApi("https://api.openai.com/v1")).toBe(true);
  });

  it("matches regardless of host casing and extra trailing slashes", () => {
    expect(isOfficialOpenAiApi("https://API.OPENAI.COM/v1/")).toBe(true);
    expect(isOfficialOpenAiApi("https://api.openai.com/v1//")).toBe(true);
  });

  it("rejects other hosts and paths", () => {
    expect(isOfficialOpenAiApi("https://api.openai.com/v2/")).toBe(false);
    expect(isOfficialOpenAiApi("https://openrouter.ai/api/v1/")).toBe(false);
    expect(isOfficialOpenAiApi("http://localhost:1234/v1/")).toBe(false);
    expect(isOfficialOpenAiApi("https://api.openai.com.evil.com/v1/")).toBe(
      false,
    );
  });

  it("handles missing and invalid input", () => {
    expect(isOfficialOpenAiApi(undefined)).toBe(false);
    expect(isOfficialOpenAiApi("")).toBe(false);
    expect(isOfficialOpenAiApi("not a url")).toBe(false);
  });
});
