// OS 2.6, "EMS marks the P3 online; Omegastar marks it operating", derived on the client from three
// mirrored tables (installed_assets, commissionings, ems_links): no migration and no extra request.
// A serial whose server status already says "operating" (PR #21's 0026) passes through as is.

import { useMemo, useRef, useSyncExternalStore } from "react";
import { mirror } from "./mirror";
import type { Commissioning, EmsLink, Id, InstalledAsset, SerialStatus } from "./types";

export type UnitState = "operating" | "commissioning" | SerialStatus;

/** The P3 checklist item the site EMS passes once it reads the unit (p3_commissioning.rs). */
export const EMS_ONLINE = "EMS-ONLINE";

/** What the derivation reads for one serial: where it is installed now, its newest commissioning and EMS link. */
export interface UnitInputs {
  openInstall: InstalledAsset | null;
  commissioning: Commissioning | null;
  link: EmsLink | null;
}

const NO_INPUTS: UnitInputs = Object.freeze({ openInstall: null, commissioning: null, link: null });
const TERMINAL = new Set<string>(["returned", "retired"]);

const onlineItem = (c: Commissioning | null | undefined) => c?.checklist?.find((i) => i.code === EMS_ONLINE) ?? null;

/** The commissioning's EMS-ONLINE item has passed (the site EMS reads the unit). */
export const emsOnline = (c: Commissioning | null | undefined) => onlineItem(c)?.status === "pass";

/** The commissioning has an EMS-ONLINE item still waiting (not pass, not n/a). */
const onlinePending = (c: Commissioning) => {
  const item = onlineItem(c);
  return !!item && item.status !== "pass" && item.status !== "na";
};

/** Installed somewhere now, the newest commissioning there complete, EMS-ONLINE passed, and its EMS link active. */
export function isOperating(openInstall: InstalledAsset | null, c: Commissioning | null, link: EmsLink | null): boolean {
  if (!openInstall || openInstall.valid_to || !c || !link) return false;
  return c.status === "complete" && c.site_id === openInstall.site_id && emsOnline(c) && link.active && link.serial_id === c.serial_id;
}

/**
 * Where a unit stands: "operating" (above), "commissioning" (open, or complete with EMS-ONLINE still
 * pending), else the serial's own status. Without a serial row (Commission, Sites) the fallback is
 * "installed" for an installed unit and null otherwise.
 */
export function unitState(
  serial: { status: SerialStatus | string } | null | undefined,
  openInstall: InstalledAsset | null,
  newestCommissioning: Commissioning | null,
  emsLink: EmsLink | null,
): UnitState | null {
  const status = (serial?.status || null) as SerialStatus | null;
  if (status === "operating") return "operating";
  if (status && TERMINAL.has(status)) return status;
  if (isOperating(openInstall, newestCommissioning, emsLink)) return "operating";
  const c = newestCommissioning;
  if (c && (c.status === "open" || (c.status === "complete" && onlinePending(c)))) return "commissioning";
  return status ?? (openInstall && !openInstall.valid_to ? "installed" : null);
}

// ---------- picking one serial's rows ----------

/** The newest row by id: UUIDv7 ids sort by creation, as the server's `ORDER BY id DESC`. */
function newest<T extends { id: Id }>(rows: readonly T[] | undefined, keep: (r: T) => boolean = () => true): T | null {
  let best: T | null = null;
  for (const r of rows ?? []) if (keep(r) && (!best || r.id > best.id)) best = r;
  return best;
}

/** The open install, the newest commissioning (at that site when installed) and the link it names (else an active one). */
export function pickUnit(
  installs: readonly InstalledAsset[] | undefined,
  commissionings: readonly Commissioning[] | undefined,
  links: readonly EmsLink[] | undefined,
  linkById: (id: Id) => EmsLink | null = (id) => links?.find((l) => l.id === id) ?? null,
): UnitInputs {
  const openInstall = newest(installs, (a) => !a.valid_to);
  const commissioning = (openInstall && newest(commissionings, (c) => c.site_id === openInstall.site_id)) || newest(commissionings);
  const named = commissioning?.ems_link_id ? linkById(commissioning.ems_link_id) : null;
  const link = named ?? newest(links, (l) => l.active) ?? newest(links);
  if (!openInstall && !commissioning && !link) return NO_INPUTS;
  return { openInstall, commissioning, link };
}

// ---------- one shared index over the mirror ----------

const TYPES = ["installed_assets", "commissionings", "ems_links"] as const;

function group<T extends { serial_id: Id }>(rows: Iterable<unknown>): Map<Id, T[]> {
  const out = new Map<Id, T[]>();
  for (const r of rows as Iterable<T>) {
    const list = out.get(r.serial_id);
    if (list) list.push(r);
    else out.set(r.serial_id, [r]);
  }
  return out;
}

/** Serial → its unit inputs, built once per change of the three tables and shared by every reader. */
export class UnitIndex {
  private picked = new Map<Id, UnitInputs>();
  private installs = group<InstalledAsset>(mirror.table("installed_assets").values());
  private cxs = group<Commissioning>(mirror.table("commissionings").values());
  private links = group<EmsLink>(mirror.table("ems_links").values());
  private linkById = (id: Id) => (mirror.row("ems_links", id) as EmsLink | null) ?? null;

  of(serialId: Id): UnitInputs {
    let u = this.picked.get(serialId);
    if (!u) this.picked.set(serialId, (u = pickUnit(this.installs.get(serialId), this.cxs.get(serialId), this.links.get(serialId), this.linkById)));
    return u;
  }
}

let cached: { key: unknown[]; index: UnitIndex } | null = null;
const keyNow = () => TYPES.flatMap((t) => [mirror.table(t), mirror.version(t)]);

/** The current index (the same object until one of the three tables changes). */
export function unitIndex(): UnitIndex {
  const key = keyNow();
  if (!cached || key.some((k, i) => k !== cached!.key[i])) cached = { key, index: new UnitIndex() };
  return cached.index;
}

const subscribe = (fn: () => void) => {
  mirror.start();
  const offs = TYPES.map((t) => mirror.subscribe(t, fn));
  return () => offs.forEach((off) => off());
};

/** The shared index, re-rendering when installs, commissionings or EMS links change (lists of units). */
export function useUnitIndex(): UnitIndex {
  return useSyncExternalStore(subscribe, unitIndex);
}

/** One serial's inputs; re-renders only when one of its own three rows changes. */
export function useUnitInputs(serialId: Id | null | undefined): UnitInputs {
  const last = useRef<UnitInputs>(NO_INPUTS);
  const get = () => {
    const next = serialId ? unitIndex().of(serialId) : NO_INPUTS;
    const prev = last.current;
    if (prev.openInstall === next.openInstall && prev.commissioning === next.commissioning && prev.link === next.link) return prev;
    return (last.current = next);
  };
  return useSyncExternalStore(subscribe, get);
}

export interface UnitView {
  state: UnitState | null;
  /** The site EMS reads the unit: EMS-ONLINE passed and the EMS link is active. */
  online: boolean;
  inputs: UnitInputs;
}

/** A serial's derived state (pass its status when the row is known). */
export function useUnitState(serialId: Id | null | undefined, status?: string | null): UnitView {
  const inputs = useUnitInputs(serialId);
  return useMemo(
    () => ({
      inputs,
      state: unitState(status ? { status } : null, inputs.openInstall, inputs.commissioning, inputs.link),
      online: emsOnline(inputs.commissioning) && !!inputs.link?.active,
    }),
    [inputs, status],
  );
}
