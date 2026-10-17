import type { ComponentType } from "react";
import type { PageRef } from "../../../omega";
import type { HistoryItem, Row } from "../../../omega/data";
import type { Fact } from "../../../ui/human";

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
  /** The type's sections below the facts card; `view` = the tab's params (deep-linkable state). */
  Sections?: ComponentType<{ row: R; view?: SectionView }>;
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
  /** One plain sentence under the title: what this record is and its state (null: no lede). */
  /** `history`: the serial's milestone rows, when the page has them (one event for the lede, rail and timeline). */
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
   * The one thing that needs a person now, if any; `page` adds a button that opens it, `more` adds
   * secondary links after it ("Open in ChangeWatch").
   */
  nextStep?(row: R): { label: string; detail?: string; page?: PageRef; action?: string; more?: { label: string; page: PageRef }[] } | null;
}
