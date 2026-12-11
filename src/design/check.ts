// Design mode's self-check (Stage 4.0e, D189; spec §12): an HTML design's version rendered at phone and desktop sizes
// (tablet when asked) and measured. Since Stage 10.5h (D521; the user 2026-12-07: "it runs in a browser anyway, no
// Chrome in the background is needed") it runs in the user's piayn tab, not in a headless Chrome of the server:
//
//  1. check(cid, did, n, viewports) makes a check (id, its viewports, a round) and offers it in the session's state
//     (src/features/design.ts: the hub contributor "design" carries {check: {id, did, n, viewports, round}}; the store's
//     touch makes src/server.ts refreshState load it again for the session's open streams). No tab has the session's
//     stream open (refreshState did not load the contributor: announce): skipped at once, reason NO_TAB — not a
//     failure (the user, 2026-12-07: the page is HTML, the canvas draws it whenever it is opened); no wait, no later
//     check.
//  2. A tab claims it (POST …/design/checks/<id>/claim {tab}): the first claim wins (a later one 409) and gets a token
//     (16 random bytes, new for each claim) and a lease (leaseMs: 5 s + 12 s per viewport); a lease run out offers it
//     again (round + 1) to the tabs, none: skipped "no piayn tab answered".
//  3. The tab (web/features/design/check-run.ts) frames GET …/design/<did>/v/<n>/check-page?size=&t=<token> for each
//     viewport (page(): only the claimed check's page, with src/design/check-probe.ts's probe first, under the canvas's
//     headers) and posts {token, viewports} to …/checks/<id>/result: readTabResult keeps only known fields, every
//     string cut and masked, the sizes asked for, and gives its own verdict (pass: no console error or uncaught
//     exception, no blocked request, nothing wider than the viewport, every viewport there; Stage 10.5o: a viewport the
//     tab did not measure at the asked width — its `width` — is no verdict at all: skipped, never pass). The result is stored with
//     the version (store.saveCheck; no screenshots since Stage 10.5h: the user sees the page in the canvas).
//  4. The whole check ends by deadlineMs (45 s: skipped "no piayn tab answered") or with the caller's abort ("stopped").
// One check at a time per session.
// (Stage 10.5s, SR5 S3 / O6) The page is the model's and runs unattended in the user's tab: only a visible tab of a
// browser that runs a sandboxed frame in a process of its own claims it (check-run.ts framesApart: elsewhere one
// `while(true){}` stops the whole tab, its 12 s timer with it); any other tab declines (POST …/checks/<id>/decline
// {tab}) and with no claim within DECLINE_GRACE_MS the check is skipped, reason TAB_DECLINED (neutral, as NO_TAB). A
// claim is bound to its tab (TAB_ID): the result counts only from that tab with the claim's token, a tab whose lease ran
// out does not take the same check again, and a check is claimed at most MAX_CLAIMS times (a client of the session
// claiming and keeping silent each round no longer holds it for the whole deadline). The probe's message carries a key
// of its own (`key`, given with the claim, only in the probe's script, which removes itself first): the page's URL
// carries the token, not the key. Still a check the page could fool (its scripts share the document; an empty list at
// the asked width passes) — a quality check the model reads, not a boundary.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { maskClip } from "../mask.ts";
import { DEFAULT_VIEWPORTS, isViewport, VIEWPORTS, type Viewport } from "./limits.ts";
import type { DesignStore, DesignVersion } from "./store.ts";

export const CHECK_TIMEOUT_MS = 60_000;
/** The reason of a check no tab could take (a neutral one: the tool says so without asking for a fix). */
export const NO_TAB = "no_tab";
export const NO_ANSWER = "no piayn tab answered";
/** (Stage 10.5s) The reason of a check the session's tabs declined (hidden, or a browser without frames apart): neutral. */
export const TAB_DECLINED = "tab_declined";
const DEADLINE_MS = 45_000;
/** How long after a tab's decline another tab may still claim the check. */
const DECLINE_GRACE_MS = 2_000;
/** The claims a check takes at most (a lease that runs out after the last ends it: NO_ANSWER). */
export const MAX_CLAIMS = 2;
/** A tab's id (web/features/design/check-run.ts TAB: 16 random hex digits). */
const TAB_ID = /^[A-Za-z0-9_-]{8,40}$/;
const leaseFor = (viewports: number) => 5_000 + 12_000 * viewports;
/** The page's tallest measured height kept (as the old screenshots' cap). */
const MAX_HEIGHT = 4000;
/** A result body's bytes at most (src/features/design.ts reads it with smallJson). */
export const RESULT_BYTES = 256 * 1024;

