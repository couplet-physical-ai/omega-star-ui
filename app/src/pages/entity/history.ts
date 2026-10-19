// A record's History as one-line rows (DESIGN §1.4 / §3c): the sentence without the record's own name
// (the page title already says it), who only when it is a person and changes, repeats folded, and a run
// of stock moves / scans folded into one "Moved 4 times" line that opens.

import { cleanLabel, describeActor, eventSentence, type ActorInput, type EventInput } from "../../ui/human";
import { humanizeTitle } from "./frame/title";

/** The fields of an Activity item the lines need (Activity.tsx's ActivityItem satisfies it). */
export interface HistoryItem extends EventInput {
  key: string;
  at: string;
  seq?: number;
  refId: string;
  note?: string;
  tech: string;
}

export interface HistoryLine<T extends HistoryItem = HistoryItem> {
  key: string;
  text: string;
  /** Newest event's time. */
  at: string;
  /** The person (or non-sim agent) to show, null when hidden (a simulation, or the same as the line above). */
  who: string | null;
  /** Hover: each sentence in full, who, and the audit's tech note. */
  tip: string;
  items: T[];
  /** A folded run (moves and scans): the lines it opens to. */
  fold?: HistoryLine<T>[];
}

const DAY = 86_400_000;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SIM_TAIL = /\s*\((?:sim|simulated)\b[^)]*\)/gi;
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The sentence without the record's own name: "Frame + brackets kit for P3 #0088 was used up" → "Used up",
 * "Commissioning of Commissioning of P3 #0001 started" → "Commissioning started", "New part: “Hive power”" →
 * "New part". Unchanged when no name is in it.
 */
export function selfless(text: string, names: readonly (string | null | undefined)[]): string {
  let t = text;
  const list = [...new Set(names.filter((n): n is string => !!n && n.trim().length >= 2).map((n) => n.trim()))].sort((a, b) => b.length - a.length);
  for (const n of list) {
    const N = esc(n);
    const lead = new RegExp(`^${N}(?:'s)?\\s+(?:(?:was|is|has been)\\s+)?`, "i");
    if (lead.test(t)) {
      t = t.replace(lead, "");
      continue;
    }
    t = t
      .replace(new RegExp(`:\\s*[“"]${N}[”"]`, "i"), "")
      .replace(new RegExp(`\\s+[“"]${N}[”"]`, "i"), "")
      .replace(new RegExp(`:\\s*${N}(?=$|\\s*[(·,])`, "i"), "")
      .replace(new RegExp(`\\s+(?:of|for|to|on)\\s+${N}(?=$|[\\s·,])`, "i"), "");
  }
  t = t.replace(SIM_TAIL, "").replace(/\s+/g, " ").trim();
  return t ? cap(t) : text;
}

/**
 * A file or document title in words: no run code, no trailing "(SURVEY-…)" code, a recording's file by its
 * own name ("X04R1 recorded simulation survey: bundle/artifacts/robot-0/poses.csv" → "Survey file poses.csv").
 */
export function docTitle(raw: string): string {
  let t = cleanLabel(raw).replace(/\s*\((?=[^)]*[A-Z0-9]-)[A-Z0-9][\w:.-]{5,}\)\s*$/, "").trim();
  const file = t.match(/^\w*\s*recorded\s+(?:simulation\s+)?(survey|run|recording)\b[^:]*:\s*(\S+)$/i);
  if (file) t = `${cap(file[1].toLowerCase())} file ${file[2].split("/").pop()}`;
  return humanizeTitle(t) || t;
}

/** A row about another record (a shipment, a document the site's id appears in): its own name, never the page's. */
export function foreignLabel(payload: Record<string, unknown> | null | undefined): string {
  const p = payload ?? {};
  const raw = [p.title, p.name, p.reference, p.code].find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
  return raw ? docTitle(raw) || raw : "";
}

const actorKey = (a: ActorInput | null | undefined) => (a ? [a.kind ?? "", a.name ?? "", a.onBehalfOf ?? a.on_behalf_of ?? ""].join("|") : "");

/** Who a line names: a person (or an app / script); a simulation stays in the hover (the header's Sim says it). */
export function whoOf(a: ActorInput | null | undefined): string | null {
  if (!a) return null;
  const d = describeActor(a);
  if (d.kind === "sim" || d.kind === "system" || !d.primary) return null;
  return d.primary;
}

