// Settings › Keyboard: the shell's shortcuts, plus every feature command that has keys, each in
// the platform's own notation (⇧⌘T on macOS, Ctrl+Shift+T elsewhere; never mixed). In a browser a
// shortcut the browser keeps (⌘T, ⌘W, ⌘⇧T, Ctrl+Tab) shows its ⌥ twin (../browserKeys.ts).

import { keys as shortcut } from "../../ui/human";
import { useExtensions } from "../extensions";
import { inBrowser, shownCombo } from "../browserKeys";
import { isMac } from "../session";

/** The shell's own shortcuts, as `keys()` combos ("a|b": a range or a pair). */
export const SHELL_SHORTCUTS: [string, string][] = [
  ["mod+k", "Search pages and records"],
  ["mod+t|mod+l", "Open a page, record or app (the same search)"],
  ["mod+1|mod+9", "Go to this space's pages (1 is its Dashboard)"],
  ["ctrl+alt+1|ctrl+alt+9", "Go to space 1–6"],
  ["ctrl+alt+left|ctrl+alt+right", "Previous / next space"],
  ["ctrl+tab|ctrl+shift+tab", "Next / previous open page"],
  ["mod+w", "Close the record or page in front"],
  ["mod+shift+t", "Reopen what you just closed"],
  ["mod+[|mod+]", "Back / forward in Docs"],
  ["mod+\\", "Split with the previous page, or close the split"],
  ["mod+s", "Hide or show the sidebar"],
  ["mod+,", "Settings"],
];

/** Off the Mac, Docs also steps back and forward with Alt+← / Alt+→, like a browser. */
const DOCS_ARROWS: [string, string] = ["alt+left|alt+right", "Back / forward in Docs"];

/** "mod+1|mod+9" → "⌘1 … ⌘9"; "a|b" otherwise → "a / b". Each part as this build shows it (`browser`: its ⌥ twin). */
export function comboText(combo: string, mac?: boolean, browser = inBrowser): string {
  const [a, b] = combo.split("|").map((c) => shownCombo(c, browser));
  if (!b) return shortcut(a, mac);
  return `${shortcut(a, mac)}${/\d$/.test(a) ? " … " : " / "}${shortcut(b, mac)}`;
}

/** The rows, in this build's keys. */
export function shortcutRows(mac = isMac, browser = inBrowser): [string, string][] {
  const shell = mac ? SHELL_SHORTCUTS : [...SHELL_SHORTCUTS, DOCS_ARROWS];
  return shell.map(([k, what]): [string, string] => [comboText(k, mac, browser), what]);
}

export function KeyboardSection() {
  const ext = useExtensions();
  const rows: [string, string][] = [
    ...shortcutRows(),
    ...ext.commands.filter((c) => c.keys).map((c): [string, string] => [c.keys!, c.title]),
  ];
  return (
    <>
    <table className="table" aria-label="Keyboard shortcuts">
      <tbody>
        {rows.map(([k, what]) => (
          <tr key={k + what}>
            <td style={{ width: 170 }}>
              <kbd>{k}</kbd>
            </td>
            <td>{what}</td>
          </tr>
        ))}
      </tbody>
    </table>
    {inBrowser && (
      <p className="set-note">
        In a browser, {shortcut("alt")} stands in for the shortcuts the browser keeps for itself ({shortcut("mod+t")}, {shortcut("mod+w")}, {shortcut("mod+shift+t")}, {shortcut("ctrl+tab")}). Those still work wherever the browser lets them through.
      </p>
    )}
    <p className="set-note">Tip: {shortcut("mod+k")} finds any command too.</p>
    </>
  );
}
