/**
 * Settings > Models' server-side settings (POST /api/settings/{codemode,titles,favorites}: data/provider.json through
 * src/provider.ts). Moved out of src/server.ts fetch() in Stage 3.0v, unchanged; registered by registerSettingsRoutes
 * with src/server.ts route (global route table, src/features/route.ts). Each is one exact path: another
 * /api/settings/<x> is free for its own feature (anything unregistered stays 404 "not found").
 */
import { maskDeep } from "../mask.ts";
import type { ProviderStore } from "../provider.ts";
import type { CodedError, Json, RouteFn } from "./route.ts";

export type SettingsRouteDeps = { route: RouteFn; json: Json; codedError: CodedError; provider: ProviderStore };

export function registerSettingsRoutes({ route, json, codedError, provider }: SettingsRouteDeps): void {
  // Settings > Models' code mode {mode: off|on|only|auto}: data/provider.json; applies from each session's next message.
  route("/api/settings/codemode", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    try { return json(200, { ok: true, codeMode: provider.setCodeMode(body?.mode) }); } catch (e) { return codedError(e); }
  });
  // Settings > Models' session titles by the model (Stage 2.5r, titles.ts) {on: boolean}: data/provider.json; applies
  // from the next first answer (a session already past its first answer keeps its title).
  route("/api/settings/titles", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    try { return json(200, { ok: true, autoTitles: provider.setAutoTitles(body?.on) }); } catch (e) { return codedError(e); }
  });
  // Every model menu's favorites (Stage 2.5s) {favorites: [...]} or {model: "provider/modelId", on}: data/provider.json.
  route("/api/settings/favorites", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(64 * 1024);
    if (error) return error;
    try { return json(200, maskDeep({ ok: true, favorites: provider.setFavorites(body) })); } catch (e) { return codedError(e); }
  });
}
