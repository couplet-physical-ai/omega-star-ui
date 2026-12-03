// Settings › Intelligence: model access (Exowatt's, with your sign-in; your own Anthropic key is the
// fallback, desktop only), the model by what it's good for, and a Test. The exact model names each
// lane sends are under "Advanced: model names", for developers.

import { useState } from "react";
import type { ModelTier } from "../../omega/settings";
import { agentApi } from "../agent/api";
import { LANES, OWN_KEY_DESKTOP_ONLY, SPEED, TIERS, sendsLine } from "../agent/format";
import { useSettings } from "../agent/store";
import { Callout, SecretField, Segmented } from "../agent/SettingsKit";
import { ProvidedKeys } from "./ProvidedKeys";
import { humanError } from "../../ui/human";
import { caps, isMobileApp } from "../../omega/platform";

export function IntelligenceSection() {
  const [s, patch] = useSettings();
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  if (!s) return null;
  const a = s.agent;
  const modelLanes: ("gateway" | "anthropic")[] = isMobileApp && !caps.localMcp ? ["gateway"] : ["gateway", "anthropic"];

  const setName = (lane: "gateway" | "anthropic", tier: ModelTier, name: string) =>
    patch({ agent: { modelNames: { ...a.modelNames, [lane]: { ...a.modelNames[lane], [tier]: name } } } });

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      setTest({ ok: true, text: `Working. Answered by ${await agentApi.test()}` });
    } catch (e) {
      const w = humanError(e);
      setTest({ ok: false, text: `${w.title}. ${w.line}` });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="ag-set" aria-label="Intelligence settings">
      <ProvidedKeys label="Access" />
      {agentApi.isDesktop && caps.localMcp ? (
        <Segmented label="Model access" value={a.lane} options={LANES} onChange={(lane) => patch({ agent: { lane } })} />
      ) : (
        <>
          <div className="row">
            <label>Model access</label>
            <span className="ag-set-provided">{LANES[0].title}</span>
          </div>
          <p className="ag-set-hint">{isMobileApp ? "Custom model access is unavailable in the mobile app." : OWN_KEY_DESKTOP_ONLY}</p>
        </>
      )}
      {agentApi.isDesktop && caps.localMcp && a.lane === "anthropic" && (
        <>
          <SecretField label="Anthropic key" name="anthropicKey" saved={s.secrets.anthropicKey} />
          <p className="ag-set-hint">Used only when Exowatt's access isn't ready; Exowatt's comes first.</p>
        </>
      )}

      <Segmented label="Model" value={a.model} options={TIERS.map((t) => ({ id: t.id, title: SPEED[t.id] }))} onChange={(model) => patch({ agent: { model } })} />
      <p className="ag-set-hint">
        {TIERS.find((t) => t.id === a.model)?.title} · {TIERS.find((t) => t.id === a.model)?.blurb}
      </p>

      <details className="set-more">
        <summary>Advanced: model names</summary>
        <p className="ag-set-hint">{sendsLine(s, a.lane, a.model)}.</p>
      <table className="table ag-set-table">
        <thead>
          <tr>
            <th>Model</th>
            <th>Exowatt name</th>
            {modelLanes.includes("anthropic") && <th>Anthropic name</th>}
          </tr>
        </thead>
        <tbody>
          {TIERS.map((t) => (
            <tr key={t.id}>
              <td>{t.title}</td>
              {modelLanes.map((lane) => (
                <td key={lane}>
                  <NameCell value={a.modelNames[lane][t.id]} label={`${t.title} on ${lane}`} onCommit={(v) => setName(lane, t.id, v)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </details>

      <div className="row">
        <button type="button" className="btn" disabled={testing} onClick={runTest}>
          {testing ? "Testing…" : "Test"}
        </button>
        {test?.ok && <span className="ag-set-ok">{test.text}</span>}
      </div>
      {test && !test.ok && <Callout>{test.text}</Callout>}
    </div>
  );
}

function NameCell({ value, label, onCommit }: { value: string; label: string; onCommit(v: string): void }) {
  const [v, setV] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setV(value);
  }
  const commit = () => v.trim() && v.trim() !== value && onCommit(v.trim());
  return (
    <input
      className="field mono"
      aria-label={label}
      spellCheck={false}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}
