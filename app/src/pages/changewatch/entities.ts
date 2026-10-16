// What ChangeWatch knows about each audit entity type: its word, its icon, and whether a click can
// open it as an os.entity tab (the record types pages/entity/kinds.ts lists). Unknown types still
// show (a generic icon, the type in words) and open the details drawer instead.

import {
  ArrowRightLeft, BadgeCheck, Bot, Cable, Circle, File, FileText, GitMerge, Hammer, Factory, Gauge, KeyRound, ListChecks, MapPinned,
  QrCode, Radio, Rows3, ScanLine, Shield, SquareKanban, Timer, type LucideIcon,
} from "lucide-react";
import { ENTITIES, isEntityType, words, type EntityType } from "../entity/kinds";
import type { ChangeEvent, ChangeLink } from "../../omega/changewatch/types";

interface TypeDef {
  label: string;
  icon: LucideIcon;
}

const MORE: Record<string, TypeDef> = {
  stock_move: { label: "Stock move", icon: ArrowRightLeft },
  scan: { label: "Scan", icon: ScanLine },
  measurement: { label: "Measurement", icon: Gauge },
  step_execution: { label: "Step", icon: ListChecks },
  genealogy_event: { label: "Genealogy", icon: GitMerge },
  ems_link: { label: "EMS link", icon: Radio },
  provisioning: { label: "Provisioning", icon: QrCode },
  connection: { label: "Connection", icon: Cable },
  tuesday_link: { label: "Tuesday link", icon: SquareKanban },
  document: { label: "Document", icon: FileText },
  bom_line: { label: "BOM line", icon: Rows3 },
  tool: { label: "Tool", icon: Hammer },
  tool_calibration: { label: "Calibration", icon: Timer },
  station: { label: "Station", icon: Factory },
  functional_location: { label: "Functional location", icon: MapPinned },
  qualification: { label: "Qualification", icon: BadgeCheck },
  agent: { label: "Agent", icon: Bot },
  api_key: { label: "API key", icon: KeyRound },
  oauth_client: { label: "OAuth client", icon: Shield },
  blob: { label: "File", icon: File },
};

export function typeDef(type: string): TypeDef {
  if (isEntityType(type)) return { label: ENTITIES[type].label, icon: ENTITIES[type].icon };
  return MORE[type] ?? { label: words(type) || "Record", icon: Circle };
}

/** The os.entity type a link opens, or null when it needs the drawer. */
export const openableType = (link: ChangeLink | null): EntityType | null => (link && isEntityType(link.type) ? link.type : null);

/** Where a row goes: its link when the entity page has that type, else nothing (the drawer). */
export function targetOf(e: ChangeEvent): { type: EntityType; id: string; title: string } | null {
  const t = openableType(e.link);
  if (!t || !e.link) return null;
  const title = e.link.type === e.entity_type && e.link.id === e.entity_id ? e.label : null;
  return { type: t, id: e.link.id, title: title || ENTITIES[t].label };
}
