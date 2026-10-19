// A person's page: the agents and simulations that run for them (kind, last active, how many changes),
// and their recent work by day: what they changed themselves or an agent changed for them.
//
// Servers with `GET /audit?for_person_id=&order=desc` and `GET /audit/agents` answer both directly; older
// ones ignore the params (the answer is checked) or 404, and the page falls back to ChangeWatch's search
// for the person's name, keeping only events whose actor is them or one of their agents.

import { useMemo } from "react";
import { useQuery, useTable, type Agent, type Page, type Person } from "../../../omega/data";
import { agentName, count, day, describeActor, duration, EventLine, num, plural, statusWord, When, type EventInput } from "../../../ui/human";
import { actorOf, type AuditEvent } from "../Activity";
import { isEntityType, type EntityType } from "../kinds";
import { Badge } from "../../../ui/flow";
import { EntityChip, Section } from "../parts";

// ---------- agents ----------

export interface AgentTally {
  agent_id: string | null;
  name: string | null;
  kind: string | null;
  changes: number;
  first_at: string | null;
  last_at: string | null;
}
export interface PersonTally {
  person_id: string;
  changes: number;
  last_at: string | null;
  items: AgentTally[];
}

/** The agents a person owns (the mirror's `agents`), newest first. */
export function useOwnedAgents(personId: string): Agent[] {
  const all = useTable("agents");
  return useMemo(() => all.filter((a) => a.owner_person_id === personId).sort((a, b) => b.created_at.localeCompare(a.created_at)), [all, personId]);
}

