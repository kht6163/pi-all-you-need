// Model access through CLIProxyAPI, configured in $PIAYN_HOME/models.json (Pi's models.json schema; see home.ts).
// The API key is read at request time and never printed, logged, or stored elsewhere.
import { existsSync, readFileSync } from "node:fs";
import { modelsJsonPath } from "./home.ts";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export const PROVIDER_ID = "cliproxyapi";

type RawProvider = { name?: string; baseUrl: string; api: string; apiKey?: string; models: Array<Record<string, any>> };

function readProvider(): RawProvider {
  const file = modelsJsonPath();
  if (!existsSync(file)) throw new Error(`${file} not found: run \`piayn init --import-pi\` (or create it with a "cliproxyapi" provider)`);
  let raw: any;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { throw new Error(`cannot parse ${file}: ${e.message}`); }
  const p = raw?.providers?.[PROVIDER_ID];
  if (!p) throw new Error(`provider "${PROVIDER_ID}" not found in ${file}`);
  return p;
}

// apiKey must be a "$VAR" (or "${VAR}") reference to an environment variable; plaintext keys on disk are refused.
function resolveKey(value: string | undefined): string {
  if (!value) throw new Error(`no apiKey for provider "${PROVIDER_ID}" in models.json`);
  const ref = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(value);
  if (ref) {
    const v = process.env[ref[1]];
    if (!v) throw new Error(`models.json apiKey refers to env var ${ref[1]}, which is not set`);
    return v;
  }
  throw new Error(`models.json apiKey for "${PROVIDER_ID}" must be an env reference like "$CLIPROXYAPI_API_KEY" (plaintext keys are refused)`);
}

/** The resolved CLIProxyAPI key, for server-side masking only. Never log or return it. */
export function resolveProviderKey(): string {
  return resolveKey(readProvider().apiKey);
}

export function createCliproxyModels() {
  const p = readProvider();
  const models = p.models.map((m) => {
    const api = m.api ?? p.api;
    // Claude models: anthropic-messages (/v1/messages, baseUrl without /v1); others: openai-completions (/v1/chat/completions).
    const { apiKey: _drop, ...rest } = m;
    return {
      ...rest,
      api,
      provider: PROVIDER_ID,
      baseUrl: m.baseUrl ?? p.baseUrl,
      reasoning: m.reasoning ?? false,
      input: m.input ?? ["text"],
      cost: m.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: m.contextWindow ?? 128000,
      maxTokens: m.maxTokens ?? 16000,
    } as Model<any>;
  });
  const provider = createProvider({
    id: PROVIDER_ID,
    name: p.name ?? "CLIProxyAPI",
    baseUrl: p.baseUrl,
    auth: {
      apiKey: {
        name: "CLIProxyAPI ($PIAYN_HOME/models.json)",
        // Re-read on every resolve so a rotated key is picked up; never logged.
        resolve: async () => ({ auth: { apiKey: resolveKey(readProvider().apiKey) } }),
      },
    },
    models,
    api: {
      "anthropic-messages": anthropicMessagesApi(),
      "openai-completions": openAICompletionsApi(),
    } as any,
  });
  const registry = createModels();
  registry.setProvider(provider as any);
  return registry;
}
