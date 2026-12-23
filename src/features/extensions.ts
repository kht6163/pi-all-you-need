/**
 * Extensions (Stage 3.1a; pi-pocket's Menu -> Extensions sheet): on/off switches for optional features. A feature
 * registers its switch next to its own code with registerExtension(id, { order, default }) at the top level of its
 * module (src/context-files.ts: "context-files"), and asks isEnabled(id, sessionId?) where it acts (agent.ts's
 * project_context section). The server keeps the owner's choices in $PIAYN_HOME/data/extensions.json (600) through
 * extensionSettings; Settings > Extensions (public/app.d/extensions.js) lists and switches them through
 * GET / POST /api/extensions (registerExtensionRoutes, src/server.ts route). The server sends ids only: a switch's title
 * and description are the browser's `ext.<id>.title` / `ext.<id>.desc` texts.
 *
 * Global only (D83): a choice applies to every session from its next model request (a section a feature leaves out is
 * removed by a prompt patch). `sessionId` is accepted and not used yet, so a per-session choice can come later without
 * changing the call sites. These are piayn-level switches, not pi-durable's extension selection (piayn stays one durable
 * extension, D81).
 *
 * Orders (the list's order in Settings > Extensions; a new switch takes a free number). One entry per line (Stage 3.4c):
 * a feature adds or edits its own line only, so two features never edit the same one:
 *   context-files 10 (src/context-files.ts, Stage 3.1a).
 *   memory 20 (src/memory.ts, Stage 3.1b).
 *   session-history 22 (src/recall.ts, Stage 12.6d, D652; on by default).
 *   webhooks 30 (src/webhooks.ts, Stage 3.2g).
 *   pr-watch 36 (src/pr-watch.ts, Stage 3.3j; default off).
 *   push 37 (src/features/push.ts, Stage 3.5e; default off).
 *   pr-comment 38 (src/pr-comment.ts, Stage 3.5b; default off).
 *   subagents 40 (src/subagents.ts, Stage 3.2h).
 *   team-lead 41 (src/teams.ts, Stage 9.5d, D450; on by default, acts only while teams is on).
 *   teams 42 (src/teams.ts, Stage 3.3g; off by default).
 *   session-tags 43 (src/session-tags.ts, Stage 3.8h; default off).
 *   pip 44 (src/pip.ts, Stage 3.3h; on by default).
 *   spend 45 (src/spend.ts, Stage 3.4g; on by default).
 *   cache-keeper 46 (src/cache-keeper.ts, Stage 3.9w; on by default; PIAYN_CACHE_KEEPER=off overrides it).
 *   mcp 47 (src/mcp/manager.ts, Stage 3.7b; default off).
 *   archify 48 (src/archify.ts, Stage 3.8n; on by default).
 *   ssh 49 (src/features/ssh.ts, Stage 3.9c; default off).
 *   lsp 50 (src/lsp/tool.ts, Stage 3.9p; on by default).
 *   design 51 (src/features/design.ts, Stage 4.0a; default off).
 *   todo 52 (src/todo.ts, Stage 11.9r, D598; default on — was progress 52, Stage 5.2e, default off, gone).
 *   background 53 (src/background.ts, Stage 3.9v; on by default).
 *   antigravity 54 (src/agy-tool.ts, Stage 9.5j, D451; default off; its tool only while background is on too).
 *   web-fetch 55 (src/webtools/fetch-tool.ts, Stage 12.4g, D637; on by default).
 *   web-search 56 (src/webtools/search-tool.ts, Stage 12.4h, D637; default off: the owner turns it on with SearXNG saved).
 *   ask 57 (src/ask.ts, Stage 4.1d; on by default).
 *   skills-install 59 (src/features/skills-install.ts, Stage 11.1c, D560; default off).
 *   secret-masking 60 (src/mask-switch.ts, Stage 13.0g, D669; default off).
 * A feature that must act at once when its switch changes (not only at its next read: memory installs or removes its
 * tool) registers onChange(fn) on the settings (Stage 3.1b).
 *
 * Live in every open tab (Stage 3.2e, D91): a change that changes the list bumps the settings' `rev` and goes to every open
 * SSE stream (a session's and the list's own feed) as `event: extensions` {extensions, rev, boot}: a global setting, so a
 * global event like `providers` / `title`, not a per-session state field. GET and POST answer the same `rev` and `boot`; a
 * browser keeps the newest list it saw (an older answer that arrives late is left out). `rev` counts within one server
 * process (`boot`, a random id per settings instance): a list from another `boot` (a restarted server) is always taken.
 * A repeat of the choice in effect bumps nothing and sends nothing.
 * Nothing here imports src/agent.ts or src/server.ts (they import this).
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "../home.ts";
import { errLine } from "../mask.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";
import { hostOs, type Os } from "../platform/index.ts";

/** An id: lower case, digits and "-", at most 40 characters (the i18n keys and the stored file use it). */
export const EXTENSION_ID = /^[a-z][a-z0-9-]{0,39}$/;

