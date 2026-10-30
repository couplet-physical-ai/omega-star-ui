// explainCode: recognise the identifiers Omega Star mints (lot codes, RFID tags, P3 serials, work
// orders, part numbers, sim notes, QR payloads, UUIDs…) and say what they are. Never throws.

import { CODE_PATTERNS, KIT_BY_TAG, PART_WORDS, PLACE_WORDS, RUNS, SERIAL_PARTS, SIMULATIONS, TRUCK_WORDS } from "./glossary";
import { findRe, replaceSpaced, type FindTag } from "./scan";

export type CodeKind =
  | "lot" | "rfid" | "serial" | "work_order" | "part" | "revision" | "site" | "shipment" | "vehicle" | "location"
  | "case" | "sim_step" | "qr" | "ems" | "ncr" | "fault" | "position" | "scenario" | "agent" | "uuid" | "hash"
  | "aws" | "measurement" | "step" | "bom_line" | "installed" | "vehicle_position" | "other";

export interface CodeInfo {
  kind: CodeKind;
  /** A few human words for the code, e.g. "P3 #0088". */
  short: string;
  /** One sentence: what the code identifies. */
  explain: string;
  isSim: boolean;
  /** The P3 it belongs to, when the code says ("0088"). */
  unit?: string;
  /** The simulation run prefix ("X04R1", "LIVE3"). */
  run?: string;
  /** Compound codes (`<serial> station/rfid`, `<serial> station_cycle_time`): the short name of the thing it's about. */
  of?: string;
  /** Step codes: the raw step (`station/rfid`, `build/sa-pcu/5`), for `stepParts`. */
  step?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// <run>-E280-6894-<case hex>-<tag>: the case's RFID EPC with the run prefixed.
const LOT = /^([A-Z0-9]+)-(E2[0-9A-F]{2}-[0-9A-F]{4}-([0-9A-F]{4})-([0-9A-F]{4}))$/;
const EPC = /^E2[0-9A-F]{2}-[0-9A-F]{4}-([0-9A-F]{4})-([0-9A-F]{4})$/;
// <run>-P3-SIM-0088[-SA-TESS|-BB|-LENS-3], P3-QRSIM-0008, X04R1-QR-P3-0006, LIVE3-P3-SIM-0001
const SERIAL = /^(?:([A-Z0-9]+)-)?(?:P3-(SIM|QRSIM)|QR-P3)-(\d{3,6})(?:-(SA-[A-Z]+|BB|LENS)(?:-(\d+))?)?$/;
const PLAIN_SERIAL = /^P3-(\d{3,6})$/;
const NCR = /^NCR-0*(\d+)(?:-[A-Z])?$/;
const SIM_NOTE = /^sim ([a-z0-9-]+(?:\/[A-Za-z0-9-]+)?):([A-Z0-9-]+):(\d+)(?: at (\S+))?$/;
const QR = /^exowatt:\/\/p3-v(\d+)-(\d+)-(\d+)-(\d{4})(\d{2})(\d{2})-(.+)$/;
const LONG_RUN = /^CWT\d+$/;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function runWords(run: string | undefined): string {
  if (!run) return "";
  if (RUNS[run]) return RUNS[run];
  if (/^LIVE\d*$/.test(run)) return `live demo run ${run}`;
  if (LONG_RUN.test(run)) return "a ChangeWatch test run";
  return `simulation run ${run}`;
}

const unitShort = (n: string) => `P3 #${n.padStart(4, "0")}`;
/** Run prefixes the simulations use (X04R1, LIVE3, QRS1, CWT…, NEB1); real units carry none. */
const isSimRun = (run: string | undefined) => !!run && /^(X\d{2}R\d+|LIVE\d*|CWT\d+|QRS\d+|NEB\d+)$/.test(run);
/** Lower-case the first letter for mid-sentence use, unless it starts an acronym ("TESS", "P3"). */
export const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const KEEP_CAPS = new Set(["QR", "EMS", "P3", "PCU", "TESS", "TES", "HTF", "EOL", "BMS", "HVAC", "NCR", "QA", "BOM", "BOS", "MV", "LV", "GPS", "PLC", "RFID", "DEXI"]);
const WORD_MAP: Record<string, string> = { MIDEAST: "Middle East" };
/** "AUSTIN-NUCLEUS" → "Austin Nucleus" (acronyms stay). */
const words = (code: string) => code.split("-").filter(Boolean).map((w) => WORD_MAP[w] ?? (KEEP_CAPS.has(w) ? w : titleCase(w.toLowerCase()))).join(" ");
/** "EMS-ONLINE" → "EMS online", "GPS-FIX" → "GPS fix". */
export const checkWords = (code: string) => code.split(/[-_]/).filter(Boolean).map((w) => (KEEP_CAPS.has(w.toUpperCase()) ? w.toUpperCase() : w.toLowerCase())).join(" ");

/** "is-manufacturing-sim" / "mideast-deployment-sim/X04R1" → its name, run and what it does. */
export function scenarioInfo(slug: string | null | undefined): { name: string; run?: string; what?: string } | null {
  if (!slug || typeof slug !== "string") return null;
  const [base, run] = slug.split("/");
  const known = SIMULATIONS[base];
  if (known) return { name: known.name, run, what: known.what };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(base) || !/-(sim|demo|e2e|showcase)$/.test(base)) return null;
  const words = base.replace(/-sim$/, "").replace(/-/g, " ");
  return { name: `${titleCase(words)} simulation`, run };
}

function lot(m: RegExpMatchArray): CodeInfo {
  const [, run, epc, caseHex, tag] = m;
  const n = parseInt(caseHex, 16);
  const unit = String(n).padStart(4, "0");
  const kit = KIT_BY_TAG[tag];
  const what = kit ? `the ${lowerFirst(kit)} case` : "a tagged case";
  const runText = runWords(run);
  return {
    kind: "lot",
    short: kit ? `${kit} · ${unitShort(unit)}` : `Case for ${unitShort(unit)}`,
    explain: `Lot code: ${what} packed for ${unitShort(unit)}${runText ? ` in ${runText}` : ""}. It's the run code plus the case's ${synthetic(epc) ? "simulated " : ""}RFID tag number (${epc}).`,
    isSim: isSimRun(run) || synthetic(epc),
    unit,
    run,
  };
}

