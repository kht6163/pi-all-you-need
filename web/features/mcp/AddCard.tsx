// Settings > MCP's add card (#smc-add; Stage 3.7h, 3.7r, wave 7.6; React since Stage 8.2c): a pasted config or README
// line, parsed on the server (POST /api/mcp/import apply:false: names and flags, never a value) after the pasted secret
// values moved out of the text into their fields (lib mcpPastedSecrets), then the picked servers created (apply:true);
// or one command line / URL typed. Where they go (the scope listbox) and where a stdio one runs (this computer, or an
// SSH host with its account's rights) are said. A secret's field is a password input.
import { t } from "../../core/i18n.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import * as A from "./actions.ts";
import { Listbox, type Option } from "../../ui/listbox.tsx";
import { Btn, Field, Pill } from "./parts.tsx";
import { redraw, type McpState } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { mcpVersionExact } from "../../lib/mcp.ts";

const ch = (f: () => void) => { f(); redraw(); };
const unattendedChoices = () => [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]] as [boolean, string][];
const KIND_KEYS: Record<string, string> = { npm: "mcp.kind.npm", pypi: "mcp.kind.pypi", docker: "mcp.kind.docker", command: "mcp.kind.command" };
/** (wave 7.6) Where a stdio server runs: this computer, or the SSH host with its account's rights. */
const runsNote = (a: any) => { const h = A.addWhere(a).host; return h ? t("mcp.hostNoteRemote", { host: h }) : t("mcp.hostNote"); };

function ScopeField({ a, options }: { a: any; options: Option[] }) {
  return (
    <Field label={t("mcp.scopeLabel")}>
      <Listbox uiKey="a:scope" name={t("mcp.scopeLabel")} options={options} value={A.addWhere(a).value} onPick={(v) => ch(() => { a.scope = v; a.dirty = true; if (a.parsed) a.parsed = null; })} />
    </Field>
  );
}

export function AddCard({ st, options }: { st: McpState; options: Option[] }) {
  const a = st.add, busy = st.busy;
  const can = !a ? false : a.mode === "direct" ? !!(a.direct.name.trim() && (a.direct.transport === "stdio" ? a.direct.line.trim() : a.direct.url.trim()))
    : !!(a.parsed && a.parsed.text === a.text && a.parsed.cands.some((c: any, i: number) => a.parsed.picks[i].pick && !c.issues.length));
  return (
    <section id="smc-add" className="card st-card smc-add" hidden={!a}>
      {a ? (
        <>
          <div className="smc-card-head">
            <h4 className="card-title">{t("mcp.addTitle")}</h4>
            <span className="smc-spacer" />
            <UiSeg uiKey="a:mode" label={t("mcp.addMode")} choices={[["paste", t("mcp.addPaste")], ["direct", t("mcp.addDirect")]]} value={a.mode} onPick={(v) => ch(() => { a.mode = v; })} disabled={busy} />
          </div>
          {a.mode === "paste" ? <Paste a={a} st={st} options={options} /> : <Direct a={a} st={st} options={options} />}
          <div className="smc-actions">
            <span className="smc-spacer" />
            <Btn k="a:cancel" text={t("mcp.cancel")} cls="btn-ghost" run={A.addClose} busy={busy} />
            <Btn k="a:ok" text={t("mcp.addOk")} cls="btn-primary" run={A.addSubmit} disabled={!can} busy={busy} />
          </div>
        </>
      ) : null}
    </section>
  );
}

