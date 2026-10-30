// owned by T-08
// Settings › Layout (CONTRACT §6.6): my changes (count, Reset), what else shapes my layout, Customize; managers see their overlays.
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../ui/human";
import { Card, Line } from "../../shell/settings/Card";
import { ago } from "../../shell/settings/UpdatesSection";
import { listOverlays } from "../api";
import { startCustomize, type CustomizeTarget } from "../customize";
import { useLayoutSnapshot, useMe } from "../layout/hooks";
import { refreshLayout, resetMyLayout, type LayoutSnapshot } from "../layout/store";
import type { OverlayInput, OverlayScope } from "../layout/types";
import type { Overlay, PlatformMe } from "../types";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SCOPE: Record<OverlayScope, string> = { org: "Everyone at Exowatt", audience: "A group you're in", person: "Just you" };

/** Settings is a dialog over the window Customize edits, so it steps aside first (its Esc closes it). */
function customize(target: CustomizeTarget) {
  dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  startCustomize(target);
}

/** Where the layout on screen came from, in words. */
export function sourceLine(s: LayoutSnapshot): string {
  const when = s.fetchedAt ? ago(new Date(s.fetchedAt).toISOString()) : null;
  if (s.source === "server") return `Up to date · checked ${when}`;
  if (s.source === "cache") return `Showing the layout from ${when} · couldn't check just now${s.error ? ` (${s.error})` : ""}`;
  return s.error ? `The standard layout · couldn't reach Omegastar (${s.error})` : "The standard layout";
}

/** "3 changes" to my own layout, saved plus not yet saved. */
export function myChanges(s: LayoutSnapshot): number {
  return (s.inputs?.overlays.find((o) => o.scope === "person")?.ops.length ?? 0) + s.pending;
}

function MyLayout({ snap }: { snap: LayoutSnapshot }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = myChanges(snap);
  const reset = async () => {
    setConfirm(false);
    setBusy(true);
    setError(null);
    try {
      await resetMyLayout();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Your layout">
      <Line
        title={count ? `${plural(count, "change")} of your own` : "No changes of your own"}
        sub={count ? "Spaces, pages and sections you've hidden, moved or renamed. Reset puts them back." : "Hide, move and rename spaces, pages and sections with Customize."}
      >
        <button type="button" className="btn" disabled={!count || busy} onClick={() => setConfirm(true)}>
          {busy ? "Resetting…" : "Reset"}
        </button>
        <button type="button" className="btn primary" onClick={() => customize({ kind: "me" })}>
          Customize
        </button>
      </Line>
      {error && <Line title="Couldn't reset" sub={error} />}
      <Line title="Layout" sub={sourceLine(snap)}>
        <button type="button" className="btn ghost" onClick={() => void refreshLayout()}>
          Check now
        </button>
      </Line>
      {snap.warnings.length > 0 && (
        <Line title={`${plural(snap.warnings.length, "change")} no longer apply`} sub="Their page, space or section is gone (a plugin was removed, or the app changed); they're skipped." />
      )}
      <ConfirmDialog open={confirm} title="Reset your layout?" verb="Reset" danger onCancel={() => setConfirm(false)} onConfirm={() => void reset()}>
        Your {plural(count, "change")} to spaces, pages and sections are undone. Your org's layout and your plugins stay.
      </ConfirmDialog>
    </Card>
  );
}

/** One overlay that applies to me, by its name when I may read it, else its slug. */
function overlayLine(o: OverlayInput, named: Map<string, Overlay>) {
  const name = named.get(o.slug)?.name ?? (o.scope === "org" ? "Exowatt" : o.slug);
  return <Line key={`${o.scope}:${o.slug}`} title={name} sub={`${SCOPE[o.scope] ?? o.scope} · ${plural(o.ops.length, "change")}`} />;
}

function Applied({ snap, named }: { snap: LayoutSnapshot; named: Map<string, Overlay> }) {
  const overlays = (snap.inputs?.overlays ?? []).filter((o) => o.scope !== "person" && o.ops.length > 0);
  const plugins = (snap.inputs?.plugins ?? []).filter((p) => p.status === "installed");
  if (!overlays.length && !plugins.length) return null;
  return (
    <Card title="Also shaping your layout">
      {plugins.map((p) => (
        <Line key={`plugin:${p.id}`} title={p.id} sub={`Plugin ${p.version} · adds its pages and sections`} />
      ))}
      {overlays.map((o) => overlayLine(o, named))}
    </Card>
  );
}

const manages = (me: PlatformMe | null) => !!me && (me.admin || me.roles.includes("author"));

function Managed({ me, list }: { me: PlatformMe | null; list: Overlay[] }) {
  const own = list.filter((o) => o.scope !== "person");
  if (!manages(me) || !own.length) return null;
  return (
    <Card title="Layouts you manage">
      {own.map((o) => {
        const canEdit = o.scope === "org" ? !!me?.can.edit_org_layout : true;
        const target: CustomizeTarget = o.scope === "org" ? { kind: "org" } : { kind: "overlay", slug: o.slug };
        return (
          <Line key={o.slug} title={o.name || o.slug} sub={`${SCOPE[o.scope]} · ${plural(o.ops.length, "change")} · revision ${o.revision}${o.enabled ? "" : " · off"}`} off={!o.enabled}>
            {canEdit && (
              <button type="button" className="btn ghost" onClick={() => customize(target)}>
                Customize
              </button>
            )}
          </Line>
        );
      })}
    </Card>
  );
}

export function LayoutSection() {
  const snap = useLayoutSnapshot();
  const me = useMe();
  const [list, setList] = useState<Overlay[]>([]);
  const canManage = manages(me);
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    listOverlays()
      .then((l) => live && setList(l))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [canManage, snap.inputs?.revision]);
  const named = new Map(list.map((o) => [o.slug, o]));
  return (
    <div className="set-page" aria-label="Layout">
      <MyLayout snap={snap} />
      <Applied snap={snap} named={named} />
      <Managed me={me} list={list} />
    </div>
  );
}
