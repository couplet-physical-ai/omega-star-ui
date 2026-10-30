// owned by T-09
// Settings › Plugins › Developer: load a plugin from `omegastar-plugin dev` on this device (loopback only,
// never synced), then Open · Reload · Remove. Everything a dev plugin adds is badged DEV.
import { useEffect, useId, useState, type FormEvent } from "react";
import { omega } from "../../omega";
import { Card, Line } from "../../shell/settings/Card";
import { pluginPageKind } from "./contributions";
import { isLoopbackUrl, loadDevPlugin, peekDevPrefill, removeDevPlugin, takeDevPrefill, useDevPlugins, type DevPlugin } from "./dev";
import { isPluginLoaded } from "./loader";

const EXAMPLE = "http://localhost:5173/omegastar-plugin.json";

function DevRow({ d }: { d: DevPlugin }) {
  const [busy, setBusy] = useState(false);
  const m = d.manifest;
  const page = m?.contributes?.pages?.[0];
  const reload = () => {
    setBusy(true);
    void loadDevPlugin(d.url)
      .then((x) => x.manifest && isPluginLoaded(x.manifest.id) && location.reload())
      .finally(() => setBusy(false));
  };
  return (
    <Line title={<>{m?.name ?? d.url} <span className="plg-dev-tag">DEV</span></>} sub={d.error ?? `${m?.version ?? ""} · ${d.url}`}>
      {m && page && (
        <button type="button" className="btn ghost" onClick={() => void omega.open({ kind: pluginPageKind(m.id, page.id) })}>
          Open
        </button>
      )}
      <button type="button" className="btn ghost" disabled={busy} onClick={reload}>
        {busy ? "Reloading…" : "Reload"}
      </button>
      <button type="button" className="btn ghost danger" onClick={() => removeDevPlugin(d.url)}>
        Remove
      </button>
    </Line>
  );
}

export function DeveloperCard() {
  const devs = useDevPlugins();
  const prefill = peekDevPrefill();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  useEffect(() => {
    const p = takeDevPrefill();
    if (p) setUrl(p);
  }, [prefill]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    loadDevPlugin(url)
      .then((d) => (setError(d.error), d.error || setUrl("")))
      .catch((x: unknown) => setError(x instanceof Error ? x.message : String(x)))
      .finally(() => setBusy(false));
  };
  const valid = isLoopbackUrl(url.trim());
  return (
    <Card title="Developer">
      <form className="plg-dev-form" onSubmit={submit}>
        <Line title="Load from URL" labelFor={id} sub={error ?? "A plugin's dev server on this computer (omegastar-plugin dev). Only this device sees it."}>
          <input id={id} className="field mono plg-url" type="url" inputMode="url" spellCheck={false} placeholder={EXAMPLE} value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!!url && !valid} />
          <button type="submit" className="btn" disabled={busy || !valid}>
            {busy ? "Loading…" : "Load"}
          </button>
        </Line>
      </form>
      {devs.map((d) => (
        <DevRow key={d.url} d={d} />
      ))}
    </Card>
  );
}
