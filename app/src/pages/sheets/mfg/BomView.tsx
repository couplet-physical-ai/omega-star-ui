// Build check: does stock cover building N of an assembly? Its parts, grouped by the sub-assembly
// they go into (a group per sub-assembly, parts fitted straight to the assembly last), each with what
// the build needs and what's on hand. Short parts are a red badge, their group opens, and they offer
// "Raise request". The full roll-up (levels, item numbers, per unit) is in Export.

import { useEffect, useMemo, useState } from "react";
import { useTable } from "../../../omega/data";
import { quantity } from "../../../ui/human";
import { Badge, GroupedList, type GroupDef } from "../../../ui/flow";
import { entityPage, fmtQty } from "../live/format";
import { ViewHead, type ViewProps } from "./LiveView";
import { asmIsSim, assemblies, assemblyLabels, bomTable, defaultAssembly, explodeBom, plainName, revWords, type Assembly, type BomRow } from "./model";
import { useMfgData } from "./useMfgData";

const MAX_BUILD = 1_000_000;

function parseBuild(raw: string | undefined): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_BUILD) : null;
}

/** "P3 unit · rev A" ("Simulation revision" for hash ids). */
export const asmLabel = (a: Assembly) => `${plainName(a.part?.name) || a.part?.part_number || "Unnamed part"} · ${revWords(a.rev.rev)}`;

const qty = (n: number, uom: string) => quantity(n, uom || null);
const partName = (r: BomRow) => plainName(r.part?.name) || r.part?.part_number || "Unknown part";

export interface BomGroup {
  key: string;
  /** The sub-assembly the parts go into; null for parts fitted straight to the assembly. */
  sub: BomRow | null;
  /** The sub-assemblies above it ("Black box"), outermost first. */
  path: BomRow[];
  parts: BomRow[];
}

/** The BOM's parts (lines without a BOM of their own) under the sub-assembly they go into, in BOM order; loose parts last. */
export function bomGroups(rows: readonly BomRow[]): BomGroup[] {
  const groups = new Map<string, BomGroup>();
  const stack: BomRow[] = [];
  const loose: BomGroup = { key: "top", sub: null, path: [], parts: [] };
  for (const r of rows) {
    while (stack.length && stack[stack.length - 1].level >= r.level) stack.pop();
    if (r.children) {
      stack.push(r);
      continue;
    }
    const sub = stack[stack.length - 1];
    if (!sub) {
      loose.parts.push(r);
      continue;
    }
    let g = groups.get(sub.key);
    if (!g) groups.set(sub.key, (g = { key: sub.key, sub, path: stack.slice(0, -1), parts: [] }));
    g.parts.push(r);
  }
  return [...groups.values(), ...(loose.parts.length ? [loose] : [])];
}

export function BomView(view: ViewProps) {
  const { params, setParams, open } = view;
  const d = useMfgData();
  const list = useMemo(() => assemblies(d), [d]);
  const labels = useMemo(() => assemblyLabels(list), [list]);
  // Real before simulated; assemblies before sub-assemblies (the ones used inside another BOM).
  const pickGroups = useMemo(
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

  const rows = useMemo(() => (asm ? explodeBom(asm.rev.id, d, build) : []), [asm, d, build]);
  const leaves = rows.filter((r) => !r.children);
  const shortParts = new Set(leaves.filter((r) => r.short > 0).map((r) => r.partId)).size;
  const asmName = asm ? asmLabel(asm) : "";
  const asmShort = asm ? plainName(asm.part?.name) || asm.part?.part_number || "the assembly" : "";
  const raise = (r: BomRow) =>
    open({
      kind: "procurement.orders",
      params: {
        new: "1",
        part: r.part?.part_number ?? "",
        qty: String(r.short),
        desc: plainName(r.part?.name) || r.part?.description || "",
        title: `${partName(r)} for ${fmtQty(build)} × ${asmName}`,
      },
    });

  const groups: GroupDef[] = useMemo(() => {
    const out = bomGroups(rows).map((g): GroupDef => {
      const short = g.parts.filter((r) => r.short > 0).length;
      return {
        key: `${asm?.rev.id}:${g.key}`,
        label: g.sub ? partName(g.sub) : `Fitted to ${asmShort}`,
        fact: g.path.length ? `in ${g.path.map(partName).join(" › ")}` : undefined,
        mix: short ? [{ label: "short", count: short, tone: "bad", tip: "Parts short for this build" }] : undefined,
        attention: short > 0,
        rows: g.parts.map((r) => ({
          key: r.key,
          title: partName(r),
          // Every part in the group short: the group's "N short" says it; the rows don't repeat it.
          badge: r.short > 0 && short < g.parts.length ? <Badge tone="bad" plain tip={`${qty(r.short, r.uom)} short for this build`}>Short</Badge> : undefined,
          fact: `Need ${qty(r.rollup, r.uom)} · have ${qty(r.onHand, r.uom)}`,
          hint: [r.part?.part_number, r.find && r.find.length <= 6 ? `item ${r.find}` : ""].filter(Boolean).join(" · ") || undefined,
          onOpen: () => open(entityPage("part", r.partId)),
          actions:
            r.short > 0 ? (
              <button type="button" className="btn ghost sm" onClick={() => raise(r)} title={`Open a purchase request for ${qty(r.short, r.uom)} of this part`}>
                Raise request
              </button>
            ) : undefined,
        })),
      };
    });
    // Nothing short and only one or two groups: the first opens, so the parts aren't hidden.
    if (!out.some((g) => g.attention) && out.length <= 2 && out[0]) out[0] = { ...out[0], open: true };
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, asm?.rev.id, asmShort]);

  const option = (a: Assembly) => (
    <option key={a.rev.id} value={a.rev.id} title={[a.part?.part_number, `rev ${a.rev.rev}`].filter(Boolean).join(" · ")}>
      {labels.get(a.rev.id) ?? asmLabel(a)}
    </option>
  );

  return (
    <>
      <ViewHead
        view={view}
        title="Build check"
        sim={asm ? asmIsSim(asm) : null}
        badge={
          asm && rows.length > 0 ? (
            shortParts ? (
              <Badge tone="bad" count={shortParts} tip={`${shortParts} part${shortParts === 1 ? "" : "s"} short for a build of ${fmtQty(build)}`}>short</Badge>
            ) : (
              <Badge tone="good" tip={`Stock covers a build of ${fmtQty(build)}`}>In stock</Badge>
            )
          ) : null
        }
        tip="Whether stock covers a build: the assembly's parts, rolled up through its sub-assemblies, against what's on hand everywhere."
        exp={{
          name: asm ? `Build check ${plainName(asm.part?.name) || asm.part?.part_number || ""}` : "Build check",
          short: asm ? [`${plainName(asm.part?.name) || asm.part?.part_number} check`, "Build check"] : [],
          what: asm ? `Build check of ${asmName} for ${fmtQty(build)}` : "Build check",
          table: () => bomTable(rows),
          rows: rows.length,
        }}
        tools={
          <>
            <select className="field mfg-asm" aria-label="Assembly" value={asm?.rev.id ?? ""} onChange={(e) => setParams({ asm: e.target.value })} disabled={!list.length}>
              {pickGroups.map(([label, l]) => (
                <optgroup key={label} label={label}>
                  {l.map(option)}
                </optgroup>
              ))}
            </select>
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
            </label>
          </>
        }
      />
      <GroupedList
        groups={groups}
        persistKey="mfg.sheet.bom"
        label="Parts by sub-assembly"
        empty={list.length ? "This assembly has no parts listed" : "No bills of materials yet"}
      />
    </>
  );
}
