// Two tool cards' parts of design mode (Stage 8.3l; a lazy chunk since Stage 8.8g2, D432 — the header's pill: ./Pill.tsx).
//   - The archify tool's card (Stage 3.8q, D157; src/archify-tool.ts): a finalize call's outcome (the diagram ready, or
//     which check did not pass), each gate's result, Preview (the delivered HTML in the file viewer's sandboxed
//     preview) and, with the design switch on, Open in Design (its diagram as a design of this session; the vanilla
//     page drew it as a second toolCard hook, 49).
//   - The design tool's card (Stage 4.0e; src/design/tool.ts): a save's or check's outcome, "v2 saved · check passed"
//     (or what the check found), and Open in Design (the canvas on that design and version; it marks the session).
// Every value is put in as text.
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { openViewer } from "../viewer/store.ts";
import { cv, dz, openDesign } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { designArchifyName } from "../../lib/design.ts";

const cur = (): string => page.currentSession() || "";

const ARC_GATES = ["validate", "deliver", "check", "browser-check"];
export type ArcItem = { name?: string; archify?: { status: string; type: string; artifact?: string; gates: Record<string, string> } };

export function ArchifyCard({ host, item }: { host: HTMLElement; item: ArcItem }) {
  const t = useT();
  const on = useStore(dz, (s) => s.on);
  const a = item.archify!;
  // (Stage 10.5h, D521) no browser on the server: delivered with every other gate passed and the browser gate skipped is done
  const ok = a.status === "pass" || (a.status === "skipped" && !!a.artifact && ["validate", "deliver", "check"].every((g) => a.gates[g] === "pass"));
  useLayoutEffect(() => { host.dataset.state = ok ? "pass" : "fail"; });
  const failed = ARC_GATES.find((g) => a.gates[g] && a.gates[g] !== "pass" && a.gates[g] !== "skipped");
  const name: string = a.artifact ? designArchifyName(a.artifact) : "";
  const stop = (e: { preventDefault(): void; stopPropagation(): void }) => { e.preventDefault(); e.stopPropagation(); };
  return (
    <>
      <p className="arc-status">{ok ? t("archify.card.ready", { type: a.type }) : failed ? t("archify.card.failed", { gate: failed }) : t("archify.card.notDone", { status: a.status })}</p>
      <ul className="arc-gates" aria-label={t("archify.card.gates")}>
        {ARC_GATES.filter((g) => a.gates[g]).map((g) => {
          const v = a.gates[g]!;
          return <li key={g} className="arc-gate" data-result={v === "pass" ? "pass" : v === "skipped" ? "skipped" : "fail"} title={v}>{g}</li>;
        })}
      </ul>
      {a.gates["browser-check"] === "skipped" ? <p className="arc-note">{t("archify.card.noBrowser")}</p> : null}
      {a.artifact ? <button type="button" className="btn btn-sm btn-primary arc-preview" onClick={(e) => { stop(e); openViewer(a.artifact!); }}>{t("archify.card.preview")}</button> : null}
      {name && on === true ? <button type="button" className="btn btn-sm btn-outline arc-design" data-name={name} onClick={(e) => { stop(e); void openDesign(cur(), { archify: name }); }}>{t("design.openIn")}</button> : null}
    </>
  );
}

export type DsgItem = { name?: string; design?: { action: string; design: string; name: string; version: number; added?: boolean; check?: { status: string; errors?: number; blocked?: number; overflow?: number } } };

export function DesignToolCard({ host, item }: { host: HTMLElement; item: DsgItem }) {
  const t = useT();
  const d = item.design!;
  const c = d.check;
  useLayoutEffect(() => { host.dataset.state = c ? c.status : "none"; });
  const what = d.action === "check" ? t("design.card.checked", { n: d.version }) : d.added === false ? t("design.card.same", { n: d.version }) : t("design.card.saved", { n: d.version });
  const verdict = !c ? "" : c.status === "pass" ? t("design.card.pass") : c.status === "fail" ? t("design.card.fail") : t("design.card.skipped");
  return (
    <>
      <p className="dsg-status">{verdict ? `${what} · ${verdict}` : what}</p>
      <p className="dsg-name">{d.name}</p>
      {c && c.status === "fail" ? <p className="dsg-issues">{t("design.card.issues", { errors: c.errors, blocked: c.blocked, overflow: c.overflow })}</p> : null}
      {/* Open in Design: the canvas on that design and version (it marks the session too) */}
      <button type="button" className="btn btn-sm btn-primary dsg-open" onClick={(e) => { e.preventDefault(); e.stopPropagation(); const s = cur(); if (s) void openDesign(s, { design: d.design, version: d.version, mark: true }); }}>{t("design.card.open")}</button>
    </>
  );
}
