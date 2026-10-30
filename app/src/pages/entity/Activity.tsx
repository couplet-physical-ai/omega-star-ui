// A record's History (what happened to it), newest first, one line each (history.ts): its own audit rows
// plus its child facts (stock moves, scans, build steps). `focus` = "audit:<seq>" (ChangeWatch)
// scrolls to that change and marks it.
//
// Servers with `GET /audit?about=<id>&order=desc` answer both in one list (newest first, with each
// child's own seq). Older servers ignore those params, so the answer is checked: rows that are not
// about this record, or not newest first, mean "unsupported" for the session, and the page falls back
// to the record's own rows (oldest first, paged) plus the child lists the server filters by id.

import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { mirror, useQuery, type Agent, type Page, type Person } from "../../omega/data";
import { displayName, ErrorNote, eventSentence, explainCode, parseSimNote, recordEvent, When, type ActorInput, type EventBurst, type EventInput } from "../../ui/human";
import { mirroredTitle } from "./frame/title";
import { revealInPage } from "./frame/scroll";
import { foreignLabel, historyLines, type HistoryLine } from "./history";
import { ENTITIES, type EntityType } from "./kinds";
import { Section } from "./parts";

export interface AuditEvent {
  seq: number;
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  occurred_at: string;
  person_id: string | null;
  agent_id: string | null;
  payload?: Record<string, unknown> | null;
}

/** One Activity line: an EventInput the kit can phrase, plus where it came from. */
export interface ActivityItem extends EventInput {
  key: string;
  at: string;
  seq?: number;
  /** The audited row's id (this record's for its own events, the child's for child facts). */
  refId: string;
  /** A person's note worth showing under the sentence. */
  note?: string;
  /** For the hover text: seq, action, the sim note in words. */
  tech: string;
}

const PAGE = 200;
const ABOUT = 100;
const SHOW = 8;

// ---------- who ----------

const nameOf = (id: string | null | undefined) => {
  const p = mirror.row("people", id ?? null) as Person | null;
  return p?.name || p?.email || null;
};
/** A person for the kit's describeActor: the email as the account, the directory name to show (bots tagged). */
const personActor = (id: string | null | undefined): ActorInput | null => {
  const p = mirror.row("people", id ?? null) as Person | null;
  return p ? { kind: "person", name: p.email || p.name, displayName: p.name || null } : null;
};

