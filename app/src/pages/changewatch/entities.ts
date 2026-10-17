// What ChangeWatch knows about each audit entity type: its word (the kit's kindWord, so every page
// agrees), its icon, and whether it opens as an os.entity tab (the record types pages/entity/kinds.ts
// lists). Unknown types still show (a generic icon, the type in words) and open only the details.

import {
  ArrowRightLeft, BadgeCheck, Bot, Cable, File, FileText, GitMerge, Hammer, Factory, Gauge, KeyRound, ListChecks, MapPin, MapPinned,
  QrCode, Radio, Rows3, ScanLine, Server, Shield, SquareKanban, Timer, Truck, type LucideIcon,
} from "lucide-react";
import { kindIcon, kindWord } from "../../ui/human";
import { ENTITIES, isEntityType, type EntityType } from "../entity/kinds";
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
  machine: { label: "Machine", icon: Server },
  vehicle_position: { label: "Vehicle position", icon: MapPin },
  shipment: { label: "Shipment", icon: Truck },
  vehicle: { label: "Vehicle", icon: Truck },
};

export function typeDef(type: string): TypeDef {
  const icon = isEntityType(type) ? ENTITIES[type].icon : (MORE[type]?.icon ?? kindIcon(type));
  return { label: kindWord(type).label, icon };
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
