// Small shared helpers for the flow kit: class joining, number formatting, persisted open state.

import { useCallback, useState } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const full = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Counts in badges and strips: "1,284" up to 9,999, then "12.9K", "4.2M". */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return Math.abs(n) < 10_000 ? full.format(n) : compact.format(n);
}

/** A KPI value: numbers as fmtCount, strings as given, null / undefined as "—". */
export function fmtValue(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  return typeof v === "number" ? fmtCount(v) : v;
}

const STORE = "omega.flow.open.";

function readStore(key: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(STORE + key);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/**
 * Open / closed state per item key, optionally remembered in localStorage under `persistKey`. Items the
 * person never toggled use `fallback(key)`, so new attention groups still open themselves.
 */
export function useOpenMap(persistKey: string | undefined, fallback: (key: string) => boolean) {
  const [map, setMap] = useState<Record<string, boolean>>(() => (persistKey ? readStore(persistKey) : {}));
  const isOpen = (key: string) => (key in map ? map[key] : fallback(key));
  const set = useCallback(
    (key: string, open: boolean) => {
      setMap((m) => {
        const next = { ...m, [key]: open };
        if (persistKey) {
          try {
            localStorage.setItem(STORE + persistKey, JSON.stringify(next));
          } catch {
            /* storage full or blocked: keep it in memory */
          }
        }
        return next;
      });
    },
    [persistKey],
  );
  return { isOpen, set };
}
