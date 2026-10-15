// One entity row: from the mirror when it is there (instant), else GET /{segment}/{id}
// (serials always; closed "active" rows that left the mirror), cached and revalidated.

import { useMirrorMeta, useRow, useQuery, type MirrorType, type OsError, type Row } from "../../omega/data";
import { ENTITIES, type EntityType } from "./kinds";

export interface EntityState<T = Row> {
  row: T | null;
  /** Fetching with nothing to show yet. */
  loading: boolean;
  error: OsError | null;
  source: "mirror" | "server";
}

export function useEntity<T = Row>(type: EntityType, id: string | null): EntityState<T> {
  const def = ENTITIES[type];
  const local = useRow((def.mirror ?? "parts") as MirrorType, def.mirror ? id : null);
  // A mirrored type asks the server only once the mirror is in and lacks the row.
  const { loaded } = useMirrorMeta();
  const waiting = !!def.mirror && !loaded;
  const path = !local && !waiting && id ? `/${def.segment}/${id}` : null;
  const q = useQuery<T>(path, undefined, { types: [def.mirror ?? def.segment.replace(/-/g, "_")], maxAgeMs: 30_000 });
  if (local) return { row: local as T, loading: false, error: null, source: "mirror" };
  return { row: q.data ?? null, loading: waiting || (q.loading && !q.data), error: q.error, source: "server" };
}
