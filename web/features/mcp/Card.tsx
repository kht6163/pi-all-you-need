// Settings > MCP's server cards (Stage 3.7h, D142; wave 7.6; React since Stage 8.2c): name, scope, transport (stdio ·
// host / HTTP · class, a host's server where it runs), warnings, its status (lib mcpStatus, live from `event: mcp`), what
// runs (the command line or the origin), the approval, install and secrets lines, and its buttons; "⋯" opens the rest
// (install and updates, approval revoke, the unattended / masking / instructions switches, the tools with their change
// badges and diffs, the log, restart, delete). Edit turns the card into a form (the draft keeps what is typed; a secret's
// field is a password input that is never filled with a value). Every string a server sends is text.
import { Fragment, type KeyboardEvent, type ReactNode } from "react";
import { t } from "../../core/i18n.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import * as A from "./actions.ts";
import { Btn, Field, hostInstalls, Pill, scopeText, transportText } from "./parts.tsx";
import { get, loadLog, redraw, scopeNow, type McpState } from "./store.ts";
import { fullTime } from "../../lib/core-sessions.ts";
import { mcpNeedsReapproval, MCP_LIMIT_RANGES, mcpApprovalLine, mcpApprovalPending, mcpClip, mcpEffectiveText, mcpErrorText, mcpInstallLine, mcpSecretsLine, mcpStatus, mcpToolPattern, mcpToolPlain, mcpVersionExact, mcpVisible, mcpWhere } from "../../lib/mcp.ts";

const enc = encodeURIComponent;
const on = (v: boolean) => [[true, t("mcp.on")], [false, t("mcp.offWord")]] as [boolean, string][];
const unattendedChoices = () => [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]] as [boolean, string][];
/** (Stage 9.6f, D453) auto (initialize first) or the stateless revision only. */
const protocolChoices = () => [["auto", t("mcp.protocolAuto")], ["2026-07-28", "2026-07-28"]] as [string, string][];

/** The instance a card shows: this project's (or the shared one) in a project's view, else the first. */
function instOf(s: any) {
  const pid = scopeNow();
  if (pid) return s.instances.find((i: any) => i.project === pid) || s.instances.find((i: any) => i.project === null) || null;
  return s.instances.find((i: any) => i.project === null) || s.instances[0] || null;
}
function toolCount(s: any, inst: any): string {
  const n = inst && typeof inst.tools === "number" ? inst.tools : s.tools.list.filter((x: any) => !x.disabled).length;
  return n || s.tools.list.length ? t("mcp.tools", { count: n }) : "";
}

export function Card({ s, st }: { s: any; st: McpState }) {
  if (st.draft && st.draft.id === s.id) return <EditForm s={s} st={st} />;
  const d = st.data;
  const inst = instOf(s);
  const status = mcpStatus(s, inst, !!d.enabled);
  const w = mcpWhere(s, d.hosts);
  const changed = s.tools.list.filter((x: any) => x.state === "changed" || x.state === "new").length;
  const hint = cardHint(s, status, inst, d);
  return (
    <section className="card st-card smc-card" data-mcp-id={s.id} data-tone={status.tone} data-attn={mcpApprovalPending(s) || s.opts.reachesHome ? "" : undefined} aria-labelledby={`smc-h-${s.id}`}>
      <div className="smc-card-head">
        <h4 className="card-title smc-name" id={`smc-h-${s.id}`}>{s.name}</h4>
        <Pill text={scopeText(s, d.hosts)} />
        <Pill text={transportText(s, d.hosts)} />
        {/* (wave 7.6) its SSH host failed or stopped trying: why */}
        {w && w.state ? <Pill text={t("mcp.hostState", { state: t(`mcp.hostSt.${w.state}`) })} kind="danger" /> : null}
        {s.opts.reachesHome ? <Pill text={t("mcp.reachesHome")} kind="danger" /> : null}
        {["allowInstallScripts", "allowBuild", "allowRepoHooks"].filter((k) => s.opts[k]).map((k) => <Pill key={k} text={t(`mcp.ap.o.${k}`)} kind="warn" />)}
        {s.warnings.map((x: string) => <Pill key={x} text={t(`mcp.warnShort.${x}`)} kind={x === "shared_global" || x === "shared_host" ? "" : "warn"} />)}
        {changed ? <Pill text={t("mcp.toolsChanged", { count: changed })} kind="accent" /> : null}
        <span className="smc-spacer" />
        <span className="smc-status" data-tone={status.tone}>
          <span className="smc-dot" />
          <span className="smc-status-text">{[status.text, status.tone === "ok" ? toolCount(s, inst) : "", status.stale ? t("mcp.st.stale") : ""].filter(Boolean).join(" · ")}</span>
        </span>
      </div>
      <code className="smc-line">{mcpVisible(s.launch ? s.launch.display : s.http ? s.http.origin : "")}</code>
      {s.transport === "stdio" && s.launch ? (
        <p className="smc-run"><span className="smc-run-k">{t("mcp.cwd")}</span><span>{t(s.launch.cwd === "project" ? "mcp.cwdProject" : "mcp.cwdNeutral")}</span></p>
      ) : null}
      <MetaLine s={s} inst={inst} />
      {hint ? <p className="field-hint smc-card-hint">{hint}</p> : null}
      <Actions s={s} inst={inst} status={status} st={st} />
      {st.open.has(s.id) ? <Detail s={s} inst={inst} st={st} /> : null}
    </section>
  );
}

