// A record that isn't there any more: when the audit log has its `*.deleted` row, say who deleted it,
// when and why, and show the last saved version from that row's `before`; otherwise say we can't find it.
// Mounted by the frame on a 404 (the record's own Activity stays under it).

import { useMemo } from "react";
import { useQuery, type Page, type Row } from "../../../omega/data";
import { actorOf } from "../Activity";
import { shownKeys } from "../../../shell/browserKeys";
import { ErrorNote, Facts, humanTitle, Status, When, Who, type Fact } from "../../../ui/human";
import { kindInText } from "../frame/Header";
import { recordFacts } from "../frame/facts";
import type { EntityType } from "../kinds";
import { Section, useEntityNav } from "../parts";
import type { TypeModule } from "../sections/types";
import "./records.css";

export interface AuditRow {
  seq: number;
  action: string;
  occurred_at: string;
  person_id: string | null;
  agent_id: string | null;
  payload: Record<string, unknown> | null;
}

const REASONS: [RegExp, string][] = [[/^created by seed_demo$/i, "it was demo data (created by the demo seed)"]];

/** "Reason: it was demo data (created by the demo seed)", or "" when the row gives none. */
export function reasonText(payload: Record<string, unknown> | null | undefined): string {
  const r = typeof payload?.reason === "string" ? payload.reason.trim() : "";
  if (!r) return "";
  return REASONS.find(([re]) => re.test(r))?.[1] ?? r;
}

/** The newest `*.deleted` row of a record's audit rows. */
export const deletion = (rows: readonly AuditRow[]) => [...rows].reverse().find((e) => e.action.endsWith(".deleted")) ?? null;

export function DeletedRecord({ type, id, mod }: { type: EntityType; id: string; mod?: Pick<TypeModule, "keyFields" | "hiddenFields" | "facts" | "title"> }) {
  const q = useQuery<Page<AuditRow>>("/audit", { entity_type: type, entity_id: id, limit: 200 }, { types: [], maxAgeMs: 5 * 60_000 });
  const del = useMemo(() => deletion(q.data?.items ?? []), [q.data]);
  const what = kindInText(type);
  const nav = useEntityNav();
  if (!q.data && q.loading) return <div className="ent-loading" aria-busy="true" />;
  if (!del) {
    // The shell's search shortcut in this build's words (⌘T or Ctrl+T in the desktop app, ⌥T or Alt+T in a browser).
    return (
      <ErrorNote
        title={`We can't find this ${what}`}
        action={nav.openPage ? <button type="button" className="btn" onClick={() => nav.openPage?.({ kind: "os.entity", params: {} })}>Find a record</button> : undefined}
      >
        Check the link or search for it with {shownKeys("mod+t")}
      </ErrorNote>
    );
  }
  const before = (del.payload?.before ?? null) as Row | null;
  const reason = reasonText(del.payload);
  return (
    <section className="ent-section rec-deleted" aria-label={`Deleted ${what}`}>
      <ErrorNote title={`This ${what} was deleted`}>
        <p className="rec-line">
          <When ts={del.occurred_at} /> by <Who actor={actorOf(del.person_id, del.agent_id, del.payload)} />
          {reason && <span title="Reason">· {reason}</span>}
        </p>
      </ErrorNote>
      {before && <LastSaved type={type} row={before} mod={mod} />}
    </section>
  );
}

function LastSaved({ type, row, mod }: { type: EntityType; row: Row; mod?: Pick<TypeModule, "keyFields" | "hiddenFields" | "facts" | "title"> }) {
  const facts: Fact[] = useMemo(() => recordFacts(type, row, mod), [type, row, mod]);
  const title = mod?.title?.(row) ?? humanTitle(type, row as unknown as Record<string, unknown>);
  const status = (row as { status?: unknown }).status;
  return (
    <Section title={title ? `Last saved: ${title}` : "Last saved version"} id="last-saved" badges={typeof status === "string" ? <Status entity={type} value={status} /> : undefined}>
      <Facts facts={facts} entity={type} />
    </Section>
  );
}
