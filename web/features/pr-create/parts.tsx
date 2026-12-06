// PR create's band part (Stage 9.9f; lazy, with the Changes tab): "Create PR", a text button (want 0: never the band's
// one filled button, mockup d4), shown while the switch "pr-create" is on — GET /pr asked when the tab draws the band
// for a session and again when its list is read again (git only on the server, no gh).
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { useFootPrimary, type FootProps } from "../changes/slots.ts";
import { prInfo } from "../../lib/pr-create.ts";
import { startPr } from "./store.ts";

export default function PrCreateBar({ sid, data }: FootProps) {
  const t = useT();
  const [on, setOn] = useState(false);
  useFootPrimary("pr-create", 0);
  useEffect(() => {
    let live = true;
    if (!sid) { setOn(false); return; }
    api(`/api/sessions/${encodeURIComponent(sid)}/pr`).then((r) => { if (live) setOn(!!prInfo(r)?.enabled); }, () => { if (live) setOn(false); });
    return () => { live = false; };
  }, [sid, data]);
  if (!on) return null;
  return <button type="button" id="pcr-open" className="btn" onClick={() => { void startPr(sid); }}>{t("prCreate.button")}</button>;
}