/** The line under the command: approval (shield + hash), install, tools, secrets. */
function MetaLine({ s, inst }: { s: any; inst: any }) {
  const ap = mcpApprovalLine(s);
  const inl = mcpInstallLine(s);
  const tools = toolCount(s, inst);
  const sec = mcpSecretsLine(s);
  return (
    <p className="field-hint smc-meta">
      <span className="smc-ap" data-state={ap.state}>
        <Icon name={ap.state === "approved" ? "shield-check" : ap.state === "needed" ? "alert" : "check"} /><span>{ap.text}</span>
        {ap.hash ? <code className="smc-hash">{ap.hash}</code> : null}
      </span>
      {inl.text ? <span className="smc-inst">{inl.text}</span> : null}
      {tools ? <span>{tools}</span> : null}
      {sec.text ? (
        <span className="smc-secrets">
          {sec.items.map((it: any, i: number) => (
            <Fragment key={i}>{i ? ", " : null}<span className="smc-secret" data-state={it.state}>
              <span className="smc-mono">{it.kind === "bearer" ? t("mcp.sec.bearer") : it.name}</span><span className="smc-secret-dot" /><span>{t(`mcp.sec.${it.state}`)}</span>
            </span></Fragment>
          ))}
        </span>
      ) : null}
      {s.unattended ? <span>{t("mcp.unattendedOn")}</span> : null}
    </p>
  );
}

function cardHint(s: any, st: any, inst: any, d: any): string {
  if (st.id === "needs_approval") return t(s.transport === "http" ? "mcp.hint.approveRemote" : "mcp.hint.approve");
  if (st.id === "needs_value") return t("mcp.hint.needsValue");
  // (Stage 7.7e, D407: a docker server of an SSH host is installed there, as here)
  if (st.id === "needs_install") return t(s.host && !hostInstalls(s) ? "mcp.hint.remotePin" : "mcp.hint.install");
  if (st.id === "ssh_off") return t("mcp.hint.sshOff");
  if (st.id === "install_failed" && s.install.error) return mcpClip(s.install.error, 300);
  // (Stage 3.7r) never listed: no session has its tools until [Test] (one of this project's shadowing a global server: none of that name)
  const notListed = () => {
    const shadows = s.scope === "project" && Array.isArray(d.effective) && d.effective.some((e: any) => e.id === s.id && e.shadows);
    return t(shadows ? "mcp.hint.shadowsEmpty" : "mcp.hint.notListed");
  };
  if (st.id === "not_listed") return notListed();
  // the server's own sentence only from a public remote server (design §6.2-9; a host process's text stays in the log)
  const own = (st.id === "error" || st.id === "closed") && inst && inst.error && inst.error.text && s.http && s.http.net === "public" ? mcpClip(inst.error.text, 300) : "";
  // (Stage 3.7u) a start that failed on a server never listed: the hint still says no session has its tools until [Test]
  const failed = ["error", "closed", "backoff", "broken"].includes(st.id) && !s.tools.at && !s.tools.list.length;
  return [own, failed ? notListed() : ""].filter(Boolean).join(" ");
}

