// The model menu's speed row (Stage 10.4s, D505; src/fast.ts): under the current model's thinking row when that model
// takes a service tier (its row's `fast`, CLIProxyAPI's pure Codex models) and a session is open: "Speed: Standard /
// Fast / Ultra Fast", the session's own (GET / POST /api/sessions/<id>/speed; a subagent, a team member, a fork start
// standard). A lazy chunk (./ModelChip.tsx lazyPart: the first screen does not carry it), drawn with the thinking row's
// classes (its buttons .mm-level too: a click stops here, the list's handler takes .mm-level as a thinking level).
// Turning it on says what it costs (the menu's message line).
// (Stage 10.4y, D509) The chip says it too (ChipSpeed: "· Fast" / "· Ultra Fast" beside the level, in its muted words, the
// menu's names), drawn from here when the chip's model is a Fast one: the session's speed read once per session and
// shared with the row (`known`), so a pick shows on the chip at once.
import { useEffect, useState, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { api, latest } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { models } from "./menu.ts";

const SPEEDS = ["standard", "fast", "ultrafast"] as const;
type T = ReturnType<typeof useT>;
/** A speed's word: "Fast" and "Ultra Fast" are the proxy's names (not translated). */
const word = (t: T, s: string) => (s === "fast" ? "Fast" : s === "ultrafast" ? "Ultra Fast" : t("fast.standard"));

/** The open session's speed as last read or set (the chip and the row). */
const known = createStore<{ sid: string; speed: string }>(() => ({ sid: "", speed: "" }));
const useKnown = (sid: string) => useStore(known, (s) => (s.sid === sid ? s.speed : ""));
/**
 * (Stage 11.6c, RV2 #8) The reads (a pick sets known: the reads asked before it are not taken) and the picks (a pick's
 * answer sets known again: a read asked while it was saved may have read the old speed).
 */
const reads = latest(), picks = latest();
const setKnown = (sid: string, speed: string) => { if (stores().session.getState().sid === sid) { reads.bump(); known.setState({ sid, speed }); } };
/** Reads a session's speed into `known` (still the open session's); a failure reads as standard. */
const read = (sid: string): Promise<unknown> => {
  const fresh = reads.ask();
  return api(`/api/sessions/${sid}/speed`).then((r: any) => (SPEEDS.includes(r?.speed) ? r.speed : "standard"), () => "standard")
    .then((speed: string) => { if (fresh() && stores().session.getState().sid === sid) known.setState({ sid, speed }); });
};

/** The chip's "· Fast" / "· Ultra Fast" (standard or not read yet: nothing). */
function ChipSpeed(): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid) || "";
  const speed = useKnown(sid);
  useEffect(() => { if (sid && known.getState().sid !== sid) void read(sid); }, [sid]);
  return speed === "fast" || speed === "ultrafast" ? <span className="mc-think mc-speed">{`· ${speed === "fast" ? "Fast" : "Ultra Fast"}`}</span> : null;
}

/** The row (the open session's; none open: nothing — a speed needs a session); `chip`: the chip's words instead. */
export default function SpeedRow({ locked, chip }: { locked?: boolean; chip?: boolean }): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  return chip ? <ChipSpeed /> : sid ? <Row sid={sid} locked={!!locked} /> : null;
}

function Row({ sid, locked }: { sid: string; locked: boolean }): ReactNode {
  const t = useT();
  const known0 = useKnown(sid);
  const [ready, setReady] = useState(false);
  const speed = ready ? known0 : "";
  useEffect(() => {
    let live = true;
    setReady(false);
    void read(sid).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [sid]);
  const pick = async (s: string) => {
    if (!speed || s === speed) return;
    const was = speed, last = picks.ask();
    setKnown(sid, s);
    try {
      await api(`/api/sessions/${sid}/speed`, { method: "POST", body: JSON.stringify({ speed: s }) });
      if (last()) setKnown(sid, s);
      models().setMsg(s === "standard" ? null : () => t("fast.hint", { speed: word(t, s) }));
    } catch (e: any) {
      if (last()) setKnown(sid, was);
      models().setMsg(() => t("model.change_failed", { error: String(e?.message || e) }), "error");
    }
  };
  return (
    <div className="mm-think mm-speed" role="group" aria-label={t("fast.speed")}>
      <span className="mm-think-h">{t("fast.speed")}</span>
      {SPEEDS.map((s) => <button key={s} type="button" className="seg-btn mm-level mm-speed-btn" data-speed={s} aria-pressed={s === speed} disabled={locked || !speed} onClick={(e) => { e.stopPropagation(); void pick(s); }}>{word(t, s)}</button>)}
    </div>
  );
}