/** The manufacturing simulation mints E280-6894-… tag numbers; they are not reads of a real tag. */
const synthetic = (epc: string) => epc.startsWith("E280-6894-");

function rfid(m: RegExpMatchArray, raw: string): CodeInfo {
  const unit = String(parseInt(m[1], 16)).padStart(4, "0");
  const kit = KIT_BY_TAG[m[2]];
  const sim = synthetic(raw);
  return {
    kind: "rfid",
    short: `RFID tag · ${kit ? `${lowerFirst(kit)}, ` : ""}${unitShort(unit)}`,
    explain: `${sim ? "A simulated RFID tag number" : "An RFID tag number"} (${raw}); readers match it to the lot. It belongs to ${unitShort(unit)}'s ${kit ? lowerFirst(kit) : "kit"}.`,
    isSim: sim,
    unit,
  };
}

function serial(m: RegExpMatchArray, raw: string): CodeInfo {
  const [, run, flavour, num, sub, idx] = m;
  const unit = num.padStart(4, "0");
  const isSim = !!flavour || isSimRun(run);
  const runText = runWords(run) || (flavour === "QRSIM" ? "the QR commissioning simulation" : "");
  if (sub) {
    const part = SERIAL_PARTS[sub] ?? sub.replace(/^SA-/, "").toLowerCase() + " sub-assembly";
    const name = idx ? `${part} ${Number(idx)}` : part;
    return {
      kind: "serial", short: `${name} · ${unitShort(unit)}`, isSim, unit, run,
      explain: `Serial number of ${idx ? `${lowerFirst(part)} ${Number(idx)}` : `the ${lowerFirst(part)}`} built for ${unitShort(unit)}${runText ? ` (${runText})` : ""}.`,
    };
  }
  return {
    kind: "serial", short: unitShort(unit), isSim, unit, run,
    explain: `Serial number of P3 unit #${unit}${runText ? `, from ${runText}` : ""}.${raw.includes("QR-P3") ? " Built for a QR commissioning test." : ""}`,
  };
}

function partWord(tail: string): string | null {
  return PART_WORDS[tail] ?? PART_WORDS[tail.replace(/^P3-/, "")] ?? null;
}

function partNumber(raw: string): CodeInfo | null {
  const bos = raw.match(/^(.+-SITE-.+)-BOS$/);
  if (bos) {
    const site = shortSiteName(bos[1]);
    return { kind: "part", short: `Site kit · ${site}`, isSim: raw.includes("SIM"), explain: `Part number for the balance-of-system kit (cables, combiners) of the ${site} site.` };
  }
  let m = raw.match(/^([A-Z0-9]+)-SIM-(.+)$/);
  let run: string | undefined;
  let tail: string | undefined;
  if (m) [, run, tail] = m;
  else if ((m = raw.match(/^SIM-(.+)$/))) tail = m[1];
  else if ((m = raw.match(/^(?:(?!P3-)([A-Z0-9]+)-)?((?:P3-)?QRSIM-.+)$/))) [, run, tail] = m;
  const name = tail ? partWord(tail) : null;
  if (!name) return null;
  return {
    kind: "part", short: `${name} (sim)`, isSim: true, run,
    explain: `Part number for the ${lowerFirst(name)} the simulations build with${run ? ` (${runWords(run)})` : ""}. It names a kind of part, not one item.`,
  };
}

function place(raw: string): CodeInfo | null {
  const m = raw.match(/^(?:([A-Z0-9]+)-)?MFG-SIM-(.+)$/) ?? raw.match(/^()(ST-[A-Z0-9-]+)$/);
  if (!m) return null;
  const tail = m[2];
  const run = m[1] || undefined;
  const key = Object.keys(PLACE_WORDS).sort((a, b) => b.length - a.length).find((k) => tail === k || tail.startsWith(k + "-") || tail.startsWith(k));
  if (!key) return null;
  const rest = tail.slice(key.length).replace(/^-/, "");
  const name = rest ? `${PLACE_WORDS[key]} ${rack(rest)}` : PLACE_WORDS[key];
  const station = key.startsWith("ST-");
  return {
    kind: "location", short: name, isSim: raw.includes("SIM"), run,
    explain: `${station ? "Station" : "Location"} code for the ${lowerFirst(name)} on the simulated factory floor${run ? ` (${runWords(run)})` : ""}.`,
  };
}

/** "B2U" → "B2 (upper)", "A1L" → "A1 (lower)", "D1" → "D1". */
const rack = (s: string) => s.replace(/^([A-Z]\d+)U$/, "$1 (upper)").replace(/^([A-Z]\d+)L$/, "$1 (lower)");

function shortSiteName(raw: string): string {
  const m = raw.match(/^(?:[A-Z0-9]+-)?SITE-(SIM-)?([A-Z-]+?)-?(\d+)?$/);
  if (!m) return raw;
  // Short handles are initials ("CT"), not words.
  return `${m[2].length <= 3 ? m[2] : words(m[2])}${m[3] ? ` ${m[3]}` : ""}`;
}

/** "X04R1-SIM-MIDEAST-01-LAYDOWN/Y-04" → "Middle East 01 laydown yard, bay Y-04"; "…-01-GATE" → "Middle East 01 site gate". */
const YARD = /^(?:([A-Z0-9]+)-)?(?:(SIM)-)?(?:([A-Z]+)-(\d+)-)?(LAYDOWN|YARD|GATE)(?:\/([A-Z0-9-]+))?$/;
function yard(raw: string): CodeInfo | null {
  const m = raw.match(YARD);
  if (!m || (!m[3] && !m[6] && !m[1])) return null;
  const region = m[3] ? (m[3] === "MIDEAST" ? "Middle East" : titleCase(m[3].toLowerCase())) : "";
  const where = region ? `${region} ${m[4]} ` : "";
  const what = m[5] === "GATE" ? (where ? "site gate" : "Site gate") : where ? "laydown yard" : "Laydown yard";
  const name = `${where}${what}${m[6] ? `, bay ${m[6]}` : ""}`;
  const isSim = !!m[2] || /SIM/.test(m[1] ?? "");
  const run = m[1] && m[1] !== "SIM" ? m[1] : undefined;
  const at = region ? ` at the ${region} ${m[4]} site` : "";
  const explain = `${isSim ? "Simulated " : ""}${m[5] === "GATE" ? "gate" : "laydown yard"}${at}${m[6] ? `, bay ${m[6]}` : ""}.`;
  return { kind: "location", short: `${name}${isSim ? " (sim)" : ""}`, isSim, run, explain: titleCase(explain) };
}

