// (Stage 8.8w2, D432) What the first screen takes of running.ts (the names the page's eager modules read: a zone's name;
// Stage 8.8w3: runningView and runningTake are running.ts's again, the running store's requests being lazy), apart, so the
// bundle's main chunk does not hold the rest of running.ts (a chunk takes a module whole); running.ts imports these back and
// exports them as before.

// ---- a time zone's wall clock (src/when.ts wallClock / zonedMoment, as the server computes a repeat's next time) ----
const formats = new Map();
/** One Intl.DateTimeFormat per locale and options (making one costs far more than using it). */
export function fmt(locale: any, o: any) {
  const k = `${locale || ""}|${JSON.stringify(o)}`;
  let f = formats.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(locale || undefined, o);
    if (formats.size > 200) formats.clear();
    formats.set(k, f);
  }
  return f;
}
/** A time zone's short name at a moment ("UTC", "EST", "GMT+1"), "" when it is this browser's own (`here`); the zone itself when Intl has none. */
export function runningZoneName(zone: any, at: any, here: any) {
  if (!zone || zone === here) return "";
  try { return (fmt("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(at)).find((p: any) => p.type === "timeZoneName") || {}).value || zone; }
  catch { return zone; }
}
/** (Stage 8.8w2) index.ts's install (running.ts's install puts the names on the object). */
export function install(_root: any): void {
}
