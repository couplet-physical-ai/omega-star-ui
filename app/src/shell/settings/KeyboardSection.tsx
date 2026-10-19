// Settings › Keyboard: the shell's shortcuts, plus every feature command that has keys, each in
// the platform's own notation (⇧⌘T on macOS, Ctrl+Shift+T elsewhere; never mixed).

import { keys as shortcut } from "../../ui/human";
import { useExtensions } from "../extensions";

/** The shell's own shortcuts, as `keys()` combos. */
export const SHELL_SHORTCUTS: [string, string][] = [
  ["mod+k", "Search pages and records"],
  ["mod+1|mod+9", "Go to this space's pages (1 is its Dashboard)"],
  ["ctrl+alt+1|ctrl+alt+9", "Go to space 1–6"],
  ["ctrl+alt+left|ctrl+alt+right", "Previous / next space"],
  ["ctrl+tab", "Next open page (add Shift for the previous)"],
  ["mod+w", "Close the record or page in front"],
  ["mod+shift+t", "Reopen what you just closed"],
  ["mod+\\", "Split with the previous page, or close the split"],
  ["mod+s", "Hide or show the sidebar"],
  ["mod+,", "Settings"],
];

/** "mod+1|mod+9" → "⌘1 … ⌘9"; "a|b" with arrows → "a / b". */
export function comboText(combo: string, mac?: boolean): string {
  const [a, b] = combo.split("|");
  if (!b) return shortcut(a, mac);
  return `${shortcut(a, mac)}${/\d$/.test(a) ? " … " : " / "}${shortcut(b, mac)}`;
}

export function KeyboardSection() {
  const ext = useExtensions();
  const rows: [string, string][] = [
    ...SHELL_SHORTCUTS.map(([k, what]): [string, string] => [comboText(k), what]),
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
    <p className="set-note">Tip: {shortcut("mod+k")} finds any command too.</p>
    </>
  );
}
