// Which Tuesday affordances to show, from GET /tuesday/status (D1: writes are delegated-only).

import type { OsError, QueryState } from "../data";
import type { TuesdayStatus } from "./types";

/**
 * loading · unavailable (no answer, or the server has no Tuesday routes yet) · not_configured
 * (no Hypergoose key) · off · service (read-only) · delegated (acts as you).
 */
export type TuesdayMode = "loading" | "unavailable" | "not_configured" | "off" | "service" | "delegated";

/** 404: the server has no Tuesday routes (yet); 503 integration_not_configured: no key. */
function modeOfError(e: OsError): TuesdayMode {
  return e.code === "integration_not_configured" || e.status === 404 ? "not_configured" : "unavailable";
}

function modeOfStatus(s: TuesdayStatus): TuesdayMode {
  if (!s.enabled) return "not_configured";
  if (s.identity === "off") return "off";
  return s.identity === "delegated" ? "delegated" : "service";
}

export function tuesdayMode(q: Pick<QueryState<TuesdayStatus>, "data" | "error" | "loading">): TuesdayMode {
  if (q.data) return modeOfStatus(q.data);
  if (q.error) return modeOfError(q.error);
  return "loading";
}

const HINTS: Record<TuesdayMode, string | null> = {
  loading: null,
  delegated: null,
  service: "Read-only here: Tuesday sees Omegastar's service account, so plan changes happen in Tuesday.",
  not_configured: "Tuesday isn't connected to this Omegastar server.",
  off: "Tuesday is turned off on this Omegastar server.",
  unavailable: "Tuesday can't be reached through Omegastar right now.",
};

/** One quiet sentence explaining why actions are missing (null when there is nothing to say). */
export const modeHint = (m: TuesdayMode) => HINTS[m];

/** Whether links can still be listed (stored snapshots answer even when Tuesday is down). */
export const canReadLinks = (m: TuesdayMode) => m !== "off";