/** "scripts/prod_cleanup.py" → "Production cleanup script". */
export const scriptName = (by: string) => {
  const base = by.replace(/^scripts?\//, "").replace(/\.(py|ts|sh|js)$/, "");
  const w = base.replace(/[_-]+/g, " ").replace(/\bprod\b/, "production").trim();
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}${by.startsWith("script") ? " script" : ""}`;
};

/** The kit's ActorInput for an audit row or a child record: the agent leads, its person is "for". */
export function actorOf(personId: string | null | undefined, agentId: string | null | undefined, payload?: Record<string, unknown> | null): ActorInput {
  const agent = mirror.row("agents", agentId ?? null) as Agent | null;
  const person = nameOf(personId) ?? nameOf(agent?.owner_person_id);
  if (agent) return { kind: agent.kind === "sim" ? "sim" : "agent", agentKind: agent.kind, name: agent.name, onBehalfOf: person };
  if (agentId) return { kind: "agent", name: "a removed agent", onBehalfOf: person };
  if (person) return personActor(personId) ?? { kind: "person", name: person };
  const by = typeof payload?.by === "string" ? payload.by : "";
  return by ? { kind: "agent", agentKind: "service", name: scriptName(by) } : { kind: "system" };
}

// ---------- rows → items ----------

const SKIP_DIFF = new Set(["updated_at", "created_at", "id", "hash", "note", "by", "reason"]);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Field changes against the record as it was before this event (payloads carry the new values). */
export function diffOf(before: Record<string, unknown>, payload: Record<string, unknown>) {
  return Object.entries(payload).filter(([k, v]) => !SKIP_DIFF.has(k) && !same(before[k], v)).map(([field, to]) => ({ field, from: before[field], to }));
}

/** A note people should read (not a sim's bookkeeping, not "<check>: pass (run)"). */
function noteOf(raw: unknown): { note?: string; tech?: string } {
  if (typeof raw !== "string" || !raw.trim()) return {};
  const sim = parseSimNote(raw);
  if (sim) return { tech: sim.short };
  if (/^sim\b|^simulated\b/i.test(raw) || /^[^:]{3,80}: (pass|fail|skip)\b/i.test(raw)) return { tech: raw };
  return { note: raw.trim() };
}

/** Display names for the ids a child fact names (locations, lots, units the mirror knows). */
const nameOfId = (id: string): string | null => {
  const l = mirror.row("locations", id) as { name?: string; code?: string } | null;
  if (l) return (l.name ? displayName(l.name) || l.name : "") || l.code || null;
  const lot = mirror.row("lots", id) as { lot_code?: string } | null;
  // A lot by its title ("Frame + brackets kit for P3 #0006"), its code when the title can't be made.
  return lot ? mirroredTitle("lot", id) ?? lot.lot_code ?? null : null;
};

/** What a child row is about, in words: this record (its label) when it names it, else the lot / unit it moved. */
function subjectOf(row: Record<string, unknown>, own: string | undefined, label: string): string | null {
  // A build entry that used this record: what it went into ("TESS sub-assembly for P3 #0088"), from the note's code.
  if (own && row.child_id === own) {
    const into = typeof row.note === "string" ? row.note.match(/\binto\s+([A-Z0-9][\w-]+)/)?.[1] : undefined;
    const c = into ? explainCode(into) : null;
    if (c && c.kind !== "uuid") return c.short.replace(" · ", " for ");
  }
  if (!own || row.lot_id === own || row.serial_id === own || row.entity_id === own || row.work_order_id === own) return label || null;
  const lot = typeof row.lot_id === "string" ? nameOfId(row.lot_id) : null;
  return lot ?? (typeof row.payload === "string" ? row.payload : null);
}

/** Child facts (stock moves, scans, steps, genealogy) the kit phrases: `recordEvent` gives their facts. */
const CHILD = new Set(["stock_move", "scan", "step_execution", "measurement", "genealogy_event"]);

/**
 * Audit rows (oldest first) → Activity items. The record's own rows carry the fields they changed
 * (`known`: the first row's earlier state is known, so its diff is real); child rows read with their
 * places. Updates that change nothing drop out.
 */
export function auditItems(rows: readonly AuditEvent[], label: string, type: string, own?: string, known = true, self = label): ActivityItem[] {
  let state: Record<string, unknown> = {};
  let seen = known;
  const out: ActivityItem[] = [];
  for (const r of rows) {
    const payload = r.payload ?? {};
    const mine = !own || r.entity_id === own;
    let changes: { field: string; from?: unknown; to?: unknown }[] = [];
    if (mine) {
      changes = r.action.endsWith(".created") || !seen ? [] : diffOf(state, payload);
      state = { ...state, ...payload };
      seen = true;
      if (/\.(updated|synced)$/.test(r.action) && !changes.length && out.length && known) continue;
    }
    const n = noteOf(payload.note);
    const actor = actorOf(r.person_id, r.agent_id, payload);
    const kid = !mine && CHILD.has(r.entity_type) ? recordEvent(r.entity_type, payload, { label: subjectOf(payload, own, self), name: nameOfId, actor }) : null;
    out.push({
      key: `audit:${r.seq}`, seq: r.seq, refId: r.entity_id, at: r.occurred_at, action: kid?.action ?? r.action, entity_type: r.entity_type || type,
      // A row about another record (a shipment, a document naming this site) reads by its own name.
      label: kid ? kid.label : mine ? label : foreignLabel(payload) || label, payload, facts: kid?.facts ?? null,
      changes: changes.length ? changes : null, actor, scenario: typeof payload.scenario === "string" ? payload.scenario : null, note: n.note,
      tech: [`#${r.seq} ${r.action}`, n.tech].filter(Boolean).join(" · "),
    });
  }
  return out;
}

// ---------- the server's one list (about + desc) ----------

/** null = not known yet; false = this server ignores `about` (decided once per session). */
let aboutWorks: boolean | null = null;
export const resetAboutProbe = () => void (aboutWorks = null);

