// The details drawer: one change in full (every field changed, who, the scenario, ids) and its raw
// JSON, for records the entity page can't open (or with I on any row).

import { useState } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import type { ChangeEvent } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { exactTime } from "./model";
import { ActorBadge, Change, EntityIcon, OpChip, ScenarioTag, type Me } from "./Row";

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="cw-copy"
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setDone(true), () => {});
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? <Check /> : <Copy />}
    </button>
  );
}

export function Drawer({ e, me, canOpen, onOpen, onClose, onScenario }: { e: ChangeEvent; me: Me | null; canOpen: boolean; onOpen(): void; onClose(): void; onScenario(s: string): void }) {
  const def = typeDef(e.entity_type);
  const ids: [string, string][] = [
    ["seq", String(e.seq)],
    ["audit id", e.id],
    [`${def.label.toLowerCase()} id`, e.entity_id],
  ];
  if (e.link && (e.link.id !== e.entity_id || e.link.type !== e.entity_type)) ids.push([`opens ${e.link.type}`, e.link.id]);
  return (
    <aside className="cw-drawer" aria-label="Change details">
      <header className="cw-dr-head">
        <EntityIcon type={e.entity_type} />
        <div className="t">
          <div className="lbl mono">{e.label || def.label}</div>
          <div className="sub">
            {def.label} · <span className="mono">{e.action}</span>
          </div>
        </div>
        <button type="button" className="btn ghost icon" aria-label="Close details" onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="cw-dr-body">
        <div className="cw-dr-sum">
          <OpChip op={e.op} /> {e.summary || e.action}
        </div>
        {canOpen && (
          <button type="button" className="btn primary cw-dr-open" onClick={onOpen}>
            <ExternalLink /> Open {e.link?.type === e.entity_type ? def.label.toLowerCase() : e.link?.type.replace(/_/g, " ")}
          </button>
        )}
        {e.changes.length > 0 && (
          <section>
            <h3>Changed</h3>
            <ul className="cw-dr-changes">
              {e.changes.map((c, i) => (
                <li key={i}>
                  <Change c={c} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3>Who</h3>
          <ActorBadge a={e.actor} me={me} />
          {e.actor.on_behalf_of && <p className="muted cw-dr-note">An {e.actor.kind} acting for {e.actor.on_behalf_of}</p>}
        </section>
        {e.scenario && (
          <section>
            <h3>Scenario</h3>
            <ScenarioTag s={e.scenario} onPick={onScenario} />
          </section>
        )}
        <section>
          <h3>When</h3>
          <p className="cw-dr-when">{exactTime(e.at)}</p>
          {e.recorded_at && e.recorded_at !== e.at && <p className="muted cw-dr-when">recorded {exactTime(e.recorded_at)}</p>}
        </section>
        <section>
          <h3>Ids</h3>
          <dl className="cw-dr-ids">
            {ids.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="mono">
                  <span>{v}</span>
                  <CopyBtn text={v} label={k} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h3>
            Raw <CopyBtn text={JSON.stringify(e, null, 2)} label="JSON" />
          </h3>
          <pre className="cw-dr-json">{JSON.stringify(e, null, 2)}</pre>
        </section>
      </div>
    </aside>
  );
}
