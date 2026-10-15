// Who is driving, over the stage: a warm ring just inside the stage's edge and a pill in its
// top-right corner ("Claude Code is driving", "Jev is driving", "Agent is driving"). The dot is
// solid while a call is in flight and breathes while the driver thinks between calls. The pill's
// square is Stop; the rest of the pill opens the agent pane at the driver's card. Outside agents
// (kind "mcp") are hidden when Settings › Agents › announce is off.

import { useEffect } from "react";
import { Square } from "lucide-react";
import type { ShellContext } from "../extensions";
import { isDesktop } from "../../omega";
import { isMac } from "../session";
import { driverStore, openSettings, requestReveal, useDrivers, useSettings } from "./store";
import "./agent.css";

export function DriverOverlay({ ctx }: { ctx: ShellContext }) {
  const { live } = useDrivers();
  const [settings] = useSettings();
  // Dev only: the `agent_pane` MCP tool (OMEGA_STAR_DEV_SEED=1) opens the pane or Settings from a script.
  useEffect(() => {
    if (!isDesktop) return;
    let off: (() => void) | null = null;
    let dead = false;
    import("@tauri-apps/api/event").then((ev) =>
      ev.listen<{ open?: boolean | null; settings?: string | null }>("agent_dev", (e) => {
        if (typeof e.payload.open === "boolean") ctx.setPanel(e.payload.open ? "agent" : null);
        if (e.payload.settings) {
          const section = e.payload.settings;
          openSettings(section);
          // Until the dialog frame claims the event: open it with its shortcut and pick the tab.
          setTimeout(() => {
            if (!document.querySelector('[role="dialog"][aria-label="Settings"]'))
              document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: !isMac, metaKey: isMac, bubbles: true, cancelable: true }));
            setTimeout(() => {
              const tab = [...document.querySelectorAll<HTMLElement>('[aria-label="Settings"] [role="tab"], [aria-label="Settings"] nav button')].find((b) => b.textContent?.trim().toLowerCase() === section);
              tab?.click();
            }, 200);
          }, 50);
        }
      }).then((u) => (dead ? u() : (off = u))),
    );
    return () => {
      dead = true;
      off?.();
    };
  }, [ctx]);
  const announce = settings?.mcp.announce ?? true;
  const shown = live.filter((d) => d.state !== "ended" && (announce || d.kind !== "mcp"));
  if (shown.length === 0) return null;

  return (
    <>
      <div className="driver-ring" aria-hidden />
      <div className="driver-pills">
        {shown.map((d) => (
          <div key={d.id} className="driver-pill" role="status" aria-label={`${d.name} is driving`}>
            <button
              type="button"
              className="driver-pill-who"
              title="Show what it is doing"
              onClick={() => {
                ctx.setPanel("agent");
                requestReveal(d.id);
              }}
            >
              <span className={`dc-dot ${d.state === "thinking" ? "breathing" : ""}`} aria-hidden />
              <span>{d.name} is driving</span>
            </button>
            <button
              type="button"
              className="driver-pill-stop"
              aria-label="Stop"
              title={d.kind === "jev" ? "Stop the run" : "Take the app back — its next calls are refused"}
              onClick={() => void driverStore.stop(d.id)}
            >
              <Square size={8} fill="currentColor" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
