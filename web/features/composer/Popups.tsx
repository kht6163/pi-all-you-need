// The rows of the composer's @ popup and / popup (Stage 8.7b, 8.7c; a lazy part since Stage 8.8g3, D432: their frames
// div#mention and div#cmd are PopupFrames.tsx, in the first chunk; the attachments are tokens, web/features/att-tokens):
//   MentionRows: the @ popup's rows (the store's `mention`; what a key or a pick does: ./mentions.ts;
//     app.d/mentions.js's renderMention)
//   CommandRows (Stage 8.7c; was app.d/commands.js renderCommands): the / popup's rows (the store's `cmd`;
//     ./commands.ts)
import { Fragment, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import type { MentionItem } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";
import { CommandFrame, MentionFrame } from "./PopupFrames.tsx";

/** `text` with the characters at `hits` in <mark> (lib markedText's runs). */
export function Marked({ text, hits }: { text: string; hits?: readonly number[] }): ReactNode {
  const on = new Set(hits || []), runs: { s: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const h = on.has(i), last = runs[runs.length - 1];
    if (last && last.hit === h) last.s += text[i]; else runs.push({ s: text[i]!, hit: h });
  }
  return <>{runs.map((r, i) => (r.hit ? <mark key={i}>{r.s}</mark> : <Fragment key={i}>{r.s}</Fragment>))}</>;
}

function Row({ it, i, on }: { it: MentionItem; i: number; on: boolean }): ReactNode {
  const t = useT();
  const ag = it.agent;
  if (ag) {
    return (
      <div className="mn-opt ag-mn" id={`mn-${i}`} role="option" aria-selected={on} data-i={i} title={`@${ag.name} · ${ag.description}`}>
        <Icon name="sparkle" cls="mn-icon ag-mn-icon" />
        <span className="mn-name"><Marked text={ag.name} hits={ag.hits} /></span>
        <span className="cmd-desc ag-mn-desc">{ag.description}</span>
        <span className="cmd-kind">{t(ag.scope === "global" ? "agents.scope.global" : "agents.scope.project")}</span>
      </div>
    );
  }
  return (
    <div className="mn-opt" id={`mn-${i}`} role="option" aria-selected={on} data-i={i}>
      <Icon name={it.dir ? "folder" : "file"} cls="mn-icon" />
      <span className="mn-name"><Marked text={it.dir ? `${it.name}/` : it.name || ""} hits={it.nameHits} /></span>
      {it.parent ? <span className="mn-parent"><Marked text={it.parent} hits={it.parentHits} /></span> : null}
    </div>
  );
}

/** The @ popup's rows (none while it does not show). */
export function MentionRows(): ReactNode {
  const t = useT();
  const pop = useStore(stores().composer, (s) => s.mention);
  let rows: ReactNode[] = [];
  if (pop) {
    rows = pop.items.map((it, i) => <Row key={it.key ?? `f:${it.path ?? it.name}:${i}`} it={it} i={i} on={i === pop.pick} />);
    const note = (key: string) => <p key="note" className="mn-note">{t(key)}</p>;
    const nx = pop.extra.length;
    if (nx) { // the feature's group, then the files' under their own head
      rows.splice(nx, 0, <div key="h-files" className="cmd-head">{t("mention.files")}</div>);
      rows.unshift(<div key="h-extra" className="cmd-head">{pop.extra[0]!.label}</div>);
      if (rows.length === nx + 2 && pop.list.has) rows.pop(); // (no file matches: no empty head)
    } else if (!rows.length) rows.push(note(pop.list.loading ? "mention.loading" : pop.list.failed ? "mention.failed" : "mention.none"));
    else if (pop.list.truncated) rows.push(note("mention.truncated"));
  }
  return <>{rows}</>;
}
/** The @ popup with its rows (tests; the page's: index.ts, its rows a lazy part). */
export const MentionPopup = (): ReactNode => <MentionFrame Rows={MentionRows} />;

/** The / popup's rows (none while it does not show). */
export function CommandRows(): ReactNode {
  const t = useT();
  const pop = useStore(stores().composer, (s) => s.cmd);
  const sid = useStore(stores().session, (s) => s.sid);
  const opt = (i: number, cls: string, kids: ReactNode, off = false) => (
    <div key={`o${i}`} className={cls} id={`cm-${i}`} role="option" aria-selected={!!pop && i === pop.pick} aria-disabled={off ? "true" : undefined} data-i={i}>{kids}</div>
  );
  let rows: ReactNode[] = [];
  if (pop && pop.arg) {
    const { head, note } = pop.arg;
    rows.push(<div key="head" className="cmd-head">{head}</div>);
    if (note) {
      rows.push(<div key="note" className="cmd-note"><Icon name="alert" /><div className="cmd-note-text"><span>{note.text}</span>{note.sub ? <span className="cmd-note-sub">{note.sub}</span> : null}</div></div>);
      if (note.group) rows.push(<div key="group" className="cmd-head">{note.group}</div>);
    }
    pop.items.forEach((it, i) => rows.push(opt(i, "mn-opt cmd-opt cmd-arg", <>
      <span className={it.now ? "cmd-name now" : "cmd-name"}>{it.name}</span>
      {it.label ? <span className="cmd-level">{it.label}</span> : null}
      {it.desc ? <span className="cmd-desc">{it.desc}</span> : null}
      {it.now ? <><span className="cmd-now">{t("think.now")}</span><Icon name="check" cls="cmd-check" /></> : null}
    </>)));
  } else if (pop) {
    rows = pop.items.map((c, i) => {
      const off = !!c.session && !sid; // (listed by /help only) picking it says it needs a session
      const hint = c.server ? c.argumentHint || (c.kind === "skill" ? t("cmd.skillArgs") : "") : "";
      return opt(i, off ? "mn-opt cmd-opt cmd-off" : "mn-opt cmd-opt", <>
        <span className="cmd-name"><Marked text={`/${c.name}`} hits={(c.hits || []).map((h: number) => h + 1)} /></span>
        {c.server ? <>
          {/* a template / skill: its own hint and description (the file's), and what it is */}
          {hint ? <span className="cmd-args">{hint}</span> : null}
          <span className="cmd-kind">{t(c.kind === "skill" ? "cmd.kindSkill" : "cmd.kindTemplate")}</span>
          {c.description ? <span className="cmd-desc">{c.description}</span> : null}
        </> : <>
          {c.args ? <span className="cmd-args">{t(`cmd.${c.name}.args`)}</span> : null}
          <span className="cmd-desc">{t(`cmd.${c.name}`)}</span>
        </>}
      </>, off);
    });
  }
  return <>{rows}</>;
}
/** The / popup with its rows (tests; the page's: index.ts, its rows a lazy part). */
export const CommandPopup = (): ReactNode => <CommandFrame Rows={CommandRows} />;
