// The mirror tables the Manufacturing live tabs read, as one MfgData (in React, and straight from
// the mirror for page tools).

import { useMemo } from "react";
import { mirror, useIndex, useLookup, type Agent, type BomLine, type MirrorType, type Part, type PartRevision, type Person, type Station, type StockLevel, type Tool } from "../../../omega/data";
import type { MfgData } from "./model";

const byId = (r: { id: string }) => r.id;
const byPart = (r: { part_id: string }) => r.part_id;
const byParentRev = (l: BomLine) => l.parent_revision_id;

export function useMfgData(): MfgData {
  const parts = useLookup("parts", byId) as Map<string, Part>;
  const revs = useLookup("part_revisions", byId) as Map<string, PartRevision>;
  const revsByPart = useIndex("part_revisions", byPart);
  const linesByRev = useIndex("bom_lines", byParentRev);
  const levelsByPart = useIndex("stock_levels", byPart);
  const stations = useLookup("stations", byId) as Map<string, Station>;
  const tools = useLookup("tools", byId) as Map<string, Tool>;
  const people = useLookup("people", byId) as Map<string, Person>;
  const agents = useLookup("agents", byId) as Map<string, Agent>;
  return useMemo(
    () => ({ parts, revs, revsByPart, linesByRev, levelsByPart, stations, tools, people, agents }),
    [parts, revs, revsByPart, linesByRev, levelsByPart, stations, tools, people, agents],
  );
}

function lookup<T extends { id: string }>(type: MirrorType): Map<string, T> {
  return new Map((mirror.rows(type) as unknown as readonly T[]).map((r) => [r.id, r]));
}

function index<T>(type: MirrorType, key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of mirror.rows(type) as unknown as readonly T[]) {
    const list = out.get(key(r));
    if (list) list.push(r);
    else out.set(key(r), [r]);
  }
  return out;
}

/** The same MfgData straight from the mirror (page tools, outside React). */
export function mfgDataNow(): MfgData {
  return {
    parts: lookup<Part>("parts"),
    revs: lookup<PartRevision>("part_revisions"),
    revsByPart: index<PartRevision>("part_revisions", byPart),
    linesByRev: index<BomLine>("bom_lines", byParentRev),
    levelsByPart: index<StockLevel>("stock_levels", byPart),
    stations: lookup<Station>("stations"),
    tools: lookup<Tool>("tools"),
    people: lookup<Person>("people"),
    agents: lookup<Agent>("agents"),
  };
}