/** A card's buttons: on / off, then what the state allows (approve, install, test, start / stop, check updates, edit, ⋯). */
function Actions({ s, inst, status, st }: { s: any; inst: any; status: any; st: McpState }) {
  const busy = st.busy, id = enc(s.id);
  const needs = mcpApprovalPending(s);
  const running = inst && (inst.state === "ready" || inst.state === "starting");
  // (wave 7.6: nothing is installed on an SSH host, D400 — Stage 7.7e, D407: but a docker image, pulled there)
  const pkg = s.launch && s.launch.kind !== "command" && (!s.host || hostInstalls(s));
  const more: ReactNode[] = [];
  if (!needs && s.enabled && st.data.enabled) {
    if (status.id === "needs_install" && pkg) more.push(<Btn key="i" k={`install:${s.id}`} text={t("mcp.install")} cls="btn-primary" run={() => A.install(s)} busy={busy} />);
    // (Stage 3.7r) an install that failed is tried again as it is (the same approval)
    else if (status.id === "install_failed" && pkg && s.status.config === "needs_install") more.push(<Btn key="i" k={`install:${s.id}`} text={t("mcp.installRetry")} cls="btn-primary" run={() => A.install(s)} busy={busy} />);
    else if (status.id !== "installing") {
      more.push(<Btn key="t" k={`test:${s.id}`} text={t("mcp.test")} cls="btn-outline" run={() => A.test(s)} busy={busy} />);
      more.push(running ? <Btn key="r" k={`stop:${s.id}`} text={t("mcp.stop")} cls="btn-outline" run={() => A.run(s, "stop")} busy={busy} />
        : <Btn key="r" k={`start:${s.id}`} text={t("mcp.start")} cls="btn-outline" run={() => A.run(s, "start")} busy={busy} />);
    }
  }
  const isOpen = st.open.has(s.id);
  return (
    <div className="smc-actions">
      <UiSeg uiKey={`on:${s.id}`} label={t("mcp.onOff", { name: s.name })} choices={[[true, t("mcp.on")], [false, t("mcp.offWord")]]} value={!!s.enabled} disabled={busy}
        onPick={(v) => A.change(`/api/mcp/${id}/enable`, "POST", { on: v }, () => t(v ? "mcp.turnedOn" : "mcp.turnedOff", { name: s.name }))} />
      <span className="smc-spacer" />
      {more}
      {/* (npm and PyPI: their registries answer a newest version; docker has no lookup; Stage 10.4c, D500: one without an
          exact version runs the newest at every start, nothing to check — its install line says so) */}
      {/* (Stage 10.5v, D522) a docker image written with a tag: [Check for updates] pulls it again (the next start runs it) */}
      {!needs && s.launch && ((s.launch.kind === "docker" && !s.launch.digest && (!s.host || hostInstalls(s))) || (["npm", "pypi"].includes(s.launch.kind) && mcpVersionExact(s.launch.kind, s.launch.version))) ? <Btn k={`check:${s.id}`} text={t("mcp.check")} cls="btn-outline" run={() => A.checkUpdate(s)} busy={busy} /> : null}
      <Btn k={`edit:${s.id}`} text={t("mcp.edit")} cls="btn-outline" run={() => A.startEdit(s)} busy={busy} />
      {needs ? <Btn k={`approve:${s.id}`} text={t(s.enabled ? "mcp.approve" : "mcp.approveOn")} cls="btn-primary" run={() => A.approve(s, !s.enabled)} busy={busy} /> : null}
      <button type="button" className="icon-btn smc-more" data-ui-key={`more:${s.id}`} aria-expanded={String(isOpen) as "true" | "false"} aria-label={t("mcp.more", { name: s.name })} title={t("mcp.moreTitle")}
        onClick={() => { const o = get().open; if (o.has(s.id)) o.delete(s.id); else o.add(s.id); redraw(); }}><Icon name="more" /></button>
    </div>
  );
}

/** <details> that remembers being open across draws (`<id>:<what>`), calling `onOpen` when it opens. */
function DetailsBox({ k, summary, onOpen, st, children }: { k: string; summary: string; onOpen?: () => void; st: McpState; children: ReactNode }) {
  return (
    <details className="smc-details" open={st.details.has(k)} onToggle={(e) => {
      const open = e.currentTarget.open, ds = get().details;
      if (open === ds.has(k)) return;
      if (open) { ds.add(k); onOpen?.(); } else { ds.delete(k); if (k.endsWith(":log")) get().logs.delete(k.slice(0, -4)); }
      redraw();
    }}>
      <summary className="smc-summary">{summary}</summary>
      {children}
    </details>
  );
}

