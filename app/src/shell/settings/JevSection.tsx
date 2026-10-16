// Settings › Jev: whether agents may hand Omega Star a whole goal (jev_* tools on MCP and in the
// pane), whether Omegastar provides the TypeSafe key, and the per-run budgets.

import { useSettings } from "../agent/store";
import { NumberField, Toggle } from "../agent/SettingsKit";
import { useKeysStatus } from "./ProvidedKeys";

export function JevSection() {
  const [s, patch] = useSettings();
  const [keys] = useKeysStatus();
  if (!s) return null;
  const j = s.jev;
  return (
    <div className="ag-set" aria-label="Jev settings">
      <Toggle label="Let the agent hand Omega Star a goal" checked={j.enabled} onChange={(enabled) => patch({ jev: { enabled } })} />
      <p className="ag-set-hint">Jev works the page in front until the goal is done or it is blocked. Every move shows on its card, with Stop.</p>
      <div className="row">
        <label>Key</label>
        <span className="ag-set-provided" role="status">
          {keys.provides.includes("jev") ? "Provided by Omegastar" : "Not provided by Omegastar yet (Settings › Intelligence)"}
        </span>
      </div>
      <NumberField label="Max actions" value={j.maxActions} min={1} max={200} hint="per run" onCommit={(maxActions) => patch({ jev: { maxActions } })} />
      <NumberField label="Max seconds" value={j.maxSeconds} min={10} max={900} hint="per run" onCommit={(maxSeconds) => patch({ jev: { maxSeconds } })} />
    </div>
  );
}
