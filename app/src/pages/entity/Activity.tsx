// Recent changes to one entity from the audit stream (GET /audit?entity_type=&entity_id=),
// newest first, with who did it (a person, or an agent acting for one).

import { useMemo } from "react";
import { mirror, useQuery, type Page } from "../../omega/data";
import { useNow } from "../../omega/replay/clock";
import { ENTITIES, words, type EntityType } from "./kinds";
import { ago, Section, when } from "./parts";

interface AuditEvent {
  seq: number;
  id: string;
  action: string;
  entity_type: string;
  occurred_at: string;
  person_id: string | null;
  agent_id: string | null;
  payload?: Record<string, unknown> | null;
}

const SHOW = 12;

/** "ncr.created" on an NCR → "Created"; "tuesday_link.created" → "Tuesday link created". */
export function actionLabel(action: string, type: string): string {
  const [head, ...rest] = action.split(".");
  const verb = rest.join(" ").replace(/_/g, " ");
  const text = head === type ? verb : `${head.replace(/_/g, " ")} ${verb}`.trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Status changed to Quarantined" when the payload says which, plus its note. */
export function detail(e: AuditEvent, type: string): { title: string; note: string } {
  const p = e.payload ?? {};
  const status = typeof p.status === "string" && e.action.endsWith("status_changed") ? p.status : null;
  const title = status ? `Status changed to ${words(status).toLowerCase()}` : actionLabel(e.action, type);
  return { title, note: typeof p.note === "string" ? p.note : "" };
}

function who(e: AuditEvent): string {
  const person = (mirror.row("people", e.person_id) as { name?: string; email?: string } | null);
  const agent = (mirror.row("agents", e.agent_id) as { name?: string } | null)?.name;
  const name = person?.name || person?.email;
  if (name && agent) return `${name} via ${agent}`;
  return name || agent || (e.person_id || e.agent_id ? "Someone" : "System");
}

export function Activity({ type, id }: { type: EntityType; id: string }) {
  const q = useQuery<Page<AuditEvent>>("/audit", { entity_type: type, entity_id: id, limit: 200 }, { types: [ENTITIES[type].mirror ?? "serials"] });
  const items = useMemo(() => [...(q.data?.items ?? [])].reverse().slice(0, SHOW), [q.data]);
  const body = !q.data && q.loading ? <div className="ent-loading" aria-busy="true" /> : items.length ? (
    <ol className="ent-events">
      {items.map((e) => <Event key={e.id} e={e} type={type} />)}
    </ol>
  ) : <p className="ent-empty">{q.error ? `Couldn't load activity: ${q.error.message}` : "No recorded changes."}</p>;
  return <Section title="Activity">{body}</Section>;
}

function Event({ e, type }: { e: AuditEvent; type: string }) {
  const d = detail(e, type);
  const now = useNow();
  return (
    <li className="ent-event">
      <span className="ent-event-dot" aria-hidden />
      <div className="ent-event-body">
        <div className="ent-event-title">{d.title}</div>
        {d.note && <div className="ent-event-note">{d.note}</div>}
        <div className="ent-event-meta">
          <span title={when(e.occurred_at, true)}>{ago(e.occurred_at, now)}</span>
          <span>{who(e)}</span>
        </div>
      </div>
    </li>
  );
}
