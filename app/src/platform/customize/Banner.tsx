// The Customize banner over the page (CONTRACT §6.5): whose layout the changes go to, Undo, Reset (just me, after
// a confirmation), Done, and a save's error with the server's hint. Escape outside a field or dialog is Done.
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../ui/human";
import { listOverlays } from "../api";
import { useMe } from "../layout/hooks";
import type { Overlay, PlatformMe } from "../types";
import { dismissError, finish, resetMine, undo, useSession } from "./session";
import { customizeTargetOf, layoutTargetOf, startCustomize, useCustomizeState, type CustomizeTarget } from "./state";

export interface TargetOption {
  value: string;
  label: string;
}

/** Everyone: admins and people who may edit the org layout. */
export const canEditOrg = (me: PlatformMe | null): boolean => !!me && (me.admin || me.can.edit_org_layout);

/** Audience overlays the caller owns (admins: every audience overlay they can see). */
export const ownedOverlays = (me: PlatformMe | null, list: readonly Overlay[]): Overlay[] =>
  me ? list.filter((o) => o.scope === "audience" && (o.owner_person_id === me.person.id || me.admin)) : [];

/** Just me, Everyone (when allowed), each owned overlay, and the current target even if the lists don't name it. */
export function targetOptions(me: PlatformMe | null, overlays: readonly Overlay[], current: CustomizeTarget): TargetOption[] {
  const out: TargetOption[] = [{ value: "me", label: "Just me" }];
  if (canEditOrg(me) || current.kind === "org") out.push({ value: "org", label: "Everyone" });
  for (const o of ownedOverlays(me, overlays)) out.push({ value: o.slug, label: o.name || o.slug });
  const value = layoutTargetOf(current);
  if (!out.some((o) => o.value === value)) out.push({ value, label: value });
  return out;
}

function useOwnedOverlays(me: PlatformMe | null): Overlay[] {
  const [list, setList] = useState<Overlay[]>([]);
  const id = me?.person.id;
  useEffect(() => {
    if (!id) return;
    let live = true;
    listOverlays().then(
      (l) => live && setList(l),
      () => live && setList([]),
    );
    return () => void (live = false);
  }, [id]);
  return ownedOverlays(me, list);
}

/** Escape that isn't a field's, a menu's or a dialog's own. */
function leavesCustomize(e: KeyboardEvent): boolean {
  if (e.key !== "Escape" || e.defaultPrevented) return false;
  const t = e.target as HTMLElement | null;
  if (t?.closest?.("input, textarea, select, [contenteditable='true'], [role=dialog], [role=menu], [role=listbox]")) return false;
  return !document.querySelector("[aria-modal='true'], [role=menu]");
}

export function CustomizeBanner() {
  const { active, target } = useCustomizeState();
  return active ? <Banner target={target} /> : null;
}

function Banner({ target }: { target: CustomizeTarget }) {
  const me = useMe();
  const overlays = useOwnedOverlays(me);
  const s = useSession();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const options = targetOptions(me, overlays, target);
  const mine = target.kind === "me";

  useEffect(() => {
    const k = (e: KeyboardEvent) => leavesCustomize(e) && void finish();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  const reset = async () => {
    setConfirm(false);
    setBusy(true);
    await resetMine();
    setBusy(false);
  };
  const status = s.saving ? "Saving…" : s.waiting ? "Changes waiting to save…" : null;

  return (
    <section className="cz-banner" role="region" aria-label="Customize layout">
      <div className="cz-banner-main">
        <strong className="cz-banner-title">Customizing</strong>
        <label className="cz-target">
          <span>Changes apply to</span>
          <select className="field" value={layoutTargetOf(target)} onChange={(e) => startCustomize(customizeTargetOf(e.target.value))} aria-label="Changes apply to">
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <span className="cz-status" role="status" aria-live="polite">
          {status}
        </span>
        <span className="cz-spacer" />
        <button type="button" className="btn ghost" data-act="undo" disabled={!s.undo} title={s.undo ? `Undo: ${s.undo}` : "Nothing to undo"} onClick={undo}>
          Undo
        </button>
        {mine && (
          <button type="button" className="btn ghost" data-act="reset" disabled={busy} onClick={() => setConfirm(true)}>
            {busy ? "Resetting…" : "Reset"}
          </button>
        )}
        <button type="button" className="btn primary" data-act="done" onClick={() => void finish()}>
          Done
        </button>
      </div>
      {s.error && (
        <div className="cz-error" role="alert">
          <span>
            <strong>Not saved: {s.error.message}</strong>
            {s.error.hint && <span className="cz-error-hint"> {s.error.hint}</span>}
          </span>
          <button type="button" className="btn ghost" onClick={dismissError}>
            Dismiss
          </button>
        </div>
      )}
      <ConfirmDialog open={confirm} title="Reset your layout?" verb="Reset" danger onCancel={() => setConfirm(false)} onConfirm={() => void reset()}>
        Every space, page and section you've hidden, moved, renamed or added goes back to your org's layout. Your plugins stay.
      </ConfirmDialog>
    </section>
  );
}
