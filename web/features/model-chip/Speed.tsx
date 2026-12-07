// The model menu's speed row (Stage 10.4s, D505; src/fast.ts): under the current model's thinking row when that model
// takes a service tier (its row's `fast`, CLIProxyAPI's pure Codex models) and a session is open: "Speed: Standard /
// Fast / Ultra Fast", the session's own (GET / POST /api/sessions/<id>/speed; a subagent, a team member, a fork start
// standard). A lazy chunk (./ModelChip.tsx lazyPart: the first screen does not carry it), drawn with the thinking row's
// classes (its buttons .mm-level too: a click stops here, the list's handler takes .mm-level as a thinking level).
// Turning it on says what it costs (the menu's message line).
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { models } from "./menu.ts";

const SPEEDS = ["standard", "fast", "ultrafast"] as const;
type T = ReturnType<typeof useT>;
/** A speed's word: "Fast" and "Ultra Fast" are the proxy's names (not translated). */
const word = (t: T, s: string) => (s === "fast" ? "Fast" : s === "ultrafast" ? "Ultra Fast" : t("fast.standard"));

/** The row (the open session's; none open: nothing — a speed needs a session). */
export default function SpeedRow({ locked }: { locked: boolean }): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  return sid ? <Row sid={sid} locked={locked} /> : null;
}

function Row({ sid, locked }: { sid: string; locked: boolean }): ReactNode {
  const t = useT();
  const [speed, setSpeed] = useState("");
  useEffect(() => {
    let live = true;
    setSpeed("");
    api(`/api/sessions/${sid}/speed`).then((r: any) => { if (live) setSpeed(SPEEDS.includes(r?.speed) ? r.speed : "standard"); }, () => { if (live) setSpeed("standard"); });
    return () => { live = false; };
  }, [sid]);
  const pick = async (s: string) => {
    if (s === speed) return;
    const was = speed;
    setSpeed(s);
    try {
      await api(`/api/sessions/${sid}/speed`, { method: "POST", body: JSON.stringify({ speed: s }) });
      models().setMsg(s === "standard" ? null : () => t("fast.hint", { speed: word(t, s) }));
    } catch (e: any) {
      setSpeed(was);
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
