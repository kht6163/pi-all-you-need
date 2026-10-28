"use strict";
// Design mode's canvas, the pure part (Stage 4.0b, D189; the spec: the Notion design doc of D189 §4, §6): the device
// sizes and how a frame fits the board, the chat / canvas split, the design picker's rows, a version's line, the name of
// an Archify card's diagram, the request error codes and /design-open. public/app.d/design.js draws the canvas; the
// server is src/features/design.ts.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  api.registerErrors({
    design_off: "design.err.off", design_full: "design.err.full", no_such_design: "design.err.noSuch", bad_design: "design.err.bad",
    bad_design_name: "design.err.badName", not_a_frame: "design.err.notFrame", secret_in_file: "design.err.secret",
  });
  api.registerCommand({ name: "design-open", args: true, session: true }); // its runner: App.command("design-open", …) in app.d/design.js

  /** The device sizes (CSS px): the size seg's choices besides "fit" (the board's own size). */
  const DESIGN_SIZES = Object.freeze({ phone: Object.freeze([390, 844]), tablet: Object.freeze([820, 1180]), desktop: Object.freeze([1280, 800]) });
  /** The seg's choices: under 900 px no desktop (it shows only scaled to fit there: "fit"). */
  const designSizeKeys = (narrow) => (narrow ? ["phone", "tablet", "fit"] : ["phone", "tablet", "desktop", "fit"]);
  /** A stored size choice, or the default (fit under 900 px, phone above). */
  function designSizeChoice(v, narrow) {
    return designSizeKeys(narrow).includes(v) ? v : narrow ? "fit" : "phone";
  }
  /** The chat column's share in % (the split; the CSS has one rule per whole percent). */
  const DESIGN_SPLIT = Object.freeze({ min: 25, max: 75, def: 38, key: 2 });
  /** A stored or dragged split: an integer percent in [min, max]; anything else the default. */
  function designSplit(v) {
    const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) ? Math.max(DESIGN_SPLIT.min, Math.min(DESIGN_SPLIT.max, n)) : DESIGN_SPLIT.def;
  }
  /** The split for a pointer at clientX over the main column [left, left + width). */
  function designSplitAt(x, left, width) {
    if (!(width > 0) || !Number.isFinite(x) || !Number.isFinite(left)) return DESIGN_SPLIT.def;
    return designSplit(Math.round(((x - left) / width) * 100));
  }
  /** A key on the grip: the new split, "reset", or null (not ours). */
  function designSplitKey(e, now) {
    if (!e || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return null;
    if (e.key === "ArrowLeft") return designSplit(now - DESIGN_SPLIT.key);
    if (e.key === "ArrowRight") return designSplit(now + DESIGN_SPLIT.key);
    if (e.key === "Home") return "reset";
    return null;
  }
  /** The CSS's scale steps: whole percents from 10 to 100. */
  const DESIGN_SCALE_MIN = 10;
  /** The board's padding around a frame (px) and the room over it for the frame's label. */
  const DESIGN_PAD = 16, DESIGN_LABEL = 22;
  /**
   * How a frame of size `key` shows on a board of `board` {w, h} (its inner size, px): {w, h, scale, short}.
   * A device frame is the device's width, scaled down to the board's width (a whole percent, at most 100, at least 10);
   * its height is the device's, or what the board shows at that scale when it is taller (the page scrolls inside:
   * short true). "fit" is the board itself at 100 %.
   */
  function designFit(key, board) {
    const bw = Math.max(0, Math.floor(Number(board && board.w) || 0) - 2 * DESIGN_PAD);
    const bh = Math.max(0, Math.floor(Number(board && board.h) || 0) - 2 * DESIGN_PAD - DESIGN_LABEL);
    if (!Object.prototype.hasOwnProperty.call(DESIGN_SIZES, key)) return { w: Math.max(200, bw), h: Math.max(200, bh), scale: 100, short: false };
    const [w, h] = DESIGN_SIZES[key];
    const scale = bw > 0 ? Math.max(DESIGN_SCALE_MIN, Math.min(100, Math.floor((bw / w) * 100))) : 100;
    const room = bh > 0 ? Math.floor(bh / (scale / 100)) : h;
    return { w, h: Math.max(200, Math.min(h, room)), scale, short: room < h };
  }
  /** The page route of a version. */
  const designPageUrl = (sid, did, n) => `/api/sessions/${encodeURIComponent(sid)}/design/${encodeURIComponent(did)}/v/${Number(n)}/page`;
  const designListUrl = (sid) => `/api/sessions/${encodeURIComponent(sid)}/design`;
  /** A design's name from its id (h-<name> / a-<name>); "" when it is not one. */
  const designNameOf = (id) => (typeof id === "string" && /^[ha]-[a-z0-9][a-z0-9._-]{0,99}$/.test(id) ? id.slice(2) : "");
  /** A design name (src/design/limits.ts DESIGN_NAME). */
  const DESIGN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
  /**
   * The design a request names in `list` (GET …/design's designs): {design: id} that id; {name} an HTML design of that
   * name, else an Archify one; nothing: the newest change (the list's first). undefined when the list has none.
   */
  function designFind(list, want) {
    const ds = Array.isArray(list) ? list : [];
    const w = want && typeof want === "object" ? want : {};
    if (typeof w.design === "string") return ds.find((d) => d.id === w.design);
    if (typeof w.name === "string" && w.name) return ds.find((d) => d.id === `h-${w.name}`) || ds.find((d) => d.id === `a-${w.name}`);
    return ds[0];
  }
  /** The newest version's number of a design (0 without any). */
  const designNewest = (d) => (d && Array.isArray(d.versions) && d.versions.length ? Number(d.versions[d.versions.length - 1].n) || 0 : 0);
  /** The diagram of an Archify card (item.archify.artifact ".../<name>/<name>.html"): its name, or "". */
  function designArchifyName(artifact) {
    if (typeof artifact !== "string") return "";
    const m = /\/([a-z0-9][a-z0-9._-]{0,99})\/([a-z0-9][a-z0-9._-]{0,99})\.html$/.exec(artifact);
    return m && m[1] === m[2] && !m[1].includes("..") ? m[1] : "";
  }
  /** A local clock time ("14:05"), with the date when it is not today. */
  function designTime(at, now) {
    const d = new Date(Number(at) || 0), n = new Date(Number(now) || Date.now());
    const p2 = (x) => String(x).padStart(2, "0");
    const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    return d.toDateString() === n.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }
  const ORIGINS = ["pi", "edit", "restore", "import"];
  /** Who made a version: "Pi", "Edit", "Restore", "Import". */
  const designOrigin = (v) => t(`design.origin.${v && ORIGINS.includes(v.origin) ? v.origin : "pi"}`);
  /** A version's check mark: {status: pass | fail | skipped, text} or null (never checked). */
  function designCheck(v) {
    const s = v && v.check && v.check.status;
    return s === "pass" || s === "fail" || s === "skipped" ? { status: s, text: t(`design.check.${s}`) } : null;
  }
  /** A version's line: "v2 · 10:41 · Pi" (with "← v1" when it came from another version). */
  function designVersionLine(v, now) {
    if (!v) return "";
    const parts = [`v${Number(v.n) || 0}`, designTime(v.at, now), designOrigin(v)];
    if (Number.isInteger(v.from)) parts.push(t("design.fromVersion", { n: v.from }));
    return parts.join(" · ");
  }
  /** The picker's rows: [{value, label, hint, icon}] in the list's order (newest change first). */
  function designOptions(list) {
    return (Array.isArray(list) ? list : []).map((d) => ({
      value: d.id,
      label: typeof d.title === "string" && d.title ? d.title : d.name,
      hint: `${t(d.source === "archify" ? "design.src.archify" : "design.src.html")} · v${designNewest(d)}`,
      icon: d.source === "archify" ? "git-branch" : "code",
    }));
  }

  Object.assign(api, {
    DESIGN_SIZES, DESIGN_SPLIT, DESIGN_SCALE_MIN, designSizeKeys, designSizeChoice, designSplit, designSplitAt, designSplitKey, designFit,
    designPageUrl, designListUrl, designNameOf, designFind, designNewest, designArchifyName, designTime, designOrigin, designCheck, designVersionLine, designOptions,
    DESIGN_NAME_RE,
  });
})(typeof window !== "undefined" ? window : globalThis);
