import type { ComponentType } from "react";
import type { PageRef } from "../../../omega";
import type { HistoryItem, Row } from "../../../omega/data";
import type { LifeStage } from "../../../ui/flow";
import type { Fact } from "../../../ui/human";
import type { NowSpec } from "../frame/Now";

export type { NowSpec } from "../frame/Now";

/** The record's lifetime stepper (DESIGN §1.7: 3–7 stages, 1–2 word labels, a date or short note under each reached one). */
export interface LifeSpec {
  stages: LifeStage[];
  /** The stage it is in now (before it: done; after: not yet). Explicit stage states win. */
  current: string | null;
}

/** The tab's view state a section may read or set (all strings; "" clears): e.g. `rev`, `units`. */
export interface SectionView {
  params: Readonly<Record<string, string>>;
  setParams(p: Record<string, string>): void;
}

/**
 * Everything the Record page knows about one entity type; all optional, the page falls back.
 * The frame (EntityPage + frame/*) calls every hook; contract notes: audit/ent-lot-DONE.md.
 */
export interface TypeModule<R = Row> {
  /**
   * The type's sections, between History and Links (DESIGN §3c: Inside first, then the type's own). Use parts'
   * collapsible `Section` (closed by default; `defaultOpen` only for attention) and render nothing for what
   * isn't there: an absent section means nothing is recorded. `view` = the tab's params (deep-linkable state).
   */
  Sections?: ComponentType<{ row: R; view?: SectionView }>;
  /** The lifetime stepper; unset or null: the type has no life to show (part, place, person, document) and opens with Now. */
  life?(row: R): LifeSpec | null;
  /** The Now line, when it can be said from the row (and the mirror). */
  now?(row: R): NowSpec | null;
  /** The Now line, when it needs hooks (related rows, a query); wins over `now`. Render `<NowLine …/>` or null. */
  Now?: ComponentType<{ row: R }>;
  /** What the header's (i) explains about this kind of record (one or two short sentences). */
  tip?: string;
  /**
   * Callouts under the header, above the facts: contradictions the record's data shows ("Marked used
   * in a build, but 1 is still on hand"). Render the kit's callout or nothing.
   */
  Callouts?: ComponentType<{ row: R }>;
  /**
   * The frame's Activity card: "full" (default) = own changes + child facts (stock moves, scans, steps);
   * "own" = own changes only; false = none (the type shows its history in its own sections).
   */
  activity?: "full" | "own" | false;
  /**
   * One plain sentence about the record (no longer shown as a lede: the frame uses it as the Now line's tooltip).
   * `history`: the serial's milestone rows, when the page has them.
   */
  lede?(row: R, history?: readonly HistoryItem[]): string | null;
  /** Human title for the record; null falls back to the kit's humanTitle. */
  title?(row: R): string | null;
  /**
   * Row keys (columns or attrs keys) for the fold, in order (≤ 6 shown). Everything else goes behind
   * "More details". Unset: the glossary's tiers decide. Sim keys (SIM_KEYS) never show.
   */
  keyFields?: readonly string[];
  /** Row keys never shown, not even in More details. */
  hiddenFields?: readonly string[];
  /** Extra or replacement facts (by key): a custom value, label or tier for a column, or a computed fact. */
  facts?(row: R): Fact[];
  /**
   * The one thing that needs a person now, if any: `page` becomes the header's primary action (`action` its words),
   * `more` goes in the header's ⋯ menu ("Open in ChangeWatch"); `label` is the Now line when the type has none.
   */
  nextStep?(row: R): { label: string; detail?: string; page?: PageRef; action?: string; more?: { label: string; page: PageRef }[] } | null;
}
