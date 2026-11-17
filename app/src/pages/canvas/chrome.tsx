// Small pieces the canvas views share: the one status pill, a row's ⋯ menu, an avatar stack and
// sentence-case section titles.

import { useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { isWebDeploy } from "../../omega/platform";
import { Menu, type MenuEntry } from "../../shell/Menus";
import type { CanvasInfo } from "./api";
import { initials } from "./people";
import { refusedWords, type RoomStatus } from "./room";

/** What the personal canvas is called, everywhere. */
export const SCRATCHPAD = "My scratchpad";

/** The canvas's name as people see it ("My scratchpad" for the personal one). */
export const canvasName = (c: Pick<CanvasInfo, "kind" | "name">) => (c.kind === "personal" ? SCRATCHPAD : c.name);

export type Tone = "ok" | "warn" | "bad" | "muted";

export interface SyncState {
  tone: Tone;
  text: string;
  /** For a narrow header. */
  short?: string;
  /** The longer explanation (hover / focus). */
  hint: string;
}

/** How long "Connecting…" may show before the board says it is offline. */
export const CONNECT_GRACE_MS = 3000;

const SAVED_HINT = "Your changes are saved to Omega Star and shown to everyone on this canvas. If you go offline, keep working: changes sync when you're back.";

/**
 * The board's one status, in words. `waited`: the first CONNECT_GRACE_MS have passed. `stale`: the
 * canvas's details came from the copy on this computer (Omega Star didn't answer).
 */
export function syncState(s: RoomStatus | null, opts: { waited: boolean; stale?: boolean; personal?: boolean }): SyncState {
  if (s?.gone) return { tone: "bad", text: "You no longer have access", short: "No access", hint: "Omega Star closed this canvas for you. Your edits stay on this computer." };
  if (s?.refused) return { tone: "bad", text: "Not saved — copy your work, then reload", short: "Not saved", hint: refusedWords(s.refused) };
  const pending = s?.pending ?? 0;
  const changes = `${pending} ${pending === 1 ? "change" : "changes"}`;
  if (s?.synced) {
    if (pending > 0) return { tone: "muted", text: "Saving…", hint: `${changes} on the way to Omega Star.` };
    return opts.personal
      ? { tone: "ok", text: "Saved", hint: "Saved to Omega Star. Only you can see your scratchpad." }
      : { tone: "ok", text: "Saved · live", short: "Saved", hint: SAVED_HINT };
  }
  if (pending > 0) return { tone: "warn", text: `Offline — ${changes} will sync`, short: `Offline · ${pending} to sync`, hint: `You're offline. Keep working: ${changes} sync when you're back.` };
  if (!opts.waited && !opts.stale) return { tone: "muted", text: "Connecting…", hint: "Connecting to Omega Star." };
  return { tone: "warn", text: "Offline — showing your last copy", short: "Offline", hint: "Omega Star isn't answering. This is the copy on this computer; it catches up when you're back online." };
}

/** A board kept only here: in this browser (the web app, a dev browser) or on this computer (the desktop app). */
export function localState(desktop: boolean, web = isWebDeploy): SyncState {
  if (desktop) return { tone: "muted", text: "Only on this computer", short: "This computer only", hint: "Saved on this computer only. Nobody else can see it." };
  const elsewhere = web ? "" : ": shared canvases open in the Omega Star desktop app";
  return { tone: "muted", text: "Only in this browser", short: "This browser only", hint: `Saved in this browser only. Nobody else can see it${elsewhere}.` };
}

export function SyncPill({ state }: { state: SyncState }) {
  return (
    <span className={`cv-sync ${state.tone}`} role="status" tabIndex={0} title={state.hint} aria-label={`${state.text}. ${state.hint}`}>
      <span className="cv-sync-dot" aria-hidden />
      <span className={state.short ? "cv-sync-text long" : "cv-sync-text"}>{state.text}</span>
      {state.short && (
        <span className="cv-sync-text short" aria-hidden>
          {state.short}
        </span>
      )}
    </span>
  );
}

/** A row's actions behind ⋯ (Copy link, Rename, Delete…). */
export function RowMenu({ label, items }: { label: string; items: MenuEntry[] }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!items.length) return null;
  const toggle = () => {
    if (at) return setAt(null);
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ x: r.right - 220, y: r.bottom + 4 });
  };
  return (
    <>
      <button ref={btn} type="button" className="btn ghost icon cv-more" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!at} onClick={toggle}>
        <MoreHorizontal aria-hidden />
      </button>
      {at && <Menu x={Math.max(8, at.x)} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  );
}

/** Up to `max` people as overlapping initials in their presence colour, then "+N". */
export function Avatars({ names, max = 3, color }: { names: string[]; max?: number; color?(name: string, i: number): string }) {
  if (!names.length) return null;
  const shown = names.slice(0, max);
  return (
    <span className="cv-stack" aria-hidden>
      {shown.map((n, i) => (
        <span key={`${n}-${i}`} className="cv-avatar sm" style={color ? { background: color(n, i) } : undefined} title={n}>
          {initials(n)}
        </span>
      ))}
      {names.length > max && <span className="cv-avatar sm more">+{names.length - max}</span>}
    </span>
  );
}

/** "Your canvases 3": a sentence-case title and a muted count. */
export function SectionTitle({ children, n }: { children: ReactNode; n?: number }) {
  return (
    <h3 className="cv-title">
      {children}
      {typeof n === "number" && (
        <>
          {" "}
          <span className="cv-count">{n}</span>
        </>
      )}
    </h3>
  );
}