/** The card's "⋯" part: install and updates, approval, the switches, the tools, the log, restart / delete. */
function Detail({ s, inst, st }: { s: any; inst: any; st: McpState }) {
  const busy = st.busy, id = enc(s.id);
  const inl: any = s.launch ? mcpInstallLine(s) : null;
  const ap = mcpApprovalLine(s);
  // (wave 7.6) a server of an SSH host: its program pin is trusted again, also when it has none; (Stage 7.7e) a docker
  // one's needs_install is its image's (Install), its docker program's change is pin_changed
  // (Stage 10.4c, D500) an npm / PyPI server without an exact version: no install, its npx / uvx pin is trusted like a command's
  const loose = s.launch && ["npm", "pypi"].includes(s.launch.kind) && !mcpVersionExact(s.launch.kind, s.launch.version);
  // (Stage 10.5v, D522) here only a command server's own files are pinned (npx, uvx and docker are found at every start)
  const trust = s.launch && (s.host ? (hostInstalls(s) ? ["pin_changed"] : ["pin_changed", "needs_install"]).includes(s.status.config) : s.launch.kind === "command" && s.status.config === "pin_changed");
  const reinstall = s.launch && ["npm", "pypi", "docker"].includes(s.launch.kind) && !loose && (!s.host || hostInstalls(s));
  const save = (field: string, v: boolean | string) => A.change(`/api/mcp/${id}`, "POST", { rev: s.rev, [field]: v }, () => t("mcp.saved", { name: s.name }));
  return (
    <div className="smc-detail">
      <div className="smc-detail-grid">
        <div className="smc-dcol">
          {s.launch ? (
            <>
              <span className="field-label">{t("mcp.installLabel")}</span>
              <span className="smc-detail-text">{inl.text || t("mcp.inst.none")}</span>
              {inl.update && inl.latest && s.launch.kind !== "docker" ? <Btn k={`update:${s.id}`} text={t("mcp.updateTo", { version: inl.latest })} cls="btn-outline" run={() => A.update(s, inl.latest)} busy={busy} /> : null}
              {inl.update ? <p className="field-hint">{t("mcp.updateHint")}</p> : null}
              {reinstall || trust ? (
                <div className="smc-btns">
                  {reinstall ? <Btn k={`reinstall:${s.id}`} text={t("mcp.reinstall")} cls="btn-ghost" run={() => A.seqBump(s, "reinstall")} busy={busy} /> : null}
                  {trust ? <Btn k={`trust:${s.id}`} text={t("mcp.trust")} cls="btn-ghost" run={() => A.seqBump(s, "trust")} busy={busy} /> : null}
                </div>
              ) : null}
            </>
          ) : null}
          <span className="field-label">{t("mcp.approvalLabel")}</span>
          <div className="smc-btns">
            <span className="smc-detail-text">{ap.hash ? `${ap.text} · ${ap.hash}` : ap.text}</span>
            {ap.state === "approved" ? <Btn k={`revoke:${s.id}`} text={t("mcp.revoke")} cls="btn-ghost" run={() => A.revoke(s)} busy={busy} /> : null}
            {ap.state === "needed" ? <Btn k={`approve2:${s.id}`} text={t("mcp.approve")} cls="btn-outline" run={() => A.approve(s, false)} busy={busy} /> : null}
          </div>
        </div>
        {/* the switches (saved at once: an edit of only that field) */}
        <div className="smc-dcol">
          <span className="field-label">{t("mcp.unattended")}</span>
          <UiSeg uiKey={`unatt:${s.id}`} label={t("mcp.unattended")} choices={unattendedChoices()} value={!!s.unattended} onPick={(v) => save("unattended", v)} disabled={s.opts.reachesHome || busy} />
          {s.opts.reachesHome ? <p className="field-hint">{t("mcp.unattendedHome")}</p> : null}
          <span className="field-label">{t("mcp.mask")}</span>
          <UiSeg uiKey={`mask:${s.id}`} label={t("mcp.mask")} choices={on(true)} value={!!s.maskPatterns} onPick={(v) => save("maskPatterns", v)} disabled={busy} />
          <span className="field-label">{t("mcp.instructions")}</span>
          <UiSeg uiKey={`instr:${s.id}`} label={t("mcp.instructions")} choices={on(true)} value={!!s.instructions} onPick={(v) => save("instructions", v)} disabled={busy} />
          <span className="field-label">{t("mcp.protocol")}</span>
          <UiSeg uiKey={`proto:${s.id}`} label={t("mcp.protocol")} choices={protocolChoices()} value={s.protocol === "2026-07-28" ? "2026-07-28" : "auto"} onPick={(v) => save("protocol", v)} disabled={busy} />
        </div>
      </div>
      {s.scope === "global" && s.transport === "stdio" ? <p className="field-hint">{t("mcp.sharedNote")}</p> : null}
      <DetailsBox k={`${s.id}:tools`} summary={s.tools.list.length ? t("mcp.toolsN", { count: s.tools.list.length }) : t("mcp.toolsNone")} st={st}>
        <div className="smc-tools">
          {!s.tools.list.length ? <p className="field-hint">{t("mcp.toolsNotYet")}</p> : null}
          {s.tools.list.map((x: any, i: number) => <ToolRow key={x.name} s={s} x={x} i={i} st={st} />)}
          {s.tools.at ? <p className="field-hint">{t("mcp.toolsAt", { when: fullTime(s.tools.at) })}</p> : null}
        </div>
      </DetailsBox>
      <LogBox s={s} st={st} />
      <div className="smc-actions smc-foot">
        <span className="smc-spacer" />
        {inst && inst.state === "ready" ? <Btn k={`restart:${s.id}`} text={t("mcp.restart")} cls="btn-outline" run={() => A.run(s, "restart")} busy={busy} /> : null}
        <Btn k={`delete:${s.id}`} text={t("mcp.delete")} cls="btn-outline danger" run={() => A.remove(s)} busy={busy} />
      </div>
    </div>
  );
}

