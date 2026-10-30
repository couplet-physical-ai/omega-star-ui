// A live view of the Manufacturing page: read-only Omegastar data under one slim header (title, Sim,
// one attention badge, Export ▾ and ⋯), then the view switcher with the view's own pickers beside it.
// Export: Copy to my sheets (a dated snapshot in the workbook, where formulas can use it) or Download .csv.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import type { PageRef } from "../../../omega/types";
import { MenuButton, type MenuItemDef } from "../../../ui/human";
import { PageHeader } from "../../../ui/flow";
import { csvOf } from "../live/format";
import { ExportMenu } from "../live/ExportMenu";
import { safeFileName, saveFile } from "../workbook/files";
import { encodeCsv } from "../workbook/xlsx";
import { BomView } from "./BomView";
import { SNAPSHOT_MAX_ROWS, VIEW_LABEL, type LiveKind, type MfgView, type Table } from "./model";
import { TravelerView } from "./TravelerView";
import { WorkOrdersView } from "./WorkOrdersView";
import "./live.css";

export interface ViewProps {
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  open(page: PageRef): void;
  /** Copy a table into a new workbook sheet named "<base> · <time>" (`base` may list shorter fallbacks); `what` names it in the snapshot's first row. */
  onSnapshot(base: string | readonly string[], table: Table, what: string): void;
  flash(text: string, bad?: boolean): void;
  /** The view's width in px (0 before the first measure): narrow screens get less. */
  width: number;
  /** Switch the page's view (clearing the other views' params), with this view's own params. */
  go(view: MfgView, extra?: Record<string, string>): void;
  /** The page's view switcher, drawn by the view under its header. */
  switcher: ReactNode;
  /** The "My sheets" ⋯ entry's label (the layout may rename it); null when the layout hides that view. */
  sheetsLabel?: string | null;
}

const VIEWS: Record<LiveKind, (p: ViewProps) => ReactNode> = { wo: WorkOrdersView, bom: BomView, traveler: TravelerView };

export function LiveView({ kind, ...p }: Omit<ViewProps, "width"> & { kind: LiveKind }) {
  const View = VIEWS[kind];
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="mfg-live" role="region" aria-label={VIEW_LABEL[kind]}>
      <View {...p} width={width} />
    </div>
  );
}

export interface ExportSpec {
  /** The snapshot sheet's and the .csv file's name ("Work orders", "Traveler P3 #0017"). */
  name: string;
  /** Shorter sheet names to fall back on when `name` and the time don't fit in 31 characters. */
  short?: readonly string[];
  /** What the snapshot's first row says it is ("Work orders", "Traveler of P3 #0017"). */
  what: string;
  table: () => Table;
  rows: number;
}

interface HeadProps {
  title: string;
  /** The Sim badge (true, or the simulation's id for its tooltip). */
  sim?: boolean | string | null;
  /** One attention or status badge (Sim is the other). */
  badge?: ReactNode;
  /** What the view is and how it counts, behind the (i). */
  tip: string;
  exp: ExportSpec;
  /** Extra ⋯ items before "My sheets" (Unit journey, Work order record). */
  more?: MenuItemDef[];
  /** The view's own pickers, right of the switcher (an assembly, a work order). */
  tools?: ReactNode;
  view: ViewProps;
}

/** The view's header line, then the switcher row: one header per page, explanations in the tip. */
export function ViewHead({ title, sim, badge, tip, exp, more = [], tools, view }: HeadProps) {
  const { onSnapshot, flash, go, switcher, sheetsLabel = "My sheets" } = view;
  const csv = async () => {
    try {
      const where = await saveFile(`${safeFileName(exp.name)} ${new Date().toISOString().slice(0, 10)}.csv`, encodeCsv(csvOf(exp.table())));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't download: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };
  const copy = exp.rows > SNAPSHOT_MAX_ROWS ? `Copy the first ${SNAPSHOT_MAX_ROWS.toLocaleString()} rows to my sheets` : "Copy to my sheets";
  const sheets: MenuItemDef[] = sheetsLabel === null ? [] : [{ key: "sheets", label: sheetsLabel, hint: "your workbook", onSelect: () => go("sheets"), separator: more.length > 0 }];
  const items: MenuItemDef[] = [...more, ...sheets];
  return (
    <>
      <PageHeader
        title={title}
        sim={sim}
        badges={badge}
        tip={tip}
        actions={[
          <ExportMenu
            key="export"
            disabled={!exp.rows}
            title={exp.rows ? "Copy these rows into your sheets (a dated snapshot), or download them" : "Nothing to export"}
            items={[
              { label: copy, run: () => onSnapshot([exp.name, ...(exp.short ?? [])], exp.table(), exp.what) },
              { label: "Download .csv", run: () => void csv() },
            ]}
          />,
          items.length > 0 && <MenuButton key="more" label="More" button={<MoreHorizontal aria-hidden />} buttonClass="btn icon" align="end" items={items} />,
        ]}
      />
      <div className="mfg-views">
        {switcher}
        {tools && <div className="mfg-views-tools">{tools}</div>}
      </div>
    </>
  );
}