export type ViewportCheck = {
  /** (Stage 10.5o) the width the tab measured at (the size's own, or the check is no pass). */
  size: string; width?: number; errors: string[]; blocked: string[]; overflow: string[];
  pids: number; duplicatePids: string[]; lowContrast: number; height?: number;
  /** (Stage 4.2c, D202) a page carrying the project's design system: its colors, and the colors shown outside them. */
  system?: { colors: number; offColors: number; first: string[] };
};
export type CheckResult = { status: "pass" | "fail" | "skipped"; reason?: string; viewports: ViewportCheck[] };
export type CheckRun = { result: CheckResult; version?: DesignVersion };
/** What the session's state offers the tabs. */
export type CheckOffer = { id: string; did: string; n: number; viewports: string[]; round: number };

const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const strings = (v: unknown, max: number): string[] | undefined =>
  Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string") ? v.slice(0, max).map((s) => maskClip(s.replace(/\s+/g, " ").trim(), 300)) : undefined;

/**
 * A tab's result as a CheckResult: only known fields of the sizes asked for, lists cut (20; overflow and a system's
 * first colors 5), every string cut to 300 characters and masked; the server's own verdict. A string: why it is
 * refused (a wrong type anywhere, an unknown or repeated size).
 */
export function readTabResult(body: unknown, sizes: readonly string[]): CheckResult | string {
  const vs = (body as any)?.viewports;
  if (!Array.isArray(vs) || vs.length > sizes.length) return "viewports are the sizes asked for";
  const out: ViewportCheck[] = [];
  let wrong = "";
  for (const v of vs) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return "a viewport is an object";
    if (!sizes.includes(v.size) || out.some((o) => o.size === v.size)) return "a viewport's size is one asked for, once";
    const errors = strings(v.errors, 20), blocked = strings(v.blocked, 20), overflow = strings(v.overflow, 5), duplicatePids = strings(v.duplicatePids, 20);
    if (!errors || !blocked || !overflow || !duplicatePids) return "errors, blocked, overflow and duplicatePids are lists of texts";
    if (!isCount(v.pids) || !isCount(v.lowContrast) || (v.height !== undefined && !isCount(v.height)) || (v.width !== undefined && !isCount(v.width))) return "pids, lowContrast, height and width are counts";
    let system: ViewportCheck["system"];
    if (v.system !== undefined && v.system !== null) {
      const first = strings(v.system?.first, 5);
      if (typeof v.system !== "object" || !isCount(v.system.colors) || !isCount(v.system.offColors) || !first) return "system is {colors, offColors, first}";
      system = { colors: v.system.colors, offColors: v.system.offColors, first };
    }
    const [w, h] = String(v.size).split("x").map(Number);
    // (Stage 10.5o) measured in a frame of another width (0 while the tab's renderer had not sized it): its overflow
    // says nothing and is not kept (an error or a blocked load is one at any width); a tab of before 10.5o sends no width
    const sized = v.width === w;
    if (!sized && !wrong) wrong = `the tab measured ${v.size} at ${v.width === undefined ? "an unknown width" : `${v.width} px wide`}`;
    out.push({
      size: v.size, ...(v.width !== undefined ? { width: v.width } : {}), errors, blocked, overflow: sized ? overflow : [], pids: v.pids, duplicatePids, lowContrast: v.lowContrast,
      ...(v.height ? { height: Math.min(MAX_HEIGHT, Math.max(h!, v.height)) } : {}), ...(system ? { system } : {}),
    });
  }
  out.sort((a, b) => sizes.indexOf(a.size) - sizes.indexOf(b.size));
  const bad = out.length < sizes.length || out.some((v) => v.errors.length || v.blocked.length || v.overflow.length);
  return bad ? { status: "fail", viewports: out } : wrong ? { status: "skipped", reason: wrong, viewports: out } : { status: "pass", viewports: out };
}

type Pending = {
  id: string; cid: string; did: string; n: number; sizes: string[]; round: number; seen: boolean; listening?: boolean;
  claim?: { tab: string; token: string; key: string; lease: ReturnType<typeof setTimeout> };
  /** (Stage 10.5s) claims so far, the tabs whose lease ran out, a decline's grace */
  claims: number; lapsed: Set<string>; grace?: ReturnType<typeof setTimeout>;
  finish: (r: CheckResult) => void;
};

