// Deterministic sample data (seeded PRNG, no Math.random). Vendors and prices are illustrative only.
import type { Line, Order, Status } from "./model";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Part { part: string; desc: string; price: [number, number]; qty: [number, number] }
interface Category { vendors: string[]; title: string; parts: Part[] }

const CATS: Category[] = [
  {
    title: "Receiver hardware",
    vendors: ["Southwest Steel Supply", "Hondo Fabrication Works"],
    parts: [
      { part: "P3-RCV-0012", desc: "Receiver tube assembly", price: [3800, 5200], qty: [2, 8] },
      { part: "P3-RCV-0020", desc: "Receiver mounting bracket set", price: [260, 420], qty: [8, 40] },
    ],
  },
  {
    title: "Fresnel lens hives",
    vendors: ["Fresnel Optics Co.", "Prism Glass & Polymer"],
    parts: [
      { part: "HV11-LENS-040", desc: "HV11 Fresnel lens panel, 40 in", price: [310, 460], qty: [24, 120] },
      { part: "HV11-FRAME-02", desc: "HV11 hive frame, powder coated", price: [880, 1240], qty: [4, 20] },
    ],
  },
  {
    title: "Power conversion units",
    vendors: ["Mesa Power Electronics", "Cascade Turbomachinery"],
    parts: [
      { part: "PCU-250K-001", desc: "Power conversion unit, 250 kW", price: [41000, 56000], qty: [1, 3] },
      { part: "PCU-CTRL-010", desc: "PCU controller board", price: [1450, 2100], qty: [2, 10] },
    ],
  },
  {
    title: "Blowers",
    vendors: ["Highland Blower & Fan", "Mesa Power Electronics"],
    parts: [
      { part: "BLW-7.5HP-02", desc: "Centrifugal blower, 7.5 HP", price: [2300, 3100], qty: [2, 12] },
      { part: "BLW-VFD-075", desc: "Variable-frequency drive, 7.5 HP", price: [740, 980], qty: [2, 12] },
    ],
  },
  {
    title: "Thermal storage media",
    vendors: ["Desert Thermal Media", "Basalt Aggregate Partners"],
    parts: [
      { part: "TES-MEDIA-BAS", desc: "Packed-bed storage media, basalt (per ton)", price: [145, 210], qty: [20, 90] },
      { part: "TES-MEDIA-LIN", desc: "Bed liner board, high temperature", price: [95, 140], qty: [30, 120] },
    ],
  },
  {
    title: "Shipping containers",
    vendors: ["Pacific Container Lines", "Gulf Coast Intermodal"],
    parts: [{ part: "CNT-40HC-001", desc: "40 ft high-cube container, one-trip", price: [3400, 4600], qty: [1, 6] }],
  },
  {
    title: "RFID tags and readers",
    vendors: ["Impinj RFID distributor", "Tagwise Supply"],
    parts: [
      { part: "RFID-UHF-TAG", desc: "UHF RFID tag, on-metal", price: [0.55, 0.9], qty: [1000, 5000] },
      { part: "RFID-RDR-FIX", desc: "Fixed UHF reader, 4 port", price: [1150, 1500], qty: [1, 4] },
    ],
  },
  {
    title: "Inventory drone parts",
    vendors: ["Aerial Components Direct", "Tagwise Supply"],
    parts: [
      { part: "DEXI5-BATT-01", desc: "DEXI-5 flight battery pack", price: [118, 165], qty: [6, 24] },
      { part: "DEXI5-PROP-04", desc: "DEXI-5 propeller set", price: [22, 34], qty: [20, 80] },
    ],
  },
  {
    title: "Robot spares",
    vendors: ["Aerial Components Direct", "Lone Star Robotics Supply"],
    parts: [
      { part: "GO2-FOOT-PAD", desc: "Unitree Go2 foot pad, set of 4", price: [38, 62], qty: [6, 30] },
      { part: "GO2-BATT-15", desc: "Unitree Go2 battery, 15000 mAh", price: [420, 560], qty: [2, 8] },
    ],
  },
];