function Paste({ a, st, options }: { a: any; st: McpState; options: Option[] }) {
  const busy = st.busy;
  const parsedNow = !!(a.parsed && a.parsed.text === a.text);
  return (
    <>
      <div className="field">
        <label className="field-label" htmlFor="smc-paste">{t("mcp.pasteLabel")}</label>
        <div className="smc-paste">
          <div className="smc-paste-bar">
            <span className="smc-paste-hint">{t("mcp.pasteHint")}</span><span className="smc-spacer" />
            <Btn k="a:parse" text={t(parsedNow ? "mcp.parsed" : "mcp.parse")} cls="btn-ghost" run={A.addParse} icon={parsedNow ? "check" : "search"} disabled={!a.text.trim()} busy={busy} />
          </div>
          <textarea id="smc-paste" className="smc-paste-text smc-mono" rows={7} spellCheck={false} autoComplete="off" data-ui-key="a:text" value={a.text} disabled={busy}
            placeholder={t("mcp.pastePlaceholder")} onChange={(e) => { const v = e.currentTarget.value; ch(() => { a.text = v; a.dirty = true; }); }}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void A.addParse(); } }} />
        </div>
        <p className="field-hint">{t("mcp.pasteMoves")}</p>
      </div>
      {a.parsed ? (
        <div className="smc-result">
          <div className="smc-card-head"><span className="smc-result-title">{t("mcp.result")}</span><Pill text={t("mcp.resultN", { count: a.parsed.cands.length })} /></div>
          {a.parsed.cands.length !== 1 ? <ScopeField a={a} options={options} /> : null}
          {a.parsed.cands.map((c: any, i: number) => <Candidate key={i} a={a} c={c} i={i} st={st} options={options} />)}
        </div>
      ) : null}
    </>
  );
}

