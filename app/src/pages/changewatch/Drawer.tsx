// The details panel: one change in words. The record as a title with its code, the sentence, what
// changed (status pills, from → to), the facts (quantity, places, reading, device), who in full, when,
// what it is part of, and the buttons to open it. Ids, the action and the raw JSON sit in a collapsed
// "Technical details". On a narrow page it is a sheet over the list (Esc closes, focus returns).

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import { CopyButton, EntityTitle, scenarioName, SimBadge, when, Who } from "../../ui/human";
import type { ChangeEvent, ChangeFacts } from "../../omega/changewatch/types";
import { typeDef } from "./entities";
import { isSim, isTestData, scenarioOf, sentenceOf, whoOf } from "./model";
import { ChangeWords, KindTile, orderChanges, StatusMove } from "./Row";

const isStatus = (field: string, to: unknown) => /^(status|state|stage|disposition|result|severity)$/.test(field) && typeof to === "string";

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

/** The server's facts as label → words, in reading order. */
export function factRows(f: ChangeFacts | undefined): [string, string][] {
  if (!f) return [];
  const out: [string, string][] = [];
  const unit = f.unit ? ` ${f.unit}` : "";
  if (f.kind) out.push(["Kind", f.kind.replace(/_/g, " ")]);
  if (f.qty !== undefined) out.push(["Quantity", `${num(f.qty)}${unit}`]);
  if (f.from_label) out.push(["From", f.from_label]);
  if (f.to_label) out.push(["To", f.to_label]);
  if (f.value !== undefined) out.push(["Reading", `${num(f.value)}${unit}${f.pass === undefined ? "" : f.pass ? " (pass)" : " (fail)"}`]);
  else if (f.pass !== undefined) out.push(["Result", f.pass ? "Pass" : "Fail"]);
  if (f.result) out.push(["Result", f.result.charAt(0).toUpperCase() + f.result.slice(1)]);
  if (f.scan_kind) out.push(["Scan", f.scan_kind.replace(/_/g, " ")]);
  if (f.location_label) out.push(["Where", f.location_label]);
  if (f.device) out.push(["By", f.device]);
  if (f.child_label) out.push(["Part", f.child_label]);
  return out;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export interface DrawerProps {
  e: ChangeEvent;
  now: number;
  canOpen: boolean;
  /** A sheet over the list (narrow pages) instead of a side panel. */
  sheet: boolean;
  onOpen(): void;
  onClose(): void;
  onScenario(s: string): void;
  /** Search for this record's code ("Show all changes to this"). */
  onSearch(q: string): void;
}

export function Drawer({ e, now, canOpen, sheet, onOpen, onClose, onScenario, onSearch }: DrawerProps) {
  const def = typeDef(e.entity_type);
  const s = sentenceOf(e);
  const who = whoOf(e);
  const w = when(e.at, { now });
  const scn = scenarioOf(e);
  const sim = isSim(e);
  const code = s.code ?? e.label;
  const facts = factRows(e.facts);
  const changes = orderChanges(e.changes);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sheet) close.current?.focus({ preventScroll: true });
  }, [sheet, e.seq]);
  const ids: [string, string][] = [
    ["Change number", String(e.seq)],
    ["Action", e.action],
    ["Change id", e.id],
    [`${def.label} id`, e.entity_id],
  ];
  if (e.link && (e.link.id !== e.entity_id || e.link.type !== e.entity_type)) ids.push([`Opens ${typeDef(e.link.type).label.toLowerCase()}`, e.link.id]);
  const target = e.link ? typeDef(e.link.type).label.toLowerCase() : def.label.toLowerCase();
  return (
    <aside className={`cw-drawer${sheet ? " sheet" : ""}`} aria-label="Change details" role={sheet ? "dialog" : "complementary"} aria-modal={sheet || undefined}>
      <div className="cw-dr-head">
        <EntityTitle
          level={2}
          kind={e.entity_type}
          kindLabel={def.label}
          title={s.text}
          code={code || null}
          codeTruncate="middle"
          sim={sim}
          scenario={scn}
          icon={<KindTile type={e.entity_type} op={e.op} />}
        />
        <button ref={close} type="button" className="btn ghost icon cw-dr-close" aria-label="Close details" title="Close (Esc)" onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="cw-dr-body">
        {isTestData(e) && <p className="cw-dr-note">Written by a ChangeWatch load test: test data, not real work.</p>}
        {changes.length > 0 && (
          <Section title="What changed">
            <ul className="cw-dr-changes">
              {changes.map((c, i) => (
                <li key={i}>{isStatus(c.field, c.to) ? <StatusMove entity={e.entity_type} c={c} /> : <ChangeWords entity={e.entity_type} c={c} />}</li>
              ))}
            </ul>
          </Section>
        )}
        {facts.length > 0 && (
          <Section title="Details">
            <dl className="cw-dr-facts">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
        <Section title="Who">
          <Who actor={e.actor} />
          {who.title.includes("@") && <p className="muted cw-dr-note">{who.title}</p>}
        </Section>
        <Section title="When">
          <p className="cw-dr-when">
            {w.abs} · {w.rel}
          </p>
          {e.recorded_at && e.recorded_at !== e.at && <p className="muted cw-dr-when">Saved {when(e.recorded_at, { now }).abs}</p>}
        </Section>
        {scn && (
          <Section title="Part of">
            <button type="button" className="cw-scn" onClick={() => onScenario(scn)} title="Show only this simulation's changes">
              <SimBadge compact scenario={scn} />
              <span>{scenarioName(scn, { run: true })}</span>
            </button>
          </Section>
        )}
        <div className="cw-dr-actions">
          {canOpen && (
            <button type="button" className="btn primary" onClick={onOpen}>
              <ArrowUpRight aria-hidden /> Open this {target}
            </button>
          )}
          {code && (
            <button type="button" className="btn" onClick={() => onSearch(code)}>
              <Search aria-hidden /> All changes to this {def.label.toLowerCase()}
            </button>
          )}
        </div>
        <details className="cw-dr-tech">
          <summary>Technical details</summary>
          <dl className="cw-dr-ids">
            {ids.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="mono">
                  <span>{v}</span>
                  <CopyButton value={v} label={`Copy ${k.toLowerCase()}`} icon />
                </dd>
              </div>
            ))}
          </dl>
          <div className="cw-dr-raw">
            <span>Raw change</span>
            <CopyButton value={JSON.stringify(e, null, 2)} label="Copy JSON" icon />
          </div>
          <pre className="cw-dr-json">{JSON.stringify(e, null, 2)}</pre>
        </details>
      </div>
    </aside>
  );
}
