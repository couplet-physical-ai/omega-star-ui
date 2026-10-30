// owned by T-09
// The plugins' page tools (CONTRACT §6.6): list, install (or update) and uninstall, the same calls
// Settings › Plugins makes.
import type { PageTool } from "../../pages/toolTypes";
import { listPlugins } from "../api";
import { installPluginNow, uninstallPluginNow, updatePluginNow } from "./actions";

const idOf = (args: unknown): string => {
  const id = (args as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !id.trim()) throw new Error("id is required (a plugin id from plugins_list, e.g. exowatt.purchase-requests)");
  return id.trim();
};

async function install(args: unknown) {
  const id = idOf(args);
  const p = (await listPlugins()).find((x) => x.id === id);
  if (!p) throw new Error(`No plugin ${id} reaches you. Read plugins_list for the ids you can install.`);
  if (p.status === "installed") return { plugin: p, changed: false, note: "Already installed at its current version." };
  const after = p.status === "update" ? await updatePluginNow(id) : await installPluginNow(id);
  return { plugin: after, changed: true };
}

async function uninstall(args: unknown) {
  const id = idOf(args);
  const { reload } = await uninstallPluginNow(id, 1500);
  return { uninstalled: id, reload, note: reload ? "The window reloads in a moment to unload the plugin's code." : undefined };
}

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
    run: install,
  },
  {
    name: "plugin_uninstall",
    description: "Uninstall a plugin you installed; its contributions leave your layout. The window reloads to unload its code.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Plugin id" } }, required: ["id"] },
    acts: true,
    kinds: ["settings"],
    run: uninstall,
  },
];
