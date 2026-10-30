// The plugin's page: the default export of the "./Page" expose (omegastar-plugin.json › exposes).
// Data goes through the SDK (the person's own session); look and feel through @exowatt/omegastar-ui.
import { useState, type FormEvent } from "react";
import { toast, useActor, useApi, useCollection, useMutation, type PluginPageProps } from "@exowatt/omegastar-sdk";
import { ErrorLine, FlowEmpty, FlowPage, PageHeader, Panel } from "@exowatt/omegastar-ui";
import "./page.css";

/** The config API this plugin owns: apis/__OSP_SLUG__.json. */
export const API = "__OSP_SLUG__";

export interface Note {
  id: string;
  created_at: string;
  title: string;
  body?: string | null;
}

export default function Page({ node }: PluginPageProps) {
  const actor = useActor();
  const notes = useCollection<Note>(API, "notes", { limit: 20 });
  const api = useApi(API);
  const add = useMutation((title: string) => api.create("notes", { title }));
  const [title, setTitle] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await add.run(title.trim());
    setTitle("");
    notes.refresh();
    toast("Note added", { tone: "good" });
  }

  return (
    <FlowPage>
      <PageHeader title={node.title ?? "__OSP_NAME__"} tip={actor ? `Notes shared by everyone. You are ${actor.name}.` : undefined} />
      <Panel title="Notes" count={notes.items.length}>
        <form className="__OSP_REMOTE__-add" onSubmit={submit}>
          <label>
            New note
            <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </label>
          <button type="submit" className="btn" disabled={add.pending || !title.trim()}>
            Add
          </button>
        </form>
        <ErrorLine error={notes.error ?? add.error} what="notes" onRetry={notes.refresh} />
        {!notes.items.length && <FlowEmpty>{notes.loading ? "Loading…" : "No notes yet"}</FlowEmpty>}
        <ul className="__OSP_REMOTE__-list">
          {notes.items.map((n) => (
            <li key={n.id}>
              {n.title}
              <span className="__OSP_REMOTE__-meta">{new Date(n.created_at).toLocaleDateString()}</span>
            </li>
          ))}
        </ul>
        {notes.more && (
          <button type="button" className="btn" onClick={notes.next}>
            More
          </button>
        )}
      </Panel>
    </FlowPage>
  );
}
