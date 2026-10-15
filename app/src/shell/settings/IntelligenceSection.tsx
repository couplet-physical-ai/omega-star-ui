// Settings › Intelligence: model access (Omegastar provides the gateway key with the Exowatt
// sign-in; your own Anthropic key is the fallback), the tier, each lane's names, and a Test.

import { useState } from "react";
import type { ModelTier } from "../../omega/settings";
import { agentApi } from "../agent/api";
import { LANES, TIERS, sendsLine } from "../agent/format";
import { useSettings } from "../agent/store";
import { Callout, SecretField, Segmented } from "../agent/SettingsKit";
import { ProvidedKeys } from "./ProvidedKeys";

export function IntelligenceSection() {
  const [s, patch] = useSettings();
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  if (!s) return null;
  const a = s.agent;

  const setName = (lane: "gateway" | "anthropic", tier: ModelTier, name: string) =>
    patch({ agent: { modelNames: { ...a.modelNames, [lane]: { ...a.modelNames[lane], [tier]: name } } } });

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      setTest({ ok: true, text: `Answered by ${await agentApi.test()}` });
    } catch (e) {
      setTest({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="ag-set" aria-label="Intelligence settings">
      <ProvidedKeys />
      <p className="ag-set-hint">The model and Jev keys come with your Exowatt sign-in. They are never shown here.</p>
      <Segmented label="Model access" value={a.lane} options={LANES} onChange={(lane) => patch({ agent: { lane } })} />
      {a.lane === "anthropic" && (
        <>
          <SecretField label="Anthropic key" name="anthropicKey" saved={s.secrets.anthropicKey} />
          <p className="ag-set-hint">Used only while Omegastar provides no model key; its key comes first.</p>
        </>
      )}

      <Segmented label="Model" value={a.model} options={TIERS} onChange={(model) => patch({ agent: { model } })} />
      <p className="ag-set-hint">{sendsLine(s, a.lane, a.model)}.</p>

      <table className="table ag-set-table">
        <thead>
          <tr>
            <th>Tier</th>
            <th>Gateway name</th>
            <th>Anthropic name</th>
          </tr>
        </thead>
        <tbody>
          {TIERS.map((t) => (
            <tr key={t.id}>
              <td>{t.title}</td>
              {(["gateway", "anthropic"] as const).map((lane) => (
                <td key={lane}>
                  <NameCell value={a.modelNames[lane][t.id]} label={`${t.title} on ${lane}`} onCommit={(v) => setName(lane, t.id, v)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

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
