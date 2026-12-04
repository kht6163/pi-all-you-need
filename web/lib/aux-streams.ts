// Auxiliary session streams (Stage 3.3d, D96): a second GET /api/sessions/<id>/events next to the open session's stream
// and the list's feed, for a panel that shows another session (PiP; later a subagent's preview). The page's SSE hub
// (web/core/sse.ts, Stage 8.5c) makes one registry at load (app.js: App.auxStream / openAux / closeAux / auxList; the hub
// calls auxVisibility / auxWake); a feature declares its kind
// once and gets every full state of the streamed session in its own `state` callback. The layer is separate from the
// SSE handlers' table (the hub's on): no "session" / "list" / "both" handler ever runs on an aux stream, and no aux callback on
// the main ones. Notes: docs/aux-streams.md.
export function install(root: any): void {
  const api = root.PiaynLib;
  const KIND = /^[a-z][a-z0-9-]{0,31}$/;
  const SESSION_ID = /^\d{1,15}$/;
  /** Events the layer handles itself: a kind's `on` map may not name them ("ping": the stream's watch, Stage 6.0f). */
  const AUX_RESERVED = ["message", "open", "error", "gone", "logout", "ping"];
  const CALLBACKS = ["open", "down", "closed"];
  const CLOSED = 2; // EventSource.CLOSED: the browser will not retry
  /** How long a hidden tab keeps a stream open: the aux streams' parkMs, and the open session's own (Stage 5.7f2, D304). */
  const STREAM_PARK_MS = 60000;
  /**
   * The aux stream registry. Pure: `env` injects the browser.
   *   env = { open(url) -> source (an EventSource: addEventListener, onmessage, onerror, close(), readyState),
   *           probe(id) -> Promise<"ok"|"missing"|"login"|"error"> (GET /state after a hard failure),
   *           later(fn, ms) -> timer, clear(timer), hidden() -> boolean (document.hidden),
   *           report?(what, err) (a callback threw; default console.error),
   *           watch?(source, stale) -> { heard(), shown(), stop() } (lib.d/stream-watch.js streamWatcher's watch: a
   *           stream gone quiet, Stage 6.0f, D331; none: not watched),
   *           max = 2, parkMs = 60000, backoff = [1000, 2000, 4000, 8000, 16000, 30000] }
   * Returns { auxStream(kind, spec), openAux(kind, id) -> handle, closeAux(why, { kind, id }?), auxVisibility(),
   * auxWake(), auxList() }.
   *   spec = { state(state, h) (required: every full state, parsed), open?(h) (connected or reconnected),
   *            down?(h) (lost: retrying, backing off or parked; once per outage),
   *            closed?(h, why) (ended for good: "owner" | "gone" | "logout" | "login" | the closer's why; once),
   *            on?: { <event>: (ev, h) => void } (other named server events; the reserved names throw) }
   *   handle h = { kind, id, status: "connecting" | "open" | "down" | "parked" | "closed", close(why = "owner") }
   * Lifecycle: `gone` / `logout` close at once; an error while the browser retries (CONNECTING) is left to it; a hard
   * failure (CLOSED: a 401, 404 or 5xx answer) asks probe: "login" ends with "login", "missing" with "gone", anything
   * else reopens after the next backoff step (reset on open). At most `max` open (a third throws code "aux_full"); the
   * same kind and id again gives the open handle. Hidden for parkMs: every source closes ("parked"); auxVisibility() on
   * show and auxWake() reopen them (the server's first message after a connect is the full state). A callback that
   * throws is reported, never stops the layer. (Stage 5.7t8, D311) A stream asks `?delta=2`, as the session's own: each
   * later state as only what changed and a streaming item as what it grew by, merged here into the connection's last
   * state (lib deviceCachePush), so `state` still gets every full state; one that does not fit reconnects at once without
   * deltas (that connection only: the next one asks again). A server that does not know "2" sends every state whole.
   * (Stage 6.0f, D331) With env.watch each connection is watched: quiet (2.5 ping periods, or nothing in its first
   * 10 s) it is made again at once (down, then open as any reconnect); shown again after 1.5 periods missed, too.
   */
  function auxStreamRegistry(env: any) {
    const max = env.max ?? 2, parkMs = env.parkMs ?? STREAM_PARK_MS;
    const backoff = env.backoff ?? [1000, 2000, 4000, 8000, 16000, 30000];
    const report = env.report || ((what: any, err: any) => console.error(what, err));
    const kinds = new Map(); // kind -> spec
    const live: any = []; // records in opening order: { h, spec, source, seq, timer, step, down }
    let parkTimer: any = null;
    const run = (h: any, what: any, fn: any, ...args: any[]) => {
      if (typeof fn !== "function") return;
      try { fn(...args); } catch (err) { report(`aux stream ${h.kind} ${h.id}: ${what} failed`, err); }
    };
    // stops whatever the record runs (its source, its backoff timer); a later event of the old source is ignored
    const detach = (r: any) => {
      r.seq++;
      if (r.watch) r.watch.stop();
      r.watch = null;
      if (r.source) { try { r.source.close(); } catch {} }
      r.source = null;
      if (r.timer != null) env.clear(r.timer);
      r.timer = null;
    };
    const lost = (r: any, status: any) => {
      r.h.status = status;
      if (r.down) return;
      r.down = true;
      run(r.h, "down", r.spec.down, r.h);
    };
    const end = (r: any, why: any) => {
      if (r.h.status === "closed") return;
      detach(r);
      r.h.status = "closed";
      const i = live.indexOf(r);
      if (i >= 0) live.splice(i, 1);
      run(r.h, "closed", r.spec.closed, r.h, why);
    };
    const armPark = () => { if (parkTimer == null && env.hidden()) parkTimer = env.later(park, parkMs); };
    function park() {
      parkTimer = null;
      if (!env.hidden()) return;
      for (const r of live.slice()) { detach(r); lost(r, "parked"); }
    }
    function retry(r: any) {
      const ms = backoff[Math.min(r.step, backoff.length - 1)];
      r.step++;
      r.timer = env.later(() => { r.timer = null; connect(r); }, ms);
    }
    function failed(r: any, seq: any) {
      const s = r.source;
      if (!s || s.readyState !== CLOSED) { lost(r, "down"); return; } // the browser retries by itself
      try { s.close(); } catch {}
      r.source = null;
      lost(r, "down");
      const answer = (status: any) => {
        if (r.seq !== seq || r.h.status === "closed") return; // closed, reopened or parked meanwhile
        if (status === "login") end(r, "login");
        else if (status === "missing") end(r, "gone");
        else retry(r);
      };
      let p;
      try { p = env.probe(r.h.id); } catch { p = Promise.resolve("error"); }
      Promise.resolve(p).then(answer, () => answer("error"));
    }
    // what is parked (when the tab shows) or waiting for its next backoff step reopens at once
    function wake() {
      for (const r of live.slice()) if (r.watch && !env.hidden()) r.watch.shown(); // (a quiet one made again at once)
      for (const r of live.slice()) {
        if (r.h.status === "parked" ? !env.hidden() : r.h.status === "down" && r.timer != null) connect(r);
      }
    }
    function connect(r: any) {
      detach(r);
      const seq = r.seq, h = r.h;
      const deltas = !r.plain;
      r.plain = false;
      const s = env.open(`/api/sessions/${h.id}/events${deltas ? "?delta=2" : ""}`);
      r.source = s;
      h.status = "connecting";
      const mine = () => r.seq === seq;
      let last: any = null; // (the state this connection's message before made: a delta's base)
      s.onmessage = (ev: any) => {
        if (!mine()) return;
        if (r.watch) r.watch.heard();
        let state;
        try { state = JSON.parse(ev.data); } catch { return; }
        if (deltas) {
          state = api.deviceCachePush(last, state);
          if (state === null) { r.plain = true; connect(r); return; } // (a delta that does not fit: again, whole states)
          last = state;
        }
        run(h, "state", r.spec.state, state, h);
      };
      s.onerror = () => { if (mine()) failed(r, seq); };
      s.addEventListener("open", () => {
        if (!mine()) return;
        h.status = "open"; r.step = 0; r.down = false;
        run(h, "open", r.spec.open, h);
      });
      s.addEventListener("gone", () => { if (mine()) end(r, "gone"); });
      s.addEventListener("logout", () => { if (mine()) end(r, "logout"); });
      // (Stage 6.0f) gone quiet: made again at once
      r.watch = env.watch ? env.watch(s, () => { if (!mine()) return; lost(r, "down"); connect(r); }) : null;
      for (const [event, fn] of Object.entries(r.spec.on)) s.addEventListener(event, (ev: any) => { if (mine()) run(h, event, fn, ev, h); });
      armPark();
    }
    return {
      /** Declares kind `kind` (once, at load, next to the feature's code). */
      auxStream(kind: any, spec: any) {
        if (typeof kind !== "string" || !KIND.test(kind)) throw new TypeError(`aux stream ${kind}: the kind must be lowercase letters, digits and dashes`);
        if (kinds.has(kind)) throw new Error(`aux stream ${kind}: registered twice`);
        if (!spec || typeof spec.state !== "function") throw new TypeError(`aux stream ${kind}: state must be a function`);
        for (const c of CALLBACKS) if (spec[c] !== undefined && typeof spec[c] !== "function") throw new TypeError(`aux stream ${kind}: ${c} must be a function`);
        const on = spec.on === undefined ? {} : spec.on;
        if (!on || typeof on !== "object" || Array.isArray(on)) throw new TypeError(`aux stream ${kind}: on must be an object`);
        for (const [event, fn] of Object.entries(on)) {
          if (!event || AUX_RESERVED.includes(event)) throw new TypeError(`aux stream ${kind}: on.${event} is not allowed (the layer handles it)`);
          if (typeof fn !== "function") throw new TypeError(`aux stream ${kind}: on.${event} must be a function`);
        }
        kinds.set(kind, { state: spec.state, open: spec.open, down: spec.down, closed: spec.closed, on: { ...on } });
      },
      /** Opens (or gives the open) stream of session `id` for `kind`. */
      openAux(kind: any, id: any) {
        const spec = kinds.get(kind);
        if (!spec) throw new Error(`aux stream ${kind}: not registered`);
        const sid = String(id ?? "");
        if (!SESSION_ID.test(sid)) throw new TypeError(`aux stream ${kind}: bad session id ${sid}`);
        const had = live.find((r: any) => r.h.kind === kind && r.h.id === sid);
        if (had) return had.h;
        if (live.length >= max) throw Object.assign(new Error(`aux streams: at most ${max} open`), { code: "aux_full" });
        const r: any = { spec, source: null, seq: 0, timer: null, step: 0, down: false, plain: false, watch: null };
        r.h = { kind, id: sid, status: "connecting", close: (why = "owner") => end(r, why) };
        live.push(r);
        try { connect(r); } catch (err) { detach(r); live.splice(live.indexOf(r), 1); r.h.status = "closed"; throw err; } // (no source: no place taken)
        return r.h;
      },
      /** Closes every open stream (or those of `kind` / `id`), in opening order, each reporting `why`. */
      closeAux(why: any, { kind, id }: any = {}) {
        for (const r of live.slice()) {
          if (kind !== undefined && r.h.kind !== kind) continue;
          if (id !== undefined && r.h.id !== String(id)) continue;
          end(r, why);
        }
      },
      /** The tab's visibility changed: hidden arms the park timer, shown clears it and reopens what was parked. */
      auxVisibility() {
        if (env.hidden()) { armPark(); return; }
        if (parkTimer != null) env.clear(parkTimer);
        parkTimer = null;
        wake();
      },
      /** Reopens at once what is parked (when the tab shows) or waiting for its next backoff step (back online). */
      auxWake: wake,
      /** The open handles, in opening order. */
      auxList: () => live.map((r: any) => r.h),
    };
  }
  Object.assign(api, { auxStreamRegistry, STREAM_PARK_MS });
}
