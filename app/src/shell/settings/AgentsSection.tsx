// Settings › Agents: Omega Star's MCP server (on/off, port, whether outside agents get the pill
// and ring), how to add it to Claude Code, the pane's tool-call budget, and your own MCP servers
// from mcp.json.

import { useEffect, useState } from "react";
import { agentApi } from "../agent/api";
import { useAgentState, useSettings } from "../agent/store";
import { Callout, CopyBox, NumberField, Toggle, useCopy } from "../agent/SettingsKit";
import { humanError } from "../../ui/human";
import { isDesktop } from "../../omega";

/** One paragraph to hand an agent so it knows what Omega Star's server is and how to use it. */
export function agentPrompt(url: string, token: string): string {
  return (
    `Omega Star is running an MCP server at ${url} (bearer token ${token}). ` +
    `Add it with: claude mcp add --transport http omega-star ${url} --header "Authorization: Bearer ${token}". ` +
    "It can read and change the workspace: spaces, tabs, split, the page in front (page_snapshot / page_click / page_type / page_screenshot), " +
    "each page's data (sheet_*, inventory_*, orders_*, timeline_*, commission_*, sites_*, ops_*, cad_*, orb_*, canvas_*), and Jev (jev_run with a whole goal, jev_observe, jev_extract). " +
    "Pass `reason` on each call; the user watches every call. If a call answers 'Stopped by the user', stop and say so."
  );
}

export function AgentsSection() {
  const [s, patch] = useSettings();
  const [chat] = useAgentState();
  const [mcp, setMcp] = useState<{ url: string; token: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, copy] = useCopy();

  useEffect(() => {
    let alive = true;
    agentApi.mcpInfo().then((m) => alive && setMcp(m), () => {});
    return () => void (alive = false);
  }, [s?.mcp.port, s?.mcp.enabled]);

  if (!s) return null;
  const fromOmegastar = chat.turnSource === "omegastar";
  const act = (p: Promise<unknown>) => {
    setError(null);
    p.catch((e) => {
      const w = humanError(e);
      setError(`${w.title}. ${w.line}`);
    });
  };

  return (
    <div className="ag-set" aria-label="Agents settings">
      <Toggle label="Let coding agents on this computer use Omega Star" hint="Through its MCP server." checked={s.mcp.enabled} onChange={(enabled) => patch({ mcp: { enabled } })} />
      {/* The MCP server runs in the desktop app; a browser has no port to set. */}
      {isDesktop && (
        <div className="ag-port">
          <NumberField label="Port" value={s.mcp.port} min={1024} max={65535} onCommit={(port) => patch({ mcp: { port } })} />
        </div>
      )}
      <Toggle label="Show when an outside agent is using Omega Star" checked={s.mcp.announce} onChange={(announce) => patch({ mcp: { announce } })} />

      {mcp ? (
        <>
          <p className="ag-set-hint">Add it to Claude Code:</p>
          <CopyBox text={`claude mcp add --transport http omega-star ${mcp.url} --header "Authorization: Bearer ${mcp.token}"`} />
          <div className="row">
            <button type="button" className="btn" onClick={() => copy(agentPrompt(mcp.url, mcp.token))}>
              {copied ? "Copied" : "Copy prompt"}
            </button>
            <span className="muted">One paragraph to paste into any agent's chat.</span>
          </div>
        </>
      ) : (
        <p className="ag-set-hint">{s.mcp.enabled ? "The MCP server runs in the desktop app." : "The MCP server is off."}</p>
      )}

      <NumberField
        label="Step limit"
        value={fromOmegastar ? chat.maxTurns : s.agent.maxTurns}
        min={1}
        max={500}
        disabled={fromOmegastar}
        hint={fromOmegastar ? `Set by Exowatt: ${chat.maxTurns}` : "Steps per question"}
        onCommit={(maxTurns) => patch({ agent: { maxTurns } })}
      />

      <h3>Your developer tools (MCP)</h3>
      <p className="ag-set-hint" title={chat.dataDir ? `mcp.json in ${chat.dataDir}` : undefined}>
        The agent pane can also use tools from MCP servers you list in mcp.json.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={() => act(agentApi.openMcpJson())}>Edit the list</button>
        <button type="button" className="btn" onClick={() => act(agentApi.reloadServers())}>Reload</button>
      </div>
      {chat.servers.length > 0 ? (
        <table className="table">
          <tbody>
            {chat.servers.map((sv) => (
              <tr key={sv.name}>
                <td className="mono">{sv.name}</td>
                <td className={sv.state.startsWith("failed") ? "ag-bad" : "muted"}>{sv.state}</td>
                <td className="num">{sv.state === "ready" ? `${sv.tools} tool${sv.tools === 1 ? "" : "s"}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="ag-set-hint">No servers yet.</p>
      )}
      {chat.serversTrouble && <Callout>{chat.serversTrouble}</Callout>}
      {error && <Callout>{error}</Callout>}
    </div>
  );
}