/** Receiving paperwork and handling units: "ASN-X04R1-0001" → "Shipping notice 0001", "pallet-0007" → "Pallet 7". */
function receiving(raw: string): CodeInfo | null {
  const asn = raw.match(/^ASN-(?:(X\d{2}R\d+|LIVE\d*|QRS\d+|SIM)-)?([A-Z0-9-]+)$/i);
  if (asn) {
    const isSim = /SIM/i.test(raw) || !!asn[1];
    return { kind: "shipment", short: `Shipping notice ${asn[2]}`, isSim, run: asn[1] && !/^SIM$/i.test(asn[1]) ? asn[1] : undefined, explain: "Advance shipping notice (ASN): the supplier's list of what is coming in a delivery." };
  }
  const pal = raw.match(/^pallet-(?:(X\d{2}R\d+|LIVE\d*|QRS\d+)-)?(\d+)$/i);
  if (pal) return { kind: "case", short: `Pallet ${Number(pal[2])}`, isSim: /SIM/i.test(raw) || !!pal[1], run: pal[1], explain: "A pallet label: the handling unit the cases arrived on." };
  return null;
}

/** "X04R1-SITE-SIM-MIDEAST-01/B00-R0-C4" → "Middle East 01 site, block 0, row 0, spot 4 (sim)". */
function siteSlot(raw: string): CodeInfo | null {
  const i = raw.indexOf("/");
  if (i < 1 || !/(^|-)SITE-/.test(raw.slice(0, i))) return null;
  const st = site(raw.slice(0, i));
  if (!st) return null;
  const pos = explainCode(raw.slice(i + 1));
  const tail = raw.slice(i + 1);
  const where = pos && pos.kind !== "uuid" ? lowerFirst(pos.short.replace(/ \(sim\)$/, "")) : /^HIVE-(\d+)$/.test(tail) ? `Hive ${tail.slice(5)}` : tail;
  const name = st.short.replace(/ \(sim\)$/, "");
  return { kind: "position", short: `${name}, ${where}${st.isSim ? " (sim)" : ""}`, isSim: st.isSim, run: st.run, explain: `A spot at the ${name}: ${where}.` };
}

function site(raw: string): CodeInfo | null {
  if (raw.includes("/")) return siteSlot(raw);
  if (!/(^|-)SITE-/.test(raw) && !/^SIM-[A-Z]+-[A-Z]+$/.test(raw)) return null;
  const run = raw.match(/^([A-Z0-9]+)-SITE-/)?.[1];
  const name = /^SIM-/.test(raw) ? words(raw.slice(4)) : shortSiteName(raw);
  const isSim = /SIM|LIVE|QR/.test(raw);
  return { kind: "site", short: `${name} site${isSim ? " (sim)" : ""}`, isSim, run, explain: `Site code for the ${isSim ? "simulated " : ""}${name} site.` };
}

function simNote(m: RegExpMatchArray): CodeInfo {
  const [, slug, subject, step] = m;
  const sc = scenarioInfo(slug);
  const sub = explainCode(subject);
  const who = sub?.short ?? subject;
  return {
    kind: "sim_step", short: `Simulation step ${Number(step)} · ${who}`, isSim: true, unit: sub?.unit, run: sc?.run,
    explain: `Written by the ${sc?.name ?? slug}${sc?.run ? ` (run ${sc.run})` : ""} at its step ${Number(step)} for ${who}. Only useful for debugging the simulation.`,
  };
}

function qr(m: RegExpMatchArray): CodeInfo {
  const [, maj, min, patch, y, mo, d, sn] = m;
  const s = explainCode(sn);
  const date = `${MONTHS[Number(mo) - 1] ?? mo} ${Number(d)}, ${y}`;
  return {
    kind: "qr", short: `QR label · ${s?.short ?? sn}`, isSim: s?.isSim ?? false, unit: s?.unit,
    explain: `What the QR label on ${s?.short ?? sn} encodes: P3 hardware v${maj}.${min}.${patch}, printed ${date}, serial ${sn}.`,
  };
}

function shipmentOrTruck(raw: string): CodeInfo | null {
  const bol = raw.match(/^(?:([A-Z0-9]+)-)?(?:SIM-)?BOL-([A-Z0-9]+)$/);
  if (bol) {
    return { kind: "shipment", short: `Shipment ${bol[2]}`, isSim: raw.includes("SIM"), run: bol[1], explain: `Bill of lading number for ${raw.includes("SIM") ? "a simulated" : "a"} truckload; it identifies the shipment.` };
  }
  const trk = raw.match(/^(?:([A-Z0-9]+)-)?(?:SIM-)?TRK-([A-Z]+)-(\d+)$/);
  if (trk) {
    const kind = TRUCK_WORDS[trk[2]] ?? "Truck";
    return { kind: "vehicle", short: `${kind} ${trk[3]}`, isSim: raw.includes("SIM"), run: trk[1], explain: `Vehicle code for ${raw.includes("SIM") ? "simulated " : ""}${kind.toLowerCase()} ${trk[3]}.` };
  }
  return null;
}