/**
 * `store` (its touch: the session's state loaded again), and for tests the lease and the whole check's time limit.
 */
export type DesignCheckerDeps = {
  store: Pick<DesignStore, "readVersion" | "saveCheck" | "touch">; log: (...a: unknown[]) => void;
  leaseMs?: (viewports: number) => number; deadlineMs?: number; graceMs?: number;
};

export function designChecker(deps: DesignCheckerDeps) {
  const chains = new Map<string, Promise<unknown>>();
  const locked = <T>(cid: string, f: () => Promise<T>): Promise<T> => {
    const prev = chains.get(cid) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(f);
    const tail = next.catch(() => {});
    chains.set(cid, tail);
    void tail.then(() => { if (chains.get(cid) === tail) chains.delete(cid); });
    return next;
  };
  const byId = new Map<string, Pending>(), bySession = new Map<string, Pending>();
  const lease = deps.leaseMs ?? leaseFor;

  /**
   * Offers `p` (again) to the session's open streams; none loaded it: it ends with `none`. The store's touch runs
   * src/server.ts refreshState(cid, "design"), which loads the contributor for each open hub of the session within a
   * few microtasks (its hub promise is settled); only a load in that window counts (`listening`) — not GET /state's,
   * which loads every contributor whenever it is asked (a poll is not a tab), nor a hub still opening (it gets the
   * offer in its first state, but too late for this one: the user's choice, no wait).
   */
  const announce = async (p: Pending, none: string) => {
    p.seen = false;
    p.listening = true;
    try { deps.store.touch(p.cid); } catch {}
    for (let i = 0; i < 50 && !p.seen; i++) await Promise.resolve();
    p.listening = false;
    if (!p.seen && !p.claim && byId.get(p.id) === p) p.finish({ status: "skipped", reason: none, viewports: [] });
  };

  const offer = (cid: string, did: string, n: number, sizes: string[], signal?: AbortSignal): Promise<CheckResult> => new Promise((resolve) => {
    if (signal?.aborted) return resolve({ status: "skipped", reason: "stopped", viewports: [] });
    let done = false;
    const onAbort = () => p.finish({ status: "skipped", reason: "stopped", viewports: [] });
    const p: Pending = {
      id: randomBytes(16).toString("hex"), cid, did, n, sizes, round: 0, seen: false, claims: 0, lapsed: new Set(),
      finish: (r) => {
        if (done) return;
        done = true;
        clearTimeout(deadline);
        clearTimeout(p.grace);
        if (p.claim) clearTimeout(p.claim.lease);
        signal?.removeEventListener("abort", onAbort);
        byId.delete(p.id);
        if (bySession.get(cid) === p) bySession.delete(cid);
        try { deps.store.touch(cid); } catch {} // (the state's offer goes)
        resolve(r);
      },
    };
    const deadline = setTimeout(() => p.finish({ status: "skipped", reason: NO_ANSWER, viewports: [] }), deps.deadlineMs ?? DEADLINE_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    byId.set(p.id, p);
    bySession.set(cid, p);
    void announce(p, NO_TAB);
  });

  const live = (cid: string, id: unknown) => {
    const p = typeof id === "string" ? byId.get(id) : undefined;
    return p && p.cid === String(Number(cid)) ? p : undefined;
  };
  const sameToken = (p: Pending, token: unknown) => {
    if (!p.claim || typeof token !== "string" || token.length !== p.claim.token.length) return false;
    return timingSafeEqual(Buffer.from(token), Buffer.from(p.claim.token));
  };

  return {
    /**
     * Checks version `n` of the HTML design `id` in a piayn tab and stores the result with it. undefined: no such
     * version (or not an HTML design).
     */
    check(cid: string, id: string, n: number, viewports: readonly Viewport[] = DEFAULT_VIEWPORTS, signal?: AbortSignal): Promise<CheckRun | undefined> {
      const c = String(Number(cid));
      return locked(c, async () => {
        const v = await deps.store.readVersion(c, id, n);
        if (!v || v.design.source !== "html") return undefined;
        const asked = [...new Set(viewports.filter(isViewport))].map((k) => VIEWPORTS[k]);
        const result = await offer(c, id, n, asked.length ? asked : DEFAULT_VIEWPORTS.map((k) => VIEWPORTS[k]), signal);
        if (result.status !== "skipped" || (result.reason !== NO_TAB && result.reason !== TAB_DECLINED)) deps.log(`design check of session ${c} ${id} v${n}: ${result.status}${result.reason ? ` (${result.reason})` : ""}`);
        const version = await deps.store.saveCheck(c, id, n, result);
        return { result, ...(version ? { version } : {}) };
      });
    },
    /** The session's check on offer (the state contributor's load: a call marks it seen by an open stream). */
    offered(cid: string): CheckOffer | undefined {
      const p = bySession.get(String(Number(cid)));
      if (!p) return undefined;
      if (p.listening) p.seen = true;
      return { id: p.id, did: p.did, n: p.n, viewports: p.sizes, round: p.round };
    },
    /**
     * A tab's claim: the first wins (token, the probe's key, its viewports); 404 no such check of this session, 400 not a
     * tab id, 409 taken (or this tab's lease ran out on it before, or MAX_CLAIMS reached).
     */
    claim(cid: string, id: unknown, tab: unknown): { status: 200; token: string; key: string; did: string; n: number; viewports: string[] } | { status: 400 } | { status: 404 } | { status: 409 } {
      const p = live(cid, id);
      if (!p) return { status: 404 };
      if (typeof tab !== "string" || !TAB_ID.test(tab)) return { status: 400 };
      if (p.claim || p.lapsed.has(tab) || p.claims >= MAX_CLAIMS) return { status: 409 };
      const token = randomBytes(16).toString("hex"), key = randomBytes(16).toString("hex");
      p.claims++;
      clearTimeout(p.grace);
      p.grace = undefined;
      p.claim = {
        tab, token, key,
        lease: setTimeout(() => {
          if (byId.get(p.id) !== p) return;
          p.lapsed.add(tab);
          p.claim = undefined;
          if (p.claims >= MAX_CLAIMS) {
            deps.log(`design check of session ${p.cid}: the tab that took it did not answer; claimed ${p.claims} times, not offered again`);
            return p.finish({ status: "skipped", reason: NO_ANSWER, viewports: [] });
          }
          deps.log(`design check of session ${p.cid}: the tab that took it did not answer; offered again`);
          p.round++;
          void announce(p, NO_ANSWER);
        }, lease(p.sizes.length)),
      };
      return { status: 200, token, key, did: p.did, n: p.n, viewports: p.sizes };
    },
    /**
     * (Stage 10.5s, SR5 S3) A tab that will not run the page now (hidden, or no frames apart): unless another claims it
     * within the grace, the check ends skipped, TAB_DECLINED. 404 no such check, 400 not a tab id, 200 otherwise.
     */
    decline(cid: string, id: unknown, tab: unknown): { status: 200 | 400 | 404 } {
      const p = live(cid, id);
      if (!p) return { status: 404 };
      if (typeof tab !== "string" || !TAB_ID.test(tab)) return { status: 400 };
      if (!p.claim && !p.grace) {
        p.grace = setTimeout(() => {
          p.grace = undefined;
          if (byId.get(p.id) === p && !p.claim) p.finish({ status: "skipped", reason: TAB_DECLINED, viewports: [] });
        }, deps.graceMs ?? DECLINE_GRACE_MS);
      }
      return { status: 200 };
    },
    /**
     * The claimed check's page for `token` at one of its sizes (src/features/design.ts check-page): the width the probe
     * waits for and the key its message carries (Stage 10.5s: not the token, which the page's URL shows it); undefined
     * for any other.
     */
    claimedPage(cid: string, did: string, n: number, token: unknown, size: unknown): { width: number; key: string } | undefined {
      const p = bySession.get(String(Number(cid)));
      if (!p || p.did !== did || p.n !== n || typeof size !== "string" || !p.sizes.includes(size) || !sameToken(p, token)) return undefined;
      return { width: Number(size.split("x")[0]), key: p.claim!.key };
    },
    /**
     * A tab's result: 200 stored, 404 no such check, 403 not the claim's token or not the tab that claimed it (Stage
     * 10.5s), 400 not a result (with why).
     */
    result(cid: string, id: unknown, body: unknown): { status: 200 | 403 | 404 } | { status: 400; error: string } {
      const p = live(cid, id);
      if (!p) return { status: 404 };
      if (!sameToken(p, (body as any)?.token) || (body as any)?.tab !== p.claim!.tab) return { status: 403 };
      const r = readTabResult(body, p.sizes);
      if (typeof r === "string") return { status: 400, error: r };
      p.finish(r);
      return { status: 200 };
    },
  };
}
export type DesignChecker = ReturnType<typeof designChecker>;
