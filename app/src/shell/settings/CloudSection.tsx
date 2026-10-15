// Settings › Cloud: pair with Copper Cloud with a copper-cloud://… code, the paired account, and
// what the cloud provides (model and Jev keys) with when it was last asked. Keys never show.

import { useEffect, useState } from "react";
import { agentApi } from "../agent/api";
import { fingerprintPairs } from "../agent/format";
import { useSettings } from "../agent/store";
import { Callout } from "../agent/SettingsKit";

type CloudStatus = { provides: string[]; fetchedAt: string | null; outcome: string };

const when = (iso: string | null) => {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

export function CloudSection() {
  const [s] = useSettings();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<CloudStatus | null>(null);

  const paired = !!s?.cloud.url;
  const loadStatus = () => agentApi.cloudStatus().then(setStatus, () => {});
  useEffect(() => void loadStatus(), [paired]);

  if (!s) return null;
  const c = s.cloud;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ag-set" aria-label="Cloud settings">
      {paired ? (
        <>
          <table className="table">
            <tbody>
              {c.account && (
                <tr>
                  <td style={{ width: 120 }} className="muted">Account</td>
                  <td>
                    {c.account.name} <span className="muted">{c.account.email}</span>
                  </td>
                </tr>
              )}
              <tr>
                <td className="muted">Cloud</td>
                <td className="mono">{c.url}</td>
              </tr>
              {c.fingerprint && (
                <tr>
                  <td className="muted">Fingerprint</td>
                  <td className="mono">{fingerprintPairs(c.fingerprint)}</td>
                </tr>
              )}
              <tr>
                <td className="muted">Provides</td>
                <td>{status?.provides.length ? status.provides.join(", ") : "nothing yet"}</td>
              </tr>
              <tr>
                <td className="muted">Last key refresh</td>
                <td>
                  {when(status?.fetchedAt ?? null)}
                  {status?.outcome && status.outcome !== "never" && <span className="muted"> · {status.outcome}</span>}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="row">
            <button type="button" className="btn" disabled={busy} onClick={() => run(async () => (await agentApi.cloudRefresh(), await loadStatus()))}>
              Refresh now
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => run(() => agentApi.cloudUnlink())}>
              Unlink
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="ag-set-hint">Paste the pairing code from Copper Cloud (copper-cloud://…). Your org's model and Jev keys then come from the cloud.</p>
          <div className="row">
            <textarea
              className="field"
              aria-label="Pairing code"
              spellCheck={false}
              placeholder="copper-cloud://…"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={busy || !code.trim()}
              onClick={() => run(async () => (await agentApi.cloudPair(code.trim()), setCode("")))}
            >
              {busy ? "Pairing…" : "Pair"}
            </button>
          </div>
        </>
      )}
      {error && <Callout>{error}</Callout>}
    </div>
  );
}