/** A tool: its name, badges (hints: read-only / destructive / outside; changed / new), description (300), the switches. */
export function ToolRow({ s, x, i, st }: { s: any; x: any; i: number; st: McpState }) {
  const busy = st.busy;
  const nameId = `smc-tool-${s.id}-${i}`;
  const key = `${s.id}:${x.name}`;
  const fresh = x.state === "changed" || x.state === "new";
  // (each checkbox is described by its tool's name). A stored prefix pattern (`x*`) that covers the tool decides it, and
  // a name that is not a plain name (`re*`: stored, it would be a pattern for other tools) cannot be stored: the box is
  // off-limits and one full-width note under the row says why
  const plain = mcpToolPlain(x.original);
  const roBy = plain ? mcpToolPattern(s.tools.readOnly, x.original) : null, offBy = plain ? mcpToolPattern(s.tools.disabled, x.original) : null;
  const notes = plain ? [offBy ? t("mcp.tool.offByPattern", { pattern: mcpVisible(offBy) }) : "", roBy ? t("mcp.tool.planByPattern", { pattern: mcpVisible(roBy) }) : ""].filter(Boolean) : [t("mcp.tool.notPlain")];
  const noteId = `${nameId}-note`;
  const describedBy = notes.length ? `${nameId} ${noteId}` : nameId;
  const diffOn = st.diffs.has(key);
  return (
    <div className="smc-tool" data-state={x.state}>
      <code className="smc-tool-name" id={nameId}>{x.name}</code>
      {x.state === "changed" ? <Pill text={t("mcp.tool.changed")} kind="accent" /> : null}
      {x.state === "new" ? <Pill text={t("mcp.tool.new")} kind="accent" /> : null}
      {x.state === "schema_rejected" ? <Pill text={t("mcp.tool.rejected")} kind="danger" /> : null}
      {x.state === "duplicate" ? <Pill text={t("mcp.tool.duplicate")} kind="warn" /> : null}
      {x.scriptOnly ? <Pill text={t("mcp.tool.scriptOnly")} kind="warn" /> : null}
      {x.readOnlyHint ? <Pill text={t("mcp.tool.readOnlyHint")} /> : null}
      {x.destructiveHint ? <Pill text={t("mcp.tool.destructive")} /> : null}
      {x.openWorldHint ? <Pill text={t("mcp.tool.outside")} /> : null}
      <span className="smc-tool-desc" title={x.original !== x.name ? x.original : undefined}>{mcpClip(x.description, 300)}</span>
      {x.state === "schema_rejected" && x.reason ? <span className="field-hint">{mcpClip(x.reason, 200)}</span> : null}
      {x.scriptOnly ? <span className="field-hint smc-tool-scripts">{t("mcp.tool.scriptOnlyWhy", { property: mcpClip(x.scriptOnly.property, 80) })}</span> : null}
      {fresh && x.previous ? <Btn k={`diff:${key}`} text={t(diffOn ? "mcp.tool.hideDiff" : "mcp.tool.diff")} cls="btn-ghost" busy={busy} run={() => { const ds = get().diffs; if (ds.has(key)) ds.delete(key); else ds.add(key); redraw(); }} /> : null}
      {fresh ? <Btn k={`ack:${key}`} text={t("mcp.tool.ack")} cls="btn-ghost" busy={busy} run={() => A.change(`/api/mcp/${enc(s.id)}/tools/ack`, "POST", { names: [x.name] }, () => t("mcp.tool.acked"))} /> : null}
      {x.state !== "schema_rejected" && x.state !== "duplicate" ? (
        <>
          <UiCheck uiKey={`ro:${key}`} label={t("mcp.tool.planOk")} checked={!!x.readOnly} onChange={(v) => A.toolFilter(s, x, "readOnly", v)} disabled={!plain || !!roBy || busy} describedBy={describedBy} />
          <UiCheck uiKey={`use:${key}`} label={t("mcp.tool.use")} checked={!x.disabled} onChange={(v) => A.toolFilter(s, x, "disabled", !v)} disabled={!plain || !!offBy || busy} describedBy={describedBy} />
          {notes.length ? <p className="field-hint smc-tool-note" id={noteId}>{notes.join(" · ")}</p> : null}
        </>
      ) : null}
      {diffOn && x.previous ? (
        <div className="smc-diff">
          <span className="field-label">{t("mcp.tool.before")}</span><p className="smc-diff-old">{mcpClip(x.previous.description, 300)}</p>
          <span className="field-label">{t("mcp.tool.now")}</span><p className="smc-diff-new">{mcpClip(x.description, 300)}</p>
          {x.previous.schemaChanged ? <p className="field-hint">{t("mcp.tool.schemaChanged")}</p> : null}
          <p className="field-hint">{t("mcp.tool.offered")}</p>
        </div>
      ) : null}
    </div>
  );
}

function LogBox({ s, st }: { s: any; st: McpState }) {
  const got = st.logs.get(s.id);
  const inst = instOf(s);
  return (
    <DetailsBox k={`${s.id}:log`} summary={t("mcp.log")} onOpen={() => void loadLog(s)} st={st}>
      <div className="smc-log">
        {inst && inst.error ? <p className="smc-log-error">{[mcpErrorText(inst.error.code, s, inst), s.http && s.http.net === "public" ? mcpClip(inst.error.text, 300) : ""].filter(Boolean).join(" — ")}</p> : null}
        {got === "loading" || got === undefined ? <p className="field-hint">{t("mcp.loading")}</p>
          : got === "failed" ? <p className="field-hint">{t("mcp.logFailed")}</p>
          : (
            <>
              {!got.stderr.length && !got.install ? <p className="field-hint">{t("mcp.logEmpty")}</p> : null}
              {got.stderr.length ? <pre className="smc-pre">{got.stderr.join("\n")}</pre> : null}
              {got.install ? <><span className="field-label">{t("mcp.installOut")}</span><pre className="smc-pre">{got.install}</pre></> : null}
            </>
          )}
      </div>
    </DetailsBox>
  );
}

