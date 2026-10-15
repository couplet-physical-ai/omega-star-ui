// Shell actions for agents (MCP omega_commands / omega_command_run, page ops "commands" and
// "command"): every feature command (../extensions registerCommand: the agent pane, the driver
// timeline, …) and the shell's own dialogs (Settings, the one field, ⌘K). Registered from here
// because the settings feature is imported by the shell; it needs the ShellContext, which an
// invisible overlay picks up.

import { isMac } from "../session";
import { extensions, registerOverlay, type ShellContext } from "../extensions";
import { registerPageOp } from "../../omega/bridge";

let latest: ShellContext | null = null;

function ContextProbe({ ctx }: { ctx: ShellContext }) {
  latest = ctx;
  return null;
}
registerOverlay({ id: "omega.ui-bridge", component: ContextProbe });

/** The shell's own actions, run as the shortcut a person would press. */
const BUILTIN: { id: string; title: string; key: string; shift?: boolean }[] = [
  { id: "shell.settings", title: "Open Settings", key: "," },
  { id: "shell.open", title: "Open the one field (open a page, an app or a tab)", key: "t" },
  { id: "shell.switch", title: "Open ⌘K (jump to a tab, space or command)", key: "k" },
];

function press(key: string, shift = false) {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key, ctrlKey: !isMac, metaKey: isMac, shiftKey: shift, bubbles: true, cancelable: true }),
  );
}

registerPageOp(
  "commands",
  () => ({
    commands: [
      ...BUILTIN.map((b) => ({ id: b.id, title: b.title })),
      ...extensions.commands.map((c) => ({ id: c.id, title: c.title, keys: c.keys ?? null })),
    ],
    panel: latest?.panel ?? null,
  }),
  { pane: false },
);

registerPageOp(
  "command",
  (args) => {
    const id = String(args.id ?? "");
    if (id === "escape") {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return { ran: id };
    }
    const b = BUILTIN.find((x) => x.id === id);
    if (b) {
      press(b.key, b.shift);
      return { ran: id };
    }
    const c = extensions.commands.find((x) => x.id === id);
    if (!c) throw new Error(`no command ${id}; see omega_commands`);
    if (!latest) throw new Error("the shell isn't ready yet");
    c.run(latest);
    return { ran: id };
  },
  { pane: false },
);
