// (Stage 8.9a, D437) web/lib/mcp.ts's edit form (mcpDraft, mcpDraftBody, mcpNeedsReapproval) and the add form's paste
// (mcpPastedSecrets): the MCP tab's form helpers, apart so mcp.ts stays at most 600 lines (tests/line-cap.test.ts).
import { isObj } from "./mcp-first";
import { LIMIT_KEYS } from "./mcp";
// ---- the edit form (design §6.2, the edit form): a draft from a view, the body of what changed, whether it needs approval
/**
 * The draft an edit starts from: what the form shows (a secret's field empty: "set, type to change"). `line` is the
 * command line (stdio) or "" (http: the address is a secret; typing one replaces it).
 */
export function mcpDraftOf(s: any) {
  const plain = new Map(s.env.map((e: any) => [e.name, e.value]));
  const env = [
    ...s.env.map((e: any) => ({ name: e.name, secret: false, value: e.value, clear: false, was: e.name })),
    ...s.secrets.env.filter((r: any) => !plain.has(r.name)).map((r: any) => ({ name: r.name, secret: true, value: "", clear: false, was: r.name, set: r.set })),
  ];
  return {
    id: s.id, rev: s.rev, name: s.name, line: s.launch ? s.launch.display : "", url: "",
    env, headers: s.secrets.headers.map((r: any) => ({ name: r.name, value: "", clear: false, was: r.name, set: r.set })),
    // (Stage 3.7r) every http server has the field: `had` = bearer auth now (clear: auth none), else typing one turns it on
    bearer: s.transport === "http" ? { value: "", clear: false, set: !!(s.secrets.bearer && s.secrets.bearer.set), had: !!s.secrets.bearer } : null,
    passEnv: s.passEnv.join(", "), cwd: s.launch ? s.launch.cwd : "neutral", opts: { ...s.opts },
    unattended: s.unattended, instructions: s.instructions, maskPatterns: s.maskPatterns, limits: { ...s.limits },
  };
}
const listOf = (text: any) => String(text == null ? "" : text).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const sameList = (a: any, b: any) => a.length === b.length && a.every((x: any, i: any) => x === b[i]);
/** The env entries as the server takes them; whether a secret's value changes (typed or cleared) is beside the point here. */
const envShape = (rows: any) => rows.filter((e: any) => e.name.trim()).map((e: any) => (e.secret ? `s:${e.name.trim()}` : `p:${e.name.trim()}=${e.value}`));
/**
 * POST /api/mcp/<id>'s body for an edit: only what changed, with `rev` (409 mcp_changed when the server changed meanwhile).
 * Secrets by the three rules: a typed value sets it, an empty field keeps it (no `value` key), a cleared one is null
 * (the bearer: cleared is auth "none", typed on a server without one is auth "bearer" — Stage 3.7r).
 * The env list goes whole when anything in it changed (a secret entry without `value` keeps the stored one).
 */
export function mcpDraftBody(d: any, s: any) {
  const body: any = { rev: s.rev };
  if (d.name.trim() !== s.name) body.name = d.name.trim();
  if (s.transport === "stdio") {
    const st: any = {};
    const line = d.line.trim();
    if (s.launch && line && line !== s.launch.display) st.line = line;
    const before = mcpDraftOf(s).env;
    const touched = d.env.some((e: any) => e.secret && (e.clear || e.value !== ""));
    if (touched || !sameList(envShape(d.env), envShape(before))) {
      st.env = d.env.filter((e: any) => e.name.trim()).map((e: any) => {
        const name = e.name.trim();
        if (!e.secret) return { name, secret: false, value: e.value };
        if (e.clear) return { name, secret: true, value: null };
        return e.value !== "" ? { name, secret: true, value: e.value } : { name, secret: true };
      });
    }
    const pass = listOf(d.passEnv);
    if (!sameList(pass, s.passEnv)) st.passEnv = pass;
    if (s.launch && d.cwd !== s.launch.cwd) st.cwd = d.cwd;
    for (const k of ["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"]) if (d.opts[k] !== s.opts[k]) st[k] = d.opts[k];
    if (Object.keys(st).length) body.stdio = st;
  } else {
    const h: any = {};
    if (d.url.trim()) h.url = d.url.trim();
    const touched = d.headers.some((x: any) => x.clear || x.value !== "" || x.name.trim() !== x.was);
    if (touched || d.headers.length !== s.secrets.headers.length) {
      h.headers = d.headers.filter((x: any) => x.name.trim()).map((x: any) => (x.clear ? { name: x.name.trim(), value: null } : x.value !== "" ? { name: x.name.trim(), value: x.value } : { name: x.name.trim() }));
    }
    // (Stage 3.7r) the bearer field switches auth: a value on a server without one turns bearer on, clearing turns it off
    if (d.bearer && d.bearer.had) { if (d.bearer.clear) h.auth = "none"; else if (d.bearer.value !== "") h.bearer = d.bearer.value; }
    else if (d.bearer && d.bearer.value !== "") { h.auth = "bearer"; h.bearer = d.bearer.value; }
    if (Object.keys(h).length) body.http = h;
  }
  for (const k of ["unattended", "instructions", "maskPatterns"]) if (d[k] !== s[k]) body[k] = d[k];
  // a field left blank (or not a number) keeps its value: Number("") would send 0 (idleMin 0 = never stop)
  const lim = (k: any) => { const v = String(d.limits[k] ?? "").trim(); return v !== "" && Number.isFinite(Number(v)) ? Number(v) : s.limits[k]; };
  if (LIMIT_KEYS.some((k) => lim(k) !== s.limits[k])) body.limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, lim(k)]));
  return body;
}
/**
 * Whether saving the draft changes a field of the launch hash (design §2.6.1), so the server needs a new approval: the
 * command line, env names, plain values and which are secret, passEnv, cwd, the four opt-ins, or (http) an address on
 * another origin. A name, a secret's value, headers, limits and the switches do not.
 */
