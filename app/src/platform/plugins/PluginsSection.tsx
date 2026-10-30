// owned by T-09
// Settings › Plugins (CONTRACT §6.6): Available (Install · Not now), Installed (Update · Uninstall, version,
// publisher, the APIs it uses), Developer (Load from URL; loaded dev plugins with Open · Reload · Remove).
import { useCallback, useEffect, useState } from "react";
import { asConnectError } from "../../omega/connect";
import { Card, Line } from "../../shell/settings/Card";
import { listPlugins } from "../api";
import type { PluginSummary } from "../types";
import { dismissPluginNow, installPluginNow, uninstallPluginNow, updatePluginNow } from "./actions";
import { blockedReason } from "./compat";
import { DeveloperCard } from "./DeveloperCard";
import { pluginInput, rememberPluginNames, subscribePluginInputs } from "./inputs";
import { pluginNeeds } from "./loader";
import "./plugins.css";

const say = (e: unknown) => {
  const c = asConnectError(e);
  return c.hint ? `${c.message}. ${c.hint}` : c.message;
};

function usePluginList() {
  const [list, setList] = useState<PluginSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    listPlugins()
      .then((l) => (rememberPluginNames(l), setList(l), setError(null)))
      .catch((e) => setError(say(e)));
  }, []);
  useEffect(() => {
    reload();
    return subscribePluginInputs(reload);
  }, [reload]);
  return { list, error, reload };
}

/** "Needs a newer Omega Star …" when this client can't run the plugin's current bundle. */
function useBlocked(id: string): string | null {
  const digest = pluginInput(id)?.digest;
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (digest) void pluginNeeds(id, digest).then((h) => live && setWhy(blockedReason(h)));
    return () => void (live = false);
  }, [id, digest]);
  return why;
}

type Act = (id: string) => Promise<unknown>;

function useAct(after: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const run = (id: string, act: Act) => {
    setBusy(id);
    act(id)
      .then(() => setFailed(({ [id]: _gone, ...rest }) => rest))
      .catch((e) => setFailed((f) => ({ ...f, [id]: say(e) })))
      .finally(() => (setBusy(null), after()));
  };
  return { busy, failed, run };
}

const uses = (p: PluginSummary) => (p.apis.length ? ` · uses ${p.apis.join(", ")}` : "");

function AvailableRow({ p, busy, failed, run }: { p: PluginSummary; busy: boolean; failed?: string; run(act: Act): void }) {
  const blocked = useBlocked(p.id);
  const sub = failed ?? blocked ?? `${p.description ?? ""}${p.status === "dismissed" ? " (you said not now)" : ""}${uses(p)}`.replace(/^ · /, "");
  return (
    <Line title={p.name} sub={sub || p.id}>
      {p.status !== "dismissed" && (
        <button type="button" className="btn ghost" disabled={busy} onClick={() => run(dismissPluginNow)}>
          Not now
        </button>
      )}
      <button type="button" className="btn primary" disabled={busy || !!blocked} onClick={() => run(installPluginNow)}>
        {busy ? "Installing…" : "Install"}
      </button>
    </Line>
  );
}

function InstalledRow({ p, busy, failed, run }: { p: PluginSummary; busy: boolean; failed?: string; run(act: Act): void }) {
  const blocked = useBlocked(p.id);
  const update = p.status === "update";
  const facts = `Version ${p.installed_version ?? "?"} · by ${p.owner}${uses(p)}`;
  const sub = failed ?? (update ? `${facts} · ${blocked ?? `version ${p.current_version} is out`}` : facts);
  return (
    <Line title={p.name} sub={sub}>
      <button type="button" className="btn ghost danger" disabled={busy} onClick={() => run(uninstallPluginNow)}>
        Uninstall
      </button>
      {update && (
        <button type="button" className="btn primary" disabled={busy || !!blocked} onClick={() => run(updatePluginNow)}>
          {busy ? "Updating…" : "Update"}
        </button>
      )}
    </Line>
  );
}

const offered = (p: PluginSummary) => p.status === "available" || p.status === "dismissed";
const installed = (p: PluginSummary) => p.status === "installed" || p.status === "update";

export function PluginsSection() {
  const { list, error, reload } = usePluginList();
  const { busy, failed, run } = useAct(reload);
  const row = (p: PluginSummary) => ({ p, busy: busy === p.id, failed: failed[p.id], run: (act: Act) => run(p.id, act) });
  const available = (list ?? []).filter(offered);
  const mine = (list ?? []).filter(installed);
  return (
    <div className="set-page" aria-label="Plugins">
      {error && (
        <Card>
          <Line title="Couldn't load your plugins" sub={error}>
            <button type="button" className="btn" onClick={reload}>
              Retry
            </button>
          </Line>
        </Card>
      )}
      <Card title="Available">
        {list === null && !error && <Line title="Looking for plugins…" />}
        {list !== null && available.length === 0 && <Line title="Nothing new" sub="Plugins your team shares with you show up here." />}
        {available.map((p) => (
          <AvailableRow key={p.id} {...row(p)} />
        ))}
      </Card>
      <Card title="Installed">
        {list !== null && mine.length === 0 && <Line title="No plugins installed" />}
        {mine.map((p) => (
          <InstalledRow key={p.id} {...row(p)} />
        ))}
      </Card>
      <DeveloperCard />
    </div>
  );
}