const mentions = (r: AuditEvent, id: string) => r.entity_id === id || JSON.stringify(r.payload ?? {}).includes(id);
const descending = (rows: readonly AuditEvent[]) => rows.every((r, i) => i === 0 || rows[i - 1].seq > r.seq);

/** The record's rows and child facts, newest first, when the server supports it (else null). */
function useAbout(type: EntityType, id: string, on: boolean) {
  const types = [ENTITIES[type].mirror ?? "serials", "stock_moves", "scans"];
  const q = useQuery<Page<AuditEvent>>(on && aboutWorks !== false ? "/audit" : null, { about: id, order: "desc", limit: ABOUT }, { types });
  const items = q.data?.items;
  const ok = items ? descending(items) && items.every((r) => mentions(r, id)) : null;
  if (ok === false) aboutWorks = false;
  else if (ok && items!.length > 1) aboutWorks = true;
  return { rows: ok ? items! : null, more: !!q.data?.next_cursor, deciding: on && aboutWorks !== false && !q.data && q.loading, error: q.error };
}

// ---------- fallback: own rows + child lists ----------

/** Up to 800 own rows: the server lists oldest first, so later pages hold the newest. */
function useOwn(type: EntityType, id: string, on: boolean) {
  const types = [ENTITIES[type].mirror ?? "serials"];
  const base = { entity_type: type, entity_id: id, limit: PAGE };
  const p1 = useQuery<Page<AuditEvent>>(on ? "/audit" : null, base, { types });
  const p2 = useQuery<Page<AuditEvent>>(on && p1.data?.next_cursor ? "/audit" : null, { ...base, cursor: p1.data?.next_cursor ?? "" }, { types });
  const p3 = useQuery<Page<AuditEvent>>(on && p2.data?.next_cursor ? "/audit" : null, { ...base, cursor: p2.data?.next_cursor ?? "" }, { types });
  const p4 = useQuery<Page<AuditEvent>>(on && p3.data?.next_cursor ? "/audit" : null, { ...base, cursor: p3.data?.next_cursor ?? "" }, { types });
  const rows = useMemo(() => [p1, p2, p3, p4].flatMap((p) => p.data?.items ?? []), [p1.data, p2.data, p3.data, p4.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, loading: on && !p1.data && p1.loading, error: p1.error, partial: !!p4.data?.next_cursor };
}

interface Child { id: string; occurred_at: string; person_id: string | null; agent_id: string | null; [k: string]: unknown }

/** The child lists a record type has, by the filters the server takes today. */
function childPaths(type: EntityType, id: string): [string, Record<string, string>, string][] {
  switch (type) {
    case "lot": return [["/stock-moves", { lot_id: id }, "stock_moves"], ["/scans", { entity_id: id }, "scans"]];
    case "serial": return [["/stock-moves", { serial_id: id }, "stock_moves"], ["/scans", { entity_id: id }, "scans"]];
    case "location": return [["/stock-moves", { to_location_id: id }, "stock_moves"], ["/scans", { location_id: id }, "scans"]];
    case "work_order": return [["/step-executions", { work_order_id: id }, "step_executions"]];
    default: return [];
  }
}

const CHILD_TYPE: Record<string, string> = { "/stock-moves": "stock_move", "/scans": "scan", "/step-executions": "step_execution" };

/** A child record as an Activity line, in the kit's words (the same ChangeWatch uses). */
export function childItem(path: string, c: Child, label: string, own?: string): ActivityItem {
  const type = CHILD_TYPE[path] ?? "stock_move";
  const actor = actorOf(c.person_id, c.agent_id);
  const ev = recordEvent(type, c, { label: subjectOf(c, own, label), name: nameOfId, actor });
  const at = ev?.at ?? (c.started_at as string) ?? (c.created_at as string) ?? "";
  const ref = typeof c.reference === "string" ? c.reference : "";
  return {
    ...(ev ?? { action: `${type}.recorded`, entity_type: type }), key: `${type}:${c.id}`, refId: c.id, at, actor,
    tech: [type.replace("_", " "), String(c.kind ?? c.step_code ?? ""), ref].filter(Boolean).join(" · "),
  };
}

function useChildren(type: EntityType, id: string, label: string, on: boolean) {
  const paths = on ? childPaths(type, id) : [];
  const a = useQuery<Page<Child>>(paths[0]?.[0] ?? null, { ...(paths[0]?.[1] ?? {}), limit: PAGE }, { types: [paths[0]?.[2] ?? "audit"] });
  const b = useQuery<Page<Child>>(paths[1]?.[0] ?? null, { ...(paths[1]?.[1] ?? {}), limit: PAGE }, { types: [paths[1]?.[2] ?? "audit"] });
  return useMemo(() => {
    const out: ActivityItem[] = [];
    [a, b].forEach((q, i) => (q.data?.items ?? []).forEach((c) => out.push(childItem(paths[i][0], c, label, id))));
    return out;
  }, [a.data, b.data, label]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- focus ----------

export const seqOf = (focus: string | undefined) => {
  const m = focus?.match(/^audit:(\d+)$/);
  return m ? Number(m[1]) : null;
};

/** A focused seq that isn't in the list: fetch that one row (a child fact's audit, or an older change). */
function useFocusRow(seq: number | null, items: readonly ActivityItem[], ready: boolean) {
  const missing = seq !== null && ready && !items.some((i) => i.seq === seq);
  const q = useQuery<Page<AuditEvent>>(missing ? "/audit" : null, { after_seq: (seq ?? 1) - 1, limit: 1 });
  const row = q.data?.items?.[0];
  return row && row.seq === seq ? row : null;
}

// ---------- the section ----------

export interface ActivityProps {
  type: EntityType;
  id: string;
  /** The record's code: its own changes read through it ("Frame + brackets kit was used in P3 #0088"). */
  label: string;
  /** How its child facts name it: "This lot moved from …" (default: `label`). */
  self?: string;
  /** "audit:<seq>" from the tab params. */
  focus?: string;
  /** "own": only the record's own rows (its type shows child facts elsewhere). */
  scope?: "full" | "own";
  /** Start open (a deleted record's page is its history). A focused row opens it too. */
  defaultOpen?: boolean;
  /** More names the record goes by (its code): dropped from each line like `label`. */
  names?: readonly (string | null | undefined)[];
  /** The section's heading (the layout can rename it). */
  title?: string;
}

/**
 * Repeats within 10 minutes fold into one line ("… was checked in 3 times"), but only when they read
 * the same: two moves between different places stay two lines.
 */
export function bursts(items: readonly ActivityItem[], windowMs = 10 * 60_000): EventBurst<ActivityItem>[] {
  const out: (EventBurst<ActivityItem> & { key: string })[] = [];
  for (const e of items) {
    const text = eventSentence(e).text;
    const k = `${text}|${e.actor?.name ?? ""}`;
    const last = out[out.length - 1];
    const prev = last?.events[last.events.length - 1];
    if (last && prev && last.key === k && Math.abs(Date.parse(prev.at) - Date.parse(e.at)) <= windowMs) last.events.push(e);
    else out.push({ first: e, events: [e], text, key: k });
  }
  for (const b of out) if (b.events.length > 1) b.text = `${b.text} ${b.events.length === 2 ? "twice" : `${b.events.length} times`}`;
  return out;
}

const byTime = (x: ActivityItem, y: ActivityItem) => Date.parse(y.at) - Date.parse(x.at) || (y.seq ?? 0) - (x.seq ?? 0);

export function Activity({ type, id, label, self = label, focus, scope = "full", defaultOpen = false, names: names0, title = "History" }: ActivityProps) {
  const full = scope === "full";
  const about = useAbout(type, id, full);
  const fallback = !full || (!about.rows && !about.deciding);
  const own = useOwn(type, id, fallback);
  const kids = useChildren(type, id, self, full && fallback);
  const base = useMemo(() => {
    if (about.rows) return auditItems([...about.rows].reverse(), label, type, id, !about.more, self);
    return [...auditItems(own.rows, label, type, id), ...kids];
  }, [about.rows, about.more, own.rows, kids, label, self, type, id]);
  const seq = seqOf(focus);
  const ready = !!about.rows || (fallback && !own.loading);
  const extra = useFocusRow(seq, base, ready);
  const items = useMemo(() => {
    const all = [...base];
    // A child fact already listed from its own table (fallback) stands in for its audit row.
    if (extra && !all.some((k) => k.refId === extra.entity_id && k.seq === undefined)) all.push(...auditItems([extra], label, extra.entity_type, id, false, self));
    return all.sort(byTime);
  }, [base, extra, id, label]);
  const focusKey = useMemo(() => {
    if (seq === null) return null;
    if (items.some((i) => i.seq === seq)) return `audit:${seq}`;
    return extra ? (items.find((i) => i.refId === extra.entity_id)?.key ?? null) : null;
  }, [items, seq, extra]);
  const names = useMemo(() => [label, self, ...(names0 ?? [])], [label, self, names0]);
  const groups = useMemo(() => historyLines(items, { names, own: id }), [items, names, id]);
  const focusAt = focusKey ? groups.findIndex((b) => b.items.some((e) => e.key === focusKey)) : -1;
  const [all, setAll] = useState(false);
  const expanded = all || focusAt >= SHOW;
  const shown = expanded ? groups : groups.slice(0, SHOW);
  const list = useRef<HTMLOListElement>(null);
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusKey || scrolled.current === focusKey) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`);
    if (!el) return;
    scrolled.current = focusKey;
    revealInPage(el, "center");
  }, [focusKey, shown.length]);
  const loading = about.deciding || (fallback && own.loading);
  const error = about.rows ? null : own.error ?? about.error;
  const capped = about.more || own.partial;
  let body;
  if (loading && !items.length) body = <div className="ent-loading" aria-busy="true" />;
  else if (error && !items.length) body = <ErrorNote title="Couldn't load what happened" detail={error.message}>Check your connection, then open the record again.</ErrorNote>;
  // Nothing happened (yet): the section is simply absent (DESIGN §5: absent = nothing recorded).
  else if (!items.length) return null;
  else body = (
    <>
      <ol className="ent-acts" ref={list}>
        {shown.map((l) => <HistoryRow key={l.key} line={l} focusKey={focusKey} />)}
      </ol>
      {groups.length > SHOW && (
        <button type="button" className="btn ghost ent-more-btn" onClick={() => setAll((v) => !v)} aria-expanded={expanded}>
          {expanded ? "Show fewer" : `Show all ${groups.length}`}
        </button>
      )}
    </>
  );
  // The count is the lines shown ("37+" when the server has older changes than the newest 100).
  const n = groups.length;
  const count = n ? `${n}${capped ? "+" : ""}` : undefined;
  const countLabel = n ? (capped ? `${n} lines, the newest ${about.more ? ABOUT : PAGE * 4} changes` : `${n} lines`) : undefined;
  return <Section id="activity" title={title} count={count} countLabel={countLabel} defaultOpen={defaultOpen || seq !== null}>{body}</Section>;
}

/** One line: what happened (the record's own name dropped), who when it's a person, when. A folded run opens. */
function HistoryRow({ line, focusKey }: { line: HistoryLine<ActivityItem>; focusKey: string | null }) {
  const inside = !!focusKey && !!line.fold && line.items.some((e) => e.key === focusKey);
  const [open, setOpen] = useState(inside);
  useEffect(() => {
    if (inside) setOpen(true);
  }, [inside]);
  const hit = !!focusKey && line.items.some((e) => e.key === focusKey);
  const note = line.items[0].note;
  const main = (
    <>
      <span className="ent-act-text" title={line.tip}>{line.text}</span>
      {line.who && <span className="ent-act-who">{line.who}</span>}
      <When ts={line.at} className="ent-act-when" />
    </>
  );
  if (!line.fold) {
    return (
      <li data-key={hit ? focusKey! : line.key} className={hit ? "ent-act is-focus" : "ent-act"} aria-current={hit ? "true" : undefined}>
        <div className="ent-act-line">{main}</div>
        {note && <div className="ent-act-note">{note}</div>}
      </li>
    );
  }
  return (
    <li data-key={line.key} className="ent-act ent-act-fold">
      <button type="button" className="ent-act-line ent-act-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className="ent-act-chev" aria-hidden />
        {main}
      </button>
      {open && (
        <ol className="ent-acts ent-acts-sub">
          {line.fold.map((l) => <HistoryRow key={l.key} line={l} focusKey={focusKey} />)}
        </ol>
      )}
    </li>
  );
}
