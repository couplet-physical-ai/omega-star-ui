// The built-in base layout (CONTRACT §3.2): spaces, global entries and nav from the build's catalog
// (catalog/spaces.json + pages.json), ids and sections from the generated catalog/layout.json.
import layoutJson from "../../../../catalog/layout.json";
import { catalog, type Catalog, type CatalogNavEntry } from "../../omega";
import type { Layout, LayoutBaseFile, LayoutNode, NavNode, PageNode, SpaceNode } from "./types";

export const baseFile = layoutJson as unknown as LayoutBaseFile;

/** Sections are `section` nodes; every node starts visible. */
function normalize(node: LayoutNode, kind?: string): LayoutNode {
  const out: LayoutNode = { ...node, hidden: node.hidden ?? false };
  if (kind && !out.kind) out.kind = kind;
  if (node.children) out.children = node.children.map((c) => normalize(c));
  return out;
}

/** The file's nav ids for this list, kept to the pages this build has, labelled from the catalog. */
function navNodes(ids: { id: string; page: string }[], entries: CatalogNavEntry[], pages: ReadonlySet<string>): NavNode[] {
  const labels = new Map<string, (string | undefined)[]>();
  for (const e of entries) labels.set(e.kind, [...(labels.get(e.kind) ?? []), e.label]);
  return ids
    .filter((n) => pages.has(n.page) && labels.has(n.page))
    .map((n) => {
      const label = labels.get(n.page)?.shift();
      return label === undefined ? { id: n.id, page: n.page, hidden: false } : { id: n.id, page: n.page, label, hidden: false };
    });
}

function pageNode(p: Catalog["pages"][number], file: LayoutBaseFile): PageNode {
  const def = file.pages[p.kind];
  const node: PageNode = {
    id: p.kind,
    title: p.title,
    icon: p.icon,
    description: p.description,
    source: "builtin",
    component: `builtin:${p.kind}`,
    sections: (def?.sections ?? [{ id: "main" }]).map((s) => normalize(s, "section")),
  };
  if (!def || def.layout === "fixed") node.layout = "fixed";
  return node;
}

/** The base for a catalog: pure, so tests and the store can build it from any catalog. */
export function buildBase(cat: Catalog, file: LayoutBaseFile = baseFile): Layout {
  const pages = new Set(cat.pages.map((p) => p.kind));
  const spaces: SpaceNode[] = cat.spaces.map((s) => ({
    id: s.id,
    title: s.name,
    short: s.short,
    icon: s.icon,
    color: s.color,
    lifecycle: s.lifecycle,
    ...(s.purpose === undefined ? {} : { purpose: s.purpose }),
    hidden: false,
    nav: navNodes(file.nav.spaces[s.id] ?? [], s.nav, pages),
  }));
  return {
    schema: "omegastar-layout/1",
    revision: `base-client-${file.version}`,
    base: `client-${file.version}`,
    global: navNodes(file.nav.global, cat.global, pages),
    spaces,
    pages: Object.fromEntries(cat.pages.map((p) => [p.kind, pageNode(p, file)])),
    warnings: [],
  };
}

let builtin: Layout | null = null;

/** This build's base (its catalog: the web build leaves some pages out). */
export function builtinBase(): Layout {
  return (builtin ??= buildBase(catalog));
}
