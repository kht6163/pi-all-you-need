// One SYSTEM.md / APPEND_SYSTEM.md opened to edit (Stage 12.5h, D646; ./Lines.tsx opens it below its lines): GET
// /api/system-files/file?kind=…[&project=<id>] -> the masked text and its version; Save PUTs {text, version} (blank
// text removes the file), Cancel closes. A file the server says cannot be saved here (`locked`: a secret value in it,
// over 64 KB, not a regular file) shows read-only with the reason and no Save. A refused save says why in the status
// line (err.system_file_*, requestErrorText) and keeps the text. (Stage 12.5j) `event: system-files` of this file (a save
// in another tab, ./state.ts): a text not touched here is read again (the new text and version); one being edited is
// kept as it is, with a line saying the file changed (its save would be refused: 409 system_file_changed).
import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api.ts";
import type { ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { systemFilesEvents } from "./state.ts";
import type { EditableSystemFile } from "../../../src/shared/system-files.ts";

const LOCKED = { secret: "sysfiles.locked.secret", too_large: "sysfiles.locked.too_large", not_regular: "sysfiles.locked.not_regular" } as const;

export default function SystemFileEditor({ kind, name, project, onDone }: { kind: "system" | "append"; name: string; project?: string; onDone: (saved: { name: string; removed: boolean } | null) => void }) {
  const t = useT();
  const url = `/api/system-files/file?kind=${kind}${project ? `&project=${encodeURIComponent(project)}` : ""}`;
  const [file, setFile] = useState<EditableSystemFile | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // (Stage 12.5j) this file's saves elsewhere: how many so far (the one when it opened: not a change)
  const ev = useStore(systemFilesEvents, (s) => (s.project === (project ?? "") && s.kind === kind ? s.n : -1));
  const evSeen = useRef(ev);
  const [load, setLoad] = useState(0);
  useEffect(() => {
    let live = true;
    api(url).then((r) => {
      if (!live) return;
      const f = r as EditableSystemFile;
      setFile(f); setText(f.text); setChanged(false);
    }).catch((e: ApiError) => { if (live) setErr(requestErrorText(e?.code, e?.message, e?.params)); });
    return () => { live = false; };
  }, [url, load]);
  useEffect(() => {
    if (ev === -1 || ev === evSeen.current) return;
    evSeen.current = ev;
    if (busy) return; // (this tab's own save: the editor closes when it is answered)
    if (!file || text === file.text) setLoad((n) => n + 1); // nothing typed: the new text
    else setChanged(true);
  }, [ev]); // eslint-disable-line react-hooks/exhaustive-deps
  // the text drawn: focused (once: the file is set once)
  useEffect(() => { if (file) area.current?.focus(); }, [file]);
  const save = async () => {
    if (!file || file.locked || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await api(url, { method: "PUT", body: JSON.stringify({ text, version: file.version }) }) as EditableSystemFile;
      onDone({ name, removed: !r.exists });
    } catch (e) {
      const x = e as ApiError;
      setErr(requestErrorText(x?.code, x?.message, x?.params));
      setBusy(false);
    }
  };
  const id = `sysf-edit-${kind}${project ? `-${project}` : ""}`;
  const locked = file?.locked;
  return (
    <div className="sysf-edit" data-sysf-edit={kind}>
      <label className="sysf-edit-label" htmlFor={id}>{t("sysfiles.editing", { path: file?.path ?? name })}</label>
      {file ? (
        <textarea id={id} ref={area} className="input sysf-area" rows={8} spellCheck={false} value={text} readOnly={!!locked} disabled={busy}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onDone(null); } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(); } }} />
      ) : null}
      {file && !locked ? <p className="field-hint sysf-edit-hint">{t(file.exists ? "sysfiles.emptyRemoves" : "sysfiles.newFile")}</p> : null}
      {locked ? <p className="sysf-edit-msg warn" role="status">{t(LOCKED[locked])}</p> : null}
      {changed ? <p className="sysf-edit-msg warn sysf-changed" role="status">{t("sysfiles.changedElsewhere", { name })}</p> : null}
      {err ? <p className="sysf-edit-msg error" role="alert">{err}</p> : null}
      <div className="sysf-edit-actions">
        {file && !locked ? <button type="button" className="btn btn-primary btn-sm sysf-save" disabled={busy} onClick={() => void save()}>{t(busy ? "sysfiles.saving" : "sysfiles.save")}</button> : null}
        <button type="button" className="btn btn-sm sysf-cancel" onClick={() => onDone(null)}>{t(locked ? "sysfiles.close" : "sysfiles.cancel")}</button>
      </div>
    </div>
  );
}
