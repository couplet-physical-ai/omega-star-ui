// The codes behind record tabs the mirror doesn't hold (serials, documents): learned when a record is
// opened from the field or shown on screen, kept on this machine, so a tab's tooltip and ⌘K know it.

import { useSyncExternalStore } from "react";
import { explainCode, looksLikeCode, unitName } from "../ui/human";

const KEY = "os.shell.record-codes";
const MAX = 400;
const subs = new Set<() => void>();
let codes: Map<string, string> | null = null;
let version = 0;

function load(): Map<string, string> {
  if (codes) return codes;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    codes = new Map(Array.isArray(v) ? v.filter((e) => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string") : []);
  } catch {
    codes = new Map();
  }
  return codes;
}

/** Remember the code of record `type`/`id` (ignored unless it looks like one of our codes). */
export function rememberCode(type: string, id: string, code: string | null | undefined) {
  if (!type || !id || !code || !looksLikeCode(code)) return;
  const m = load();
  const k = `${type}:${id}`;
  if (m.get(k) === code) return;
  m.delete(k);
  m.set(k, code);
  while (m.size > MAX) m.delete(m.keys().next().value as string);
  try {
    localStorage.setItem(KEY, JSON.stringify([...m]));
  } catch {
    /* storage full or blocked: kept in memory for this run */
  }
  version++;
  for (const f of subs) f();
}

/** The remembered code of a record, "" when none. */
export const knownCode = (type: string, id: string | undefined): string => (id ? (load().get(`${type}:${id}`) ?? "") : "");

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** Re-render when a code is learned. */
export const useRecordCodes = () => useSyncExternalStore(subscribe, () => version);

/** Forget everything (tests). */
export const resetRecordCodes = () => void ((codes = null), localStorage.removeItem(KEY), version++);

/**
 * A unit's name that tells series apart, in the kit's form: "P3 #0001 · Live demo 2", "P3 #0001 · QR rehearsal",
 * "P3 #0006 · QR bench", "P3 #0094 · Middle East". "" for anything but a whole-unit serial.
 */
export function distinctUnit(code: string): string {
  const info = explainCode(code);
  if (info?.kind !== "serial" || !/^P3 #\d+$/.test(info.short)) return "";
  return unitName(code, { distinct: true });
}