export function mcpNeedsReapproval(s: any, d: any) {
  const b: any = mcpDraftBody(d, s);
  if (b.stdio) {
    const st = b.stdio;
    if (st.line !== undefined || st.passEnv !== undefined || st.cwd !== undefined) return true;
    if (["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"].some((k) => st[k] !== undefined)) return true;
    if (st.env !== undefined && !sameList(envShape(d.env), envShape(mcpDraftOf(s).env))) return true;
  }
  if (b.http && b.http.url !== undefined) {
    try { return new URL(b.http.url).origin !== (s.http ? s.http.origin : ""); } catch { return true; }
  }
  return false;
}

// ---- the add form's paste (design §6.4 mcpPastedSecrets)
/** Names that hold a credential (src/mcp/import.ts SECRET_NAME; those import makes secret entries). */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|AUTH|CREDENTIAL|PRIVATE|COOKIE|SESSION|DSN|_URI|_URL)$/i;
/** A README placeholder (<YOUR_TOKEN>, ${input:x}, YOUR_KEY, xxx, ..., changeme): no value. */
const PLACEHOLDER = /^(<[^<>]{1,80}>|\$\{input:[^}]{1,80}\}|your[_-][a-z0-9_-]{1,60}|xxx+|\.\.\.|changeme)$/i;
/** A value that looks like a key whatever its name (common token prefixes). */
const TOKEN_LIKE = /^(sk-|sk_|rk_|pk_live|ghp_|gho_|ghs_|ghu_|github_pat_|glpat-|xox[abpr]-|AKIA|AIza|ya29\.|eyJ)[A-Za-z0-9._-]{8,}/;
/** Names that must stay plain values (src/mcp/config.ts MUST_BE_PLAIN, any case): never moved, the server refuses them as secrets. */
const MUST_BE_PLAIN = [
  /^LD_/, /^DYLD_/, /^NODE_/, /^NPM_CONFIG_/, /^PYTHON/, /^PIP_/, /^UV_/, /^BUN_/, /^DENO_/, /^JAVA_TOOL_OPTIONS$/, /^_JAVA_OPTIONS$/,
  /^JDK_JAVA_OPTIONS$/, /^GLIBC_TUNABLES$/, /^GCONV_PATH$/, /^LOCPATH$/, /^PERL5/, /^PERLLIB$/, /^RUBY/, /^GEM_/, /^BASH_ENV$/,
  /^ENV$/, /^BASHOPTS$/, /^SHELLOPTS$/, /^PS4$/, /^PROMPT_COMMAND$/, /^PATH$/, /^HOME$/, /^XDG_/, /^TMPDIR$/, /^TMP$/, /^TEMP$/,
  /_PROXY$/, /^ALL_PROXY$/, /^NO_PROXY$/, /^SSL_CERT_/, /^REQUESTS_CA_BUNDLE$/, /^CURL_CA_BUNDLE$/, /^NODE_EXTRA_CA_CERTS$/,
  /^NODE_TLS_REJECT_UNAUTHORIZED$/, /^GIT_/, /^DOCKER_/, /^KUBECONFIG$/,
];
const mustBePlain = (name: any) => MUST_BE_PLAIN.some((r) => r.test(String(name).toUpperCase()));
const movable = (name: any, v: any) => typeof v === "string" && v.trim() !== "" && !PLACEHOLDER.test(v.trim()) && !mustBePlain(name) && (SECRET_NAME.test(name) || TOKEN_LIKE.test(v.trim()));
/**
 * A pasted config or command line: the secret values move out of the text into `moved` (one entry per server, in the
 * order the text lists them, which is the order import answers: {env: {NAME: value}, headers: {Name: value}, bearer?}),
 * and `text` is the copy sent to the server and left in the box (each moved value emptied: import then asks for it).
 * JSON comes back re-indented; a command line keeps its words. Nothing moved: the same text.
 */
