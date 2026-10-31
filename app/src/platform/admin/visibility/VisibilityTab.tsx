// Visibility: pick who, see the whole layout as they see it, and hide or show any row for them with its eye.
// Arrange hands their layout to Customize; for a person the tree is the server's preview of what they see.
import { useCallback, useMemo, useState } from "react";
import { LayoutPanelTop, Search } from "lucide-react";
import { Problem, Segmented } from "../../../ui/human";
import { closeAdmin } from "../route";
import type { AdminData } from "../data";
import { firstName } from "./badges";
import { filterRows, type Row, type Who } from "./model";
import { Tree } from "./Tree";
import { startArrange, useView } from "./view";
import { WhoPicker, whoKey } from "./Who";

type Mode = "sees" | "rules";

function audienceWords(who: Who): { title: string; forWho: string } {
  if (who.kind === "everyone") return { title: "Everyone at Exowatt", forWho: "for everyone" };
  if (who.kind === "department") return { title: who.name, forWho: `for ${who.name}` };
  return { title: who.person.name, forWho: `for ${firstName(who.person.name)}` };
}

function subline(who: Who, data: AdminData): string {
  const dir = data.directory.value;
  if (who.kind === "everyone") return `${dir?.people.filter((p) => p.active).length ?? "…"} people. A change here reaches all of them unless a department or person rule says otherwise.`;
  if (who.kind === "department") return `${dir?.departments.find((d) => d.name === who.name)?.people ?? 0} people. Rules here beat Everyone's; a person's own rules beat these.`;
  return [who.person.title, who.person.department, who.person.email].filter(Boolean).join(" · ");
}

export function VisibilityTab({ data }: { data: AdminData }) {
  const [who, setWho] = useState<Who>({ kind: "everyone" });
  const [mode, setMode] = useState<Mode>("sees");
  const [q, setQ] = useState("");
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<unknown>(null);
  const person = who.kind === "person" && mode === "sees";
  const view = useView(who, data, person);
  const words = audienceWords(who);
  const badge = view.badge;
  const ruled = useCallback((r: Row) => (badge(r)?.tone ?? "default") !== "default", [badge]);
  const rows = useMemo(() => filterRows(view.rows, q, changed ? ruled : undefined), [view.rows, q, changed, ruled]);
  const plugins = data.plugins.value ?? [];
  const pluginName = (id: string) => plugins.find((p) => p.id === id)?.name ?? id;

  const toggle = async (row: Row, hide: boolean) => {
    setBusy((b) => new Set(b).add(row.address));
    setError(null);
    await view.toggle(row, hide).catch(setError);
    setBusy((b) => new Set([...b].filter((a) => a !== row.address)));
  };
  const arrange = async () => {
    setError(null);
    const e = await view.ensure().catch((err: unknown) => (setError(err), null));
    if (!e) return;
    await startArrange(e, data.audiences.value ?? []).then(closeAdmin, setError);
  };
  const paused = view.ready ? null : data.audiences.error ? "The layout rules didn't load. Retry above." : "Loading the layout rules…";

  return (
    <div className="adm-vis">
      <WhoPicker who={who} onPick={(w) => (setWho(w), setError(null))} directory={data.directory.value} entries={data.audiences.value ?? []} />
      <section className="adm-vis-main" aria-labelledby="adm-vis-title" key={whoKey(who)}>
        <header className="adm-vis-head">
          <div className="adm-vis-who">
            <h2 id="adm-vis-title">{words.title}</h2>
            <p className="muted">{subline(who, data)}</p>
          </div>
          <button type="button" className="btn" onClick={arrange} disabled={!!paused} title={paused ?? "Reorder, rename and move things for them in Customize"}>
            <LayoutPanelTop aria-hidden />
            Arrange…
          </button>
        </header>
        <div className="adm-vis-tools">
          {who.kind === "person" && (
            <Segmented<Mode>
              label="What the tree shows"
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: "sees", label: `Preview as ${firstName(who.person.name)}`, hint: "Exactly what they see, their own changes included" },
                { value: "rules", label: "Admin rules only", hint: "Everyone's, their department's and their own admin rules" },
              ]}
            />
          )}
          <label className="adm-toggle" title="Only rows a rule hides or shows, with what they sit in">
            <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />
            Only changed
          </label>
          <label className="adm-search adm-filter">
            <Search size={14} aria-hidden />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter pages and sections" aria-label="Filter pages and sections" />
          </label>
        </div>
        {error !== null && <Problem error={error} writing what="that change" />}
        {view.preview.error && <Problem error={view.preview.error} what={`${words.title}'s layout`} title={`Couldn't load what ${words.title} sees; showing admin rules only`} />}
        {(data.audiences.error || data.plugins.error) && <Problem error={data.audiences.error ?? data.plugins.error} what="the layout rules" onRetry={() => (data.audiences.reload(), data.plugins.reload())} />}
        <div className="adm-tree-wrap" aria-busy={data.audiences.loading || view.preview.loading || undefined}>
          <Tree rows={rows} hidden={view.hidden} badge={view.badge} audience={words.forWho} pluginName={pluginName} busy={busy} paused={paused} onToggle={toggle} expandAll={!!q.trim() || changed} />
          {rows.length === 0 && <p className="muted adm-none">{q.trim() ? `Nothing matches “${q.trim()}”.` : `Nothing is hidden or shown ${words.forWho} yet.`}</p>}
        </div>
      </section>
    </div>
  );
}
