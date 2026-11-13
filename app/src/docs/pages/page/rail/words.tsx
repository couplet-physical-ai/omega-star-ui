// Small words and states the rail's tabs share: a version's name, kind and author, and a quiet load failure.

import type { Version } from "../../../data/types";
import { personLabel } from "../../../shell/ui";

const KIND: Record<Version["kind"], string> = { auto: "Edited", named: "Named", restore: "Restored", import: "Imported", agent: "Agent edit" };

export const versionTitle = (v: Pick<Version, "label" | "number">) => v.label?.trim() || `Version ${v.number}`;

/** "Edited", or for the snapshot taken before a restore, what it was saved before. */
export const kindWord = (v: Pick<Version, "kind" | "restored_from">) => (v.kind === "restore" && v.restored_from ? `Saved before restoring version ${v.restored_from}` : KIND[v.kind]);

/** "Ada Lovelace", or "Scribe for Ada Lovelace" when an agent wrote it. */
export const versionAuthor = (v: Pick<Version, "author" | "agent">) => (v.agent ? `${v.agent.name} for ${personLabel(v.author)}` : personLabel(v.author));

export function RailError({ what, retry }: { what: string; retry(): void }) {
  return (
    <p className="dx-rail-note" role="status">
      Couldn't load {what}.{" "}
      <button type="button" className="dx-linkish" onClick={retry}>Try again</button>
    </p>
  );
}
