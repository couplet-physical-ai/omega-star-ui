// The Record page header (DESIGN §3c): the human title (its code on hover), ≤ 2 badges (Sim · status), ≤ 2
// actions (the record's one primary action, then ⋯). No eyebrow, no lede, no Copy link (the shell's stage bar has
// it). Replay finds the header and its status pill by data-present (omega/replay/dom.ts).

import { ArrowUpRight, Gauge, MoreHorizontal, Radio } from "lucide-react";
import type { ReactNode } from "react";
import type { PageRef } from "../../../omega";
import type { Row } from "../../../omega/data";
import { PageHeader } from "../../../ui/flow";
import { kindWord, MenuButton, scenarioOf, statusWord, type MenuItemDef } from "../../../ui/human";
import { ENTITIES, type EntityType } from "../kinds";
import { KindIcon, useEntityNav } from "../parts";
import { componentWords } from "../serial/words";
import { recordSimulated } from "./sim";

/** The record's next step as the frame gets it from its type module (sections/types.ts). */
export interface StepAction {
  label: string;
  detail?: string;
  page?: PageRef;
  action?: string;
  more?: { label: string; page: PageRef }[];
}

export interface HeaderProps {
  type: EntityType;
  id: string;
  row: Row;
  title: string;
  /** The record's code: the title's tooltip (Details has it too). */
  code?: string | null;
  status: string | null;
  /** The serial's EMS-ONLINE check passed and its link is active: "Open live view" leads. */
  online?: boolean;
  ems: string | null;
  /** Unused: Copy link is the shell's stage bar and ⌘⇧C. Kept for callers. */
  copyLink?(): void;
  /** Rendered as of a past instant (replay): today's live views and actions don't apply. */
  past?: boolean;
  /** The type's next step: its page becomes the primary action, its `more` links go in ⋯. */
  step?: StepAction | null;
  /** Extra ⋯ items from the type (Open journey). */
  extra?: { label: string; page: PageRef }[];
  /** What the (i) explains. */
  tip?: ReactNode;
}

/** The kind as people say it ("Part revision", "Installed unit"), with its glossary definition on hover. */
// A serial reads "Unit" as on the Finder chips, tables and the Journey (a component keeps its own word in the title).
const KIND_LABEL: Partial<Record<EntityType, string>> = { part_revision: "Part revision", serial: "Unit" };
export const kindLabel = (type: EntityType) => KIND_LABEL[type] ?? kindWord(type).label ?? ENTITIES[type].label;
/** The kind inside a sentence: "this lot", "this part revision", but "this NCR" (acronyms keep their case). */
export const kindInText = (type: EntityType) => kindLabel(type).split(" ").map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");

const PILL: Record<string, string> = { ok: "ok", warn: "warn", bad: "bad", info: "info" };

/** The status badge, the kit's look, carrying the replay hook on the pill itself (dom.ts pulses `.pill`). */
export function StatusHook({ type, status }: { type: EntityType; status: string }) {
  const w = statusWord(type, status);
  const tone = PILL[w.tone] ?? "";
  return (
    <span className={`pill f-badge${tone ? ` ${tone}` : ""}`} data-present="status" data-tone={tone || "neutral"} title={w.meaning || undefined}>
      {tone && <span className="h-dot" aria-hidden />}
      {w.label}
    </span>
  );
}

export function Header({ type, id, row, title, code, status, online, ems, past, step, extra, tip }: HeaderProps) {
  const nav = useEntityNav();
  // Its own row, else what it belongs to (an install by its site, a revision by its part, a document by its agent).
  const sim = recordSimulated(type, row);
  // Only a top-level unit has a live view: a black box or lens panel is read through its unit.
  const component = type === "serial" && !!componentWords((row as { serial_no?: string }).serial_no);
  const live = type === "serial" && !component && !!nav.openUnit && !past && !!online;
  // One primary: the live view of a unit that is online, else the record's next step, else its EMS page (outside ↗).
  const stepPage = !past && step?.page ? step.page : null;
  const openEms = ems && !past ? () => nav.openUrl(ems) : null;
  let primary: ReactNode = null;
  let emsInMenu = !!openEms;
  if (live) {
    primary = <button type="button" className="btn" onClick={() => nav.openUnit?.(id)} title="What the unit is doing now, from its site EMS"><Radio aria-hidden /> Open live view</button>;
  } else if (stepPage) {
    primary = <button type="button" className="btn" onClick={() => nav.openPage?.(stepPage)} title={[step?.label, step?.detail].filter(Boolean).join(" ") || undefined}>{step?.action ?? "Open"}</button>;
  } else if (openEms) {
    emsInMenu = false;
    primary = <button type="button" className="btn ghost" onClick={openEms} title={`Opens the site EMS outside Omega Star · ${ems}`}><Gauge aria-hidden /> Site EMS <ArrowUpRight aria-hidden /></button>;
  }
  // Copy link is the shell's (the stage bar and ⌘⇧C); ⋯ holds the rarer ways out.
  const items: MenuItemDef[] = [
    ...(emsInMenu && openEms ? [{ key: "ems", label: "Open the site EMS ↗", icon: <Gauge size={14} />, onSelect: openEms }] : []),
    ...[...(past ? [] : step?.more ?? []), ...(extra ?? [])].map((m, i) => ({ key: `more-${i}`, label: m.label, separator: i === 0 && emsInMenu, onSelect: () => nav.openPage?.(m.page) })),
  ];
  const menu = items.length ? (
    <MenuButton
      label={`More actions for this ${kindInText(type)}`}
      button={<MoreHorizontal size={16} aria-hidden />}
      buttonClass="btn ghost icon ent-more-menu"
      items={items}
      align="end"
      title="More actions"
    />
  ) : null;
  return (
    <div className="ent-head" data-present="header">
      <PageHeader
        title={<span title={code && code !== title ? code : undefined}>{title}</span>}
        icon={<KindIcon type={type} size={18} />}
        sim={sim ? (scenarioOf(row) ?? true) : null}
        badges={status ? <StatusHook type={type} status={status} /> : null}
        actions={<>{primary}{menu}</>}
        tip={tip}
      />
    </div>
  );
}