function compound(raw: string): CodeInfo | null {
  const at = raw.match(/^(\S+) @ (\d{4}-\d{2}-\d{2} [\d:]+)$/);
  if (at) {
    const v = explainCode(at[1]);
    return v && { kind: "vehicle_position", short: `${v.short} position`, isSim: v.isSim, explain: `Where ${v.short.toLowerCase()} was at ${at[2]}.` };
  }
  const inst = raw.match(/^(\S+) @ (\S+)$/);
  if (inst) {
    const u = explainCode(inst[1]);
    const slot = inst[2].match(/SLOT-0*(\d+)$/)?.[1];
    const pos = explainCode(inst[2]);
    const where = slot ? `slot ${slot}` : pos?.kind === "position" ? lowerFirst(pos.short) : inst[2];
    return u && { kind: "installed", short: `${u.short} at ${where}`, isSim: u.isSim, unit: u.unit, explain: `${u.short} installed at ${where}.` };
  }
  const meas = raw.match(/^(\S+) ([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?)$/);
  if (meas) {
    const u = explainCode(meas[1]);
    const what = measureLabel(meas[2]);
    return u && { kind: "measurement", short: `${what} · ${u.short}`, isSim: u.isSim, unit: u.unit, of: u.short, explain: `A ${lowerFirst(what)} reading taken on ${u.short}.` };
  }
  const step = raw.match(/^(\S+) ((?:station|build|test|install)\/[a-z0-9_/-]+)$/);
  if (step) {
    const u = explainCode(step[1]);
    const st = stepLabel(step[2]);
    const going = /^station\//.test(step[2]) ? `going through the ${lowerFirst(st)}` : `: ${lowerFirst(st)}`;
    return u && { kind: "step", short: `${st} · ${u.short}`, isSim: u.isSim, unit: u.unit, of: u.short, step: step[2], explain: `${u.short} ${going}.`.replace(" :", ":") };
  }
  const bom = raw.match(/^(\S+) #(\d+)$/);
  if (bom) {
    const p = explainCode(bom[1]);
    return p && { kind: "bom_line", short: `${p.short.replace(/ \(sim\)$/, "")} · line ${bom[2]}`, isSim: p.isSim, explain: `Line ${bom[2]} of a parts list: ${p.short.replace(/ \(sim\)$/, "").toLowerCase()}.` };
  }
  const rev = raw.match(/^(\S+) rev ([A-Z0-9]+)$/);
  if (rev) {
    const p = explainCode(rev[1]);
    const name = p?.short.replace(/ \(sim\)$/, "") ?? rev[1];
    return { kind: "revision", short: `${name} · rev ${rev[2]}`, isSim: p?.isSim ?? false, explain: `Revision ${rev[2]} of ${p ? `the ${name.toLowerCase()}` : `part ${rev[1]}`}: one version of its design.` };
  }
  return null;
}

/** Case tags whose first part-word match would be wrong ("harness" is the wiring harness case, not the harness + manifold sub-assembly). */
const CASE_WORDS: Record<string, string> = { harness: "Wiring harness" };

function caseCode(raw: string): CodeInfo | null {
  const m = raw.match(/^(\S+)\/([a-z]+(?:-[a-z]+)*)$/);
  if (!m) return null;
  const u = explainCode(m[1]);
  if (!u || u.kind !== "serial") return null;
  const kit = m[2].replace(/-/g, " ").replace(/\bkit\b/, "").trim();
  const name = CASE_WORDS[kit] ?? Object.values(PART_WORDS).find((w) => w.toLowerCase().startsWith(kit)) ?? `${titleCase(kit)} kit`;
  return { kind: "case", short: `${name} for ${u.short}`, isSim: u.isSim, unit: u.unit, run: u.run, explain: `The case the ${lowerFirst(name)} for ${u.short} was packed in.` };
}

function other(raw: string): CodeInfo | null {
  const wo = raw.match(/^WO-(.+)$/);
  if (wo) {
    const u = explainCode(wo[1]);
    return { kind: "work_order", short: `Build of ${u?.short ?? wo[1]}`, isSim: u?.isSim ?? false, unit: u?.unit, run: u?.run, explain: `Work order number: the job of building ${u?.short ?? wo[1]}.` };
  }
  const ncr = raw.match(NCR);
  if (ncr) return { kind: "ncr", short: `NCR ${ncr[1]}`, isSim: false, explain: `Non-conformance report number ${ncr[1]}: a record that something was made or received wrong.` };
  const sp = raw.match(/^(?:([A-Z0-9]+)-)?SP-([A-Z]+)-([A-Z0-9]+)$/);
  if (sp) {
    const what = `${titleCase(sp[2].toLowerCase())} ${sp[3].replace(/^0+(?=\d)/, "")}`;
    return { kind: "fault", short: `${what} (site prep)`, isSim: true, run: sp[1], explain: `A site-preparation finding (${lowerFirst(what)}) on a simulated candidate site.` };
  }
  const fc = FAULT_CODES[raw];
  if (fc) return { kind: "fault", short: fc[0], isSim: false, explain: `Fault code ${raw}: ${fc[1]}` };
  const stage = raw.match(/^SIM-(STAGE|BOL)-(.+)$/);
  if (stage) {
    const u = explainCode(stage[2]);
    if (u?.kind === "serial") {
      return stage[1] === "BOL"
        ? { kind: "shipment", short: `Shipment of ${u.short}`, isSim: true, unit: u.unit, run: u.run, explain: `Simulated bill of lading for ${u.short}'s shipment.` }
        : { kind: "other", short: `Yard staging · ${u.short}`, isSim: true, unit: u.unit, run: u.run, explain: `Reference of the simulated move that staged ${u.short} in the yard.` };
    }
  }
  const rig = raw.match(/^(?:([A-Z0-9]+)-)?ISAAC-SIM-P3-LINE$/);
  if (rig) return { kind: "other", short: "Isaac Sim P3 line (test rig)", isSim: true, run: rig[1], explain: "The simulated P3 production line, registered as a tool so its steps have equipment to point at." };
  const pos = raw.match(/^B(\d+)-R(\d+)-C(\d+)$/);
  if (pos) {
    const [b, r, c] = [Number(pos[1]), Number(pos[2]), Number(pos[3])];
    return { kind: "position", short: `Block ${b}, row ${r}, spot ${c}`, isSim: false, explain: `A position on the site plan: block ${b}, row ${r}, spot ${c} (numbered from 0).` };
  }
  const blk = raw.match(/^B(\d{2,})(?:-R(\d+))?$/);
  if (blk) return { kind: "position", short: `Block ${Number(blk[1])}${blk[2] ? `, row ${Number(blk[2])}` : ""}`, isSim: false, explain: `A ${blk[2] ? "row" : "block"} on the site plan (numbered from 0).` };
  const ems = raw.match(/^p3-([a-z0-9-]+)$/) ?? raw.match(/^((?:[a-z0-9]+-)?p3-(?:sim|qrsim)-\d{3,6})$/);
  if (ems) {
    const u = explainCode(ems[1].toUpperCase());
    if (u?.kind === "serial") return { kind: "ems", short: `EMS ID · ${u.short}`, isSim: u.isSim, unit: u.unit, explain: `How EMS knows ${u.short}.` };
  }
  const app = raw.match(/^Omega Star \((.+)\)#[0-9a-f]{6,}$/);
  if (app) return { kind: "agent", short: `Omega Star app on ${app[1]}`, isSim: false, explain: `Someone's Omega Star app, signed in on the computer "${app[1]}".` };
  const dodo = raw.match(/^dodo-sim(?:-(\d+))?$/);
  if (dodo) return { kind: "agent", short: `Warehouse robot sim${dodo[1] ? ` ${dodo[1]}` : ""}`, isSim: true, explain: "A simulated warehouse robot machine from the Dodo warehouse simulation." };
  const cw = raw.match(/^CW-TEST-(\d{8}T\d{6})-(\w+)$/);
  if (cw) return { kind: "other", short: "ChangeWatch load test · test data", isSim: true, explain: `A throwaway record a ChangeWatch load test made (run ${cw[1]}, worker ${cw[2]}). Ignore it.` };
  const hb = raw.match(/^heartbeat-(.+)$/);
  if (hb) {
    const m = explainCode(hb[1]);
    const sim = m?.isSim || /(^|-)sim(-\d+)?$/.test(hb[1]);
    const name = m && m.kind !== "uuid" ? m.short : hb[1];
    return { kind: "agent", short: `Heartbeat for ${name}`, isSim: !!sim, explain: `The service that checks in for ${sim ? "the simulated machine" : "the machine"} ${hb[1]} every few minutes.` };
  }
  const log = raw.match(/^(.+)-sim-run\.ndjson$/);
  if (log) {
    const u = explainCode(log[1]);
    if (u?.kind === "serial") return { kind: "other", short: `Simulation log for ${u.short}`, isSim: true, unit: u.unit, run: u.run, explain: `The step-by-step log the simulation wrote while building ${u.short}.` };
  }
  const slot = raw.match(/^(?:([A-Z0-9]+)-)?P3-(?:SLOT|QR)-0*(\d+)$/);
  if (slot) return { kind: "position", short: `Slot ${slot[2]}`, isSim: !!slot[1] || raw.includes("QR"), run: slot[1], explain: `Install slot ${slot[2]} on the site plan${slot[1] ? ` (${runWords(slot[1])})` : ""}.` };
  const hive = raw.match(/^B(\d+)-R(\d+)-C(\d+)\/HIVE-(\d+)$/);
  if (hive) {
    const [b, r, c, h] = hive.slice(1, 5).map(Number);
    return { kind: "position", short: `Block ${b}, row ${r}, spot ${c}, Hive ${h}`, isSim: false, explain: `A Hive slot on the site plan: block ${b}, row ${r}, spot ${c}, Hive ${h} (numbered from 0).` };
  }
  return null;
}

/** What an identifier is, in words, or null when it isn't one we mint. */
export function explainCode(text: unknown): CodeInfo | null {
  try {
    if (typeof text !== "string") return null;
    const raw = text.trim();
    if (!raw || raw.length > 160) return null;
    return detect(raw);
  } catch {
    return null;
  }
}

function detect(raw: string): CodeInfo | null {
  if (UUID.test(raw)) return { kind: "uuid", short: `ID …${raw.slice(-6)}`, isSim: false, explain: "Omega Star's internal record ID. Links use it; you never need to read it." };
  if (/^[0-9a-f]{64}$/.test(raw)) return { kind: "hash", short: `Fingerprint ${raw.slice(0, 8)}`, isSim: false, explain: "A tamper check: a fingerprint of the change that proves it wasn't edited later." };
  if (/^sha256:[0-9a-f]{64}$/.test(raw)) return { kind: "hash", short: `Fingerprint ${raw.slice(7, 15)}`, isSim: false, explain: "A content fingerprint (SHA-256) that identifies the exact file or data this came from." };
  if (/^[0-9a-f]{40}$/.test(raw)) return { kind: "hash", short: `Version ${raw.slice(0, 7)}`, isSim: false, explain: "A code version (git commit) this was built from." };
  const hx = raw.match(/[0-9a-f]{40,64}/);
  if (hx && raw !== hx[0] && !/\s/.test(raw)) {
    return { kind: "hash", short: raw.replace(hx[0], `${hx[0].slice(0, 6)}…`), isSim: /SIM/.test(raw), explain: `A name with a fingerprint in it (${hx[0].length === 64 ? "SHA-256" : "hash"}). The full value is in the copy.` };
  }
  if (/^i-[0-9a-f]{8,17}$/.test(raw)) return { kind: "aws", short: "AWS server", isSim: false, explain: `The ID of a server in Amazon's cloud (${raw}).` };
  let m = raw.match(SIM_NOTE);
  if (m) return simNote(m);
  if ((m = raw.match(QR))) return qr(m);
  if ((m = raw.match(LOT))) return lot(m);
  if ((m = raw.match(EPC))) return rfid(m, raw);
  if ((m = raw.match(SERIAL))) return serial(m, raw);
  if ((m = raw.match(PLAIN_SERIAL))) return serial([raw, undefined, undefined, m[1]] as unknown as RegExpMatchArray, raw);
  const sc = scenarioInfo(raw);
  if (sc) return { kind: "scenario", short: sc.name + (sc.run ? ` · run ${sc.run}` : ""), isSim: true, run: sc.run, explain: `${sc.name}${sc.run ? `, run ${sc.run}` : ""}${sc.what ? `: ${sc.what}` : "."} Records it writes are made up.` };
  return compound(raw) ?? caseCode(raw) ?? other(raw) ?? shipmentOrTruck(raw) ?? partNumber(raw) ?? yard(raw) ?? site(raw) ?? vehicle(raw) ?? receiving(raw) ?? place(raw) ?? fromGlossary(raw);
}

/** Modeled vehicles: "X04R1-VEH-GO2-SIM" → "Go2 robot dog (sim)", "X04R1-VEH-DEXI-5-SIM" → "DEXI-5 drone (sim)". */
const VEHICLE = /^(?:([A-Z0-9]+)-)?VEH-([A-Z0-9-]+?)(-SIM)?$/;
const VEHICLE_WORDS: [RegExp, string][] = [[/^GO2(?:-(\d+))?$/, "Go2 robot dog"], [/^DOG(?:-(\d+))?$/, "Robot dog"], [/^DEXI-?(\d+)?$/, "DEXI drone"], [/^FORKLIFT(?:-(\d+))?$/, "Forklift"], [/^TRUCK-OUT$/, "Outbound truck"], [/^FLATBED(?:-(\d+))?$/, "Flatbed truck"], [/^CONTAINER(?:-(\d+))?$/, "Container truck"]];
/** Road trucks named by body (`QRS1-VEH-FLATBED-01`): vehicles even without a sim tag, sim when the run is. */
const ROAD_TRUCK = /^(FLATBED|CONTAINER)(-\d+)?$/;
function vehicle(raw: string): CodeInfo | null {
  const m = raw.match(VEHICLE);
  if (m && !m[3] && ROAD_TRUCK.test(m[2])) return roadTruck(m[2], m[1]);
  // Trucks and forklifts without a sim tag are places (PLACE_WORDS); robots read as vehicles either way.
  if (!m || (!m[3] && !/^(GO2|DOG|DEXI)/.test(m[2]))) return null;
  const hit = VEHICLE_WORDS.find(([re]) => re.test(m[2]));
  const n = hit ? m[2].match(hit[0])?.[1] : undefined;
  const base = hit ? (hit[1] === "DEXI drone" && n ? `DEXI-${n} drone` : n ? `${hit[1]} ${n}` : hit[1]) : `Vehicle ${m[2]}`;
  const sim = !!m[3] || /SIM/.test(m[1] ?? "");
  const run = m[1] && sim ? m[1] : undefined;
  return { kind: "other", short: sim ? `${base} (sim)` : base, isSim: sim, run, explain: `${sim ? `${base}, modeled${run ? ` for run ${run}` : ""}` : base}. "Available" / "In use" is its usage history, not a live position.` };
}

function roadTruck(body: string, run: string | undefined): CodeInfo {
  const [what, n] = body.split("-");
  const name = `${what === "FLATBED" ? "Flatbed truck" : "Container truck"}${n ? ` ${n}` : ""}`;
  const isSim = isSimRun(run);
  return { kind: "vehicle", short: name, isSim, run: isSim ? run : undefined, explain: `Vehicle code for ${isSim ? "simulated " : ""}${lowerFirst(name)}${isSim ? ` (${runWords(run)})` : ""}.` };
}

/** The glossary's own patterns, for the codes no parser above names (cable runs, Dodo RFID URIs, staging refs…). */
function fromGlossary(raw: string): CodeInfo | null {
  const hit = CODE_PATTERNS.find((p) => p.re.test(raw));
  if (!hit) return null;
  const isSim = /sim|simulat|modeled|rehearsal/i.test(hit.name + " " + hit.explain) || /SIM/.test(raw);
  return { kind: "other", short: hit.name.replace(/^(Synthetic|Simulation|Modeled|Manufacturing) /, (m) => m), isSim, explain: hit.explain.split(/;\s/)[0].replace(/[.]?$/, ".") };
}

/** Looks like an identifier (caps, digits, dashes; no lowercase words), so it belongs in a Code chip. */
export const looksLikeCode = (s: unknown): s is string =>
  typeof s === "string" && s.length >= 4 && s.length <= 80 && !/\s/.test(s) && /\d/.test(s) && (UUID.test(s) || !/[a-z]{3,}/.test(s));

// Codes inside sentences: serials, lots, work orders, BOLs and trucks, uppercase with dashes.
const IN_TEXT = /\b(?:WO-)?[A-Z0-9]+(?:-[A-Z0-9]+){2,}(?:\/[a-z-]+)?\b/g;

/** Replace the codes in a sentence with their short names ("X04R1-SIM-BOL-LV0009 departs" → "Shipment LV0009 departs"). */
/**
 * (v4) A revision as people say it: a fingerprint revision ("SIM-BOS-368aa539…e0d8-0") → its first six hex
 * digits ("368aa5"), so a title reads "Balance-of-system kit · rev 368aa5"; "A" / "2" / "v0.5.1" pass through.
 */
export function revWords(rev: string | null | undefined): string {
  const r = (rev ?? "").trim();
  const hx = r.match(/[0-9a-f]{32,}/i);
  return hx ? hx[0].slice(0, 6).toLowerCase() : r;
}

export function shortenCodes(text: string): string {
  if (typeof text !== "string" || !text) return "";
  // (v4) A revision named by a fingerprint ("rev SIM-BOS-368aa5…(64 hex)…-0") reads "rev 368aa5".
  return text.replace(/\b(rev\s+)([\w-]*[0-9a-f]{32,}[\w-]*)/gi, (_m, r: string, code: string) => r + revWords(code)).replace(IN_TEXT, (code, offset: number, all: string) => {
    const c = explainCode(code);
    if (!c || c.kind === "uuid" || c.kind === "hash") return code;
    const before = all.slice(0, offset).trimEnd().split(/\s+/).pop()?.toLowerCase();
    const first = c.short.split(" ")[0].toLowerCase();
    return before === first ? c.short.slice(first.length).trim() : c.short;
  });
}

// ---------- build steps and producer notes ----------

const STEP_ALIAS: Record<string, string> = { p3: "ST-P3-FINAL", subassembly: "ST-SUBASSY", "black-box": "ST-BLACKBOX" };
const BUILD_WORDS: Record<string, string> = {
  "sa-pcu": "PCU sub-assembly", "sa-tess": "TESS sub-assembly", "sa-harness": "harness sub-assembly", blackbox: "black box", "black-box": "black box",
  "hive-lens": "Hive lens panels", harness: "wiring harness", "pcu-stage": "PCU power stage", "tess-core": "TESS thermal core",
};
/** Fault codes the producers raise (EMS bridge, robots): name + one sentence. */
const FAULT_CODES: Record<string, [string, string]> = {
  "HIVE-DT-HIGH": ["Hive running too hot", "a Hive's lens temperature difference (delta-T) is above its limit. Raised by EMS."],
  "LENS-CRACK": ["Cracked lens", "a lens panel on a Hive is cracked. Usually filed by an inspection robot from a photo."],
};

const TEST_WORDS: Record<string, string> = { eol: "End-of-line test", "p3/qa": "P3 quality check", qa: "Quality check", "blackbox/inspect": "Black box inspection", "black-box/inspect": "Black box inspection" };
const FIT_WORDS: Record<string, string> = { bb: "black box", blackbox: "black box", lens: "lens panel", "sa-pcu": "PCU sub-assembly", "sa-tess": "TESS sub-assembly", "sa-harness": "harness sub-assembly" };

export interface StepParts {
  type: "station" | "build" | "test" | "install" | "other";
  /** The step in words, as `stepLabel` gives it. */
  label: string;
  /** What it works on, lower case mid-sentence ("PCU sub-assembly", "lens panel 3", "end-of-line test"). */
  what: string;
  /** The step number in a build sequence. */
  n?: number;
}

/** A step code taken apart, for sentences: `build/sa-pcu/5` → { type: "build", what: "PCU sub-assembly", n: 5 }. */
export function stepParts(code: string | null | undefined): StepParts {
  const c = (code ?? "").trim().toLowerCase();
  const label = stepLabel(c);
  const b = c.match(/^build\/([a-z0-9-]+)(?:\/(\d+))?$/);
  if (b) return { type: "build", label, what: BUILD_WORDS[b[1]] ?? checkWords(b[1]), n: b[2] ? Number(b[2]) : undefined };
  const i = c.match(/^install\/([a-z]+(?:-[a-z]+)?)(?:-(\d+))?$/);
  if (i) return { type: "install", label, what: `${FIT_WORDS[i[1]] ?? checkWords(i[1])}${i[2] ? ` ${Number(i[2])}` : ""}` };
  if (/^test\//.test(c)) return { type: "test", label, what: lowerFirst(label) };
  if (/^station\//.test(c)) return { type: "station", label, what: lowerFirst(label) };
  return { type: "other", label, what: lowerFirst(label) };
}

const MEASURES: Record<string, string> = {
  station_cycle_time: "Station cycle time", cycle_time: "Cycle time", "p3.lens_panels_installed": "Lens panels fitted", "p3.black_box_installed": "Black box fitted",
  "bb.enclosure_panels_closed": "Black box panels closed", "bb.subassemblies_installed": "Sub-assemblies fitted in the black box", insulation_resistance: "Insulation resistance", torque: "Torque",
};

/** A measurement name in words: `station_cycle_time` → "Station cycle time", `p3.lens_panels_installed` → "Lens panels fitted". */
export function measureLabel(name: string | null | undefined): string {
  if (!name) return "";
  const k = name.trim();
  if (MEASURES[k]) return MEASURES[k];
  // "X04R1.sim4.terraform.cells_within_tol_pct" → "Terraform: cells within tolerance".
  const path = k.replace(/^[A-Z0-9]+\./, "").replace(/^sim\d+\./, "").replace(/^(p3|bb|sa|pcu|tess)\./, "").split(".");
  const say = (p: string) => p.replace(/_installed$/, "_fitted").replace(/_(pct|percent|s|ms|m|mm|kg|v|a|kw|kwh)$/, "").replace(/_/g, " ").replace(/\btol\b/g, "tolerance")
    .replace(/\b(rfid|ems|pcu|tess|qr|gps|plc|bos|mv|lv)\b/g, (m) => m.toUpperCase());
  const parts = path.map(say).filter(Boolean);
  if (!parts.length) return titleCase(k);
  return titleCase(parts.length > 1 ? `${parts.slice(0, -1).join(" ")}: ${parts[parts.length - 1]}` : parts[0]);
}

/** cleanLabel's producer tags, each dropped with the spaces before it. */
const BRACKET_TAG = findRe(/\[[^\]]*(\]|$)/);
/** `/\((?:simulated|sim)(?:[,;][^)]*)?\)/i`: "(sim)", "(simulated, …)"; one scan per "(", where the regex rescans to the end. */
const SIM_TAG: FindTag = (s, from) => {
  for (let open = s.indexOf("(", from); open >= 0; open = s.indexOf("(", open + 1)) {
    SIM_HEAD.lastIndex = open;
    const head = SIM_HEAD.exec(s);
    if (!head) continue;
    const at = open + head[0].length;
    if (s[at] === ")") return [open, at + 1];
    if (s[at] !== "," && s[at] !== ";") continue;
    const close = s.indexOf(")", at + 1);
    return close < 0 ? null : [open, close + 1];
  }
  return null;
};
const SIM_HEAD = /\((?:simulated|sim)/iy;
const SHA_TAG = findRe(/\(sha256:[0-9a-f]+\)/i);

/**
 * A free-text name without its producer tags: "Bill of lading BOL-LIVE3-0001 (simulated)" → "Bill of lading
 * BOL-LIVE3-0001"; drops "(simulated, sha256:…)", "[scenario …]" and a cut-off tail. The sim badge says the rest.
 */
export function cleanLabel(s: string | null | undefined): string {
  if (typeof s !== "string") return "";
  const t = replaceSpaced(replaceSpaced(replaceSpaced(s, BRACKET_TAG), SIM_TAG), SHA_TAG);
  return t.replace(/\s+/g, " ").trim();
}

/** `simulated (<scenario>); <free text>` as [, scenario, text], like `/^simulated \(([^)]+)\);\s*(.+)$/` on trimmed `n`, in linear time. */
function freeSimNote(n: string): [string, string, string] | null {
  const m = /^simulated \(([^)]+)\);/.exec(n);
  const text = m ? n.slice(m[0].length).trimStart() : "";
  return m && text && !/[\n\r\u2028\u2029]/.test(text) ? [n, m[1], text] : null;
}

/** Route-step codes the factory templates use (`EOL-TEST`, `TORQUE-LENS`), keyed lower case. */
const ROUTE_STEPS: Record<string, string> = {
  eol: "End-of-line test", "eol-test": "End-of-line test", "eol_test": "End-of-line test", "torque-lens": "Torque lens panels", "final-inspection": "Final inspection",
  "qa-inspect": "Quality check", "qa-check": "Quality check", "final-assembly": "Final assembly", "final_assembly": "Final assembly",
};
/** Station steps as what happened there (`stepLabel(code, { as: "event" })`), for traveler rows beside a result. */
const STATION_EVENTS: Record<string, string> = {
  inbound: "Received at inbound", rfid: "RFID tag checked", putaway: "Put away", ship: "Shipped", eol: "End-of-line test", p3: "Final assembly",
  subassembly: "Sub-assemblies built", blackbox: "Black box built", "black-box": "Black box built", hive: "Hive lens panels fitted", kitting: "Parts kitted",
};

/** Options for `stepLabel`: `as: "event"` names a station step by what happened ("RFID tag checked"), not the place. */
export interface StepLabelOpts {
  as?: "place" | "event";
}

/** "p3.final_assembly" → "P3 final assembly": dotted stage codes as words, acronyms kept. */
const dottedWords = (c: string) => titleCase(c.split(/[._-]+/).filter(Boolean).map((w) => (KEEP_CAPS.has(w.toUpperCase()) ? w.toUpperCase() : w)).join(" "));

function stationLabel(st: string, event: boolean): string {
  if (event) {
    const sa = BUILD_WORDS[st];
    return STATION_EVENTS[st] ?? (sa && /^sa-/.test(st) ? `${titleCase(sa)} built` : `${titleCase(checkWords(st))} step`);
  }
  const key = STEP_ALIAS[st] ?? `ST-${st.toUpperCase()}`;
  if (PLACE_WORDS[key]) return PLACE_WORDS[key];
  // station/sa-tess: the bench where that sub-assembly is built.
  if (/^sa-/.test(st) && BUILD_WORDS[st]) return `${titleCase(BUILD_WORDS[st])} station`;
  return `${titleCase(checkWords(st))} station`;
}

/**
 * A traveler / step-execution code in words: `station/rfid` → "RFID check station", `build/sa-pcu/5` →
 * "Build PCU sub-assembly · step 5", `build/hive-lens` → "Fit Hive lens panels", `test/eol` → "End-of-line test",
 * `EOL-TEST` → "End-of-line test", `p3.final_assembly` → "P3 final assembly". `{ as: "event" }` reads station steps
 * as what happened (`station/inbound` → "Received at inbound"). Unknown codes come back as words, never "".
 */
export function stepLabel(code: string | null | undefined, opts?: StepLabelOpts): string {
  if (!code || typeof code !== "string") return "";
  const event = !!opts && typeof opts === "object" && opts.as === "event";
  const c = code.trim().toLowerCase();
  const st = c.match(/^station\/([a-z0-9_-]+)$/);
  if (st) return stationLabel(st[1], event);
  if (ROUTE_STEPS[c]) return ROUTE_STEPS[c];
  if (/^[a-z0-9]+(?:\.[a-z0-9_-]+)+$/.test(c)) return dottedWords(c);
  const b = c.match(/^build\/([a-z0-9-]+)(?:\/(\d+))?$/);
  if (b) {
    const what = BUILD_WORDS[b[1]] ?? checkWords(b[1]);
    const verb = /lens/.test(b[1]) ? "Fit" : "Build";
    return `${verb} ${what}${b[2] ? ` · step ${Number(b[2])}` : ""}`;
  }
  const t = c.match(/^test\/(.+)$/);
  if (t) return TEST_WORDS[t[1]] ?? `${titleCase(checkWords(t[1].replace(/\//g, "-")))} test`;
  const i = c.match(/^install\/([a-z]+(?:-[a-z]+)?)(?:-(\d+))?$/);
  if (i) return `Fit ${FIT_WORDS[i[1]] ?? checkWords(i[1])}${i[2] ? ` ${Number(i[2])}` : ""}`;
  return titleCase(checkWords(c.replace(/\//g, "-")));
}

export interface SimNote {
  /** One short phrase for a table cell: "Technician A (simulated)", "End-of-line test at End-of-line test station 1 (simulated)". */
  short: string;
  /** Who did it ("Technician A (technician)", "DEXI-5 drone (RFID) (robot)"), in the note's own words. */
  crew: string[];
  /** Codes of what went in (lots, sub-assemblies). */
  materials: string[];
  /** The sim's worker code in words ("Technician A", "Production line"). */
  actor?: string;
  scenario?: string;
  /** The unit the note is about (short name). */
  unit?: string;
  step?: number;
}

const WORKER: Record<string, string> = { line: "Production line" };

/**
 * The simulations' free-text notes, both grammars:
 * `simulated; crew: …; materials: …; actor=tech_a; <scenario>:<serial>:<seq>` and
 * `simulated (<scenario>); <free text>`, plus `sim <scenario>:<serial>:<seq>`. null for other text.
 */
export function parseSimNote(note: string | null | undefined): SimNote | null {
  if (typeof note !== "string") return null;
  const n = note.trim();
  try {
    const short = n.match(SIM_NOTE);
    if (short) {
      const i = simNote(short);
      return { short: `${i.short} (simulated)`, crew: [], materials: [], scenario: short[1], unit: i.short.split(" · ")[1], step: Number(short[3]) };
    }
    const free = freeSimNote(n);
    if (free) return { short: `${cap(shortenCodes(free[2]))} (simulated)`, crew: [], materials: [], scenario: free[1] };
    if (!/^simulated;/.test(n)) return null;
    const parts = n.split(/;\s*/).slice(1);
    const out: SimNote = { short: "", crew: [], materials: [] };
    for (const p of parts) {
      if (p.startsWith("crew: ")) out.crew = p.slice(6).split(/,\s*(?![^()]*\))/).filter(Boolean);
      else if (p.startsWith("materials: ")) out.materials = p.slice(11).split(/,\s*/).map((m) => m.replace(/^.* lot /, "")).filter(Boolean);
      else if (p.startsWith("actor=")) {
        const a = p.slice(6);
        const t = a.match(/^tech_([a-z0-9]+)$/);
        out.actor = WORKER[a] ?? (t ? `Technician ${t[1].toUpperCase()}` : a);
      } else {
        const m = p.match(/^([a-z0-9-]+(?:\/[A-Za-z0-9-]+)?):([A-Z0-9-]+):(\d+)$/);
        if (m) {
          out.scenario = m[1];
          out.unit = explainCode(m[2])?.short ?? m[2];
          out.step = Number(m[3]);
        }
      }
    }
    const crew = out.crew.map((c) => c.replace(/ \((technician|robot|vehicle|equipment)\)$/, ""));
    out.short = `${out.actor === "Production line" && crew.length ? crew.join(", ") : out.actor ?? (crew.join(", ") || "Simulation")} (simulated)`;
    return out;
  } catch {
    return null;
  }
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
