// A live tab of the Manufacturing sheet: read-only, virtualized views of Omegastar data, with
// "Copy to sheet" (a snapshot into the workbook, where formulas can use it) and .csv.

import type { ReactNode } from "react";
import { Copy, Download, Search } from "lucide-react";
import type { PageRef } from "../../../omega/types";
import { csvOf } from "../live/format";
import { safeFileName, saveFile } from "../workbook/files";
import { encodeCsv } from "../workbook/xlsx";
import { BomView } from "./BomView";
import { LIVE_LABEL, SNAPSHOT_MAX_ROWS, type LiveKind, type Table } from "./model";
import { TravelerView } from "./TravelerView";
import { WorkOrdersView } from "./WorkOrdersView";
import "./live.css";

export interface ViewProps {
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  open(page: PageRef): void;
  /** Copy a table into a new workbook sheet named after `base`. */
  onSnapshot(base: string, table: Table): void;
  flash(text: string, bad?: boolean): void;
}

const VIEWS: Record<LiveKind, (p: ViewProps) => ReactNode> = { wo: WorkOrdersView, bom: BomView, traveler: TravelerView };

export function LiveView({ kind, ...p }: ViewProps & { kind: LiveKind }) {
  const View = VIEWS[kind];
  return (
    <div className="mfg-live" role="tabpanel" aria-label={`${LIVE_LABEL[kind]} (live)`}>
      <View {...p} />
    </div>
  );
}

interface BarProps {
  children: ReactNode;
  name: string;
  table: () => Table;
  rows: number;
  onSnapshot: ViewProps["onSnapshot"];
  flash: ViewProps["flash"];
}

/** The filter row of a live tab, with its Copy to sheet and .csv actions on the right. */
export function LiveBar({ children, name, table, rows, onSnapshot, flash }: BarProps) {
  const csv = async () => {
    try {
      const where = await saveFile(`${safeFileName(name)} ${new Date().toISOString().slice(0, 10)}.csv`, encodeCsv(csvOf(table())));
      if (where) flash(`Saved ${where}`);
    } catch (e) {
      flash(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  };
  const tip = rows > SNAPSHOT_MAX_ROWS ? `Copies the first ${SNAPSHOT_MAX_ROWS.toLocaleString()} rows into a new sheet` : "Copies these rows into a new sheet, where formulas can use them";
  return (
    <div className="lt-filters">
      {children}
      <span className="spacer" />
      <button type="button" className="btn" disabled={!rows} onClick={() => onSnapshot(name, table())} title={tip}>
        <Copy /> Copy to sheet
      </button>
      <button type="button" className="btn" disabled={!rows} onClick={() => void csv()} title="These rows as .csv">
        <Download /> .csv
      </button>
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
