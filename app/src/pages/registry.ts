// kind (catalog/pages.json) → component. Pages load lazily so a heavy one (CAD, sheets)
// costs nothing until a tab shows it.

import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { PageProps } from "./types";

type Page = LazyExoticComponent<ComponentType<PageProps>>;

export const pages: Record<string, Page> = {
  "space.home": lazy(() => import("./home/SpaceHome")),
  canvas: lazy(() => import("./canvas/CanvasPage")),
  "inventory.sheet": lazy(() => import("./sheets/InventoryPage")),
  "procurement.orders": lazy(() => import("./sheets/OrdersPage")),
  "mfg.sheet": lazy(() => import("./sheets/ManufacturingSheet")),
  "cad.viewer": lazy(() => import("./cad/CadViewer")),
  "orb.studio": lazy(() => import("./orb/OrbPage")),
  "deploy.timeline": lazy(() => import("./deploy/TimelinePage")),
  "emu.twin": lazy(() => import("./embed/EmbedPage")),
  "emu.global": lazy(() => import("./embed/EmbedPage")),
  "ops.board": lazy(() => import("./ops/OpsBoard")),
  app: lazy(() => import("./embed/EmbedPage")),
};
