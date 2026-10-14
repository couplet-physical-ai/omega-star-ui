import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { omega, type Session } from "../omega";
import { modKey } from "./session";
import type { Actions } from "./actions";
import { Scrim } from "./Menus";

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

function CopyBox({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <pre>{text}</pre>
      <button
        className="btn icon ghost"
        style={{ position: "absolute", top: 4, right: 4 }}
        title="Copy"
        onClick={() => navigator.clipboard.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1200)))}
      >
        {done ? <Check /> : <Copy />}
      </button>
    </div>
  );
}

export function Settings({ session, actions, onClose }: { session: Session; actions: Actions; onClose(): void }) {
  const [mcp, setMcp] = useState<{ url: string; token: string } | null>(null);
  useEffect(() => void omega.mcpInfo().then(setMcp, () => setMcp(null)), []);
  return (
    <Scrim onClose={onClose}>
      <div className="dialog" role="dialog" aria-label="Settings">
        <h2>Settings</h2>
        <p className="muted">Omega Star {omega.isDesktop ? "desktop" : "in a browser (state stays in this browser)"}.</p>

        <h3>Look</h3>
        <div className="row">
          <label>Tabs</label>
          <button className={`btn ${session.layout === "column" ? "primary" : ""}`} onClick={() => actions.call("layout_set", { layout: "column" })}>
            Down the side
          </button>
          <button className={`btn ${session.layout === "row" ? "primary" : ""}`} onClick={() => actions.call("layout_set", { layout: "row" })}>
            Across the top
          </button>
        </div>

        <h3>Agents</h3>
        {mcp ? (
          <>
            <p className="muted">
              Omega Star runs an MCP server on this computer. An agent connected to it can read the session and open,
              move and close tabs, the same way you do. Add it to Claude Code:
            </p>
            <CopyBox text={`claude mcp add --transport http omega-star ${mcp.url} --header "Authorization: Bearer ${mcp.token}"`} />
          </>
        ) : (
          <p className="muted">The agent server runs in the desktop app.</p>
        )}

        <h3>Keyboard</h3>
        <table className="table">
          <tbody>
            {SHORTCUTS.map(([k, what]) => (
              <tr key={k}>
                <td style={{ width: 170 }}><kbd>{k}</kbd></td>
                <td>{what}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {!omega.isDesktop && (
          <>
            <h3>Reset</h3>
            <button className="btn" onClick={() => confirm("Forget every tab and space in this browser?") && omega.resetLocal()}>
              Start over with the default spaces
            </button>
          </>
        )}
        <div className="actions">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Scrim>
  );
}
