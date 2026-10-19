// Warehouse stock beside Omega Star's records, in words (PO-13): "Warehouse stock: 14 on hand ·
// Acme LO-1 +1 ↗", "Not stocked in the warehouse" once when no part is. The warehouse is InvenTree;
// the page names it only on the link that opens it.

import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useOsStatus } from "../../../omega/data";
import { fmtQty } from "./format";
import type { Column } from "./DataTable";
import { peekWarehouse, refKey, useWarehouse, warehouseOf, type ItSupplier, type PartRef, type Warehouse } from "./inventree";
import "./Warehouse.css";
import { OutsideLink } from "./OutsideLink";

export const WAREHOUSE_GROUP = "Warehouse stock";

const supplierText = (s: ItSupplier) => [s.supplier, s.sku, s.mpn].filter(Boolean).join(" · ");

const QUIET_TITLE: Record<Exclude<Warehouse["kind"], "ok">, string> = {
  none: "Not stocked in the warehouse",
  "signed-out": "Sign in to see warehouse stock",
  unavailable: "Warehouse stock unavailable right now",
};

/** A cell with no number: one muted dash, the reason on hover (the rows stay quiet). */
function Quiet({ w }: { w: Warehouse | null }) {
  if (!w) return <span className="it-wh-skel" aria-label="Loading warehouse stock" />;
  if (w.kind === "ok") return null;
  const title = w.kind === "unavailable" ? w.why : QUIET_TITLE[w.kind];
  return (
    <span className="muted it-wh-quiet" title={title} aria-label={QUIET_TITLE[w.kind]}>
      —
    </span>
  );
}

export function WarehouseQty({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok") return <Quiet w={w} />;
  return (
    <span title={w.truncated ? "The warehouse has more stock items than this total reads" : "On hand in the warehouse"}>
      {w.total === null ? "—" : fmtQty(w.total)}
      {w.units && <span className="it-wh-uom">{w.units}</span>}
    </span>
  );
}

export function WarehouseSuppliers({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok") return w ? null : <Quiet w={w} />;
  if (!w.suppliers.length) return <span className="muted">No supplier parts</span>;
  const all = w.suppliers.map(supplierText).filter(Boolean);
  return (
    <span title={all.join("\n")}>
      {all[0]}
      {all.length > 1 && <span className="muted"> +{all.length - 1}</span>}
    </span>
  );
}

export function WarehouseLink({ part }: { part: PartRef | null }) {
  const w = useWarehouse(part);
  if (w?.kind !== "ok" || !w.url) return null;
  return (
    <OutsideLink className="it-wh-open" href={w.url} title={`Open in InvenTree (part #${w.id})`} aria-label="Open in InvenTree" onClick={(e) => e.stopPropagation()}>
      <ExternalLink aria-hidden />
    </OutsideLink>
  );
}

/** The group's three columns for a DataTable whose rows have a part (null: no part on this row). */
export function warehouseColumns<R>(refOf: (r: R) => PartRef | null): Column<R>[] {
  return [
    { key: "it-qty", group: WAREHOUSE_GROUP, label: "On hand", width: "96px", num: true, cell: (r) => <WarehouseQty part={refOf(r)} /> },
    { key: "it-sup", group: WAREHOUSE_GROUP, label: "Supplier part", width: "minmax(150px, 1fr)", cell: (r) => <WarehouseSuppliers part={refOf(r)} /> },
    { key: "it-open", group: WAREHOUSE_GROUP, label: "", width: "40px", cell: (r) => <WarehouseLink part={refOf(r)} /> },
  ];
}

const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const shortSupplier = (s: ItSupplier) => [s.supplier, s.sku].filter(Boolean).join(" ");

/** Each ref's warehouse view (null while loading), looked up together; `signedOut` when nothing can be asked. */
export function useWarehouses(refs: readonly PartRef[]): { views: Map<string, Warehouse | null>; signedOut: boolean } {
  const signedIn = useOsStatus().signedIn;
  const keys = refs.map(refKey).join("|");
  const [views, setViews] = useState(() => new Map(refs.map((r) => [refKey(r), peekWarehouse(r)])));
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    setViews(new Map(refs.map((r) => [refKey(r), peekWarehouse(r)])));
    for (const r of refs)
      void warehouseOf(r).then((w) => {
        if (alive) setViews((m) => new Map(m).set(refKey(r), w));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, signedIn]);
  return useMemo(() => ({ views, signedOut: !signedIn }), [views, signedIn]);
}

/** Every looked-up part is unknown to the warehouse: say it once, above the lines. */
export const noneStocked = (views: Map<string, Warehouse | null>) => views.size > 0 && [...views.values()].every((w) => w?.kind === "none");

/**
 * One part's warehouse stock as a line: "Warehouse stock: 14 on hand · Acme LO-1 +1 ↗". Nothing
 * while signed out, or when `quietNone` and the caller already said no part is stocked.
 */
export function StockLine({ part, w, quietNone }: { part: PartRef; w: Warehouse | null; quietNone?: boolean }) {
  const label = `Warehouse stock for ${part.partNumber}`;
  if (!w) return <div className="wh-stock loading" aria-label={label} aria-busy="true" />;
  if (w.kind === "signed-out" || (w.kind === "none" && quietNone)) return null;
  if (w.kind !== "ok")
    return (
      <div className="wh-stock muted" aria-label={label} title={w.kind === "unavailable" ? w.why : undefined}>
        {QUIET_TITLE[w.kind]}
      </div>
    );
  const sup = w.suppliers.map(shortSupplier).filter(Boolean);
  return (
    <div className="wh-stock" aria-label={label}>
      <span>
        Warehouse stock:{" "}
        <b title={w.truncated ? "The warehouse has more stock items than this total reads" : undefined}>
          {w.total === null ? "unknown" : `${qty.format(w.total)}${w.units && !/^(ea|each|pcs?)$/i.test(w.units) ? ` ${w.units}` : ""}`}
        </b>{" "}
        on hand
      </span>
      {sup.length > 0 && (
        <span className="muted wh-stock-sup" title={w.suppliers.map(supplierText).join("\n")}>
          {sup[0]}
          {sup.length > 1 ? ` +${sup.length - 1}` : ""}
        </span>
      )}
      {w.url && (
        <OutsideLink className="wh-stock-link" href={w.url} aria-label="Open in InvenTree" title={`Open in InvenTree (part #${w.id})`} onClick={(e) => e.stopPropagation()}>
          <ExternalLink aria-hidden />
        </OutsideLink>
      )}
    </div>
  );
}

/** One part's stock line, looked up on its own (a panel with a single part). */
export function WarehouseLine({ part }: { part: PartRef }) {
  return <StockLine part={part} w={useWarehouse(part)} />;
}
