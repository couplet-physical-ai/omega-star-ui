// A live view of the Manufacturing page: read-only, virtualized Omegastar data, with one
// "Export ▾" (Copy to my sheets: a dated snapshot in the workbook, where formulas can use it; or
// Download .csv).

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { PageRef } from "../../../omega/types";
import { csvOf } from "../live/format";
import { ExportMenu } from "../live/ExportMenu";
import { safeFileName, saveFile } from "../workbook/files";
import { encodeCsv } from "../workbook/xlsx";
import { BomView } from "./BomView";
import { SNAPSHOT_MAX_ROWS, VIEW_LABEL, type LiveKind, type Table } from "./model";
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
  /** The view's width in px (0 before the first measure): narrow screens get fewer columns. */
  width: number;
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
    <div ref={ref} className="mfg-live" role="region" aria-label={`${VIEW_LABEL[kind]} (live)`}>
      <View {...p} width={width} />
    </div>
  );
}

interface BarProps {
  children: ReactNode;
  /** The snapshot sheet's and the .csv file's name ("Work orders", "Traveler P3 #0017"). */
  name: string;
  /** Shorter sheet names to fall back on when `name` and the time don't fit in 31 characters. */
  short?: readonly string[];
  /** What the snapshot's first row says it is ("Work orders", "Traveler of P3 #0017"). */
  what: string;
  table: () => Table;
  rows: number;
  onSnapshot: ViewProps["onSnapshot"];
  flash: ViewProps["flash"];
}

/** The filter row of a live view, with its one Export ▾ on the right (so the row never wraps it under). */
export function LiveBar({ children, name, short = [], what, table, rows, onSnapshot, flash }: BarProps) {
  const csv = async () => {
    try {
      const where = await saveFile(`${safeFileName(name)} ${new Date().toISOString().slice(0, 10)}.csv`, encodeCsv(csvOf(table())));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't download: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };
  const copy = rows > SNAPSHOT_MAX_ROWS ? `Copy the first ${SNAPSHOT_MAX_ROWS.toLocaleString()} rows to my sheets` : "Copy to my sheets";
  return (
    <div className="lt-filters mfg-filters">
      {children}
      <span className="spacer" />
      <ExportMenu
        disabled={!rows}
        title={rows ? "Copy these rows into your sheets (a dated snapshot), or download them" : "Nothing to export"}
        items={[
          { label: copy, run: () => onSnapshot([name, ...short], table(), what) },
          { label: "Download .csv", run: () => void csv() },
        ]}
      />
    </div>
  );
}

export function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange(v: string): void; label: string; placeholder: string }) {
  return (
    <div className="lt-search">
      <Search aria-hidden />
      <input className="field" type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
