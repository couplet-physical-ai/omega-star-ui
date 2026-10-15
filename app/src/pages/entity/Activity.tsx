// Recent changes to one entity from the audit stream (GET /audit?entity_type=&entity_id=),
// newest first, with who did it (a person, or an agent acting for one).

import { useMemo } from "react";
import { mirror, useQuery, type Page } from "../../omega/data";
import { ENTITIES, type EntityType } from "./kinds";
import { ago, Section, when } from "./parts";

interface AuditEvent {
  seq: number;
  id: string;
  action: string;
  entity_type: string;
  occurred_at: string;
  person_id: string | null;
  agent_id: string | null;
}

const SHOW = 12;

/** "ncr.created" on an NCR → "Created"; "tuesday_link.created" → "Tuesday link created". */
export function actionLabel(action: string, type: string): string {
  const [head, ...rest] = action.split(".");
  const verb = rest.join(" ").replace(/_/g, " ");
  const text = head === type ? verb : `${head.replace(/_/g, " ")} ${verb}`.trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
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
      {items.map((e) => (
        <li key={e.id} className="ent-event">
          <span className="ent-event-dot" aria-hidden />
          <div className="ent-event-body">
            <div className="ent-event-title">{actionLabel(e.action, type)}</div>
            <div className="ent-event-meta">
              <span title={when(e.occurred_at, true)}>{ago(e.occurred_at)}</span>
              <span>{who(e)}</span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  ) : <p className="ent-empty">{q.error ? `Couldn't load activity: ${q.error.message}` : "No recorded changes."}</p>;
  return <Section title="Activity">{body}</Section>;
}
