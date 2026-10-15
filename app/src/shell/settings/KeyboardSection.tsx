// Settings › Keyboard: the shell's shortcuts, plus every feature command that has keys.

import { useExtensions } from "../extensions";
import { modKey } from "../session";

const SHORTCUTS: [string, string][] = [
  [`${modKey}T`, "New tab (the one field)"],
  [`${modKey}K`, "Jump to a tab, space or command"],
  [`${modKey}W`, "Close tab"],
  [`${modKey}⇧T`, "Reopen closed tab"],
  [`${modKey}1 … ${modKey}9`, "Go to tab 1–8, or the last"],
  ["Ctrl+Tab", "Next tab (⇧ for previous)"],
  ["Ctrl+Alt+← / →", "Previous / next space"],
  ["Ctrl+Alt+1 … 9", "Go to space"],
  [`${modKey}D`, "Pin or unpin tab"],
  [`${modKey}\\`, "Split with the previous tab, or close the split"],
  [`${modKey}S`, "Hide or show the sidebar"],
  [`${modKey}⇧S`, "Tabs down the side or across the top"],
  [`${modKey},`, "Settings"],
];

export function KeyboardSection() {
  const ext = useExtensions();
  const rows: [string, string][] = [...SHORTCUTS, ...ext.commands.filter((c) => c.keys).map((c): [string, string] => [c.keys!, c.title])];
  return (
    <table className="table">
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
  );
}
