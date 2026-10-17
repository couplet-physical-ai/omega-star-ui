// Arc's (and Copper's) update button: not a dialog, a button you cannot miss in the place you
// already look. Full width at the sidebar's foot (between the rows and the space strip), a capsule
// in the toolbar with the tabs across the top, a round badge in the window's bottom-left corner
// with the sidebar hidden. One click does the step that is due (Restart to update once the
// signed feed's download is verified; on Homebrew's path, install first); right-click has What's
// New…, Remind me later and Settings…. Never relaunches without a click. See ./state.ts.

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowDownCircle, ArrowUp, ArrowUpCircle, RotateCcw } from "lucide-react";
import type { SpaceColor } from "../../omega";
import { Menu, Scrim, type MenuEntry } from "../Menus";
import { SWATCH } from "../spaceColors";
import { useAppearance } from "../appearance";
import { cueHelp, cueTitle, failLine, firstAppearance, later, press, updateInk, useUpdates, type UpdateCue } from "./state";
import "./updates.css";

type Variant = "wide" | "compact" | "corner";

export const openUpdateSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "updates" }, cancelable: true }));

function Mark({ cue, bare }: { cue: UpdateCue; bare: boolean }) {
  const size = bare ? 15 : 16;
  if (cue.kind === "failed") return <RotateCcw size={size} aria-hidden className="upd-mark" />;
  if (cue.kind === "ready") return bare ? <ArrowUp size={size} aria-hidden className="upd-mark" /> : <ArrowUpCircle size={size} aria-hidden className="upd-mark" />;
  return bare ? <ArrowDown size={size} aria-hidden className="upd-mark" /> : <ArrowDownCircle size={size} aria-hidden className="upd-mark" />;
}

export function UpdatePillView({ cue, color, variant, current, notes }: { cue: UpdateCue; color: SpaceColor; variant: Variant; current: string; notes: string | null }) {
  const look = useAppearance();
  const dark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
  const ink = updateInk(SWATCH[color] ?? SWATCH.orange, dark);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [problem, setProblem] = useState<{ x: number; y: number } | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const { notesAsked } = useUpdates();
  const asked = useRef(notesAsked);
  useEffect(() => {
    if (notesAsked !== asked.current) {
      asked.current = notesAsked;
      setNotesOpen(true);
    }
  }, [notesAsked]);

  // The entrance (a band of light, the arrow's hop) once per version and step in a run; under
  // reduce motion it only fades in (styles zero the animation).
  const [intro, setIntro] = useState(false);
  useEffect(() => {
    if ((cue.kind === "available" || cue.kind === "ready") && firstAppearance(cue)) setIntro(true);
  }, [cue.kind, cue.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const quiet = cue.kind === "failed";
  const title = cueTitle(cue, variant !== "wide");
  const help = cueHelp(cue, current);
  const busy = cue.kind === "downloading" || cue.kind === "installing";
  const items: MenuEntry[] = [
    ...(busy ? [] : [{ label: cue.kind === "failed" ? "Retry" : cueTitle(cue), run: press }]),
    ...(notes ? [{ label: "What's new…", run: () => setNotesOpen(true) }] : []),
    { label: "Remind me later", run: later },
    "sep",
    { label: "Settings…", run: openUpdateSettings },
  ];
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  };
  // A failed update says why first (one click), with Retry and Fix in Settings; it never retries blind.
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (cue.kind !== "failed") return press();
    const r = e.currentTarget.getBoundingClientRect();
    setProblem({ x: r.left, y: r.top > innerHeight / 2 ? r.top - 4 : r.bottom + 4 });
  };

  return (
    <>
      <button
        type="button"
        className={`upd-pill ${variant} is-${cue.kind}${quiet ? " quiet" : ""}${intro && !look.reduceMotion ? " intro" : ""}`}
        style={quiet ? undefined : ({ ["--upd-fill" as string]: ink.fill, ["--upd-ink" as string]: ink.label } as CSSProperties)}
        title={help}
        aria-label={cueTitle(cue)}
        aria-haspopup={cue.kind === "failed" ? "dialog" : undefined}
        aria-expanded={cue.kind === "failed" ? !!problem : undefined}
        aria-busy={busy || undefined}
        data-state={cue.kind}
        onClick={onClick}
        onContextMenu={onContextMenu}
        onAnimationEnd={(e) => e.animationName === "upd-sheen" && setIntro(false)}
      >
        {cue.kind === "downloading" && (
          <span className={`upd-bar${cue.progress == null ? " indeterminate" : ""}`} style={cue.progress == null ? undefined : { width: `${Math.round(cue.progress * 100)}%` }} aria-hidden />
        )}
        <Mark cue={cue} bare={variant === "corner"} />
        <span className="upd-label">{title}</span>
      </button>
      {menu && <Menu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
      {problem && cue.kind === "failed" && <FailedPopover cue={cue} at={problem} onClose={() => setProblem(null)} />}
      {notesOpen && notes && <WhatsNew version={cue.version} notes={notes} onClose={() => setNotesOpen(false)} />}
    </>
  );
}

/** Why the update failed, in words, with Retry and Fix in Settings (the raw text is in the log). */
function FailedPopover({ cue, at, onClose }: { cue: Extract<UpdateCue, { kind: "failed" }>; at: { x: number; y: number }; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button.primary")?.focus();
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) onClose();
    };
    addEventListener("mousedown", away, true);
    addEventListener("keydown", away);
    return () => {
      removeEventListener("mousedown", away, true);
      removeEventListener("keydown", away);
    };
  }, [onClose]);
  const above = at.y > innerHeight / 2;
  const style: CSSProperties = { left: Math.max(8, Math.min(at.x, innerWidth - 288)), ...(above ? { bottom: innerHeight - at.y } : { top: at.y }) };
  return createPortal(
    <div className="upd-problem" role="dialog" aria-label="Update failed" ref={ref} style={style}>
      <p>{failLine(cue)}</p>
      <div className="upd-problem-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onClose();
            openUpdateSettings();
          }}
        >
          Fix in Settings
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            onClose();
            press();
          }}
        >
          Retry
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Conventional-commit prefixes ("fix(shell): ", "feat: ") and what they group under. */
const PREFIX = /^(feat|fix|perf|refactor|docs|chore|build|ci|test|style)(\([^)]*\))?!?:\s*/i;

