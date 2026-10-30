// owned by T-08
// The layout's page tools (CONTRACT §6.6): layout_get now; T-08 adds layout_apply_ops.
import type { PageTool } from "../../pages/toolTypes";
import { currentLayout } from "./hooks";

export const layoutTools: PageTool[] = [
  {
    name: "layout_get",
    description:
      "The layout Omega Star is showing (omegastar-layout/1): spaces with their nav entries, global entries, and each page's sections, with ids, titles and hidden flags. Addresses for layout ops are built from these ids (space:<id>/nav:<id>, page:<kind>/section:<id>).",
    inputSchema: { type: "object", properties: {} },
    acts: false,
    kinds: ["settings"],
    run: async () => ({ layout: currentLayout() }),
  },
];
