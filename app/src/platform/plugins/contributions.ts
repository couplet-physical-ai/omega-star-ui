// owned by T-09
// A manifest's `contributes` as layout ops (CONTRACT §5.1), the same conversion the server applies to
// installed plugins; the client needs it for dev plugins. Widgets and commands are not ops.
import { formatAddress } from "../layout/address";
import { intoOwnSpace, pluginSpaceOp } from "../layout/resolve";
import type { LayoutNode, LayoutOp, Placement } from "../layout/types";
import type { PluginManifest } from "../types";

export const pluginPageKind = (pluginId: string, page: string) => `plugin:${pluginId}/${page}`;
export const pluginComponentRef = (pluginId: string, expose: string) => `plugin:${pluginId}/${expose.startsWith("./") ? expose : `./${expose}`}`;

const DEV = " · DEV";

function placement(p: { before?: string; after?: string; index?: number }): Placement {
  if (p.before !== undefined) return { before: p.before };
  if (p.after !== undefined) return { after: p.after };
  return p.index !== undefined ? { index: p.index } : {};
}

function pageOps(m: PluginManifest, tag: string): LayoutOp[] {
  return (m.contributes?.pages ?? []).map((p) => ({
    op: "add" as const,
    parent: "page",
    node: { id: pluginPageKind(m.id, p.id), title: p.title + tag, icon: p.icon, source: "plugin" as const, plugin: m.id, component: pluginComponentRef(m.id, p.component), sections: (p.sections ?? []) as LayoutNode[] },
  }));
}

function spaceOps(m: PluginManifest, tag: string): LayoutOp[] {
  const c = m.contributes ?? {};
  return (c.spaces ?? []).map((s) => pluginSpaceOp(m.id, c, { ...s, name: s.name + tag }));
}

function navOps(m: PluginManifest, tag: string): LayoutOp[] {
  const c = m.contributes ?? {};
  return (c.nav ?? []).filter((n) => !intoOwnSpace(c, n)).map((n) => {
    const kind = pluginPageKind(m.id, n.page);
    const title = m.contributes?.pages?.find((p) => p.id === n.page)?.title;
    const label = (n.label ?? title ?? n.page) + tag;
    const parent = n.space ? formatAddress({ root: "space", path: [{ kind: "space", id: n.space }] }) : "global";
    return { op: "add" as const, parent, node: { id: kind, page: kind, label, hidden: false }, ...placement(n) };
  });
}

function sectionOps(m: PluginManifest, tag: string): LayoutOp[] {
  return (m.contributes?.sections ?? []).map((s) => ({
    op: "add" as const,
    parent: s.parent,
    node: { id: s.id, kind: "section", title: s.title === undefined ? undefined : s.title + tag, component: pluginComponentRef(m.id, s.component), ...(s.when ? { when: s.when } : {}) },
    ...placement(s),
  }));
}

/** Pages, then spaces, then nav, then sections; `dev` badges every title, label and space name. */
export function contributionOps(m: PluginManifest, opts: { dev?: boolean } = {}): LayoutOp[] {
  const tag = opts.dev ? DEV : "";
  return [...pageOps(m, tag), ...spaceOps(m, tag), ...navOps(m, tag), ...sectionOps(m, tag)];
}
