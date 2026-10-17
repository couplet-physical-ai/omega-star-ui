// The Record page header: kind · code · status · simulated above the human title, the lede under it,
// and the record's actions (EMS, live view, Copy link) on the right. Replay finds it by data-present.

import { Check, Gauge, Link as LinkIcon, Radio } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Row } from "../../../omega/data";
import { EntityTitle, kindWord, Lede, scenarioOf, Term } from "../../../ui/human";
import { ENTITIES, type EntityType } from "../kinds";
import { KindIcon, useEntityNav } from "../parts";
import { componentWords } from "../serial/words";
import { recordSimulated } from "./sim";

export interface HeaderProps {
  type: EntityType;
  id: string;
  row: Row;
  title: string;
  code: string | null;
  status: string | null;
  /** The serial's EMS-ONLINE check passed and its link is active; only then does "Live on site" show. */
  online?: boolean;
  ems: string | null;
  lede?: ReactNode;
  copyLink(): void;
  /** Rendered as of a past instant (replay): today's live views don't apply. */
  past?: boolean;
}

/** The kind as people say it ("Part revision", "Installed unit"), with its glossary definition on hover. */
// A serial reads "Unit" as on the Finder chips, tables and the Journey (a component keeps its own word in the title).
const KIND_LABEL: Partial<Record<EntityType, string>> = { part_revision: "Part revision", serial: "Unit" };
export const kindLabel = (type: EntityType) => KIND_LABEL[type] ?? kindWord(type).label ?? ENTITIES[type].label;
/** The kind inside a sentence: "this lot", "this part revision", but "this NCR" (acronyms keep their case). */
export const kindInText = (type: EntityType) => kindLabel(type).split(" ").map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");

/** Codes longer than this keep their head and tail in the chip ("X04R1-…-0058-00A4"). */
const LONG_CODE = 28;

/** Replay / present hooks (omega/replay/dom.ts): the header card and its status pill. */
const HEAD_HOOK = { "data-present": "header" } as const;
const STATUS_HOOK = { "data-present": "status" } as const;

export function Header({ type, id, row, title, code, status, online, ems, lede, copyLink, past }: HeaderProps) {
  const nav = useEntityNav();
  // Its own row, else what it belongs to (an install by its site, a revision by its part, a document by its agent).
  const sim = recordSimulated(type, row);
  const kind = kindLabel(type);
  // Only a top-level unit has a live view: a black box or lens panel is read through its unit.
  const component = type === "serial" && !!componentWords((row as { serial_no?: string }).serial_no);
  const live = type === "serial" && !component && !!nav.openUnit && !past && !!online;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const onCopy = () => {
    copyLink();
    setCopied(true);
  };
  // One live affordance, as on the Journey: "Open live view" (the unit's live page, else its EMS page), with
  // "Online now" as the status beside it.
  const openLive = live ? () => nav.openUnit?.(id) : ems && !past ? () => nav.openUrl(ems) : null;
  const actions = (
    <>
      {online && !past && (
        <span className="ent-ems-on" title="The site's EMS is reading this unit now (its online check passed and its EMS link is active)">
          <i aria-hidden /> <Term name="online now">Online now</Term>
        </span>
      )}
      {openLive && (
        <button type="button" className="btn ghost" onClick={openLive} title={live ? "What the unit is doing now, from its site EMS" : `Open this in the EMS · ${ems}`}>
          {live ? <><Radio /> Open live view</> : <><Gauge /> Open in the site EMS</>}
        </button>
      )}
      <button type="button" className="btn ent-copy" onClick={onCopy} aria-label={copied ? "Copied" : `Copy link to this ${kindInText(type)}`} aria-live="polite">
        {copied ? <Check /> : <LinkIcon />} {copied ? "Copied" : "Copy link"}
      </button>
    </>
  );
  return (
    <EntityTitle
      className="ent-head"
      kind={type}
      kindLabel={<Term name={kindWord(type).term ?? type}>{kind}</Term>}
      title={title}
      code={code}
      codeTruncate={code && code.length > LONG_CODE ? "middle" : undefined}
      status={status ? { entity: type, value: status } : null}
      headProps={HEAD_HOOK}
      statusProps={STATUS_HOOK}
      sim={sim}
      scenario={scenarioOf(row)}
      icon={<KindIcon type={type} size={18} />}
      actions={actions}
    >
      {/* The lede describes today; as of a past instant it would contradict the page. */}
      {lede && !past ? <Lede>{lede}</Lede> : null}
    </EntityTitle>
  );
}
