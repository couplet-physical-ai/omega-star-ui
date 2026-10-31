// The Visibility tab's state for one audience: the tree as they see it, each row's badge, and the toggle that
// ensures their overlay then writes one op (POST …/ops) or the ops without the inverse one (PUT).
import { useCallback, useEffect, useMemo, useState } from "react";
import { startCustomize } from "../../customize";
import { builtinBase } from "../../layout/base";
import { layoutStore, markOwnWrite } from "../../layout/store";
import type { Layout, LayoutOp } from "../../layout/types";
import type { Overlay, OverlayPut, PluginDetail } from "../../types";
import * as api from "../api";
import { withEntry, type AdminData } from "../data";
import type { AdminAudience, DirectoryPerson } from "../types";
import { badgeFor, ownBadge, type Badge } from "./badges";
import {
  appended, deciding, hiddenMap, layersFor, pluginLayers, stepsFor, targetEntry, toggleOps, toggleTargets, treeOf,
  type Row, type Who,
} from "./model";

export interface Preview {
  layout: Layout | null;
  error: Error | null;
  loading: boolean;
}

/** A person's real layout (`GET /platform/layout/resolved?as=`), fetched again after each write (`version`). */
export function usePreview(email: string | null, version: number): Preview {
  const [p, setP] = useState<Preview>({ layout: null, error: null, loading: false });
  useEffect(() => {
    if (!email) return setP({ layout: null, error: null, loading: false });
    let live = true;
    setP((x) => ({ ...x, loading: true }));
    api.resolvedAs(email).then(
      (layout) => live && setP({ layout, error: null, loading: false }),
      (e: Error) => live && setP({ layout: null, error: e, loading: false }),
    );
    return () => void (live = false);
  }, [email, version]);
  return p;
}

export interface View {
  rows: Row[];
  hidden: ReadonlyMap<string, boolean>;
  badge(row: Row): Badge | null;
  target: AdminAudience | null;
  /** The audiences have loaded: until then (or after a failed load) toggles and Arrange stay off. */
  ready: boolean;
  preview: Preview;
  /** Ensures the audience's overlay, then hides or shows the row there. */
  toggle(row: Row, hide: boolean): Promise<void>;
  /** The overlay Arrange edits (ensured first). */
  ensure(): Promise<AdminAudience>;
}

/** Everyone's overlay is `org`, which always exists (migration 0042): never created from here. */
async function ensureFor(who: Who): Promise<AdminAudience> {
  if (who.kind === "department") return api.ensureDepartment(who.name);
  if (who.kind === "person") return api.ensurePerson(who.person.email);
  throw new Error("The Everyone layout (org) is missing on the server, so nothing was changed.");
}

function putBody(o: Overlay, ops: LayoutOp[]): OverlayPut {
  const audience = o.scope === "audience" ? { audience: o.audience, priority: o.priority } : {};
  return { name: o.name, scope: o.scope, ...audience, enabled: o.enabled, locked: o.locked ?? true, ops };
}

/** One write: the appended ops alone when nothing was taken out, else the whole list. */
async function write(o: Overlay, ops: LayoutOp[]): Promise<Overlay> {
  const add = appended(o.ops, ops);
  if (add && add.length === 0) return o;
  if (add) return (await api.appendOps(o.slug, add)).overlay;
  return api.putOverlay(o.slug, putBody(o, ops));
}

/** The admin's own write: their window applies it without the Update prompt (CONTRACT §4). */
const written = (o: Overlay) => void markOwnWrite(o.scope === "org" ? "org" : o.slug);

const NO_PLUGINS: PluginDetail[] = [];
const NO_PEOPLE: DirectoryPerson[] = [];

/** `preview`: for a person, show the server's resolution for them (their own changes included). */
export function useView(who: Who, data: AdminData, preview: boolean): View {
  const entries = useMemo(() => data.audiences.value ?? [], [data.audiences.value]);
  const plugins = data.plugins.value ?? NO_PLUGINS;
  const people = data.directory.value?.people ?? NO_PEOPLE;
  const [version, setVersion] = useState(0);
  const seen = usePreview(preview && who.kind === "person" ? who.person.email : null, version);

  const local = useMemo(() => {
    const base = builtinBase();
    const pl = pluginLayers(plugins, who);
    const layers = layersFor(entries, who);
    return { base, pl, layers, ...stepsFor(base, pl, layers) };
  }, [entries, plugins, who]);

  const shown = seen.layout ?? local.layout;
  const rows = useMemo(() => treeOf(shown), [shown]);
  const hidden = useMemo(() => hiddenMap(shown), [shown]);
  const localHidden = local.steps[local.steps.length - 1].hidden;
  const name = who.kind === "person" ? who.person.name : "";

  const badge = useCallback(
    (row: Row): Badge | null => {
      const d = deciding(row, hidden);
      if (seen.layout && deciding(row, localHidden).hidden !== d.hidden) return ownBadge(name, d.hidden);
      const b = badgeFor({ steps: local.steps, entries, people }, d.address, d.hidden);
      return b && row.locked && d.hidden ? { ...b, locked: true } : b;
    },
    [hidden, localHidden, seen.layout, local.steps, entries, people, name],
  );

  const ready = !!data.audiences.value && !data.audiences.error && !data.audiences.loading;
  const ensure = useCallback(async () => {
    if (!ready) throw new Error("The layout rules haven't loaded yet, so nothing was changed.");
    const have = targetEntry(entries, who);
    if (have) return have;
    const got = await ensureFor(who);
    data.audiences.set((list) => withEntry(list, got));
    return got;
  }, [ready, entries, who, data.audiences]);

  const toggle = useCallback(
    async (row: Row, hide: boolean) => {
      const entry = await ensure();
      const targets = toggleTargets(row, hide, localHidden);
      const opsFor = (o: Overlay) => toggleOps(local.base, local.pl, layersFor(withEntry(entries, { ...entry, overlay: o }), who), o, targets, hide);
      let o = entry.overlay;
      let ops = opsFor(o);
      // Taking an op out replaces the whole list: work it out from the server's copy, not this tab's.
      if (!appended(o.ops, ops)) o = await api.overlay(o.slug);
      if (o !== entry.overlay) ops = opsFor(o);
      const overlay = await write(o, ops);
      written(overlay);
      data.audiences.set((list) => withEntry(list, { ...entry, overlay }));
      setVersion((v) => v + 1);
    },
    [ensure, entries, who, localHidden, local.base, local.pl, data.audiences],
  );

  return { rows, hidden, badge, target: targetEntry(entries, who), ready, preview: seen, toggle, ensure };
}

/** Arrange: Customize on the audience's overlay, resolved into this window for the session (it needn't reach me). */
export async function startArrange(e: AdminAudience, entries: readonly AdminAudience[]): Promise<void> {
  if (e.overlay.scope === "org") return startCustomize({ kind: "org" });
  const o = await api.overlay(e.overlay.slug);
  const audience = entries.map((x) => x.overlay).filter((x) => x.scope === "audience");
  const priorities = Object.fromEntries(audience.map((x) => [x.slug, x.priority]));
  const overlay = { slug: o.slug, scope: o.scope, revision: o.revision, locked: o.locked === true, ops: o.ops };
  layoutStore.setSessionOverlay({ overlay, priority: o.priority, priorities });
  startCustomize({ kind: "overlay", slug: o.slug });
}
