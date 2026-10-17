// Settings › Jev (Omega Star's browser agent): whether agents may hand it a whole goal (jev_* tools
// on MCP and in the pane), whether its access is ready, and the per-goal limits.

import { useSettings } from "../agent/store";
import { NumberField, Toggle } from "../agent/SettingsKit";
import { useKeysStatus } from "./ProvidedKeys";
import { keysLine } from "../agent/format";

export function JevSection() {
  const [s, patch] = useSettings();
  const [keys] = useKeysStatus();
  if (!s) return null;
  const j = s.jev;
  return (
    <div className="ag-set" aria-label="Jev settings">
      <Toggle
        label="Let the agent hand Jev a goal"
        hint="Every step shows on Jev's card, with Stop."
        checked={j.enabled}
        onChange={(enabled) => patch({ jev: { enabled } })}
      />
      <div className="row">
        <label>Access</label>
        <span className="ag-set-provided" role="status">
          {keys.provides.includes("jev") ? keysLine({ ...keys, provides: ["jev"] }) : "Waiting for access from Exowatt"}
        </span>
        {!keys.provides.includes("jev") && (
          <button type="button" className="btn ghost" onClick={() => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "intelligence" }, cancelable: true }))}>
            Intelligence…
          </button>
        )}
      </div>
      <NumberField label="Step limit" value={j.maxActions} min={1} max={200} hint="per goal" onCommit={(maxActions) => patch({ jev: { maxActions } })} />
      <NumberField label="Time limit" value={j.maxSeconds} min={10} max={900} hint="seconds per goal" onCommit={(maxSeconds) => patch({ jev: { maxSeconds } })} />
    </div>
  );
}
