// The plugin's data model: config API `purchase-requests` (apis/purchase-requests.json), its typed `Api`
// for useApi, the status lifecycle, and who may move a request along it.
import { useMemo } from "react";
import { useActor, useEndpoint, usePluginSettings, useTable, type Actor, type OmegastarError, type ApiCollectionShape, type ApiEndpointShape, type RecordMeta } from "@exowatt/omegastar-sdk";

export const API = "purchase-requests";
export const REQUESTS = "requests";
export const PAGE = "requests";

export type Status = "draft" | "submitted" | "approved" | "ordered" | "rejected";

export interface RequestFields {
  part_id: string;
  qty: number;
  need_by?: string | null;
  status?: Status;
  requester?: string | null;
  notes?: string | null;
  po_id?: string | null;
}

export type PurchaseRequest = RequestFields & RecordMeta;

export interface CreatePoInput {
  vendor: string;
  title: string;
  po_id?: string;
  part_id: string;
  qty: number;
  need_by?: string | null;
  notes?: string | null;
}

/** What the `create_purchase_order` tool answers: the order with its minted number. */
export interface CreatePoOutput {
  order: { id: string; po_number: string | null; title: string; status: string };
}

export interface StatusCount {
  status: Status;
  n: number;
}

/** Hand-written to match `omegastar-plugin types` output for this spec. */
export interface Api {
  requests: ApiCollectionShape<RequestFields, RequestFields, Partial<RequestFields>>;
  "status-counts": ApiEndpointShape<Record<string, never>, Record<string, never>, { items: StatusCount[]; next_offset: number | null }>;
  "create-po": ApiEndpointShape<Record<string, never>, CreatePoInput, CreatePoOutput>;
}

export interface StatusMeta {
  key: Status;
  label: string;
  tone: "neutral" | "info" | "warn" | "good" | "bad";
  hint: string;
}

export const STATUSES: readonly StatusMeta[] = [
  { key: "draft", label: "Draft", tone: "neutral", hint: "Saved by the requester, not sent for approval yet." },
  { key: "submitted", label: "Submitted", tone: "warn", hint: "Waiting for an approver." },
  { key: "approved", label: "Approved", tone: "info", hint: "Approved; an approver turns it into a purchase order." },
  { key: "ordered", label: "Ordered", tone: "good", hint: "A purchase order exists for it." },
  { key: "rejected", label: "Rejected", tone: "bad", hint: "An approver said no." },
];

export const statusMeta = (s: string | undefined): StatusMeta => STATUSES.find((m) => m.key === (s ?? "draft")) ?? STATUSES[0];

/** Not finished yet: still a draft, waiting for approval, or waiting for a PO. */
export const OPEN: readonly Status[] = ["draft", "submitted", "approved"];

export interface Settings {
  approverEmails?: string[];
}

/** Approvers: emails in the plugin's settings, or platform admins. The server's own checks still apply. */
export function isApprover(actor: Actor | null, settings: Settings): boolean {
  if (!actor) return false;
  const emails = (settings.approverEmails ?? []).map((e) => e.trim().toLowerCase());
  return actor.admin || emails.includes(actor.email.toLowerCase());
}

export const requesterOf = (r: PurchaseRequest): string | null => r.requester ?? r.created_by?.person_id ?? null;

export interface Permissions {
  actor: Actor | null;
  approver: boolean;
  mine(r: PurchaseRequest): boolean;
}

export function usePermissions(): Permissions {
  const actor = useActor();
  const settings = usePluginSettings<Settings>();
  return useMemo(
    () => ({ actor, approver: isApprover(actor, settings), mine: (r: PurchaseRequest) => !!actor && requesterOf(r) === actor.personId }),
    [actor, settings],
  );
}

interface PartRow {
  id: string;
  part_number?: string;
  name?: string;
}

interface PersonRow {
  id: string;
  name?: string;
  email?: string;
}

export interface Lookups {
  part(id: string | null | undefined): { code: string; name: string } | null;
  person(id: string | null | undefined): string;
}

/** Part and people names from the read-only core mirror (instant, offline). */
export function useLookups(): Lookups {
  const parts = useTable<PartRow>("parts");
  const people = useTable<PersonRow>("people");
  return useMemo(() => {
    const p = new Map(parts.map((r) => [r.id, r]));
    const h = new Map(people.map((r) => [r.id, r]));
    return {
      part: (id) => {
        const r = id ? p.get(id) : undefined;
        return r ? { code: r.part_number ?? "", name: r.name ?? "" } : null;
      },
      person: (id) => (id ? (h.get(id)?.name ?? h.get(id)?.email ?? "Someone") : "—"),
    };
  }, [parts, people]);
}

export const partText = (l: Lookups, id: string): string => {
  const p = l.part(id);
  return p ? [p.code, p.name].filter(Boolean).join(" · ") : "Unknown part";
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A `YYYY-MM-DD` date as "Nov 5, 2026", never shifted by the time zone. */
export function dateText(d: string | null | undefined): string {
  const m = d ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(d) : null;
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : "—";
}

/** A fresh UUIDv7 (time-ordered), the id shape Omegastar expects from clients. */
export function uuidv7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 6; i++) b[i] = Math.floor(now / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type Counts = Record<Status, number | null>;

/** Requests per status from the `status-counts` query (null while unknown). */
export function useStatusCounts(): { counts: Counts; error: OmegastarError | null; refresh(): void } {
  const q = useEndpoint<{ items: StatusCount[] }>(API, "status-counts");
  const counts = useMemo(() => {
    const known = !!q.data;
    const out = Object.fromEntries(STATUSES.map((s) => [s.key, known ? 0 : null])) as Counts;
    for (const row of q.data?.items ?? []) if (row.status in out) out[row.status] = Number(row.n);
    return out;
  }, [q.data]);
  return { counts, error: q.error, refresh: q.refresh };
}
