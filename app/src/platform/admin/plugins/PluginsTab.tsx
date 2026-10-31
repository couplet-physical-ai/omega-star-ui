// Plugins: every plugin with its version, who it reaches and how it installs; Edit changes the last two at once.
import { useState } from "react";
import { Puzzle } from "lucide-react";
import { Empty, Problem } from "../../../ui/human";
import { Icon, hasIcon } from "../../../shell/Icon";
import { requestLayoutRefresh } from "../../plugins/runtime";
import type { Audience, InstallMode, PluginDetail } from "../../types";
import * as api from "../api";
import type { AdminData } from "../data";
import type { Directory } from "../types";
import { AudienceEditor, audienceText } from "./AudienceEditor";

const MODE_WORD: Record<InstallMode, string> = { prompt: "Ask first", auto: "Install automatically" };
const EVERYONE: Audience = { everyone: true, people: [], departments: [] };

function Editor({ p, dir, onSaved, onCancel }: { p: PluginDetail; dir: Directory | null; onSaved(p: PluginDetail): void; onCancel(): void }) {
  const [audience, setAudience] = useState<Audience>(p.audience ?? EVERYONE);
  const [mode, setMode] = useState<InstallMode>(p.install_mode ?? "prompt");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved({ ...p, ...(await api.patchPlugin(p.id, { audience, install_mode: mode })) });
      void requestLayoutRefresh();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <div className="adm-plugin-edit">
      <AudienceEditor value={audience} onChange={setAudience} dir={dir} />
      <label className="adm-field">
        <span>How it installs</span>
        <select className="field" value={mode} onChange={(e) => setMode(e.target.value as InstallMode)}>
          <option value="prompt">{MODE_WORD.prompt}: people choose to install it</option>
          <option value="auto">{MODE_WORD.auto}: it appears for everyone it reaches</option>
        </select>
      </label>
      {error !== null && <Problem error={error} writing what="the plugin" />}
      <div className="adm-actions">
        <button type="button" className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

function PluginRow({ p, dir, editing, onEdit, onSaved }: { p: PluginDetail; dir: Directory | null; editing: boolean; onEdit(on: boolean): void; onSaved(p: PluginDetail): void }) {
  const off = p.enabled === false || p.archived;
  return (
    <li className="adm-plugin" data-off={off || undefined}>
      <div className="adm-plugin-line">
        {p.icon && hasIcon(p.icon) ? <Icon name={p.icon} size={18} className="adm-plugin-icon" /> : <Puzzle size={18} className="adm-plugin-icon" aria-hidden />}
        <div className="adm-plugin-name">
          <strong>{p.name}</strong>
          <span className="muted adm-mono">{p.id}{p.current_version ? ` · v${p.current_version}` : " · not published"}</span>
        </div>
        <dl className="adm-plugin-facts">
          <div><dt>Reaches</dt><dd>{audienceText(p.audience, dir)}</dd></div>
          <div><dt>Installs</dt><dd>{MODE_WORD[p.install_mode ?? "prompt"]}</dd></div>
          {typeof p.installs === "number" && <div><dt>Installed by</dt><dd>{p.installs} people</dd></div>}
        </dl>
        {off && <span className="adm-role left">{p.archived ? "Archived" : "Off"}</span>}
        {!editing && <button type="button" className="btn" onClick={() => onEdit(true)} aria-label={`Edit who gets ${p.name}`}>Edit</button>}
      </div>
      {editing && <Editor p={p} dir={dir} onSaved={(n) => (onSaved(n), onEdit(false))} onCancel={() => onEdit(false)} />}
    </li>
  );
}

export function PluginsTab({ data }: { data: AdminData }) {
  const [editing, setEditing] = useState<string | null>(null);
  const list = data.plugins.value ?? [];
  const saved = (n: PluginDetail) => data.plugins.set((l) => (l ?? []).map((p) => (p.id === n.id ? n : p)));
  return (
    <div className="adm-plugins">
      <p className="muted adm-lede">Who each plugin reaches and whether it installs itself. Changes roll out to people with the next update.</p>
      {data.plugins.error && <Problem error={data.plugins.error} what="the plugins" onRetry={data.plugins.reload} />}
      {!data.plugins.loading && list.length === 0 && !data.plugins.error && <Empty title="No plugins yet">Published plugins show up here.</Empty>}
      <ul className="adm-plugin-list">
        {list.map((p) => (
          <PluginRow key={p.id} p={p} dir={data.directory.value} editing={editing === p.id} onEdit={(on) => setEditing(on ? p.id : null)} onSaved={saved} />
        ))}
      </ul>
    </div>
  );
}
