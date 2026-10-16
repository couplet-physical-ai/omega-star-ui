// Live: BOM — an assembly revision's bill of materials, exploded through sub-assemblies, with
// roll-up quantities for a build of N and stock on hand from Omegastar.

import { useMemo, useState } from "react";
import type { PageRef } from "../../../omega/types";
import { DataTable, type Column } from "../live/DataTable";
import { entityPage, fmtQty } from "../live/format";
import { LiveBar, type ViewProps } from "./LiveView";
import { assemblies, bomTable, explodeBom, LIVE_NAME, type Assembly, type BomRow } from "./model";
import { useMfgData } from "./useMfgData";

function columns(open: (p: PageRef) => void): Column<BomRow>[] {
  return [
    { key: "find", label: "Find no.", width: "minmax(110px, 0.5fr)", cell: (r) => <span className="mfg-find" style={{ paddingLeft: (r.level - 1) * 16 }}>{r.find}</span> },
    {
      key: "pn",
      label: "Part no.",
      width: "140px",
      cell: (r) => (
        <button type="button" className="lt-link mono" onClick={(e) => (e.stopPropagation(), open(entityPage("part", r.partId)))}>
          {r.part?.part_number ?? "?"}
        </button>
      ),
    },
    { key: "name", label: "Part", width: "minmax(200px, 1.4fr)", cell: (r) => (r.children ? <b>{r.part?.name}</b> : r.part?.name), title: (r) => r.part?.description },
    { key: "rev", label: "Rev", width: "52px", cell: (r) => r.rev?.rev ?? "" },
    { key: "per", label: "Qty per", width: "80px", num: true, cell: (r) => fmtQty(r.qtyPer) },
    { key: "rollup", label: "Roll-up qty", width: "100px", num: true, cell: (r) => <b>{fmtQty(r.rollup)}</b> },
    { key: "onhand", label: "On hand", width: "90px", num: true, cell: (r) => <span className={r.onHand < 0 ? "neg" : ""}>{fmtQty(r.onHand)}</span> },
    { key: "short", label: "Short", width: "80px", num: true, cell: (r) => (r.short ? <span className="neg">{fmtQty(r.short)}</span> : <span className="muted">{r.children ? "" : "—"}</span>) },
  ];
}

const asmLabel = (a: Assembly) => `${a.part?.part_number ?? "?"} rev ${a.rev.rev} — ${a.part?.name ?? ""}${a.top ? "" : " (sub-assembly)"}`;

function parseBuild(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1_000_000) : 1;
}

export function BomView({ params, setParams, open, onSnapshot, flash }: ViewProps) {
  const d = useMfgData();
  const list = useMemo(() => assemblies(d), [d]);
  const asm = list.find((a) => a.rev.id === params.asm) ?? list[0];
  const [buildRaw, setBuildRaw] = useState(params.build || "1");
  const build = parseBuild(buildRaw);
  const rows = useMemo(() => (asm ? explodeBom(asm.rev.id, d, build) : []), [asm, d, build]);
  const cols = useMemo(() => columns(open), [open]);
  const leaves = rows.filter((r) => !r.children);
  const short = leaves.filter((r) => r.short > 0).length;
  const name = asm ? `BOM ${asm.part?.part_number ?? ""} ${asm.rev.rev}` : LIVE_NAME.bom;

  return (
    <>
      <LiveBar name={name} table={() => bomTable(rows)} rows={rows.length} onSnapshot={onSnapshot} flash={flash}>
        <label className="mfg-inline">
          Assembly
          <select className="field mfg-asm" aria-label="Assembly" value={asm?.rev.id ?? ""} onChange={(e) => setParams({ asm: e.target.value })} disabled={!list.length}>
            {list.map((a) => (
              <option key={a.rev.id} value={a.rev.id}>
                {asmLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="mfg-inline">
          Build
          <input
            className="field mfg-build"
            inputMode="decimal"
            aria-label="Build quantity"
            value={buildRaw}
            onChange={(e) => setBuildRaw(e.target.value)}
            onBlur={() => setParams({ build: String(build) })}
          />
        </label>
      </LiveBar>
      <div className="lt-main">
        <DataTable label="Bill of materials" rows={rows} columns={cols} rowKey={(r) => r.key} onOpen={(r) => open(entityPage("part", r.partId))} rowClass={(r) => (r.children ? "mfg-sub" : "")} minWidth={900} empty={<BomEmpty any={list.length > 0} />} />
      </div>
      <div className="lt-foot">
        <span>
          {fmtQty(rows.length)} lines · {fmtQty(new Set(leaves.map((r) => r.partId)).size)} purchased parts
        </span>
        <span>{short ? <span className="neg">{short} short for a build of {fmtQty(build)}</span> : `Stock covers a build of ${fmtQty(build)}`}</span>
        <span className="spacer" />
        <span className="muted lt-hint">Roll-up = qty per × parents × build · on hand across all locations</span>
      </div>
    </>
  );
}

function BomEmpty({ any }: { any: boolean }) {
  return (
    <div className="empty">
      <h2>{any ? "This revision has no BOM lines" : "No BOMs yet"}</h2>
      <p>Bills of materials recorded on part revisions in Omegastar show up here, exploded through their sub-assemblies.</p>
    </div>
  );
}
