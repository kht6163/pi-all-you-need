// Model access through the existing CLIProxyAPI setup in ~/.pi/agent/models.json.
// The API key is read at request time and never printed, logged, or stored elsewhere.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export const PROVIDER_ID = "cliproxyapi";
const MODELS_JSON = process.env.PIAYN_MODELS_JSON ?? join(homedir(), ".pi", "agent", "models.json");

type RawProvider = { name?: string; baseUrl: string; api: string; apiKey?: string; models: Array<Record<string, any>> };

function readProvider(): RawProvider {
  const raw = JSON.parse(readFileSync(MODELS_JSON, "utf8"));
  const p = raw?.providers?.[PROVIDER_ID];
  if (!p) throw new Error(`provider "${PROVIDER_ID}" not found in ${MODELS_JSON}`);
  return p;
}

// pi's models.json convention: "$VAR" (or "${VAR}") names an environment variable; anything else is the literal key.
function resolveKey(value: string | undefined): string {
  if (!value) throw new Error(`no apiKey for provider "${PROVIDER_ID}" in models.json`);
  const ref = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(value);
  if (ref) {
    const v = process.env[ref[1]];
    if (!v) throw new Error(`models.json apiKey refers to env var ${ref[1]}, which is not set`);
    return v;
  }
  if (value.startsWith("!")) throw new Error("command-based apiKey (!cmd) is not supported");
  return value;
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
        name: "CLIProxyAPI (~/.pi/agent/models.json)",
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
