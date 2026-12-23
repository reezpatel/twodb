import type { LlmProvider } from "./types.js";
import { openAiCompatibleProvider, anthropicProvider, responsesProvider } from "./wires.js";
import { antigravityProvider } from "./antigravity.js";
import { getProviderSpec } from "./catalog.js";

export * from "./types.js";
export * from "./catalog.js";

/** Catalog-driven: the catalog's `api` field picks the wire adapter. */
export function getProvider(kind: string): LlmProvider {
  const spec = getProviderSpec(kind);
  if (!spec) throw new Error(`unknown LLM provider: ${kind}`);
  switch (spec.api) {
    case "openai":
      return openAiCompatibleProvider;
    case "anthropic":
      return anthropicProvider;
    case "responses":
      return responsesProvider;
    case "gemini-cloudcode":
      return antigravityProvider;
  }
}
