import { useEffect, useState } from "react";

export interface Scene {
  id: string; title: string; lead: string; rows: string[]; media: string[]; sources: string[];
  orb: string; main: string; next_acceptance: string;
}
export interface ChecklistRow { id: string; owner: string; status: string; scope: string; summary: string }
interface Asset { available: boolean; label: string; source?: string; classification?: string }
export interface Unit {
  slot: string; serial_status: string; stage: string;
  ids: { serial_id: string; installed_asset_id?: string; commissioning_id?: string; ems_system_id?: string };
}
export interface Evidence {
  schema: "exowatt.canvas-scene-evidence/1";
  beats: Scene[]; rows: ChecklistRow[]; media: Record<string, Asset>; sources: Record<string, Asset>;
  counts: { done: number; in_progress: number };
  acceptance_at: string; acceptance_source: { current: boolean; kind: string; warning?: string };
  canvas_readback: { note: string; saved: boolean };
  main_chain: { ok?: boolean; pulled_at?: string; audit_head?: { seq: number }; units?: Record<string, Unit> };
  main_readback?: { ok: false; error?: string } | { ok: true; observed_at: string; root_p3_serials: number; all_serial_records: number; current_installs: number; connections: number };
}

export const SCENE_ORDER = [
  ["orb", "Orb source → world graph"], ["manufacturing", "Manufacture the P3"],
  ["transit", "Transit · GPS and ETA"], ["arrival", "Gate arrival → yard"],
  ["survey", "DEXI-5 + Go2 · survey"], ["siteworks", "Grade → trench → cable → power"],
  ["assembly", "Autonomous assembly and placement"], ["lifecycle", "Per-P3 native lifecycle"],
  ["enrollment", "QR → enrollment → commissioning"], ["operation", "EMS / EMU · operation and faults"],
  ["events", "OmegaStar event → readback"], ["refresh", "Orb / twin refresh"],
] as const;

export function assetUrl(kind: "media" | "evidence", key: string): string | null {
  return /^[a-z0-9][a-z0-9-]{0,95}$/.test(key) ? `/scene-evidence/${kind}/${key}` : null;
}

export function isMain(url: string): boolean {
  try { const parsed = new URL(url); return parsed.protocol === "https:" && parsed.hostname === "omegastar.exowatt.com"; } catch { return false; }
}

export function scopedUnits(units: Record<string, Unit> = {}) {
  return Object.entries(units).filter(([name, unit]) => /^X04R1-P3-SIM-\d+$/.test(name)
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(unit.ids?.serial_id));
}

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const nonnegative = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const optionalString = (v: unknown) => v === undefined || typeof v === "string";
function validScene(v: unknown) {
  if (!record(v)) return false;
  return ["id", "title", "lead", "orb", "main", "next_acceptance"].every((key) => typeof v[key] === "string")
    && ["rows", "media", "sources"].every((key) => strings(v[key]));
}
function validRow(v: unknown) {
  return record(v) && ["id", "owner", "status", "scope", "summary"].every((key) => typeof v[key] === "string");
}
function validAssets(v: unknown) {
  return record(v) && Object.values(v).every(validAsset);
}
function validAsset(a: unknown) {
  return record(a) && typeof a.label === "string" && typeof a.available === "boolean"
    && optionalString(a.source) && optionalString(a.classification);
}
function validUnit(v: unknown) {
  if (!record(v) || !record(v.ids) || typeof v.ids.serial_id !== "string") return false;
  return Object.values(v.ids).every((id) => typeof id === "string")
    && ["slot", "serial_status", "stage"].every((key) => typeof v[key] === "string");
}
function validChain(v: unknown) {
  if (!record(v) || !optionalString(v.pulled_at)) return false;
  if (v.audit_head !== undefined && (!record(v.audit_head) || !nonnegative(v.audit_head.seq))) return false;
  return v.units === undefined || (record(v.units) && Object.values(v.units).every(validUnit));
}
function validAcceptance(v: unknown) {
  return record(v) && typeof v.current === "boolean" && typeof v.kind === "string" && optionalString(v.warning);
}
function validCounts(v: unknown) {
  return record(v) && nonnegative(v.done) && nonnegative(v.in_progress);
}
function validReadback(v: unknown) {
  if (v === undefined) return true;
  if (!record(v)) return false;
  if (v.ok === false) return optionalString(v.error);
  return v.ok === true && typeof v.observed_at === "string"
    && ["root_p3_serials", "all_serial_records", "current_installs", "connections"].every((key) => nonnegative(v[key]));
}
function validStructure(doc: Record<string, unknown>) {
  return validAssets(doc.media) && validAssets(doc.sources) && validChain(doc.main_chain)
    && validCounts(doc.counts) && validAcceptance(doc.acceptance_source) && validReadback(doc.main_readback);
}
function validManifest(value: unknown): value is Evidence {
  if (!record(value) || value.schema !== "exowatt.canvas-scene-evidence/1") return false;
  return Array.isArray(value.beats) && value.beats.length > 0 && value.beats.every(validScene)
    && Array.isArray(value.rows) && value.rows.every(validRow) && typeof value.acceptance_at === "string" && validStructure(value);
}

export async function loadEvidence(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<Evidence> {
  const response = await fetcher("/scene-evidence/manifest", { method: "GET", credentials: "omit", cache: "no-store", signal });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Scene adapter unavailable (not a JSON manifest)");
  const value: unknown = await response.json();
  if (!validManifest(value)) throw new Error("Scene adapter returned an unsupported manifest");
  return value;
}

export function useEvidence(visible: boolean) {
  const [state, setState] = useState<{ data?: Evidence; error?: string }>({});
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!visible) return;
    if (!import.meta.env.DEV) {
      setState({ error: "Scene media transport is pending for this build. The existing loopback review adapter is available separately." });
      return;
    }
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const active = controller;
      const timeout = setTimeout(() => active.abort(), 10000);
      try {
        const data = await loadEvidence(active.signal);
        if (!active.signal.aborted) setState({ data });
      } catch (error) {
        if (controller === active) setState((old) => ({ ...old, error: String(error) }));
      } finally { clearTimeout(timeout); }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => { const active = controller; controller = undefined; active?.abort(); clearInterval(timer); };
  }, [visible, nonce]);
  return { ...state, refresh: () => setNonce((n) => n + 1) };
}
