// Settings > MCP (Stage 3.7h, D142; docs/mcp-design.md §6, docs/mcp.md, src/features/mcp.ts; React since Stage 8.2c,
// D417): the MCP servers the sessions' agents may use, in one view chosen with the view listbox (#smc-scope-wrap):
// global (every server), (wave 7.6) an SSH host's (its servers as cards, this computer's global ones to read) or one
// project's (its servers as cards, the global ones — and a remote project's host's — as rows on / off here, one shadowed
// by a server of the same name greyed out). The banners (the "mcp" switch off: a link to its card in Settings >
// Extensions; an outside change to the config files: [Accept] -> #confirm; a file it cannot use), the runtimes, the add
// card and the list. Every string a server sends is set as text; a secret's field is a password input emptied after a
// save; no secret or command goes to the URL or storage (localStorage keeps only the chosen view). Colours come from
// data-* attributes and web/features/mcp/mcp.css.
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { openExtension } from "../extensions/shared.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, MsgLine, UiInput } from "../../ui/controls.tsx";
import * as A from "./actions.ts";
import { AddCard } from "./AddCard.tsx";
import { Card, GlobalRow, ReadRow } from "./Card.tsx";
import { Listbox, type Option } from "../../ui/listbox.tsx";
import { Btn } from "./parts.tsx";
import { hostName, isHost, load, mcpStore, projectOf, projects, scopeNow, set, setScope, type McpState } from "./store.ts";
import { displayPath } from "../../lib/core-pane.ts";
import { mcpVisible } from "../../lib/mcp-first.ts";
import { projectLabel, projectPlace } from "../../lib/core-sessions.ts";

/** The views and scopes as listbox options: global, the SSH hosts (while the ssh switch is on), the projects (local first, then the remote ones). */
function scopeOptions(st: McpState, t: (k: string, p?: Record<string, unknown>) => string): Option[] {
  const options: Option[] = [{ value: "", label: t("mcp.scope.global"), hint: t("mcp.scope.globalHint"), icon: "globe" }];
  const hosts = st.data ? st.data.hosts : [];
  if (hosts.length) {
    options.push({ sep: true }, { caption: t("mcp.scope.hosts") });
    for (const h of hosts) options.push({ value: h.id, label: h.name, hint: t("mcp.scope.hostHint", { dest: h.dest }), icon: "remote" });
  }
  const ps = projects();
  if (ps.length) options.push({ sep: true }, { caption: t("mcp.scope.projects") });
  for (const p of ps.filter((x) => !x.host)) options.push({ value: p.id, label: projectLabel(p), hint: p.path ? displayPath(p.path) : "", icon: "folder" });
  for (const p of ps.filter((x) => x.host)) options.push({ value: p.id, label: projectLabel(p), hint: projectPlace(p), icon: "remote" });
  return options;
}

const SETTABLE = ["node", "uv", "docker"] as const;
type Settable = (typeof SETTABLE)[number];
/**
 * (Stage 10.8f; D531) The runtime paths a person sets (node, uv, docker: what POST /api/mcp/runtimes takes): a row each —
 * the path set (empty: found on the PATH), [Save] (A.setRuntime: checked, the dry run, #confirm when approvals go), [Use
 * the PATH] while one is set. What is typed is this component's (not the store's: a list loaded meanwhile keeps it).
 */
