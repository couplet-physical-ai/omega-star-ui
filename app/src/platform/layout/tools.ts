// owned by T-08
// The layout's page tools (CONTRACT §6.6). layout_apply_ops is T-08's, layout_customize T-19's; both are stubs until then.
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
  {
    name: "layout_apply_ops",
    description:
      "Apply layout ops (omegastar-layout-ops/1: hide, show, move, rename, set, add, remove) to your own layout (target \"me\", the default), the org layout (\"org\", admins) or an overlay you own (its slug). Returns the new layout and any warnings. Read layout_get first for addresses.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "\"me\" (default), \"org\", or an overlay slug" },
        ops: { type: "array", items: { type: "object" }, description: "Layout ops in order" },
      },
      required: ["ops"],
    },
    acts: true,
    kinds: ["settings"],
    run: async () => {
      throw new Error("layout_apply_ops is not available yet");
    },
  },
  {
    name: "layout_customize",
    description:
      "Turn Customize mode on or off in this window, editing your own layout (default), the org layout (admins) or an overlay you own. The person then drags, hides and renames in place.",
    inputSchema: {
      type: "object",
      properties: {
        on: { type: "boolean", description: "true to start, false to finish" },
        target: { type: "string", description: "\"me\" (default), \"org\", or an overlay slug" },
      },
      required: ["on"],
    },
    acts: true,
    kinds: ["settings"],
    run: async () => {
      throw new Error("layout_customize is not available yet");
    },
  },
];
