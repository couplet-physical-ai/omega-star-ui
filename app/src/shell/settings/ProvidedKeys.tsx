// Whether model access is ready (Exowatt provides it with your sign-in): a read-only line, never
// the keys, and Check now. Settings › Intelligence and Jev.

import { useEffect, useState } from "react";
import { agentApi } from "../agent/api";
import { keysLine } from "../agent/format";
import { NO_KEYS, type KeysStatus } from "../agent/types";
import { Callout } from "../agent/SettingsKit";
import { humanError } from "../../ui/human";

/** The status as Rust has it, kept current by the `intelligence` event. */
export function useKeysStatus(): [KeysStatus, (k: KeysStatus) => void] {
  const [k, setK] = useState<KeysStatus>(NO_KEYS);
  useEffect(() => {
    let alive = true;
    agentApi.intelligenceStatus().then((x) => alive && setK(x), () => {});
    const off = agentApi.onIntelligence((x) => alive && setK(x));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return [k, setK];
}

export function ProvidedKeys({ label = "Keys" }: { label?: string }) {
  const [k, setK] = useKeysStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setK(await agentApi.intelligenceRefresh());
    } catch (e) {
      const w = humanError(e);
      setError(`${w.title}. ${w.line}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="row">
        <label>{label}</label>
        <span className="ag-set-provided" role="status">
          {agentApi.isDesktop ? keysLine(k) : "Ready in the desktop app"}
        </span>
        {agentApi.isDesktop && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void check()}>
            {busy ? "Checking…" : "Check now"}
          </button>
        )}
      </div>
      {error && <Callout>{error}</Callout>}
    </>
  );
}