/** "8 simulations and 2 AI agents" from agent kinds (the glossary's words), most first. */
export function ownedWords(agents: readonly Pick<Agent, "kind">[]): string {
  const n = new Map<string, number>();
  for (const a of agents) n.set(a.kind, (n.get(a.kind) ?? 0) + 1);
  const parts = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => {
    const w = statusWord("agent_kind", k).label;
    const noun = /^[A-Z]{2}\b/.test(w) ? w : w.toLowerCase();
    return `${num(c)} ${c === 1 ? noun : plural(noun)}`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

interface RunRow {
  key: string;
  agent: Agent | null;
  name: string;
  kind: string | null;
  changes: number | null;
  last: string | null;
  /** Agents folded into this row because they read the same ("Dodo warehouse simulation ×3"). */
  n?: number;
}

/** Short tags producers use in agent slugs, as people say them. */
const SLUG_WORDS: Record<string, string> = { hg: "HyperGoose", hypergoose: "HyperGoose", omegastar: "Omega Star", phi: "phi", e2e: "end-to-end", llm: "LLM", ems: "EMS", qr: "QR", ui: "UI", api: "API" };

/**
 * An agent's name as people read it: the kit's words when it has them, else its slug in words
 * ("p41-smoke-agent" → "P41 smoke agent", "hg/check" → "HyperGoose check"); the slug stays on hover.
 */
export function runName(name: string | null | undefined, kind?: string | null): string {
  const n = agentName(name, kind).replace(/\bOmegastar\b/g, "Omega Star");
  if (!/^[a-z0-9]+(?:[-_/][a-z0-9]+)+$/.test(n)) return n;
  const words = n.split(/[-_/]+/).map((w) => SLUG_WORDS[w] ?? w);
  const s = words.join(" ");
  return /^[a-z]/.test(words[0]) && words[0] !== "phi" ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Rows that read the same (name and kind) become one: changes summed, the latest activity kept. */
export function foldSame(rows: readonly RunRow[]): RunRow[] {
  const out: RunRow[] = [];
  const at = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.kind ?? ""}|${r.name}`;
    const i = at.get(k);
    if (i === undefined) {
      at.set(k, out.length);
      out.push({ ...r });
      continue;
    }
    const m = out[i];
    out[i] = {
      ...m, n: (m.n ?? 1) + 1,
      changes: m.changes === null && r.changes === null ? null : (m.changes ?? 0) + (r.changes ?? 0),
      last: lastOf(r) > lastOf(m) ? r.last : m.last,
    };
  }
  return out;
}

/** One owned agent with its count (null when the server can't count). */
const ownRow = (a: Agent, t: AgentTally | undefined, counted: boolean): RunRow => ({
  key: a.id, agent: a, name: runName(a.name, a.kind), kind: a.kind, changes: counted ? (t?.changes ?? 0) : null, last: t?.last_at ?? null,
});

/** A tally line for an agent they don't own any more, or for changes they made signed in themselves. */
const tallyRow = (t: AgentTally): RunRow =>
  t.agent_id
    ? { key: t.agent_id, agent: null, name: runName(t.name, t.kind), kind: t.kind, changes: t.changes, last: t.last_at }
    : { key: "direct", agent: null, name: "Signed in themselves", kind: null, changes: t.changes, last: t.last_at };

const lastOf = (r: RunRow) => r.last ?? "";
const changesOf = (r: RunRow) => r.changes ?? 0;
/** Most recently active first, then busiest, then by name. */
const byActivity = (a: RunRow, b: RunRow) => lastOf(b).localeCompare(lastOf(a)) || changesOf(b) - changesOf(a) || a.name.localeCompare(b.name);

/** Owned agents joined with the server's tally (null counts when the server can't tell). */
export function runRows(agents: readonly Agent[], tally: PersonTally | null): RunRow[] {
  const items = tally?.items ?? [];
  const by = new Map(items.map((t) => [t.agent_id ?? "", t] as const));
  const owned = new Set(agents.map((a) => a.id));
  const rows = agents.map((a) => ownRow(a, by.get(a.id), !!tally));
  for (const t of items) if (!t.agent_id || !owned.has(t.agent_id)) rows.push(tallyRow(t));
  return foldSame(rows.sort(byActivity));
}

export function useTally(personId: string) {
  const q = useQuery<PersonTally>("/audit/agents", { person_id: personId }, { types: ["agents"], maxAgeMs: 5 * 60_000 });
  return q.data && Array.isArray(q.data.items) ? q.data : null;
}

/** What an agent is for, from its registration ("Omega Star live chapter demo (LIVE*-prefixed units only)"). */
const purposeOf = (a: Agent | null | undefined) => (a && typeof a.meta?.purpose === "string" ? a.meta.purpose : "");

/** Last active (or "Never") when the server counted; else when the agent was registered. */
function lastCell(r: RunRow, counted: boolean) {
  if (counted) return r.last ? <When ts={r.last} /> : <span className="muted">Never</span>;
  return r.agent ? <When ts={r.agent.created_at} /> : null;
}

/** The agent's name, with what it's for (or its registered name) under it. */
function AgentName({ r }: { r: RunRow }) {
  const purpose = purposeOf(r.agent);
  const raw = r.agent && r.agent.name !== r.name && !(r.n && r.n > 1) ? r.agent.name : "";
  return (
    <span className="rec-agent" title={raw || undefined}>
      <span>{r.name}{r.n && r.n > 1 ? <span className="muted"> ×{r.n}</span> : null}</span>
      {purpose ? <small>{purpose}</small> : raw && <small className="mono">{raw}</small>}
    </span>
  );
}

const kindWord = (r: RunRow) => (r.kind ? statusWord("agent_kind", r.kind).label : "Person");

function RunLine({ r, counted, when }: { r: RunRow; counted: boolean; when: string }) {
  return (
    <tr>
      <td data-label="Agent"><AgentName r={r} /></td>
      <td data-label="Kind">{kindWord(r)}</td>
      <td data-label={when}>{lastCell(r, counted)}</td>
      {counted && <td data-label="Changes" className="num">{num(r.changes ?? 0)}</td>}
    </tr>
  );
}

/** "11,283 changes by or for Felipe Arce" when the server counted. */
const tallyWords = (tally: PersonTally | null, person: Person) => (tally?.changes ? `${count(tally.changes, "change")} by or for ${person.name || "them"}` : null);

export function RunsFor({ person, agents, tally }: { person: Person; agents: readonly Agent[]; tally: PersonTally | null }) {
  const rows = useMemo(() => runRows(agents, tally), [agents, tally]);
  if (!rows.length) return null;
  const counted = tally !== null;
  const when = counted ? "Last active" : "Added";
  return (
    <Section title="Runs for them" id="agents" count={agents.length} badges={tally?.changes ? <Badge plain count={tally.changes} tip={tallyWords(tally, person) ?? undefined}>changes</Badge> : undefined}>
      <div className="ent-table-wrap">
        <table className="table ent-table">
          <caption className="h-sr">Agents and simulations that run for {person.name}</caption>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Kind</th>
              <th scope="col">{when}</th>
              {counted && <th scope="col" className="num">Changes</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => <RunLine key={r.key} r={r} counted={counted} when={when} />)}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------- recent work ----------

export interface WorkItem {
  key: string;
  at: string;
  event: EventInput;
  link: { type: EntityType; id: string } | null;
}

interface CwEvent extends EventInput {
  seq: number;
  at: string;
  entity_id: string;
  actor: EventInput["actor"] & { person_id?: string | null; agent_id?: string | null };
  link?: { type: string; id: string } | null;
}

/** Bursts shown on the page; ChangeWatch has the rest. */
const SHOW = 12;
const linkOf = (type: unknown, id: unknown) => (isEntityType(type) && typeof id === "string" && id ? { type, id } : null);

/** Server rows are the person's work only if every row is theirs and they come newest first. */
export function isTheirs(rows: readonly AuditEvent[], personId: string, agentIds: ReadonlySet<string>): boolean {
  const ok = (r: AuditEvent) => r.person_id === personId || (!!r.agent_id && agentIds.has(r.agent_id));
  return rows.every(ok) && rows.every((r, i) => i === 0 || rows[i - 1].seq > r.seq);
}

export const fromAudit = (rows: readonly AuditEvent[]): WorkItem[] =>
  rows.map((r) => ({
    key: `audit:${r.seq}`, at: r.occurred_at, link: linkOf(r.entity_type, r.entity_id),
    event: { action: r.action, entity_type: r.entity_type, payload: r.payload ?? null, actor: actorOf(r.person_id, r.agent_id, r.payload) },
  }));

export const fromChangeWatch = (rows: readonly CwEvent[], personId: string, agentIds: ReadonlySet<string>): WorkItem[] =>
  rows
    .filter((e) => e.actor?.person_id === personId || (!!e.actor?.agent_id && agentIds.has(e.actor.agent_id)))
    .map((e) => ({ key: `cw:${e.seq}`, at: e.at, event: e, link: linkOf(e.link?.type, e.link?.id) ?? linkOf(e.entity_type, e.entity_id) }));

/** The person's newest changes: the server's person filter when it has one, else ChangeWatch's name search. */
export function useRecentWork(person: Person, agentIds: ReadonlySet<string>): { items: WorkItem[]; loading: boolean; error: unknown } {
  const direct = useQuery<Page<AuditEvent>>("/audit", { for_person_id: person.id, order: "desc", limit: 200 }, { types: [], maxAgeMs: 60_000 });
  const rows = direct.data?.items;
  const served = !!rows && isTheirs(rows, person.id, agentIds);
  const fallback = !!direct.error || (!!rows && !served);
  const name = person.name || person.email;
  const cw = useQuery<{ items: CwEvent[] }>("/changewatch", { q: name, op: "add,edit,remove", limit: 200 }, { types: [], enabled: fallback && !!name, maxAgeMs: 60_000 });
  const items = useMemo(() => {
    const all = served ? fromAudit(rows!) : fromChangeWatch(cw.data?.items ?? [], person.id, agentIds);
    return all.filter(isWork);
  }, [served, rows, cw.data, person.id, agentIds]);
  return { items, loading: (!rows && direct.loading) || (fallback && !cw.data && cw.loading), error: fallback ? cw.error : null };
}

/** "Today", "Yesterday", else "Thu, Oct 15" (with the year when it isn't this year). */
export function dayLabel(iso: string, now = Date.now()): string {
  const d = day(iso);
  if (d === day(now)) return "Today";
  if (d === day(now - 86_400_000)) return "Yesterday";
  const t = new Date(iso);
  const sameYear = t.getFullYear() === new Date(now).getFullYear();
  return t.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Consecutive changes by one actor within ten minutes: a sim's minute of writes is one entry. */
export interface Burst {
  key: string;
  who: string;
  items: WorkItem[];
}

const BURST_MS = 10 * 60_000;
const whoKey = (it: WorkItem) => `${it.event.actor?.kind ?? ""}:${it.event.actor?.name ?? ""}`;

/** Bursts grouped by day, newest day first, keeping their order inside a day. */
/** The first `n` bursts, days kept in order. */
export function firstBursts(days: readonly { day: string; bursts: Burst[] }[], n: number): { day: string; bursts: Burst[] }[] {
  const out: { day: string; bursts: Burst[] }[] = [];
  let left = n;
  for (const d of days) {
    if (left <= 0) break;
    out.push({ day: d.day, bursts: d.bursts.slice(0, left) });
    left -= d.bursts.length;
  }
  return out;
}

export function byDay(items: readonly WorkItem[], now = Date.now()): { day: string; bursts: Burst[] }[] {
  const out: { day: string; bursts: Burst[] }[] = [];
  for (const it of items) {
    const d = dayLabel(it.at, now);
    if (out[out.length - 1]?.day !== d) out.push({ day: d, bursts: [] });
    const bursts = out[out.length - 1].bursts;
    const last = bursts[bursts.length - 1];
    const prev = last?.items[last.items.length - 1];
    if (last && last.who === whoKey(it) && Math.abs(Date.parse(prev!.at) - Date.parse(it.at)) <= BURST_MS) last.items.push(it);
    else bursts.push({ key: it.key, who: whoKey(it), items: [it] });
  }
  return out;
}

/** Heartbeats, syncs and reads are bookkeeping, not work. */
const NOT_WORK = /\.(heartbeat|synced|token_used|read|viewed|opened)$/;
export const isWork = (it: WorkItem) => !NOT_WORK.test(it.event.action ?? "");

const BURST_SHOW = 3;

function WorkLine({ it }: { it: WorkItem }) {
  return (
    <li className="rec-work">
      <span className="rec-work-t">
        <EventLine event={it.event} at={it.at} code={false} />
      </span>
      {/* Work spans runs (live demos, the Middle East line): a unit's chip names its run so "P3 #0001" isn't ambiguous. */}
      <span className="rec-work-m">{it.link && <EntityChip type={it.link.type} id={it.link.id} distinct />}</span>
    </li>
  );
}

/** "in the same few minutes", or "over 43 min" for a long run of changes. */
export function spanWords(b: Pick<Burst, "items">): string {
  const ts = b.items.map((it) => Date.parse(it.at)).filter(Number.isFinite);
  const ms = ts.length ? Math.max(...ts) - Math.min(...ts) : 0;
  return ms < 15 * 60_000 ? "in the same few minutes" : `over ${duration(ms)}`;
}

function BurstLines({ b }: { b: Burst }) {
  const rest = b.items.length - BURST_SHOW;
  const who = describeActor(b.items[0].event.actor ?? {}).primary;
  return (
    <>
      {b.items.slice(0, BURST_SHOW).map((it) => <WorkLine key={it.key} it={it} />)}
      {rest > 0 && <li className="rec-work-by">and {count(rest, "more change")} by {who} {spanWords(b)}</li>}
    </>
  );
}

export function RecentWork({ person, agentIds }: { person: Person; agentIds: ReadonlySet<string> }) {
  const w = useRecentWork(person, agentIds);
  const days = useMemo(() => firstBursts(byDay(w.items), SHOW), [w.items]);
  if (w.loading && !w.items.length) return <Section title="Recent work"><div className="ent-loading" aria-busy="true" /></Section>;
  if (!w.items.length) return null;
  return (
    <Section title="Recent work" id="recent">
      {days.map((d) => (
        <ul key={d.day} className="rec-day" aria-label={d.day}>
          <li aria-hidden>{d.day}</li>
          {d.bursts.map((b) => <BurstLines key={b.key} b={b} />)}
        </ul>
      ))}
    </Section>
  );
}
