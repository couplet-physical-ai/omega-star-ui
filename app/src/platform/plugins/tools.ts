// owned by T-09
// The plugins' page tools (CONTRACT §6.6): plugins_list now; T-09 adds plugin_install and plugin_uninstall.
import type { PageTool } from "../../pages/toolTypes";
import { listPlugins } from "../api";

export const pluginTools: PageTool[] = [
  {
    name: "plugins_list",
    description:
      "Plugins that reach you: id, name, description, status (available, installed, update, dismissed), installed and current version, the config APIs each uses and what it contributes. Settings › Plugins shows the same list.",
    inputSchema: { type: "object", properties: {} },
    acts: false,
    kinds: ["settings"],
    run: async () => ({ plugins: await listPlugins() }),
  },
];