/** One release-note line, cleaned: no "by @who in <url>", no commit prefix, no markdown bold. */
export function cleanNote(line: string): string {
  return line
    .replace(/^\s*[*-]\s+/, "")
    .replace(/\s+by @\S+ in https?:\/\/\S+$/, "")
    .replace(/\s+in https?:\/\/\S+$/, "")
    .replace(PREFIX, "")
    .replace(/\*\*/g, "")
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

/** The notes as groups people read: New, Fixed, then everything else ("Other changes"). */
export function noteGroups(notes: string): { title: string; items: string[] }[] {
  const out = { New: [] as string[], Fixed: [] as string[], "Other changes": [] as string[] };
  for (const raw of notes.split("\n")) {
    const l = raw.trim();
    if (!l || /^#/.test(l) || /^\*\*Full Changelog/i.test(l) || /^Full Changelog/i.test(l)) continue;
    if (/^\*\*New Contributors/i.test(l) || /made their first contribution/i.test(l)) continue;
    const bare = l.replace(/^\s*[*-]\s+/, "");
    const kind = /^feat/i.test(bare) ? "New" : /^fix/i.test(bare) ? "Fixed" : "Other changes";
    const text = cleanNote(l);
    if (text) out[kind].push(text);
  }
  return (Object.entries(out) as [string, string[]][]).filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
}

/** The release's notes (the feed's markdown, or GitHub's generated "What's Changed"), cleaned and grouped. */
export function WhatsNew({ version, notes, onClose }: { version: string; notes: string; onClose(): void }) {
  const { status, cue } = useUpdates();
  const groups = noteGroups(notes);
  const single = groups.length === 1 && groups[0].title === "Other changes";
  return (
    <Scrim onClose={onClose}>
      <div className="dialog upd-notes" role="dialog" aria-label={`What's new in Omega Star ${version}`}>
        <h2>What's new in Omega Star {version}</h2>
        <div className="upd-notes-body">
          {groups.map((g) => (
            <section key={g.title}>
              {!single && <h3>{g.title}</h3>}
              {g.items.map((l, i) => (
                <p key={i} className="li">
                  {l}
                </p>
              ))}
            </section>
          ))}
          {!groups.length && <p className="muted">No notes for this release.</p>}
        </div>
        <div className="actions">
          {status?.releaseUrl && (
            <a className="btn ghost" href={status.releaseUrl} target="_blank" rel="noreferrer">
              Full release
            </a>
          )}
          <button className="btn" onClick={onClose}>
            Close
          </button>
          {cue && cue.kind !== "downloading" && cue.kind !== "installing" && (
            <button
              className="btn primary"
              onClick={() => {
                onClose();
                press();
              }}
            >
              {cueTitle(cue)}
            </button>
          )}
        </div>
      </div>
    </Scrim>
  );
}

/** The sidebar's wide pill, between the rows and the foot. Takes no room while there is nothing to say. */
export function UpdatePillSlot({ color }: { color: SpaceColor }) {
  const { cue, status } = useUpdates();
  if (!cue) return null;
  return (
    <div className="upd-slot">
      <UpdatePillView cue={cue} color={color} variant="wide" current={status?.current ?? ""} notes={status?.notes ?? null} />
    </div>
  );
}

/** The toolbar's capsule (tabs across the top). Nothing at all is drawn while there is no update. */
export function UpdateToolbarPill({ color }: { color: SpaceColor }) {
  const { cue, status } = useUpdates();
  if (!cue) return null;
  return <UpdatePillView cue={cue} color={color} variant="compact" current={status?.current ?? ""} notes={status?.notes ?? null} />;
}

/** The hidden sidebar's badge in the window's bottom-left corner; spells out its label under the pointer. */
export function UpdateCorner({ color }: { color: SpaceColor }) {
  const { cue, status } = useUpdates();
  if (!cue) return null;
  return (
    <div className="upd-corner">
      <UpdatePillView cue={cue} color={color} variant="corner" current={status?.current ?? ""} notes={status?.notes ?? null} />
    </div>
  );
}