/** One parsed server: its name, kind, package and exact version, the values it needs, issues and warnings, the switches. */
function Candidate({ a, c, i, st, options }: { a: any; c: any; i: number; st: McpState; options: Option[] }) {
  const busy = st.busy, p = a.parsed.picks[i];
  // (Stage 3.7r) the name's hint follows what is typed: the tools' prefix, or that a server here has that name already
  const n = p.name.trim() || c.name;
  const taken = A.nameTaken(n, a.scope);
  const host = A.addWhere(a).host;
  const pkg = c.launch && (c.launch.kind === "npm" || c.launch.kind === "pypi");
  const exact = pkg ? mcpVersionExact(c.launch.kind, p.version) : true;
  const what = c.launch ? (c.launch.kind === "docker" ? c.launch.image : c.launch.kind === "command" ? c.launch.display : c.launch.package) : "";
  return (
    <div className="smc-cand">
      <div className="smc-card-head">
        {a.parsed.cands.length > 1 ? <UiCheck uiKey={`a:${i}:pick`} label={t("mcp.pick", { name: c.name })} checked={!!p.pick} onChange={(v) => ch(() => { p.pick = v; })} disabled={!!(c.issues && c.issues.length) || busy} /> : null}
        <Pill text={c.transport === "http" ? t("mcp.tr.http") : t("mcp.tr.stdio")} />
        {c.launch ? <Pill text={t(KIND_KEYS[c.launch.kind] || "mcp.kind.command")} /> : null}
      </div>
      <div className="smc-grid">
        <Field label={t("mcp.name")} hint={taken ? t("mcp.nameTaken") : t("mcp.nameHint", { name: n.replace(/-/g, "_") })} hintKind={taken ? "warn" : ""}>
          <UiInput uiKey={`a:${i}:name`} label={t("mcp.name")} value={p.name} warn={taken} onInput={(v) => ch(() => { p.name = v; })} disabled={busy} />
        </Field>
        {a.parsed.cands.length === 1 ? <ScopeField a={a} options={options} /> : null}
        {c.launch ? (
          <Field label={t(c.launch.kind === "command" ? "mcp.line" : "mcp.package")}>
            <div className="ui-input smc-readonly smc-mono"><Icon name={c.launch.kind === "command" ? "terminal" : "box"} cls="ui-input-icon" /><code className="smc-ro-text">{what || ""}</code></div>
          </Field>
        ) : c.origin ? (
          <Field label={t("mcp.url")}>
            <div className="ui-input smc-readonly smc-mono"><Icon name="globe" cls="ui-input-icon" /><code className="smc-ro-text">{c.origin}</code></div>
          </Field>
        ) : null}
        {pkg ? (
          // (Stage 3.7r) the hint follows the typed version; (Stage 10.4c, D500) empty, a tag or a range runs as written at
          // every start (no pin); [Find latest version] fills an exact one from the registry for those who want it pinned
          <Field label={t("mcp.version")} hint={exact ? t("mcp.versionHint") : t("mcp.versionUnpinned")}>
            <div className="smc-inline">
              <UiInput uiKey={`a:${i}:version`} value={p.version} mono cls="smc-ver" placeholder={t("mcp.unpinned")} label={t("mcp.version")} onInput={(v) => ch(() => { p.version = v; })} disabled={busy} />
              <Btn k={`a:${i}:latest`} text={t("mcp.findLatest")} cls="btn-ghost" icon="search" run={() => A.findLatest(a, c, i)} busy={busy} />
            </div>
          </Field>
        ) : null}
        {(c.env || []).filter((e: any) => e.secret).map((e: any) => {
          const missing = !e.set && !p.env[e.name];
          return (
            <Field key={`env:${e.name}`} label={e.name} mono hint={t(missing ? "mcp.secretNeededHint" : "mcp.secretOnce")} hintKind={missing ? "warn" : ""}>
              <UiInput uiKey={`a:${i}:env:${e.name}`} label={e.name} value={p.env[e.name] || ""} secret lead="key" warn={missing} placeholder={e.set ? t("mcp.secretFromText") : t("mcp.secretNeeded")}
                onInput={(v) => ch(() => { p.env[e.name] = v; })} disabled={busy} />
            </Field>
          );
        })}
        {c.bearer ? (
          <Field label={t("mcp.bearer")} hint={t("mcp.secretOnce")}>
            <UiInput uiKey={`a:${i}:bearer`} label={t("mcp.bearer")} value={p.bearer} secret lead="key" warn={!c.bearer.set && !p.bearer} placeholder={c.bearer.set ? t("mcp.secretFromText") : t("mcp.secretNeeded")}
              onInput={(v) => ch(() => { p.bearer = v; })} disabled={busy} />
          </Field>
        ) : null}
        {(c.headers || []).map((h: any) => (
          <Field key={`h:${h.name}`} label={h.name} mono hint={t("mcp.secretOnce")}>
            <UiInput uiKey={`a:${i}:h:${h.name}`} label={h.name} value={p.headers[h.name] || ""} secret lead="key" warn={!h.set && !p.headers[h.name]} placeholder={h.set ? t("mcp.secretFromText") : t("mcp.secretNeeded")}
              onInput={(v) => ch(() => { p.headers[h.name] = v; })} disabled={busy} />
          </Field>
        ))}
        <Field label={t("mcp.unattended")} hint={t("mcp.unattendedHint")}>
          <UiSeg uiKey={`a:${i}:unatt`} label={t("mcp.unattended")} choices={unattendedChoices()} value={!!p.unattended} onPick={(v) => ch(() => { p.unattended = v; })} disabled={busy} />
        </Field>
      </div>
      {pkg ? (
        <div className="smc-checks">
          {c.launch.kind === "npm" ? <UiCheck uiKey={`a:${i}:scripts`} label={t("mcp.opt.allowInstallScripts")} hint={t("mcp.opt.allowInstallScriptsHint")} checked={!!p.allowInstallScripts} onChange={(v) => ch(() => { p.allowInstallScripts = v; })} disabled={busy} /> : null}
          {c.launch.kind === "pypi" ? <UiCheck uiKey={`a:${i}:build`} label={t("mcp.opt.allowBuild")} hint={t("mcp.opt.allowBuildHint")} checked={!!p.allowBuild} onChange={(v) => ch(() => { p.allowBuild = v; })} disabled={busy} /> : null}
        </div>
      ) : null}
      {(c.issues || []).map((is: any, j: number) => <p key={`i${j}`} className="pv-banner error">{requestErrorText(is.code, is.code, is.params)}</p>)}
      {(c.warnings || []).map((w: string, j: number) => <p key={`w${j}`} className="field-hint smc-cand-warn">{t(`mcp.importWarn.${["shell_syntax", "legacy_sse", "relative_script"].includes(w) ? w : "other"}`)}</p>)}
      {/* (wave 7.6, D400) on an SSH host a package runs unlocked; (Stage 7.7e, D407) a docker image is installed there */}
      {host && pkg ? <p className="field-hint smc-cand-warn">{t("mcp.remoteNoLock")}</p> : null}
      {host && c.launch && c.launch.kind === "docker" ? <p className="field-hint smc-cand-note">{t("mcp.remoteDocker", { host })}</p> : null}
      {c.transport === "stdio" ? <p className="field-hint smc-cand-note">{runsNote(a)}</p> : null}
    </div>
  );
}

