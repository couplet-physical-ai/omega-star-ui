// Settings › Jev: whether agents may hand Omega Star a whole goal (jev_* tools on MCP and in the
// pane), the TypeSafe key and endpoint, the model, and the per-run budgets.

import { useSettings } from "../agent/store";
import { NumberField, SecretField, TextField, Toggle } from "../agent/SettingsKit";

export function JevSection() {
  const [s, patch] = useSettings();
  if (!s) return null;
  const j = s.jev;
  return (
    <div className="ag-set" aria-label="Jev settings">
      <Toggle label="Let the agent hand Omega Star a goal" checked={j.enabled} onChange={(enabled) => patch({ jev: { enabled } })} />
      <p className="ag-set-hint">Jev works the page in front until the goal is done or it is blocked. Every move shows on its card, with Stop.</p>
      <SecretField label="Jev key" name="jevKey" saved={s.secrets.jevKey} />
      <TextField label="Endpoint" value={j.endpoint} mono onCommit={(endpoint) => patch({ jev: { endpoint } })} />
      <TextField label="Model" value={j.model} mono onCommit={(model) => patch({ jev: { model } })} />
      <NumberField label="Max actions" value={j.maxActions} min={1} max={200} hint="per run" onCommit={(maxActions) => patch({ jev: { maxActions } })} />
      <NumberField label="Max seconds" value={j.maxSeconds} min={10} max={900} hint="per run" onCommit={(maxSeconds) => patch({ jev: { maxSeconds } })} />
    </div>
  );
}