export function mcpPastedSecrets(text: any) {
  const raw = String(text == null ? "" : text);
  const s = raw.trim();
  // (Stage 3.7r) a README's `"name": {...}` fragment is read as the object it is part of, as import reads it
  let frag;
  if (s.startsWith('"')) { try { const f = JSON.parse(`{${s.replace(/,\s*$/, "")}}`); if (isObj(f)) frag = f; } catch {} }
  if (s.startsWith("{") || frag) {
    let j = frag;
    if (!j) { try { j = JSON.parse(s); } catch { return { text: raw, moved: [] }; } }
    if (!isObj(j)) return { text: raw, moved: [] };
    const map = isObj(j.mcpServers) ? j.mcpServers : isObj(j.servers) ? j.servers : null;
    const one = (o: any) => isObj(o) && (typeof o.command === "string" || typeof o.url === "string" || typeof o.serverUrl === "string" || typeof o.httpUrl === "string");
    // a fragment's servers (`"a": {...}, "b": {...}`): each value a server, as import's fromJson reads them
    const vals = Object.values(j);
    const entries = map ? Object.values(map) : !one(j) && vals.length && vals.every(one) ? vals : [j];
    let any = false;
    const moved = entries.map((o) => {
      const m: any = { env: {}, headers: {} };
      if (!isObj(o)) return m;
      if (isObj(o.env)) for (const [k, v] of Object.entries<any>(o.env)) if (movable(k, v)) { m.env[k] = v.trim(); o.env[k] = ""; any = true; }
      if (isObj(o.headers)) {
        for (const [k, v] of Object.entries(o.headers)) {
          if (typeof v !== "string" || !v.trim() || PLACEHOLDER.test(v.trim())) continue;
          const b = /^authorization$/i.test(k) ? /^Bearer\s+(\S+)$/i.exec(v.trim()) : null;
          if (b) { if (PLACEHOLDER.test(b[1])) continue; m.bearer = b[1]; o.headers[k] = "Bearer "; }
          else { m.headers[k] = v.trim(); o.headers[k] = ""; }
          any = true;
        }
      }
      return m;
    });
    return any ? { text: JSON.stringify(j, null, 2), moved } : { text: raw, moved };
  }
  // a command line: leading NAME=value words, docker's (and another client's add line's) -e / --env NAME=value, and
  // (Stage 3.7r) an `Authorization: Bearer <token>` header's token (claude mcp add -H ...: the box keeps `Bearer '`)
  const words = s.split(/\s+/);
  const m: any = { env: {}, headers: {} };
  let any = false, lead = true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (i >= 2 && /^Bearer$/i.test(w) && /^['"]?Authorization:$/i.test(words[i - 1]) && i + 1 < words.length) {
      const q = /^(.*?)(['"]?)$/.exec(words[i + 1])!;
      if (q[1] && !PLACEHOLDER.test(q[1])) { m.bearer = q[1]; words[i + 1] = q[2]; any = true; }
      lead = false;
      i++;
      continue;
    }
    const kvm = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w);
    const isEnvFlag = i > 0 && (words[i - 1] === "-e" || words[i - 1] === "--env");
    if (kvm && (lead || isEnvFlag)) {
      const v = kvm[2].replace(/^(['"])(.*)\1$/, "$2");
      if (movable(kvm[1], v)) { m.env[kvm[1]] = v; words[i] = `${kvm[1]}=`; any = true; }
      continue;
    }
    if (!kvm && !(w === "-e" || w === "--env")) lead = false;
  }
  return any ? { text: words.join(" "), moved: [m] } : { text: raw, moved: s ? [m] : [] };
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { mcpDraftOf, mcpDraftBody, mcpNeedsReapproval, mcpPastedSecrets });
}