function RuntimePaths({ st }: { st: McpState }) {
  const t = useT();
  const [typed, setTyped] = useState<Partial<Record<Settable, string>>>({});
  const [errs, setErrs] = useState<Partial<Record<Settable, () => string>>>({});
  const setOf = (name: Settable): string => { const x = (st.data.runtimeSet || []).find((r: any) => r.name === name); return x ? x.path : ""; };
  const forget = (name: Settable) => { setTyped((o) => { const n = { ...o }; delete n[name]; return n; }); setErrs((o) => { const n = { ...o }; delete n[name]; return n; }); };
  const save = async (name: Settable, value: string | null) => {
    const r = await A.setRuntime(name, value);
    if (r.saved) forget(name);
    else if (r.field) setErrs((o) => ({ ...o, [name]: r.field }));
  };
  return (
    <div id="smc-rt-paths" className="smc-rt-paths">
      {SETTABLE.map((name) => {
        const now = setOf(name), v = typed[name] ?? now, err = errs[name];
        // (Stage 10.8n, SR10 S2) PIAYN_MCP_<NAME> wins: the empty field and [clear] say its value is used, not the PATH
        const envName = A.runtimeEnv(name), env = !!envName;
        const go = () => { if (v.trim() && v.trim() !== now) void save(name, v.trim()); };
        return (
          <div key={name} className="smc-rt-row" data-rt={name}>
            <span className="smc-rt-name" aria-hidden="true">{name}</span>
            <UiInput uiKey={`rt:${name}`} cls="smc-rt-input" mono value={v} placeholder={env ? t("mcp.rt.pathPhEnv", { env: envName }) : t("mcp.rt.pathPh")} label={t("mcp.rt.pathLabel", { name })} invalid={!!err} disabled={st.busy}
              onInput={(x) => { setTyped((o) => ({ ...o, [name]: x })); if (err) setErrs((o) => { const n = { ...o }; delete n[name]; return n; }); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }} />
            <Btn k={`rt:save:${name}`} text={t("mcp.save")} cls="btn-outline" run={go} disabled={!v.trim() || v.trim() === now} busy={st.busy} />
            {now ? <Btn k={`rt:clear:${name}`} text={t(env ? "mcp.rt.clearEnv" : "mcp.rt.clear")} cls="btn-ghost" run={() => save(name, null)} busy={st.busy} /> : null}
            {err ? <p id={`smc-rt-err-${name}`} className="field-hint smc-rt-err" role="alert">{err()}</p> : null}
            {env ? <p className="field-hint smc-rt-env">{t("mcp.rt.envWins", { env: envName })}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function Runtimes({ st }: { st: McpState }) {
  const t = useT();
  const [paths, setPaths] = useState(false);
  const rt = st.data && st.data.runtimes;
  return (
    <div id="smc-runtimes" className="smc-runtimes">
      {rt ? (
        <>
          <span className="smc-rt-label">{t("mcp.rt.label")}</span>
          {["node", "npm", "uv", "docker"].map((name) => {
            const r = rt[name];
            return <span key={name} className="chip smc-rt" data-found={String(!!r)} title={r ? r.path : undefined}>{r ? (r.version ? `${name} ${r.version}` : t("mcp.rt.found", { name })) : t("mcp.rt.missing", { name })}</span>;
          })}
          <Btn k="rescan" text={t("mcp.rt.rescan")} cls="btn-ghost" run={A.rescan} busy={st.busy} />
          <button type="button" className="btn btn-sm btn-ghost" data-ui-key="rt:paths" aria-expanded={paths ? "true" : "false"} aria-controls={paths ? "smc-rt-paths" : undefined} onClick={() => setPaths((x) => !x)}><span>{t("mcp.rt.choose")}</span></button>
          {/* (Stage 10.7a, D531) a path chosen in Settings is in the approvals of the servers that run it */}
          {(st.data.runtimeSet || []).filter((x: any) => x.servers > 0).map((x: any) => (
            <p key={x.name} className="field-hint smc-rt-bound" data-rt={x.name}>{t("mcp.rt.setBound", { name: x.name, path: mcpVisible(x.path), count: x.servers })}</p>
          ))}
          {paths ? <RuntimePaths st={st} /> : null}
        </>
      ) : null}
    </div>
  );
}

function List({ st, pid }: { st: McpState; pid: string }) {
  const t = useT();
  const d = st.data;
  if (!d) return <div id="smc-list" className="smc-list"><p className="field-hint">{t(st.loadFailed ? "mcp.loadFailed" : "mcp.loading")}</p></div>;
  const servers: any[] = d.servers;
  const empty = (text: string) => <p className="field-hint smc-empty">{text}</p>;
  const cards = (list: any[], none: string) => (list.length ? list.map((s) => <Card key={s.id} s={s} st={st} />) : empty(none));
  const rows = (list: any[], none: string, row: (s: any) => ReactNode) => (list.length ? <div className="card st-card smc-globals">{list.map(row)}</div> : empty(none));
  const globals = servers.filter((s) => s.scope === "global");
  let body: ReactNode;
  if (!pid) body = <>{cards(servers, t("mcp.none"))}</>;
  else if (isHost(pid)) {
    // (wave 7.6) a host's view: its servers as cards, this computer's global ones to read (they run here, not there)
    const mine = servers.filter((s) => s.scope === "host" && s.host && s.host.id === pid);
    body = (
      <>
        <h4 className="smc-group">{t("mcp.group.hostServers", { host: hostName(pid) })}</h4>
        {cards(mine, t("mcp.noneHost"))}
        <h4 className="smc-group">{t("mcp.group.globalsHere")}</h4>
        {rows(globals, t("mcp.noneGlobal"), (s) => <ReadRow key={s.id} s={s} hosts={d.hosts} />)}
      </>
    );
  } else {
    const proj = projectOf(pid);
    const own = servers.filter((s) => s.scope === "project" && s.projectId === pid);
    // (wave 7.6, D393) a remote project: its host's servers, then this computer's, each on or off here
    const hs = proj && proj.host ? servers.filter((s) => s.scope === "host" && s.host && s.host.id === proj.host!.id) : null;
    body = (
      <>
        <h4 className="smc-group">{t("mcp.group.project")}</h4>
        {cards(own, t("mcp.noneProject"))}
        {hs ? (
          <>
            <h4 className="smc-group">{t("mcp.group.hostServers", { host: proj!.host!.name })}</h4>
            {rows(hs, t("mcp.noneHost"), (s) => <GlobalRow key={s.id} s={s} pid={pid} st={st} />)}
            <h4 className="smc-group">{t("mcp.group.globalsHere")}</h4>
          </>
        ) : <h4 className="smc-group">{t("mcp.group.global")}</h4>}
        {rows(globals, t("mcp.noneGlobal"), (s) => <GlobalRow key={s.id} s={s} pid={pid} st={st} />)}
      </>
    );
  }
  return <div id="smc-list" className="smc-list">{body}</div>;
}

export default function McpPane() {
  const t = useT();
  const st = useStore(mcpStore, (x) => x);
  const shown = usePaneShown("mcp");
  useEffect(() => { if (shown) void load(); }, [shown]);
  // the focus a change asked for, once drawn; a control a change disabled gets it back once enabled (if nothing else has it)
  useLayoutEffect(() => {
    if (st.focus) {
      const n = st.focus.map((q) => document.querySelector<HTMLElement>(q)).find((x) => x && !(x as HTMLButtonElement).disabled);
      set({ focus: null, focusWait: null });
      if (n) { n.focus(); if (n.dataset.uiKey?.startsWith("e:lim:") || n.dataset.uiKey === "a:d:line") n.scrollIntoView?.({ block: "nearest" }); }
      return;
    }
    if (st.focusWait && !st.busy) {
      const n = document.querySelector<HTMLElement>(`#st-mcp [data-ui-key=${JSON.stringify(st.focusWait)}]`);
      if (n && (n as HTMLButtonElement).disabled) return; // (a later draw)
      set({ focusWait: null });
      const a = document.activeElement;
      if (n && (!a || a === document.body)) n.focus();
    }
  });
  const pid = scopeNow(), proj = projectOf(pid), hid = isHost(pid) ? pid : "";
  const d = st.data;
  const options = scopeOptions(st, t);
  // (a host view picked before the list came: its row until the list has it)
  if (hid && !options.some((o) => o.value === hid)) options.push({ value: hid, label: hostName(hid), icon: "remote" });
  return (
    <div className="pv-col smc-col">
      <div className="smc-head">
        <div className="smc-head-text">
          <h3 id="smc-title" className="card-title smc-title">
            <span>{t("mcp.title")}</span>
            {proj ? <span className="smc-title-proj">{projectLabel(proj)}</span> : hid ? <span className="smc-title-proj">{hostName(hid)}</span> : null}
          </h3>
          <p id="smc-lede" className="field-hint smc-lede">{proj ? t(proj.host ? "mcp.ledeRemoteProject" : "mcp.ledeProject", { host: proj.host ? proj.host.name : "" }) : hid ? t("mcp.ledeHost", { host: hostName(hid) }) : t("mcp.lede")}</p>
        </div>
        <div id="smc-scope-wrap" className="smc-pick smc-scope-wrap">
          <Listbox uiKey="scope" label={t("mcp.view")} options={options} value={pid} onPick={setScope} wide />
        </div>
        <button id="smc-add-btn" type="button" className="btn btn-primary smc-add-btn" aria-controls="smc-add" aria-expanded={String(!!st.add) as "true" | "false"} disabled={st.busy} onClick={A.addOpen}>
          <Icon name="plus" /><span id="smc-add-label">{t(proj ? "mcp.addProject" : hid ? "mcp.addHost" : "mcp.add")}</span>
        </button>
      </div>
      <p id="smc-off" className="pv-banner" hidden={!(d && !d.enabled)}>
        {d && !d.enabled ? (
          <>
            <span>{t("mcp.off")}</span>
            {/* (Stage 3.7r: the Extensions tab scrolled to the MCP card, its switch focused) */}
            <button type="button" className="link-btn" onClick={() => openExtension("mcp")}>{t("mcp.offGo")}</button>
          </>
        ) : null}
      </p>
      <div id="smc-changed" className="pv-banner smc-changed" hidden={!(d && d.configChanged)}>
        {d && d.configChanged ? <><span className="smc-changed-text">{t("mcp.changed")}</span><Btn k="ack" text={t("mcp.accept")} cls="btn-outline" run={() => A.ack()} busy={st.busy} /></> : null}
      </div>
      <p id="smc-file" className="pv-banner error" role="alert" hidden={!(d && d.fileProblem)}>{d && d.fileProblem ? t(d.fileProblem === "newer" ? "mcp.file.newer" : "mcp.file.unreadable") : ""}</p>
      <Runtimes st={st} />
      <MsgLine id="smc-msg" msg={st.msg ? { text: st.msg.fn(), kind: st.msg.kind } : null} />
      <AddCard st={st} options={options} />
      <List st={st} pid={pid} />
    </div>
  );
}
