// rust-analyzer without cargo (Stage 3.9s, D177): where the project is has no cargo (none on the commands' PATH there),
// rust-analyzer cannot read the workspace (`cargo metadata`) and answers nothing across files. piayn then describes the
// crates itself as an inline rust-project.json (rust-analyzer's linkedProjects): for every folder the server serves (the
// root and its sessions' worktrees), each Cargo.toml package found at the folder's top or as a [workspace] member — its
// src/lib.rs and src/main.rs (the binary depending on the library, by the package's name), with its edition. Names,
// definitions, references, hover and rename then work inside the project's own crates; external crates and std do
// not resolve (no registry, no sysroot) and compiler errors (cargo check) are not reported.
import type { ProjectBackend } from "../backend.ts";

type Crate = { display_name?: string; root_module: string; edition: string; deps: { crate: number; name: string }[]; is_workspace_member: boolean; cfg: string[]; env: Record<string, string> };

const read = async (b: ProjectBackend, p: string): Promise<string | undefined> => {
  const r: any = await b.fs.call("readTextFile", [p]).catch(() => undefined);
  return r?.ok ? String(r.value) : undefined;
};
const isFile = async (b: ProjectBackend, p: string) => (await b.pathKind(p, { follow: true }).catch(() => "missing")) === "file";

/** The [package] name and edition, and the [workspace] members (literal paths; a trailing /* lists that folder). */
function parseCargo(text: string): { name?: string; edition: string; members: string[] } {
  let section = "", name: string | undefined, edition = "2015";
  const members: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.replace(/#.*$/, "").trim();
    const s = /^\[([^\]]+)\]$/.exec(l);
    if (s) { section = s[1]!.trim(); continue; }
    const kv = /^([A-Za-z_.-]+)\s*=\s*(.*)$/.exec(l);
    if (!kv) continue;
    const str = /^"([^"]*)"/.exec(kv[2]!)?.[1];
    if (section === "package" && kv[1] === "name" && str) name = str;
    if (section === "package" && kv[1] === "edition" && str) edition = str;
    if (section === "workspace" && kv[1] === "members") {
      let v = kv[2]!;
      while (!v.includes("]") && i + 1 < lines.length) v += lines[++i]!;
      for (const m of v.matchAll(/"([^"]+)"/g)) members.push(m[1]!);
    }
  }
  return { name, edition: /^20\d\d$/.test(edition) ? edition : "2021", members };
}

/** The packages (folders with a Cargo.toml) of a folder: itself and its [workspace] members, at most 200. */
async function packages(b: ProjectBackend, folder: string): Promise<string[]> {
  const root = await read(b, `${folder}/Cargo.toml`);
  if (root === undefined) return [];
  const out = [folder];
  for (const m of parseCargo(root).members) {
    if (m.includes("..") || m.startsWith("/")) continue;
    if (m.endsWith("/*")) {
      const r: any = await b.fs.call("listDir", [`${folder}/${m.slice(0, -2)}`]).catch(() => undefined);
      for (const e of r?.ok && Array.isArray(r.value) ? r.value : []) {
        const n = typeof e === "string" ? e : e?.name;
        if (typeof n === "string" && !n.startsWith(".")) out.push(`${folder}/${m.slice(0, -2)}/${n}`);
      }
    } else if (!m.includes("*")) out.push(`${folder}/${m}`);
    if (out.length >= 200) break;
  }
  return out;
}

/** The inline project of the folders, or undefined when none has a crate. */
export async function rustProject(b: ProjectBackend, folders: readonly string[]): Promise<{ crates: Crate[] } | undefined> {
  const crates: Crate[] = [];
  for (const folder of folders) {
    for (const pkg of await packages(b, folder)) {
      const text = await read(b, `${pkg}/Cargo.toml`);
      if (text === undefined) continue;
      const { name, edition } = parseCargo(text);
      const crate = (root_module: string, deps: Crate["deps"]): Crate => ({ ...(name ? { display_name: name } : {}), root_module, edition, deps, is_workspace_member: true, cfg: [], env: {} });
      let lib: number | undefined;
      if (await isFile(b, `${pkg}/src/lib.rs`)) { lib = crates.length; crates.push(crate(`${pkg}/src/lib.rs`, [])); }
      if (await isFile(b, `${pkg}/src/main.rs`)) crates.push(crate(`${pkg}/src/main.rs`, lib !== undefined && name ? [{ crate: lib, name: name.replace(/-/g, "_") }] : []));
    }
  }
  return crates.length ? { crates } : undefined;
}

/** Whether cargo runs where the project is (the commands' PATH locally, the account's login PATH on an SSH host). */
export async function hasCargo(b: ProjectBackend): Promise<boolean> {
  const r = await b.run(["/bin/sh", "-c", "command -v cargo >/dev/null 2>&1"], { timeoutMs: 10_000 }).catch(() => undefined);
  return r?.code === 0;
}
