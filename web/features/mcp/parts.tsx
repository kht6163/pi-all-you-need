// Settings > MCP's small pieces (Stage 8.2c): a labelled field, a button, a pill — app.d/mcp.js's mcpField, mcpBtn and
// mcpPill with the same markup. A button does nothing while a change is in flight (busy: disabled).
import type { ReactNode } from "react";
import { t } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { get } from "./store.ts";
import { mcpWhere } from "../../lib/mcp.ts";

/** (Stage 12.5b, D644) How the server's tools reach the model (tools.exposure; src/mcp/tools.ts deferPlan). */
export const exposureChoices = () => [["auto", t("mcp.exposeAuto")], ["inline", t("mcp.exposeInline")], ["deferred", t("mcp.exposeDeferred")]] as [string, string][];
/** A labelled field: the label (a span: the control names itself), the control, an optional hint. `wide`: across both columns. */
export function Field({ label, hint, hintKind, mono, wide, children }: { label: string; hint?: string; hintKind?: string; mono?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`field smc-field${wide ? " smc-field-wide" : ""}`}>
      <span className={`field-label${mono ? " smc-label-mono" : ""}`}>{label}</span>
      {children}
      {hint ? <p className={`field-hint${hintKind ? ` smc-hint-${hintKind}` : ""}`}>{hint}</p> : null}
    </div>
  );
}

export function Btn({ k, text, cls, run, icon, disabled, busy }: { k: string; text: string; cls: string; run: () => unknown; icon?: string; disabled?: boolean; busy: boolean }) {
  return (
    <button type="button" className={`btn btn-sm ${cls}`} data-ui-key={k} disabled={busy || !!disabled} onClick={() => { if (!get().busy) void run(); }}>
      {icon ? <Icon name={icon} /> : null}<span>{text}</span>
    </button>
  );
}

export function Pill({ text, kind }: { text: string; kind?: string }) {
  return <span className="badge smc-pill" data-kind={kind || undefined}>{text}</span>; // (9.8e, D462: a word, not a pill)
}

/** The transport pill: "stdio · host" / "HTTP · <class>", for a server of an SSH host "stdio · <host>" / "HTTP · via <host> · <class>". */
export function transportText(s: any, hosts: any[]): string {
  const w = mcpWhere(s, hosts);
  const net = t(`mcp.net.${s.http ? s.http.net : "public"}`);
  if (w) return s.transport === "http" ? t("mcp.viaHost", { host: w.host, net }) : t("mcp.tr.stdioOn", { host: w.host });
  return s.transport === "http" ? t("mcp.tr.httpNet", { net }) : t("mcp.tr.stdio");
}
/** A card's scope pill: global, a host's, a project's (with its host for a remote one). */
export function scopeText(s: any, hosts: any[]): string {
  const w = mcpWhere(s, hosts);
  if (s.scope === "host") return t("mcp.scope.host", { host: w ? w.host : "" });
  if (s.scope === "project") return w ? t("mcp.scope.remoteProject", { name: s.projectName || "", host: w.host }) : t("mcp.scope.project", { name: s.projectName || "" });
  return t("mcp.scope.global");
}
/** (Stage 7.7e, D407) A server of an SSH host that is installed there: a docker image. */
export const hostInstalls = (s: any): boolean => !!s.host && !!s.launch && s.launch.kind === "docker";