export type ExtensionOpts = {
  /** Its place in the list (ascending; two switches never share one). */
  order: number;
  /** On or off until the owner chooses (the feature's behaviour before the switch existed, for an existing one). */
  default: boolean;
  /**
   * (Stage 10.5c, D514) The OSes the feature runs on (absent: every one). On another the switch reads off whatever was
   * chosen, and turning it on is 409 platform_unsupported. The first stage of the macOS port (plan A §1.5) left MCP,
   * SSH, push, Archify, the design check and Antigravity to the second; since its last (Stage 10.5e c2, push) every
   * switch runs on Linux and macOS, and LINUX_ONLY is gone (tests/bounds-c2.test.ts pins the path with a test table).
   */
  platforms?: readonly Os[];
};
/** The refusal's words (English: a server string; the browser shows them as sent while it has no err.platform_unsupported). */
export const platformUnsupported = (os: string | undefined) =>
  `this feature does not run on ${os === "darwin" ? "macOS" : os ?? "this OS"} yet (it comes in the second stage of the macOS port)`;
export type ExtensionSpec = { id: string } & ExtensionOpts;
/** Registers a switch (throws on a bad id, or an id or an order taken twice). */
export type RegisterExtensionFn = (id: string, opts: ExtensionOpts) => void;

/** The switch table: register, the switches in order, one by id. */
export function extensionTable(): { register: RegisterExtensionFn; list: () => readonly ExtensionSpec[]; get: (id: string) => ExtensionSpec | undefined } {
  const all: ExtensionSpec[] = [];
  const register: RegisterExtensionFn = (id, opts) => {
    if (!EXTENSION_ID.test(id)) throw new Error(`extension ${id}: invalid id`);
    if (typeof opts.default !== "boolean" || !Number.isFinite(opts.order)) throw new Error(`extension ${id}: order and default are required`);
    if (all.some((e) => e.id === id || e.order === opts.order)) throw new Error(`extension ${id}: id or order ${opts.order} registered twice`);
    all.push({ id, order: opts.order, default: opts.default, ...(opts.platforms ? { platforms: opts.platforms } : {}) });
    all.sort((x, y) => x.order - y.order);
  };
  return { register, list: () => all, get: (id) => all.find((e) => e.id === id) };
}

/** The process's switches: features register at load (module top level), before any server reads them. */
export const extensions = extensionTable();
export const registerExtension: RegisterExtensionFn = (id, opts) => extensions.register(id, opts);

/**
 * What GET /api/extensions lists: `on` in effect, the feature's `default`, `set`: the owner chose (else it follows the
 * default); `unsupported` (Stage 10.5c): the feature does not run on this OS (`on` false).
 */
export type ExtensionView = { id: string; on: boolean; default: boolean; set: boolean; unsupported?: true };
export type ExtensionSettings = {
  /** Whether the switch is on (the owner's choice, else its default). An unregistered id throws (a typo, not "off"). */
  isEnabled: (id: string, sessionId?: string) => boolean;
  /** Saves the owner's choice (null: follow the default again); unknown_extension for an unregistered id. */
  set: (id: string, on: boolean | null) => ExtensionView;
  list: () => ExtensionView[];
  /** Calls `fn` after every saved choice (Stage 3.1b: memory's tool follows its switch). */
  onChange: (fn: (v: ExtensionView) => void) => void;
  /**
   * The list's revision (Stage 3.2e): 1 when the settings are made, +1 after every choice that changed the list (a
   * repeat leaves it). Comparable only with the same `boot` (no wall clock: a clock stepped back across a restart must
   * not freeze a browser on its old revision).
   */
  rev: () => number;
  /** This settings instance's random id (one per server process): a browser holding another one takes the next list. */
  boot: string;
};

/** A request the settings refuse: {error, code} with this status. */
export class ExtensionRefused extends Refusal {
  static override mask = "none" as const;
}

/**
 * The owner's choices over a table, kept in `file` ({"version": 1, "on": {"<id>": boolean}}, written atomically, 600)
 * and in memory (one server owns its home: piayn.lock). Read once: a missing file is no choice; an unreadable or
 * malformed one is logged (masked) and read as none, and the next choice replaces it. Choices of ids no switch has
 * now (a feature not in this build) are kept in the file.
 */