const isMove = (e: HistoryItem) => e.action === "stock_move.recorded" && String(e.facts?.kind ?? e.payload?.kind ?? "") === "move";
const isScan = (e: HistoryItem) => e.action === "scan.recorded";
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Fold a burst's count into its words: own repeats "twice" / "4 times"; other records ", and 3 more". */
function counted(text: string, items: readonly HistoryItem[]): string {
  // A status said again is still that status ("Now under construction", never "… twice").
  if (items.length < 2 || isStatusLine(text)) return text;
  // "A commissioning check was recorded" ×4 → "4 commissioning checks were recorded".
  const some = text.match(/^An? ([a-z]+(?: [a-z]+)?) was (.+)$/);
  if (some) return `${items.length} ${some[1].replace(/(?:s|sh|ch|x)$/, "$&e")}s were ${some[2]}`;
  const refs = new Set(items.map((i) => i.refId)).size;
  if (refs > 1 && items.some((i) => i.refId !== items[0].refId)) return `${text}, and ${items.length - 1} more`;
  return `${text} ${items.length === 2 ? "twice" : `${items.length} times`}`;
}

export interface LinesOpts {
  /** The record's own names (title, "This lot", its code): dropped from each sentence. */
  names: readonly (string | null | undefined)[];
  /** The record's id: rows about other records fold by kind. */
  own?: string;
  windowMs?: number;
}

/**
 * Items (newest first) → one-line rows. Repeats within 10 minutes fold: the same words by the same actor
 * (adjacent), and rows about other records by action (a backfill's 23 shipments read as one line). Then
 * three or more moves / scans in a row fold into "Moved 4 times".
 */
/** A line that says the status ("Now under construction"; a status change, or an update that carried it). */
const isStatusLine = (text: string) => /^Now [a-z]/.test(text);

export function historyLines<T extends HistoryItem>(items: readonly T[], { names, own, windowMs = 10 * 60_000 }: LinesOpts): HistoryLine<T>[] {
  interface Burst { key: string; text: string; items: T[] }
  const out: Burst[] = [];
  for (const e of items) {
    const text = selfless(eventSentence(e).text, names);
    const foreign = !!own && e.refId !== own && !isMove(e) && !isScan(e) && !e.facts;
    const k = foreign ? `F|${e.action}|${actorKey(e.actor)}` : `S|${text}|${actorKey(e.actor)}`;
    const t = Date.parse(e.at);
    let hit: Burst | undefined;
    for (let i = out.length - 1; i >= 0; i--) {
      const b = out[i];
      // Rows about other records (a backfill's shipments, a survey's files) fold within a day; this record's own within minutes.
      const far = foreign ? Math.abs(Date.parse(b.items[0].at) - t) > DAY : Math.abs(Date.parse(b.items[b.items.length - 1].at) - t) > windowMs;
      if (far) break;
      if (b.key === k) {
        hit = b;
        break;
      }
      if (!foreign) break;
    }
    if (hit) hit.items.push(e);
    else out.push({ key: k, text, items: [e] });
  }
  // A status set again to what it already was ("Now under construction" twice, a re-sync between) says
  // nothing new: the later one folds into the first (the line keeps the first time; the hover lists both).
  for (let i = out.length - 1, prev: Burst | null = null; i >= 0; i--) {
    const b = out[i];
    if (!isStatusLine(b.text) || b.key.startsWith("F|")) continue;
    if (prev && prev.text === b.text) {
      prev.items.push(...b.items);
      out.splice(i, 1);
    } else prev = b;
  }
  const lines: HistoryLine<T>[] = [];
  let prevWho: string | null = null;
  const line = (b: Burst): HistoryLine<T> => {
    const first = b.items[0];
    const who = whoOf(first.actor);
    const full = describeActor(first.actor ?? null);
    const tip = [...new Set(b.items.map((i) => eventSentence(i).text))].slice(0, 6).join("\n") + (full.title ? `\n${full.title}` : "") + (first.tech ? `\n${b.items.map((i) => i.tech).join("\n")}` : "");
    return { key: first.key, text: counted(b.text, b.items), at: first.at, who, tip, items: b.items };
  };
  const all = out.map(line);
  for (let i = 0; i < all.length; i++) {
    let j = i;
    while (j < all.length && all[j].items.every((e) => isMove(e) || isScan(e))) j++;
    const run = all.slice(i, j);
    const moves = run.reduce((n, l) => n + l.items.filter(isMove).length, 0);
    if (run.length >= 3 && moves >= 2) {
      const flat = run.flatMap((l) => l.items);
      const newest = flat.find(isMove)!;
      const oldest = [...flat].reverse().find(isMove)!;
      const from = str(oldest.facts?.from_label);
      const to = str(newest.facts?.to_label);
      const text = `Moved ${moves} times${from && to ? ` · ${from} → ${to}` : ""}`;
      const who = whoOf(run[0].items[0].actor);
      lines.push({ key: `fold:${run[0].key}`, text, at: run[0].at, who: who === prevWho ? null : who, tip: run.map((l) => l.text).join("\n"), items: flat, fold: run.map((l) => ({ ...l, who: null })) });
      prevWho = who;
      i = j - 1;
      continue;
    }
    const l = all[i];
    const shown = l.who === prevWho ? null : l.who;
    prevWho = l.who;
    lines.push({ ...l, who: shown });
  }
  return lines;
}
