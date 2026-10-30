// owned by T-09
// The plugins' page tools (CONTRACT §6.6). plugin_install and plugin_uninstall are T-09's stubs until then.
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
  {
    name: "plugin_install",
    description:
      "Install a plugin that reaches you (status available or update) at its current version; its pages, sections and commands join your layout. Read plugins_list first for ids.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Plugin id, e.g. exowatt.purchase-requests" } }, required: ["id"] },
    acts: true,
    kinds: ["settings"],
    run: async () => {
      throw new Error("plugin_install is not available yet");
    },
  },
  {
    name: "plugin_uninstall",
    description: "Uninstall a plugin you installed; its contributions leave your layout. The window reloads to unload its code.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Plugin id" } }, required: ["id"] },
    acts: true,
    kinds: ["settings"],
    run: async () => {
      throw new Error("plugin_uninstall is not available yet");
    },
  },
];
