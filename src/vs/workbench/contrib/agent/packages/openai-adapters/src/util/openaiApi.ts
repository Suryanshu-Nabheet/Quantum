/**
 * Shared predicates for the official OpenAI API and its reasoning models.
 *
 * Core (BaseLLM subclasses) and the adapter classes in this package both
 * branch on "is this the official api.openai.com endpoint" and "is this an
 * o-series / gpt-5 reasoning model". Keep those decisions in one place so
 * the two layers can never drift apart: a provider configured with
 * https://api.openai.com/v1 must resolve the same way on both sides of the
 * delegation boundary (parallel tool calls, max_completion_tokens, and the
 * Responses API all hinge on these answers).
 */

const OFFICIAL_OPENAI_API_BASE = "https://api.openai.com/v1";

/**
 * Normalizes an API base URL the same way `new URL()` does (lowercase host,
 * collapsed trailing slashes) and reports whether it points at the official
 * OpenAI API. Accepts the base with or without a trailing slash and any
 * host casing, matching what BaseLLM stores after its own normalization.
 */
export function isOfficialOpenAiApi(apiBase: string | undefined): boolean {
  if (!apiBase) {
    return false;
  }
  try {
    const normalized = new URL(apiBase).href.replace(/\/+$/, "");
    return normalized === OFFICIAL_OPENAI_API_BASE;
  } catch {
    return false;
  }
}