export const SAMPLE_VENDORS = Array.from(new Set(CATS.flatMap((c) => c.vendors))).sort();
export const SAMPLE_PROJECTS = [
  "P3 Unit 14 — Hondo",
  "P3 Unit 15 — Hondo",
  "P3 Unit 16 — Pecos",
  "HV11 field build",
  "Warehouse automation",
  "Spares stock",
];
const REQUESTERS = ["Procurement lead", "Site manager", "Warehouse lead", "Ops engineer", "Maya R.", "Jonas K.", "Priya S.", "Diego M.", "Hannah L.", "Tomas B."];
const NOTES = [
  "",
  "",
  "Ship to Hondo site, dock 2.",
  "Confirm lead time with vendor before PO.",
  "Needed for the next P3 unit install window.",
  "Quote attached in Zip (placeholder).",
  "Split delivery acceptable.",
];

const STATUS_PLAN: Status[] = [
  ...Array<Status>(8).fill("pr"),
  ...Array<Status>(7).fill("approved"),
  ...Array<Status>(9).fill("po"),
  ...Array<Status>(7).fill("received"),
  ...Array<Status>(6).fill("closed"),
  ...Array<Status>(3).fill("rejected"),
];

const pad = (n: number) => String(n).padStart(2, "0");
/** Day offset from Sep 1, 2026 -> yyyy-mm-dd (Sep has 30 days; Oct and Nov handled). */
function dayToDate(d: number): string {
  const lens = [30, 31, 30];
  let m = 9;
  let rest = d;
  for (const len of lens) {
    if (rest < len) break;
    rest -= len;
    m++;
  }
  return `2026-${pad(m)}-${pad(rest + 1)}`;
}
const stamp = (day: number, hour: number, min: number) => `${dayToDate(day)}T${pad(hour)}:${pad(min)}:00`;

export function sampleOrders(): Order[] {
  const rnd = mulberry32(2026_09_01);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

  // Shuffle statuses deterministically (Fisher-Yates)
  const statuses = [...STATUS_PLAN];
  for (let i = statuses.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [statuses[i], statuses[j]] = [statuses[j], statuses[i]];
  }

  const out: Order[] = [];
  let po = 4400;
  statuses.forEach((status, i) => {
    const cat = pick(CATS);
    const lines: Line[] = cat.parts.slice(0, int(1, cat.parts.length)).map((p) => {
      const cents = p.price[1] < 5;
      const unit = cents ? Math.round((p.price[0] + rnd() * (p.price[1] - p.price[0])) * 100) / 100 : Math.round(p.price[0] + rnd() * (p.price[1] - p.price[0]));
      const step = p.qty[1] >= 1000 ? 250 : 1;
      return { part: p.part, desc: p.desc, qty: Math.round(int(p.qty[0], p.qty[1]) / step) * step || p.qty[0], unit };
    });
    const day0 = int(0, 30); // creation day, Sep 1 .. Oct 1
    const history: Order["history"] = [{ status: "pr", at: stamp(day0, int(8, 16), int(0, 59)) }];
    let day = day0;
    const reached: Status[] =
      status === "rejected" ? (rnd() < 0.5 ? [] : ["approved"]) : STAGES_UP_TO[status];
    for (const s of reached) {
      day += int(1, 3);
      history.push({ status: s, at: stamp(day, int(8, 17), int(0, 59)) });
    }
    if (status === "rejected") {
      day += int(1, 3);
      history.push({ status: "rejected", at: stamp(day, int(8, 17), int(0, 59)) });
    }
    const issuedPo = history.some((h) => h.status === "po");
    const prNo = 101 + i;
    const prId = `PR-2026-${String(prNo).padStart(4, "0")}`;
    const poId = issuedPo ? `PO-2026-${++po}` : undefined;
    out.push({
      key: prId,
      prId,
      poId,
      title: cat.title + (lines.length > 1 ? ` (${lines.length} items)` : ` — ${lines[0].part}`),
      vendor: pick(cat.vendors),
      requester: pick(REQUESTERS),
      project: pick(SAMPLE_PROJECTS),
      needBy: dayToDate(day0 + int(12, 40)),
      status,
      lines,
      history,
      netsuitePo: poId ? `NS-${int(100000, 999999)}` : undefined,
      notes: pick(NOTES),
    });
  });
  return out;
}

const STAGES_UP_TO: Record<Exclude<Status, "rejected">, Status[]> = {
  pr: [],
  approved: ["approved"],
  po: ["approved", "po"],
  received: ["approved", "po", "received"],
  closed: ["approved", "po", "received", "closed"],
};
