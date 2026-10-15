// The Settings dialog frame: a list of the registered sections (../extensions
// registerSettingsSection, in `order`) and the chosen one's body. Look (10) and Keyboard (90)
// are the shell's; Intelligence, Agents, Jev and Cloud come from the agent feature.

import { useState } from "react";
import { omega } from "../../omega";
import { useExtensions } from "../extensions";
import { Scrim } from "../Menus";
import "./settings.css";

export function SettingsDialog({ onClose, initial }: { onClose(): void; initial?: string }) {
  const ext = useExtensions();
  const sections = [...ext.sections].sort((a, b) => a.order - b.order);
  const [current, setCurrent] = useState(initial ?? sections[0]?.id ?? "");
  const shown = sections.find((s) => s.id === current) ?? sections[0];
  return (
    <Scrim onClose={onClose}>
      <div className="dialog settings-dialog" role="dialog" aria-label="Settings">
        <div className="dialog-head">
          <img className="dialog-mark" src="/brand/mark-192.png" alt="" draggable={false} />
          <div>
            <h2>Settings</h2>
            <p className="muted">Omega Star {omega.isDesktop ? "desktop" : "in a browser (settings stay in this browser; keys only until you close it)"}.</p>
          </div>
        </div>
        <div className="settings-body">
          <nav className="settings-nav" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={s.id === shown?.id}
                className={s.id === shown?.id ? "on" : ""}
                onClick={() => setCurrent(s.id)}
              >
                {s.title}
              </button>
            ))}
          </nav>
          <section className="settings-section" role="tabpanel" aria-label={shown?.title}>
            {shown && (
              <>
                <h3>{shown.title}</h3>
                <shown.component />
              </>
            )}
            {!omega.isDesktop && shown?.id === "look" && (
              <>
                <h3>Reset</h3>
                <button className="btn" onClick={() => confirm("Forget every tab and space in this browser?") && omega.resetLocal()}>
                  Start over with the default spaces
                </button>
              </>
            )}
          </section>
        </div>
        <div className="actions">
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Scrim>
  );
}
