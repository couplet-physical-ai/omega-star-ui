// Wire shapes of `/api/v1/platform/admin/*` (admin portal CONTRACT §3, §5). Field names are the server's.
import type { Overlay, Role } from "../types";

export type AudienceKind = "everyone" | "department" | "person" | "custom";

/** One row of `GET /platform/admin/audiences`: the org overlay or an audience overlay, with who it is for. */
export interface AdminAudience {
  kind: AudienceKind;
  /** The department name, the person's email, the slug (custom) or `org`. */
  key: string;
  overlay: Overlay;
}

export interface DirectoryPerson {
  id: string;
  email: string;
  name: string;
  department: string | null;
  title: string | null;
  team: string | null;
  active: boolean;
  roles: Role[];
  super_admin: boolean;
  admin: boolean;
}

export interface BingoStatus {
  last_run_at: string | null;
  fetched: number | null;
  changed: number | null;
  error: string | null;
  synced_at_max: string | null;
}

export interface Directory {
  people: DirectoryPerson[];
  departments: { name: string; people: number }[];
  teams: { name: string; department: string | null; people: number }[];
  bingo: BingoStatus;
}

export interface SyncResult {
  fetched: number;
  changed: number;
  bingo: BingoStatus;
}

export interface HistoryItem {
  seq: number;
  at: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  actor: { email: string; name: string } | null;
}
