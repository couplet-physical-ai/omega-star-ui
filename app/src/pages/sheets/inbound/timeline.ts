// A lot's story as plain sentences, oldest first: the receipt's scans, moves and builds merged with
// the audit trail's status changes ("Received at Telescopic conveyor", "Put on hold: damaged").
// Simulation notes and sentences that only repeat another row are left out (More details has them).

import type { Json, LotStatus } from "../../../omega/data";
import { dayTime, explainCode, parseSimNote, quantity, shortenCodes, statusWord, type ActorInput } from "../../../ui/human";
import { placeName } from "../live/places";
import type { ConsumedInto, Place, ReceiptDetail, ReceiptMove, ReceiptScan, ReceiptWho } from "./ReceiptSection";

export interface AuditEntry {
  id: string;
  seq: number;
  action: string;
  payload: Record<string, Json> | null;
  person_id: string | null;
  agent_id: string | null;
  occurred_at: string;
}

export interface Step {
  id: string;
  at: string;
  text: string;
  /** Who did it, when the receipt names them; audit rows carry ids instead. */
  who: ActorInput | null;
  ids?: { person: string | null; agent: string | null };
  /** A unit it went into (the sentence links to it). */
  serial?: { id: string; label: string };
  status?: LotStatus;
}

const place = (p: Place | null | undefined) => (p ? placeName(p) : "");

/** "DEXI-5 drone" for "DEXI-5 drone (RFID) (robot)": the tags repeat what the sentence says. */
export const deviceName = (d: string | null | undefined) => (d ? d.replace(/\s*\((?:rfid|robot|vehicle|equipment|technician|reader|scanner|drone)\)/gi, "").trim() : "");

export function actorOf(by: ReceiptWho | null | undefined): ActorInput | null {
  if (!by) return null;
  if (by.agent_name) return { kind: "agent", name: by.agent_name, onBehalfOf: by.person_name };
  return by.person_name ? { kind: "person", name: by.person_name } : null;
}

const many = (qty: number) => (qty > 1 ? ` ${quantity(qty)}` : "");

function moveText(m: ReceiptMove): string {
  const from = place(m.from);
  const to = place(m.to);
  switch (m.kind) {
    case "receive":
      return `Received${many(m.qty)}${to ? ` at ${to}` : ""}`;
    case "issue":
      return from ? `Issued to the build at ${from}` : "Issued to a build";
    case "ship":
      return from ? `Shipped from ${from}` : "Shipped";
    case "adjust":
      return `Count corrected${to || from ? ` at ${to || from}` : ""}`;
    case "return":
      return `Returned${to ? ` to ${to}` : ""}`;
    default:
      return from && to ? `Moved from ${from} to ${to}` : to ? `Moved to ${to}` : from ? `Moved out of ${from}` : statusWord("stock_move_kind", m.kind).label;
  }
}

function scanText(s: ReceiptScan): string {
  const verb = statusWord("scan_kind", s.kind).label;
  const at = place(s.location);
  const dev = deviceName(s.device);
  return `${verb}${at ? ` at ${at}` : ""}${dev ? ` by ${dev}` : ""}`;
}

/** "TESS sub-assembly for P3 #0088" for X04R1-P3-SIM-0088-SA-TESS. */
export const unitLabel = (serialNo: string) => (explainCode(serialNo)?.short ?? serialNo).replace(" · ", " for ");

const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 15 * 60_000;

function consumedSteps(into: readonly ConsumedInto[], issues: ReceiptMove[]): Step[] {
  return into.map((c) => {
    const issue = issues.find((m) => near(m.occurred_at, c.occurred_at));
    const at = issue ? place(issue.from) : "";
    return { id: `c-${c.serial_id}-${c.occurred_at}`, at: c.occurred_at, text: `Used in ${unitLabel(c.serial_no)}${at ? ` at ${at}` : ""}`, who: actorOf(c.by), serial: { id: c.serial_id, label: unitLabel(c.serial_no) }, status: "consumed" };
  });
}

/** The receipt's scans, moves and builds; an issue move next to a build folds into it. */
export function receiptSteps(r: ReceiptDetail): Step[] {
  const into = r.consumed_into ?? [];
  const folded = r.moves.filter((m) => m.kind === "issue" && into.some((c) => near(m.occurred_at, c.occurred_at)));
  const moves = r.moves.filter((m) => !folded.includes(m)).map((m) => ({ id: m.id, at: m.occurred_at, text: moveText(m), who: actorOf(m.by) }));
  const scans = r.scans.map((s) => ({ id: s.id, at: s.occurred_at, text: scanText(s), who: actorOf(s.by) }));
  return [...scans, ...moves, ...consumedSteps(into, folded)];
}

const STATUS_STEP: Record<LotStatus, string> = {
  expected: "Expected",
  received: "Marked received",
  quarantined: "Put on hold",
  released: "Released for use",
  consumed: "Marked used in a build",
  scrapped: "Scrapped",
};

const ISO = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;

/** A note in words: sim notes become their summary (sim: true), codes and ISO times shortened. */
export function noteText(note: string | null | undefined): { text: string; sim: boolean } | null {
  const raw = note?.trim();
  if (!raw) return null;
  const parsed = parseSimNote(raw);
  if (parsed?.short) return { text: parsed.short.replace(/\s*\(simulated\)$/, ""), sim: true };
  const m = /^sim\s+[\w./:-]+:\s*(.+)$/is.exec(raw);
  const body = shortenCodes((m ? m[1] : raw).replace(ISO, (iso) => dayTime(iso) || iso));
  return { text: body.charAt(0).toUpperCase() + body.slice(1), sim: !!m };
}

const statusOf = (e: AuditEntry) => (typeof e.payload?.status === "string" ? (e.payload.status as LotStatus) : null);

function auditStep(e: AuditEntry): Step | null {
  const ids = { person: e.person_id, agent: e.agent_id };
  const base = { id: e.id, at: e.occurred_at, who: null, ids };
  if (e.action === "lot.created") return { ...base, text: "Registered in Omega Star" };
  const status = statusOf(e);
  if (e.action === "lot.status_changed" && status) {
    const note = noteText(typeof e.payload?.note === "string" ? e.payload.note : null);
    return { ...base, status, text: `${STATUS_STEP[status] ?? statusWord("lot", status).label}${note && !note.sim ? `: ${note.text}` : ""}` };
  }
  const qty = e.payload?.qty_received;
  if (e.action === "lot.updated" && (typeof qty === "number" || typeof qty === "string")) return { ...base, text: `Quantity recorded: ${quantity(Number(qty))}` };
  return null;
}

/** Status rows the receipt already tells (a receive move, a build) are dropped. */
function redundant(s: Step, receipt: Step[]): boolean {
  if (s.status === "received") return receipt.some((r) => r.text.startsWith("Received"));
  if (s.status === "consumed") return receipt.some((r) => r.serial);
  return false;
}

/** The whole story, oldest first. */
export function lotSteps(receipt: ReceiptDetail | null, audit: readonly AuditEntry[]): Step[] {
  const fromReceipt = receipt ? receiptSteps(receipt) : [];
  const fromAudit = audit.map(auditStep).filter((s): s is Step => !!s && !redundant(s, fromReceipt));
  return [...fromReceipt, ...fromAudit].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
}

/** Simulation notes on the lot's status changes, for More details ("Simulation step 52 · P3 #0088"). */
export const simNotes = (audit: readonly AuditEntry[]) =>
  audit
    .map((e) => noteText(typeof e.payload?.note === "string" ? e.payload.note : null))
    .filter((n): n is { text: string; sim: boolean } => !!n?.sim)
    .map((n) => n.text);
