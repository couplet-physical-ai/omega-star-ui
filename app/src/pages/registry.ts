// kind (catalog/pages.json) → component. Pages load lazily so a heavy one (CAD, sheets)
// costs nothing until a tab shows it.

import { createElement, lazy, useState, type ComponentType } from "react";
import type { PageProps } from "./types";
import { isHiddenKind } from "../omega/platform";

type Page = ComponentType<PageProps>;
type Module = { default: ComponentType<PageProps> };

/** Docs' views load through one tiny module (docs/pages/load.ts). */
const docsView = (kind: string): Promise<Module> => import("../docs/pages/load").then((m) => m.loadView(kind));

const loaders: Record<string, () => Promise<Module>> = {
  "space.home": () => import("./home/SpaceHome"),
  "exodyne.glance": () => import("./glance/GlancePage"),
  changewatch: () => import("./changewatch/ChangeWatchPage"),
  canvas: () => import("./canvas/CanvasPage"),
  "inventory.sheet": () => import("./sheets/InventoryPage"),
  "procurement.orders": () => import("./sheets/OrdersPage"),
  "procurement.inbound": () => import("./sheets/InboundPage"),
  "procurement.zip": () => import("./zip/MyZipPage"),
  "mfg.sheet": () => import("./sheets/ManufacturingSheet"),
  "mfg.journey": () => import("./entity/JourneyPage"),
  "cad.viewer": () => import("./cad/CadViewer"),
  "orb.studio": () => import("./orb/OrbPage"),
  "deploy.timeline": () => import("./deploy/TimelinePage"),
  "exodyne.scenes": () => import("./scenes/SceneReviewPage"),
  "deploy.commission": () => import("./commission/CommissionPage"),
  "deploy.sites": () => import("./commission/SitesPage"),
  "deploy.connections": () => import("./wiring/WiringPage"),
  "deploy.unit": () => import("./unit/UnitPage"),
  "deploy.transit": () => import("./transit/TransitPage"),
  "emu.twin": () => import("./embed/EmbedPage"),
  "emu.global": () => import("./embed/EmbedPage"),
  "ops.board": () => import("./ops/OpsBoard"),
  "ops.ems": () => import("./ems/EmsPage"),
  "os.entity": () => import("./entity/EntityPage"),
  "tuesday.mine": () => import("./tuesday/MyTuesdayPage"),
  "docs.home": () => docsView("docs.home"),
  "docs.space": () => docsView("docs.space"),
  "docs.page": () => docsView("docs.page"),
  "docs.search": () => docsView("docs.search"),
  "docs.trash": () => docsView("docs.trash"),
  "docs.templates": () => docsView("docs.templates"),
  app: () => import("./embed/EmbedPage"),
  web: () => import("./web/WebPage"),
};

/** Like React.lazy, except that once the code is in (prefetched, or another tab loaded it) a
 *  newly mounted page renders straight away instead of flashing the Suspense fallback. */
function lazyPage(load: () => Promise<Module>): Page {
  let loaded: ComponentType<PageProps> | null = null;
  const start = () => load().then((m) => ((loaded = m.default), m));
  const Lazy = lazy(start);
  function LazyPage(props: PageProps) {
    // Fixed at mount, so a page never swaps component (and loses its state) mid-life.
    const [direct] = useState(() => loaded);
    return createElement(direct ?? Lazy, props);
  }
  (LazyPage as { preload?: () => Promise<unknown> }).preload = start;
  return LazyPage;
}

/** The web build has no page for its hidden kinds, so a stored tab of one shows "can't open". */
export const pages: Record<string, Page> = Object.fromEntries(
  Object.entries(loaders)
    .filter(([k]) => !isHiddenKind(k))
    .map(([k, load]) => [k, lazyPage(load)]),
);

/** Start loading a page's code early (hovering its tab, picking it in the palette). */
export function prefetchPage(kind: string) {
  if (prefetched.has(kind)) return;
  const page = pages[kind] as { preload?: () => Promise<unknown> } | undefined;
  if (!page?.preload) return;
  prefetched.add(kind);
  page.preload().catch(() => prefetched.delete(kind));
}
const prefetched = new Set<string>();