export function extensionSettings({ file, log, table = extensions, os = hostOs() }: { file: string; log?: Log; table?: ReturnType<typeof extensionTable>; os?: Os }): ExtensionSettings {
  const chosen = new Map<string, boolean>();
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      const on = raw && typeof raw === "object" && raw.on && typeof raw.on === "object" && !Array.isArray(raw.on) ? raw.on : null;
      if (!on) throw new Error("no \"on\" object");
      for (const [id, v] of Object.entries(on)) if (EXTENSION_ID.test(id) && typeof v === "boolean") chosen.set(id, v);
    } catch (e: any) {
      log?.(`warning: ${file} cannot be used (${errLine(e)}); every extension follows its default`);
    }
  }
  const spec = (id: string) => {
    const s = table.get(id);
    if (!s) throw refuse(ExtensionRefused, "unknown_extension", "no such extension", { status: 404 });
    return s;
  };
  const runs = (s: ExtensionSpec) => !s.platforms || (os !== undefined && s.platforms.includes(os));
  const view = (s: ExtensionSpec): ExtensionView => runs(s)
    ? { id: s.id, on: chosen.get(s.id) ?? s.default, default: s.default, set: chosen.has(s.id) }
    : { id: s.id, on: false, default: s.default, set: chosen.has(s.id), unsupported: true };
  const listeners = new Set<(v: ExtensionView) => void>();
  let rev = 1;
  const boot = randomUUID();
  return {
    isEnabled: (id) => view(spec(id)).on,
    set: (id, on) => {
      const s = spec(id);
      if (on === true && !runs(s)) throw refuse(ExtensionRefused, "platform_unsupported", platformUnsupported(os), { status: 409 });
      const changed = on === null ? chosen.has(id) : chosen.get(id) !== on;
      const next = new Map(chosen);
      if (on === null) next.delete(id); else next.set(id, on);
      writeFileAtomic(file, `${JSON.stringify({ version: 1, on: Object.fromEntries([...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }, null, 2)}\n`);
      chosen.clear();
      for (const [k, v] of next) chosen.set(k, v);
      if (changed) rev++;
      const v = view(s);
      for (const fn of listeners) {
        try { fn(v); } catch (e: any) { log?.(`extension ${id}: a listener failed (${errLine(e)})`); }
      }
      return v;
    },
    list: () => table.list().map(view),
    onChange: (fn) => { listeners.add(fn); },
    rev: () => rev,
    boot,
  };
}

/** Every switch at its default (no file): openAgent's when it is given no settings (tests). */
export const extensionDefaults: Pick<ExtensionSettings, "isEnabled"> = {
  isEnabled: (id) => {
    const s = extensions.get(id);
    if (!s) throw refuse(ExtensionRefused, "unknown_extension", "no such extension", { status: 404 });
    const os = hostOs();
    return s.default && (!s.platforms || (os !== undefined && s.platforms.includes(os)));
  },
};

export type ExtensionRouteDeps = {
  route: RouteFn; json: Json; log: Log; settings: ExtensionSettings;
  /** Sends `data` as `event: <ev>` on every open SSE stream (server.ts's streams; Stage 3.2e). */
  notify?: (data: string, ev: string) => void;
};

export function registerExtensionRoutes({ route, json, log, settings, notify }: ExtensionRouteDeps): void {
  // `event: extensions` {extensions, rev, boot} on every open stream when the list changed (Stage 3.2e, D91), whoever set it.
  // Ids and booleans only (no text to mask). A repeat of the choice in effect sends nothing (rev unchanged).
  let sent = settings.rev();
  settings.onChange(() => {
    const rev = settings.rev();
    if (rev === sent) return;
    sent = rev;
    notify?.(JSON.stringify({ extensions: settings.list(), rev, boot: settings.boot }), "extensions");
  });
  // Settings > Extensions (Stage 3.1a).
  // - GET -> 200 {extensions: [{id, on, default, set}], rev, boot} in the list's order (rev / boot: Stage 3.2e).
  // - POST {id, on: true | false | null (follow the default)} -> 200 {ok, extension, extensions, rev, boot}; 400 bad_extension
  //   (no id or on of that type), 404 unknown_extension. Applies from each session's next model request.
  route("/api/extensions", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, { extensions: settings.list(), rev: settings.rev(), boot: settings.boot });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    if (!isJsonObject(body) || typeof body.id !== "string" || !(typeof body.on === "boolean" || body.on === null)) {
      return json(...refusalReply(refuse(ExtensionRefused, "bad_extension", "send {id, on: true | false | null}", { status: 400 })));
    }
    try {
      const extension = settings.set(body.id, body.on);
      log(`extension ${extension.id}: ${body.on === null ? "follows its default" : body.on ? "on" : "off"}`);
      return json(200, { ok: true, extension, extensions: settings.list(), rev: settings.rev(), boot: settings.boot });
    } catch (e) {
      if (e instanceof ExtensionRefused) return json(...refusalReply(e));
      throw e;
    }
  });
}
