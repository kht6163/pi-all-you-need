/**
 * The app's boot info and Settings > General > About / Server restart: GET /api/version, GET /api/me, POST /api/restart.
 * Moved out of src/server.ts fetch() in Stage 3.4d, unchanged (same answers, also for a wrong method: /api/me's non-GET
 * stays 404 "not found", as when the inline block let it fall through); registered by registerAboutRoutes with
 * src/server.ts route (global route table, src/features/route.ts). The deps are only read inside the handlers.
 */
import type { Agent } from "../agent.ts";
import type { PrepareResult } from "../deps.ts";
import type { DeviceCacheInfo } from "../device-cache.ts";
import { type Drain, drainTotal } from "../drain.ts";
import { maskDeep } from "../mask.ts";
import type { ProviderStore } from "../provider.ts";
import type { ProviderDirectory } from "../registry.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import type { MeUpdate } from "../shared/update.ts";
import { UPLOAD_MAX_BYTES } from "../upload.ts";
import { versionInfo } from "../version.ts";
import type { Json, Log, RouteFn } from "./route.ts";

/**
 * (Stage 10.9o, D549) One restart's check or one update at a time in this process: POST /api/restart and POST
 * /api/update/apply take it (a restart while an update runs: 409 update_busy; an update while a restart is prepared:
 * 409 restart_busy). An update that ends in a restart keeps it until the process exits.
 */
export type RestartGate = { busy(): "restart" | "update" | undefined; take(kind: "restart" | "update"): boolean; release(): void };
export function createRestartGate(): RestartGate {
  let held: "restart" | "update" | undefined;
  return {
    busy: () => held,
    take(kind) { if (held) return false; held = kind; return true; },
    release() { held = undefined; },
  };
}

export type AboutRouteDeps = {
  route: RouteFn; json: Json; log: Log; agent: Agent; directory: ProviderDirectory; provider: ProviderStore;
  /** src/server.ts refState: the model's state ("ok" when it can be used) for /api/me's provider.modelState. */
  refState: (ref: { provider: string; modelId: string } | undefined) => Promise<string>;
  /** src/server.ts defaultInfo: the default model with its effective thinking level, or null. */
  defaultInfo: () => unknown;
  /** Fixed at start: the auth mode, supervised (serve's default; not --no-supervise), this process's boot id. */
  auth: "off" | "token"; supervised: boolean; boot: string;
  /** (Stage 6.7e, D363) The supervisor is a piayn systemd service's: a restart is the whole unit's, the supervisor too. */
  service: boolean;
  /** PIAYN_STUB: the stub provider counts as configured and ready. */
  stub: boolean;
  /** --model / PIAYN_MODEL pins the model (the provider page cannot change it). */
  pinned: boolean;
  /** Shuts the server down with exit 75 (RESTART_CODE): a thunk, as src/server.ts shutdown is made after Bun.serve. */
  restart: () => void;
  /**
   * (Stage 9.7a, D454) Before a restart: the dependencies against bun.lock (bun install when they differ), then whether
   * the code on disk loads (src/deps.ts prepareRestart). Not ok: no restart, the reason in the answer.
   */
  prepareRestart: () => Promise<PrepareResult>;
  /** /api/me's `cache` (Stage 4.3d, D206; src/device-cache.ts): the build, the owner, whether tabs may keep sessions on the device. */
  cache: () => DeviceCacheInfo;
  /** (Stage 8.1b, D414) /api/me's `webBuild`: whether this server's web build is its sources' (src/web-build.ts), why not. */
  webBuild: () => { ok: boolean; error?: string };
  /** (Stage 11.9i, D593) /api/me's `web`: the served bundle's entry file name (a tab reloads when it is not its own), else absent. */
  webMain: () => string | undefined;
  /** (Stage 10.9o, D548) /api/me's `update`: a newer release is out (src/update.ts badge; the settings button's dot), else absent. */
  update?: () => MeUpdate | undefined;
  /** (Stage 13.3g, D675) /api/me's `storage`: closed after an error of it ("full": the disk is), until a restart; else absent. */
  storage?: () => "failed" | "full" | undefined;
  /** (Stage 10.9o) The gate shared with POST /api/update/apply (default: one of its own). */
  gate?: RestartGate;
  /** (Stage 11.2a, D565) "when idle" (src/drain.ts; its gate is `gate`): absent, ?when=idle restarts at once. */
  drain?: Drain;
};