// ---- the edit form (one card at a time; the draft keeps what is typed)
function EditForm({ s, st }: { s: any; st: McpState }) {
  const d = st.draft, busy = st.busy;
  const ch = (f: () => void) => { f(); redraw(); };
  const renamed = d.name.trim() !== s.name;
  const nameHint = renamed ? t("mcp.renameWarn") : t("mcp.nameHint", { name: (d.name.trim() || s.name).replace(/-/g, "_") });
  const kind = s.launch ? s.launch.kind : "command";
  const optList = [...(kind === "npm" ? ["allowInstallScripts"] : []), ...(kind === "pypi" ? ["allowBuild"] : []), "allowRepoHooks", "reachesHome"];
  // Enter in a text field saves (a <div>, not a <form>: a browser takes a form with a name field and a password field for a login)
  const enter = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = e.target as HTMLInputElement;
    if (e.key === "Enter" && !e.nativeEvent.isComposing && n.tagName === "INPUT" && n.type !== "checkbox") { e.preventDefault(); if (!get().busy) void A.saveEdit(s); }
  };
  return (
    <div className="card st-card smc-card smc-editing" data-mcp-id={s.id} onKeyDown={enter}>
      <h4 className="card-title">{t("mcp.editTitle", { name: s.name })}</h4>
      <div className="smc-grid">
        <Field label={t("mcp.name")} hint={nameHint} hintKind={renamed ? "warn" : ""}>
          <UiInput uiKey="e:name" label={t("mcp.name")} value={d.name} onInput={(v) => ch(() => { d.name = v; })} disabled={busy} />
        </Field>
        {s.transport === "stdio" ? (
          <Field label={t("mcp.line")} hint={t("mcp.lineHint")} wide>
            <UiInput uiKey="e:line" label={t("mcp.line")} value={A.shownLine(s, d)} mono lead="terminal" onInput={(v) => ch(() => { d.line = v; })} disabled={busy} />
          </Field>
        ) : null}
        {s.transport === "stdio" && A.versioned(s) && typeof d.version === "string" ? (
          // (Stage 10.4n) the add form's version field: empty = the newest at every start, an exact one pinned (a change:
          // approval again); [Find latest version] the saved package's newest
          <Field label={t("mcp.version")} hint={mcpVersionExact(s.launch.kind, d.version.trim()) ? t("mcp.versionHint") : t("mcp.versionUnpinned")}>
            <div className="smc-inline">
              <UiInput uiKey="e:version" label={t("mcp.version")} value={d.version} mono cls="smc-ver" placeholder={t("mcp.unpinned")} onInput={(v) => ch(() => { d.version = v; })} disabled={busy} />
              <Btn k="e:latest" text={t("mcp.findLatest")} cls="btn-ghost" icon="search" run={() => A.findLatestEdit(s)} busy={busy} />
            </div>
          </Field>
        ) : null}
        {s.transport === "stdio" ? null : (
          <Field label={t("mcp.url")} hint={t("mcp.urlHint", { origin: s.http ? s.http.origin : "" })} wide>
            <UiInput uiKey="e:url" label={t("mcp.url")} value={d.url} mono lead="globe" placeholder={t("mcp.urlKeep")} onInput={(v) => ch(() => { d.url = v; })} disabled={busy} />
          </Field>
        )}
      </div>
      {s.transport === "stdio" ? <EnvRows d={d} busy={busy} /> : <HeaderRows d={d} busy={busy} />}
      {s.transport === "stdio" ? (
        <>
          <div className="smc-grid">
            <Field label={t("mcp.passEnv")} hint={t("mcp.passEnvHint")}>
              <UiInput uiKey="e:pass" label={t("mcp.passEnv")} value={d.passEnv} mono placeholder="LANG, TZ" onInput={(v) => ch(() => { d.passEnv = v; })} disabled={busy} />
            </Field>
            {s.scope === "project" ? (
              <Field label={t("mcp.cwd")}>
                <UiSeg uiKey="e:cwd" label={t("mcp.cwd")} choices={[["neutral", t("mcp.cwdNeutral")], ["project", t("mcp.cwdProject")]]} value={d.cwd} onPick={(v) => ch(() => { d.cwd = v; })} disabled={busy} />
              </Field>
            ) : null}
          </div>
          <div className="smc-checks">
            {optList.map((k) => <UiCheck key={k} uiKey={`e:${k}`} label={t(`mcp.opt.${k}`)} hint={t(`mcp.opt.${k}Hint`)} checked={!!d.opts[k]} disabled={busy}
              onChange={(v) => ch(() => { d.opts[k] = v; if (k === "reachesHome" && v) d.unattended = false; })} />)}
          </div>
        </>
      ) : null}
      <div className="smc-grid">
        <Field label={t("mcp.unattended")} hint={t(d.opts.reachesHome ? "mcp.unattendedHome" : "mcp.unattendedHint")}>
          <UiSeg uiKey="e:unatt" label={t("mcp.unattended")} choices={unattendedChoices()} value={!!d.unattended} onPick={(v) => ch(() => { d.unattended = v; })} disabled={d.opts.reachesHome || busy} />
        </Field>
        <Field label={t("mcp.mask")}>
          <UiSeg uiKey="e:mask" label={t("mcp.mask")} choices={on(true)} value={!!d.maskPatterns} onPick={(v) => ch(() => { d.maskPatterns = v; })} disabled={busy} />
        </Field>
        <Field label={t("mcp.instructions")} hint={t("mcp.instructionsHint")}>
          <UiSeg uiKey="e:instr" label={t("mcp.instructions")} choices={on(true)} value={!!d.instructions} onPick={(v) => ch(() => { d.instructions = v; })} disabled={busy} />
        </Field>
      </div>
      <DetailsBox k={`${s.id}:limits`} summary={t("mcp.limits")} st={st}>
        <div className="smc-grid smc-limits">
          {["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"].map((k) => {
            // (Stage 3.7r) the range on the input, and a value the save refused said under its own field
            const r = MCP_LIMIT_RANGES[k], bad = !!(d.limitErr && d.limitErr.field === k);
            return (
              <Field key={k} label={t(`mcp.lim.${k}`)} hint={bad ? A.limitText(d.limitErr) : ""} hintKind={bad ? "error" : ""}>
                <UiInput uiKey={`e:lim:${k}`} label={t(`mcp.lim.${k}`)} value={String(d.limits[k])} type="number" min={r.min} max={r.max} invalid={bad} warn={bad} onInput={(v) => ch(() => { d.limits[k] = v; })} disabled={busy} />
              </Field>
            );
          })}
        </div>
      </DetailsBox>
      <p id="smc-reapprove" className="pv-banner error smc-reapprove" hidden={!mcpNeedsReapproval(s, d) && A.versionChange(s, d) === null}>{t("mcp.reapprove")}</p>
      <div className="smc-actions">
        <span className="smc-spacer" />
        <Btn k="e:cancel" text={t("mcp.cancel")} cls="btn-ghost" run={A.cancelEdit} busy={busy} />
        <Btn k="e:save" text={t("mcp.save")} cls="btn-primary" run={() => A.saveEdit(s)} busy={busy} />
      </div>
    </div>
  );
}
/** The env rows of the edit form: a plain one (name = value) or a secret (a password field: empty keeps it). */
function EnvRows({ d, busy }: { d: any; busy: boolean }) {
  const ch = (f: () => void) => { f(); redraw(); };
  return (
    <div className="smc-rows">
      <span className="field-label">{t("mcp.env")}</span>
      {d.env.map((e: any, i: number) => {
        const ph = e.secret ? (e.clear ? t("mcp.secretCleared") : e.set ? t("mcp.secretKeep") : t("mcp.secretNeeded")) : "";
        return (
          <div className="smc-row" key={i}>
            <UiInput uiKey={`e:env:${i}:name`} value={e.name} mono label={t("mcp.envName")} placeholder="NAME" onInput={(v) => ch(() => { e.name = v; })} disabled={busy} />
            <UiInput uiKey={`e:env:${i}:value`} value={e.value} secret={e.secret} mono={!e.secret} label={t("mcp.envValue", { name: e.name.trim() || t("mcp.envName") })} placeholder={ph}
              warn={e.secret && !e.set && !e.value} disabled={e.clear || busy} onInput={(v) => ch(() => { e.value = v; })} />
            <UiCheck uiKey={`e:env:${i}:secret`} label={t("mcp.secret")} checked={!!e.secret} onChange={(v) => ch(() => { e.secret = v; e.value = v ? "" : e.value; })} disabled={(e.was && e.secret && e.set) || busy} />
            {e.secret && e.set ? <Btn k={`e:env:${i}:clear`} text={t(e.clear ? "mcp.secretKeepBtn" : "mcp.secretClear")} cls="btn-ghost" busy={busy} run={() => ch(() => { e.clear = !e.clear; e.value = ""; })} /> : null}
            <Btn k={`e:env:${i}:remove`} text={t("mcp.remove")} cls="btn-ghost" busy={busy} run={() => ch(() => { d.env.splice(i, 1); })} />
          </div>
        );
      })}
      <Btn k="e:env:add" text={t("mcp.envAdd")} cls="btn-ghost" icon="plus" busy={busy} run={() => ch(() => { d.env.push({ name: "", secret: true, value: "", clear: false, was: "", set: false }); })} />
    </div>
  );
}
function HeaderRows({ d, busy }: { d: any; busy: boolean }) {
  const ch = (f: () => void) => { f(); redraw(); };
  const b = d.bearer;
  return (
    <div className="smc-rows">
      {/* (Stage 3.7r) every http server: one without a bearer takes one here (optional), one with it can clear it */}
      {b ? (
        <Field label={t("mcp.bearer")}>
          <UiInput uiKey="e:bearer" label={t("mcp.bearer")} value={b.value} secret disabled={b.clear || busy} warn={b.had && !b.clear && !b.set && !b.value}
            placeholder={b.clear ? t("mcp.secretCleared") : !b.had ? t("mcp.optional") : b.set ? t("mcp.secretKeep") : t("mcp.secretNeeded")} onInput={(v) => ch(() => { b.value = v; })} />
          {b.had ? <Btn k="e:bearer:clear" text={t(b.clear ? "mcp.secretKeepBtn" : "mcp.secretClear")} cls="btn-ghost" busy={busy} run={() => ch(() => { b.clear = !b.clear; b.value = ""; })} /> : null}
        </Field>
      ) : null}
      <span className="field-label">{t("mcp.headers")}</span>
      {d.headers.map((h: any, i: number) => (
        <div className="smc-row" key={i}>
          <UiInput uiKey={`e:h:${i}:name`} value={h.name} mono label={t("mcp.headerName")} placeholder="X-Api-Key" onInput={(v) => ch(() => { h.name = v; })} disabled={busy} />
          <UiInput uiKey={`e:h:${i}:value`} value={h.value} secret label={t("mcp.envValue", { name: h.name.trim() || t("mcp.headerName") })} disabled={h.clear || busy}
            placeholder={h.clear ? t("mcp.secretCleared") : h.set ? t("mcp.secretKeep") : t("mcp.secretNeeded")} onInput={(v) => ch(() => { h.value = v; })} />
          <Btn k={`e:h:${i}:remove`} text={t("mcp.remove")} cls="btn-ghost" busy={busy} run={() => ch(() => { d.headers.splice(i, 1); })} />
        </div>
      ))}
      <Btn k="e:h:add" text={t("mcp.headerAdd")} cls="btn-ghost" icon="plus" busy={busy} run={() => ch(() => { d.headers.push({ name: "", value: "", clear: false, was: "", set: false }); })} />
    </div>
  );
}