function Direct({ a, st, options }: { a: any; st: McpState; options: Option[] }) {
  const busy = st.busy, x = a.direct;
  const stdio = x.transport === "stdio";
  // (Stage 3.7r) a refused line is said under it (and the field marked); typing clears it
  const lineErr = x.err ? requestErrorText(x.err.code, x.err.code, x.err.params) : "";
  const list = stdio ? x.env : x.headers;
  const nameKey = stdio ? "mcp.envName" : "mcp.headerName";
  return (
    <div className="smc-result">
      <div className="smc-grid">
        <Field label={t("mcp.transport")}>
          <UiSeg uiKey="a:tr" label={t("mcp.transport")} choices={[["stdio", t("mcp.tr.stdio")], ["http", t("mcp.tr.http")]]} value={x.transport} onPick={(v) => ch(() => { x.transport = v; a.dirty = true; })} disabled={busy} />
        </Field>
        <ScopeField a={a} options={options} />
        <Field label={t("mcp.name")} hint={t("mcp.nameRule")}>
          <UiInput uiKey="a:d:name" label={t("mcp.name")} value={x.name} placeholder="github" onInput={(v) => ch(() => { x.name = v; a.dirty = true; })} disabled={busy} />
        </Field>
        {stdio ? (
          <Field label={t("mcp.line")} hint={lineErr || t("mcp.lineExact")} hintKind={lineErr ? "error" : ""} wide>
            <UiInput uiKey="a:d:line" label={t("mcp.line")} value={x.line} mono lead="terminal" placeholder="npx -y @scope/server@1.2.3" warn={!!x.err} invalid={!!x.err}
              onInput={(v) => ch(() => { x.line = v; a.dirty = true; x.err = null; })} disabled={busy} />
          </Field>
        ) : (
          <>
            <Field label={t("mcp.url")} hint={t("mcp.urlSecret")} wide>
              <UiInput uiKey="a:d:url" label={t("mcp.url")} value={x.url} mono lead="globe" placeholder="https://example.com/mcp" onInput={(v) => ch(() => { x.url = v; a.dirty = true; })} disabled={busy} />
            </Field>
            <Field label={t("mcp.bearer")}>
              <UiInput uiKey="a:d:bearer" label={t("mcp.bearer")} value={x.bearer} secret lead="key" placeholder={t("mcp.optional")} onInput={(v) => ch(() => { x.bearer = v; a.dirty = true; })} disabled={busy} />
            </Field>
          </>
        )}
        <Field label={t("mcp.unattended")} hint={t("mcp.unattendedHint")}>
          <UiSeg uiKey="a:d:unatt" label={t("mcp.unattended")} choices={unattendedChoices()} value={!!x.unattended} onPick={(v) => ch(() => { x.unattended = v; })} disabled={busy} />
        </Field>
      </div>
      <div className="smc-rows">
        <span className="field-label">{t(stdio ? "mcp.env" : "mcp.headers")}</span>
        {list.map((e: any, i: number) => (
          <div className="smc-row" key={i}>
            <UiInput uiKey={`a:d:${i}:name`} value={e.name} mono label={t(nameKey)} placeholder={stdio ? "NAME" : "X-Api-Key"} onInput={(v) => ch(() => { e.name = v; })} disabled={busy} />
            <UiInput uiKey={`a:d:${i}:value`} value={e.value} secret={e.secret !== false} mono={e.secret === false} label={t("mcp.envValue", { name: e.name.trim() || t(nameKey) })} onInput={(v) => ch(() => { e.value = v; })} disabled={busy} />
            {stdio ? <UiCheck uiKey={`a:d:${i}:secret`} label={t("mcp.secret")} checked={e.secret !== false} onChange={(v) => ch(() => { e.secret = v; })} disabled={busy} /> : null}
            <Btn k={`a:d:${i}:remove`} text={t("mcp.remove")} cls="btn-ghost" busy={busy} run={() => ch(() => { list.splice(i, 1); })} />
          </div>
        ))}
        <Btn k="a:d:add" text={t(stdio ? "mcp.envAdd" : "mcp.headerAdd")} cls="btn-ghost" icon="plus" busy={busy} run={() => ch(() => { list.push({ name: "", value: "", secret: true }); })} />
      </div>
      {stdio ? <p className="field-hint smc-cand-note">{runsNote(a)}</p> : null}
    </div>
  );
}