export function registerAboutRoutes({ route, json, log, agent, directory, provider, refState, defaultInfo, auth, supervised, service, boot, stub, pinned, restart, prepareRestart, cache, webBuild, webMain, update, storage, gate = createRestartGate(), drain }: AboutRouteDeps): void {
  // (Stage 9.7a) one restart's check at a time; (Stage 10.9o) and not while an update runs
  // Settings > General > About: package.json's version, the git commit, Bun's version (src/version.ts; no paths)
  route("/api/version", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    return json(200, maskDeep(versionInfo()));
  });
  route("/api/me", {}, async ({ req }) => {
    if (req.method !== "GET") return json(404, { error: "not found" });
    // model: the next message's model ("" when no provider is configured). vision: it takes images (attached images
    // are then also sent as images, not only as paths). provider: whether sending works at all.
    // provider.configured: any provider is configured (CLIProxyAPI or a built-in); providers: counts for the badge.
    // cache: what a tab's kept sessions are good for (Stage 4.3d: {build, owner, device}, src/device-cache.ts).
    // service (Stage 6.7e, D363): a restart is the whole systemd service's (the supervisor too), not the server's only.
    const ref = agent.modelRef();
    let vision = false;
    try { vision = !!ref && !!(agent.models as any).getModel(ref.provider, ref.modelId)?.input?.includes("image"); } catch {}
    const sum = await directory.summary();
    const configured = stub || sum.configured > 0;
    const st = await refState(ref);
    const upd = update?.(), web = webMain(), closed = storage?.();
    return json(200, maskDeep({
      ok: true, auth, supervised, service, boot, model: ref ? `${ref.provider}/${ref.modelId}` : "", thinking: agent.thinkingLevel, vision, uploadMax: UPLOAD_MAX_BYTES,
      provider: {
        configured, status: stub ? "ready" : provider.status, modelAvailable: st === "ok", modelState: st, pinned,
        modelSource: stub && !provider.modelSource() ? "default" : provider.modelSource(), default: defaultInfo(),
      },
      providers: { configured: sum.configured, needsSignIn: sum.needsSignIn },
      cache: cache(),
      webBuild: webBuild(),
      ...(web ? { web } : {}),
      ...(upd ? { update: upd } : {}),
      ...(closed ? { storage: closed } : {}),
    }));
  });
  // Restart (Stage 2.5g): only when supervised (serve's default since Stage 10.9l, D547; else, --no-supervise: 409
  // not_supervised, nothing would start it again).
  // Answers first, then the usual shutdown with exit 75 (RESTART_CODE); the supervisor starts a new process, which
  // resumes what the shutdown leaves (as after a SIGTERM). Behind the Host, peer, Origin, 415 and auth checks.
  // (Stage 9.7a, D454) Only once the new process could come up: piayn's dependencies match bun.lock (installed when
  // they did not) and its code on disk loads; else 409 restart_deps / restart_start with params.detail (the install's
  // or the check's output, masked) and this server goes on. Another POST meanwhile: 409 restart_busy. (Stage 10.9u) Within
  // a minute of a failed install of the same bun.lock: 409 restart_deps_wait with params.retryInSec (seconds), no install;
  // the home's files that would stop the new process (models.json, --auth token's token): 409 restart_start.
  // (Stage 10.9w, SR13 S3) A check that passed keeps the gate until the process ends, as an update that restarts does: an
  // [Update] in the 100 ms before the shutdown would have been cut off in its fetch or merge.
  // (Stage 11.2a, D565) ?when=idle: while work a restart would cut off goes on (src/drain.ts), 202 {ok, waiting: true,
  // drain} and the restart is made once it ended (the same check first); nothing at work: as without it.
  const restartNow = async (srv: any, req: Request): Promise<{ status: number; body: any; restarting: boolean }> => {
    let ready: PrepareResult;
    try {
      srv?.timeout(req, 0); // an install can take minutes
      ready = await prepareRestart();
    } catch (e: any) {
      ready = { ok: false, code: "restart_start", installed: false, error: `the restart's check failed: ${e?.message ?? e}`, detail: "" };
    }
    if (!ready.ok) {
      log(`restart requested from the web UI, not made: ${ready.error}`);
      return { status: 409, restarting: false, body: maskDeep({ error: ready.error, code: ready.code, params: { detail: ready.detail, installed: ready.installed, ...(ready.retryInSec !== undefined ? { retryInSec: ready.retryInSec } : {}) } }) };
    }
    log(`restart requested from the web UI${ready.installed ? " (dependencies installed)" : ""}${service ? " (systemd restarts the whole service)" : ""}`);
    setTimeout(() => restart(), 100); // after the answer has gone out
    return { status: 200, restarting: true, body: ready.installed ? { ok: true, installed: true } : { ok: true } };
  };
  route("/api/restart", {}, async ({ req, srv }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    if (!supervised) return json(...refusalReply(refuse(Refusal, "not_supervised", "not supervised (started with --no-supervise); restart the server by hand", { status: 409 }), "none"));
    if (gate.busy() === "update") return json(...refusalReply(refuse(Refusal, "update_busy", "an update is under way", { status: 409 }), "none"));
    if (drain && new URL(req.url).searchParams.get("when") === "idle" && drainTotal(drain.view().counts) > 0) {
      const v = drain.begin("restart", async () => {
        const r = await restartNow(undefined, req);
        return r.restarting ? { ok: true } : { ok: false, code: String(r.body?.code ?? "restart_start"), error: String(r.body?.error ?? "") };
      });
      if (!v) return json(...refusalReply(refuse(Refusal, "restart_busy", "a restart is being prepared already", { status: 409 }), "none"));
      return json(202, { ok: true, waiting: true, drain: v });
    }
    if (!gate.take("restart")) return json(...refusalReply(refuse(Refusal, "restart_busy", "a restart is being prepared already", { status: 409 }), "none"));
    const r = await restartNow(srv, req);
    if (!r.restarting) gate.release();
    return json(r.status, r.body);
  });
}
