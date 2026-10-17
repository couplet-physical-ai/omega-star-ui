// Build check: does stock cover building N of an assembly? Its bill of materials exploded through
// sub-assemblies (a collapsible tree), each part's quantity per unit and for the build, on hand
// and short, in the part's own unit ("55,580.4 m"). Short parts offer "Raise request".

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import { useTable } from "../../../omega/data";
import { Empty, quantity, SimBadge } from "../../../ui/human";
import { DataTable, type Column } from "../live/DataTable";
import { entityPage, fmtQty } from "../live/format";
import { LiveBar, type ViewProps } from "./LiveView";
import { asmIsSim, assemblies, assemblyLabels, bomTable, defaultAssembly, explodeBom, plainName, revWords, visibleBom, type Assembly, type BomRow } from "./model";
import { useMfgData } from "./useMfgData";

const MAX_BUILD = 1_000_000;

function parseBuild(raw: string | undefined): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_BUILD) : null;
}

/** "P3 unit · rev A" ("Simulation revision" for hash ids). */
export const asmLabel = (a: Assembly) => `${plainName(a.part?.name) || a.part?.part_number || "Unnamed part"} · ${revWords(a.rev.rev)}`;

const qty = (n: number, uom: string) => quantity(n, uom || null);

function PartCell({ r, open, toggle }: { r: BomRow; open: boolean; toggle(): void }) {
  return (
    <span className="mfg-tree" style={{ ["--lvl" as string]: r.level - 1 }}>
      {r.children ? (
        <button type="button" className="mfg-caret" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${plainName(r.part?.name) || "sub-assembly"}`} onClick={(e) => (e.stopPropagation(), toggle())}>
          {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        </button>
      ) : (
        <span className="mfg-caret-gap" aria-hidden />
      )}
      <span className="mfg-two" title={r.part?.description || undefined}>
        <span className={"mfg-two-top mfg-ell" + (r.children ? " b" : "")}>
          {plainName(r.part?.name) || r.part?.part_number || "Unknown part"}
          {r.rev && <span className="muted"> · {revWords(r.rev.rev)}</span>}
        </span>
        <span className="mfg-two-sub mono">{r.part?.part_number ?? ""}</span>
      </span>
    </span>
  );
}

/** A BOM line's item number when it is one ("10"), not a code repeating the part number. */
const itemNo = (r: BomRow) => (r.find && r.find.length <= 6 ? r.find : null);

function columns(build: number, isOpen: (r: BomRow) => boolean, toggle: (r: BomRow) => void, act: { open(r: BomRow): void; raise(r: BomRow): void }, layout: "narrow" | "mid" | "full"): Column<BomRow>[] {
  const part: Column<BomRow> = { key: "part", label: "Part", width: layout === "full" ? "minmax(240px, 2fr)" : "minmax(200px, 2fr)", cell: (r) => <PartCell r={r} open={isOpen(r)} toggle={() => toggle(r)} /> };
  const short: Column<BomRow> = {
    key: "short",
    label: "Short",
    width: "minmax(112px, 0.7fr)",
    num: true,
    cell: (r) => (r.short ? <span className="neg">{qty(r.short, r.uom)}</span> : <span className="muted">{r.children ? "" : "—"}</span>),
  };
  const action: Column<BomRow> = {
    key: "act",
    label: "",
    width: "128px",
    cell: (r) =>
      r.short > 0 && !r.children ? (
        <button type="button" className="btn sm mfg-raise" onClick={(e) => (e.stopPropagation(), act.raise(r))} title={`Open a purchase request for ${qty(r.short, r.uom)} of this part`}>
          Raise request
        </button>
      ) : (
        <button type="button" className="lt-link mfg-openpart" onClick={(e) => (e.stopPropagation(), act.open(r))}>
          Open part ›
        </button>
      ),
  };
  const rollup: Column<BomRow> = { key: "rollup", label: `Needed for ${fmtQty(build)}`, width: "minmax(110px, 0.7fr)", num: true, cell: (r) => <b>{qty(r.rollup, r.uom)}</b> };
  const onhand: Column<BomRow> = { key: "onhand", label: "On hand", width: "minmax(90px, 0.6fr)", num: true, cell: (r) => (r.children ? <span className="muted">{qty(r.onHand, r.uom)}</span> : <span className={r.onHand < 0 ? "neg" : ""}>{qty(r.onHand, r.uom)}</span>) };
  if (layout === "narrow") return [part, short];
  // Mid widths keep what answers "can we build it?": item numbers and per-unit move out (they're in the CSV).
  if (layout === "mid") return [part, rollup, onhand, short, action];
  return [
    // Item numbers ("10", "20") only, not codes repeating the part number; no column when no row has one.
    { key: "find", label: "Item #", width: "64px", hideEmpty: itemNo, cell: (r) => <span className="mfg-find">{itemNo(r)}</span> },
    part,
    { key: "per", label: "Per unit", width: "minmax(90px, 0.6fr)", num: true, cell: (r) => qty(r.qtyPer, r.uom) },
    rollup,
    onhand,
    short,
    action,
  ];
}

export function BomView({ params, setParams, open, onSnapshot, flash, width }: ViewProps) {
  const d = useMfgData();
  const list = useMemo(() => assemblies(d), [d]);
  const labels = useMemo(() => assemblyLabels(list), [list]);
  // Real before simulated; assemblies before sub-assemblies (the ones used inside another BOM).
  const groups = useMemo(
    () =>
      [
        ["Assemblies", list.filter((a) => !asmIsSim(a) && a.top)],
        ["Sub-assemblies", list.filter((a) => !asmIsSim(a) && !a.top)],
        ["Simulated assemblies", list.filter((a) => asmIsSim(a) && a.top)],
        ["Simulated sub-assemblies", list.filter((a) => asmIsSim(a) && !a.top)],
      ].filter(([, l]) => l.length) as [string, Assembly[]][],
    [list],
  );
  // Coming from a work order (`wo` in the link, no `asm`): that build's own revision, not the default (R1 #11).
  const wos = useTable("work_orders");
  const woRev = !params.asm && params.wo ? wos.find((w) => w.id === params.wo)?.part_revision_id : undefined;
  const asm = list.find((a) => a.rev.id === (params.asm || woRev)) ?? defaultAssembly(list);
  // The build quantity types into local state; the tab params follow on Enter or after a pause.
  const [buildRaw, setBuildRaw] = useState(params.build || "1");
  useEffect(() => setBuildRaw(params.build || "1"), [params.build]);
  const build = parseBuild(buildRaw) ?? parseBuild(params.build) ?? 1;
  const commit = () => {
    const n = parseBuild(buildRaw);
    if (n !== null && String(n) !== (params.build || "1")) setParams({ build: String(n) });
  };
  useEffect(() => {
    const t = window.setTimeout(commit, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildRaw]);

  // Sub-assemblies start open (or only the top level, with depth=1); a caret flips one.
  const depth = Number(params.depth) || 0;
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  useEffect(() => setFlipped(new Set()), [asm?.rev.id, depth]);
  const isOpen = (r: BomRow) => (depth ? r.level < depth : true) !== flipped.has(r.key);
  const toggle = (r: BomRow) =>
    setFlipped((s) => {
      const n = new Set(s);
      if (n.has(r.key)) n.delete(r.key);
      else n.add(r.key);
      return n;
    });

  const rows = useMemo(() => (asm ? explodeBom(asm.rev.id, d, build) : []), [asm, d, build]);
  const shown = useMemo(() => visibleBom(rows, isOpen), [rows, flipped, depth]); // eslint-disable-line react-hooks/exhaustive-deps
  const leaves = rows.filter((r) => !r.children);
  const shortParts = new Set(leaves.filter((r) => r.short > 0).map((r) => r.partId)).size;
  const components = new Set(leaves.map((r) => r.partId)).size;
  const asmName = asm ? asmLabel(asm) : "";
  const narrow = !!width && width < 640;
  const layout = narrow ? "narrow" : width && width < 900 ? "mid" : "full";
  const cols = columns(build, isOpen, toggle, {
    open: (r) => open(entityPage("part", r.partId)),
    raise: (r) =>
      open({
        kind: "procurement.orders",
        params: {
          new: "1",
          part: r.part?.part_number ?? "",
          qty: String(r.short),
          desc: plainName(r.part?.name) || r.part?.description || "",
          title: `${plainName(r.part?.name) || r.part?.part_number || "Parts"} for ${fmtQty(build)} × ${asmName}`,
        },
      }),
  }, layout);
  const anySub = rows.some((r) => r.children);

  const option = (a: Assembly) => (
    <option key={a.rev.id} value={a.rev.id}>
      {labels.get(a.rev.id) ?? asmLabel(a)}
    </option>
  );

  return (
    <>
      <LiveBar
        name={asm ? `Build check ${plainName(asm.part?.name) || asm.part?.part_number || ""}` : "Build check"}
        short={asm ? [`${plainName(asm.part?.name) || asm.part?.part_number} check`, "Build check"] : []}
        what={asm ? `Build check of ${asmName} for ${fmtQty(build)}` : "Build check"}
        table={() => bomTable(rows)}
        rows={rows.length}
        onSnapshot={onSnapshot}
        flash={flash}
      >
        <label className="mfg-inline">
          Assembly
          <select className="field mfg-asm" aria-label="Assembly" value={asm?.rev.id ?? ""} onChange={(e) => setParams({ asm: e.target.value, depth: "" })} disabled={!list.length}>
            {groups.map(([label, l]) => (
              <optgroup key={label} label={label}>
                {l.map(option)}
              </optgroup>
            ))}
          </select>
        </label>
        {asm && asmIsSim(asm) && <SimBadge compact />}
        <label className="mfg-inline">
          Build
          <input
            className="field mfg-build"
            inputMode="decimal"
            aria-label="Build quantity"
            aria-invalid={parseBuild(buildRaw) === null || undefined}
            value={buildRaw}
            onChange={(e) => setBuildRaw(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && commit()}
            onBlur={commit}
          />
          units
        </label>
        {anySub && (
          <button type="button" className="btn ghost sm" onClick={() => setParams({ depth: depth === 1 ? "" : "1" })}>
            {depth === 1 ? "Expand all" : "Collapse all"}
          </button>
        )}
      </LiveBar>
      {asm && rows.length > 0 && (
        <div className={"mfg-bom-sum" + (shortParts ? " bad" : " ok")} role="status">
          {shortParts ? <AlertTriangle aria-hidden /> : <CheckCircle2 aria-hidden />}
          <b>{shortParts ? `${shortParts} component${shortParts === 1 ? "" : "s"} short for a build of ${fmtQty(build)}` : `Stock covers a build of ${fmtQty(build)}`}</b>
          <span className="muted">
            {components} component{components === 1 ? "" : "s"} across {rows.length} line{rows.length === 1 ? "" : "s"}
          </span>
        </div>
      )}
      <div className="lt-main">
        <DataTable
          label="Bill of materials"
          rows={shown}
          columns={cols}
          rowKey={(r) => r.key}
          onOpen={(r) => open(entityPage("part", r.partId))}
          rowClass={(r) => (r.children ? "mfg-sub" : "") + (r.short > 0 && !r.children ? " mfg-shortrow" : "")}
          rowHeight={46}
          minWidth={layout === "full" ? 860 : layout === "mid" ? 640 : undefined}
          empty={
            list.length ? (
              <Empty title="This revision has no parts listed">Bills of materials recorded on part revisions in Omega Star show up here, exploded through their sub-assemblies.</Empty>
            ) : (
              <Empty title="No bills of materials yet">Bills of materials recorded on part revisions in Omega Star show up here, exploded through their sub-assemblies.</Empty>
            )
          }
        />
      </div>
      <div className="lt-foot">
        <span>
          {fmtQty(shown.length)} of {fmtQty(rows.length)} lines shown
        </span>
        <span className="spacer" />
        <span className="muted lt-hint">Needed = per unit × parents × build · on hand across all locations · double-click opens the part</span>
      </div>
    </>
  );
}
