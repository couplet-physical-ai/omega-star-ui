// The Visibility tab's state for one audience: the tree as they see it, each row's badge, and the toggle that
// ensures their overlay then writes one op (POST …/ops) or the ops without the inverse one (PUT).
import { useCallback, useEffect, useMemo, useState } from "react";
import { builtinBase } from "../../layout/base";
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
  preview: Preview;
  /** Ensures the audience's overlay, then hides or shows the row there. */
  toggle(row: Row, hide: boolean): Promise<void>;
  /** The overlay Arrange edits (ensured first). */
  ensure(): Promise<AdminAudience>;
}

const ORG_PUT: OverlayPut = { name: "Everyone at Exowatt", scope: "org", locked: true, ops: [] };

async function ensureFor(who: Who): Promise<AdminAudience> {
  if (who.kind === "department") return api.ensureDepartment(who.name);
  if (who.kind === "person") return api.ensurePerson(who.person.email);
  return { kind: "everyone", key: "org", overlay: await api.putOverlay("org", ORG_PUT) };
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

  const ensure = useCallback(async () => {
    const have = targetEntry(entries, who);
    if (have) return have;
    const got = await ensureFor(who);
    data.audiences.set((list) => withEntry(list, got));
    return got;
  }, [entries, who, data.audiences]);

  const toggle = useCallback(
    async (row: Row, hide: boolean) => {
      const entry = await ensure();
      const layers = layersFor(withEntry(entries, entry), who);
      const targets = toggleTargets(row, hide, localHidden);
      const ops = toggleOps(local.base, local.pl, layers, entry.overlay, targets, hide);
      const overlay = await write(entry.overlay, ops);
      data.audiences.set((list) => withEntry(list, { ...entry, overlay }));
      setVersion((v) => v + 1);
    },
    [ensure, entries, who, localHidden, local.base, local.pl, data.audiences],
  );

  return { rows, hidden, badge, target: targetEntry(entries, who), preview: seen, toggle, ensure };
}