/** (wave 7.6) A global server in a host's view: its name and transport, to read (it runs on this computer). */
export function ReadRow({ s, hosts }: { s: any; hosts: any[] }) {
  return (
    <div className="smc-grow" data-mcp-id={s.id}>
      <span className="smc-grow-name">{s.name}</span><Pill text={transportText(s, hosts)} /><span className="smc-spacer" /><span className="smc-grow-note">{t("mcp.thisComputer")}</span>
    </div>
  );
}
/** A global server (or, wave 7.6, a host's) in a project's view: its name and transport, on / off in this project, or why it does not apply. */
export function GlobalRow({ s, pid, st }: { s: any; pid: string; st: McpState }) {
  const servers = st.data.servers;
  // shadowed by this project's server of the same name that is on (an off one hides nothing), (wave 7.6) a global one
  // also by its host's that is on here
  const above = (x: any) => x.enabled && x.name === s.name && ((x.scope === "project" && x.projectId === pid) || (s.scope === "global" && x.scope === "host" && !x.projectsOff.includes(pid)));
  const by = s.effective === "shadowed" ? null : servers.find((x: any) => x.id !== s.id && above(x)) || null;
  const eff = by ? "shadowed" : s.effective || "on";
  const here = !s.projectsOff.includes(pid);
  return (
    <div className="smc-grow" data-mcp-id={s.id} data-effective={eff}>
      <span className="smc-grow-name">{s.name}</span><Pill text={transportText(s, st.data.hosts)} />
      <span className="smc-spacer" />
      {eff === "shadowed" ? <span className="smc-grow-note">{mcpEffectiveText(by ? { ...s, effective: "shadowed", shadowedBy: by.id } : s, servers)}</span> : (
        <>
          {s.effective === "off" ? <span className="smc-grow-note">{mcpEffectiveText(s, servers)}</span> : null}
          <UiSeg uiKey={`here:${s.id}`} label={t("mcp.here", { name: s.name })} choices={[[true, t("mcp.hereOn")], [false, t("mcp.hereOff")]]} value={here} disabled={st.busy}
            onPick={(v) => A.change(`/api/mcp/${enc(s.id)}/project`, "POST", { projectId: pid, on: v }, () => t(v ? "mcp.hereDoneOn" : "mcp.hereDoneOff", { name: s.name }))} />
        </>
      )}
    </div>
  );
}
