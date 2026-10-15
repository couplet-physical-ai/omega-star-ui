// Inventory rows, NetSuite-shaped (item, location/bin, on hand, committed, reorder point) plus
// the RFID sighting from the robots. Sample data, generated deterministically; live rows come
// from Omegastar (./omegastar.ts) in the same shape.

export type Status = "OK" | "Low" | "Out";

export interface Item {
  part: string;
  desc: string;
  category: string;
  warehouse: string;
  bin: string;
  onHand: number;
  reserved: number;
  reorder: number;
  uom: string;
  /** ISO time the RFID tag was last read, and by what. */
  rfidAt: string;
  rfidBy: string;
  source: "NetSuite" | "Omegastar";
  /** Changed here, not yet synced back (sample data only: there is no sync for it). */
  edited?: boolean;
  /** A unique row id when a part sits in several places (live rows); else the part number is the key. */
  key?: string;
  /** The lot code, or "N serials" for a serialized part's units at one location (live rows). */
  lot?: string;
  /** On hand minus reserved for the part across every location (live rows: the reorder point is per part). */
  partOnHand?: number;
  /** Where the row lives in Omegastar (live rows). */
  live?: LiveRef;
}

export interface LiveRef {
  partId: string;
  locationId: string | null;
  lotId: string | null;
  serialIds: string[];
  lotStatus: string | null;
  /** Why On hand can't be counted on this row, or null when it can (a lot at a location). */
  readOnly: string | null;
}

export const available = (it: Item) => it.onHand - it.reserved;

export function statusOf(it: Item): Status {
  const a = available(it);
  if (it.onHand <= 0 || a <= 0) return "Out";
  if ((it.partOnHand ?? a) <= it.reorder) return "Low";
  return "OK";
}

export const location = (it: Item) => `${it.warehouse} · ${it.bin}`;

/** The warehouses in these rows, in first-seen order. */
export const warehousesOf = (items: Item[]) => [...new Set(items.map((it) => it.warehouse))];

// ---------- sample ----------

/** mulberry32: small, fast, deterministic. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WAREHOUSES = ["Hondo WH-A", "Hondo WH-B", "Austin R&D", "Yard 3 (outdoor)"];

const DEVICES = ["DEXI-5 #1", "DEXI-5 #2", "DEXI-5 #3", "Go2 'Rover'", "Handheld"];

// [part prefix, description, category, uom, typical stock, typical reorder]
const FAMILIES: [string, string, string, string, number, number][] = [
  ["P3-RCV", "Receiver assembly, ceramic absorber", "Receiver", "ea", 8, 3],
  ["P3-RCV-GSK", "Receiver window gasket set", "Receiver", "set", 40, 12],
  ["P3-TC-K", "Thermocouple harness, type K", "Receiver", "ea", 60, 20],
  ["HV11-LENS", "Fresnel lens panel, 1.0 m²", "Optics", "ea", 900, 300],
  ["HV11-FRM", "Hive frame, galvanized", "Optics", "ea", 10, 4],
  ["HV11-TRK", "Two-axis tracker drive", "Optics", "ea", 24, 8],
  ["HV11-CLN", "Lens cleaning brush head", "Optics", "ea", 80, 25],
  ["TES-MEDIA-BAS", "Packed-bed media, basalt", "Thermal storage", "t", 420, 120],
  ["TES-VSL", "Insulated storage vessel", "Thermal storage", "ea", 5, 2],
  ["TES-INS", "Mineral wool insulation, 100 mm", "Thermal storage", "m²", 1400, 400],
  ["PCU-250K", "Power conversion unit, 250 kW", "Power conversion", "ea", 6, 2],
  ["PCU-INV", "Grid-tie inverter module", "Power conversion", "ea", 18, 6],
  ["PCU-BRK", "DC breaker, 1000 V", "Power conversion", "ea", 60, 16],
  ["BLW-7.5HP", "Blower, 7.5 hp, high-temp", "Air loop", "ea", 16, 6],
  ["DCT-HT-300", "High-temp duct, 300 mm", "Air loop", "m", 260, 80],
  ["VLV-BTF-300", "Butterfly damper, actuated", "Air loop", "ea", 30, 10],
  ["CNT-40HC", "40 ft high-cube container", "Container & BOS", "ea", 4, 2],
  ["BOS-CBL-035", "Power cable, 35 mm²", "Container & BOS", "m", 2600, 800],
  ["BOS-PAD", "Equipment pad anchor kit", "Container & BOS", "kit", 14, 5],
  ["CTL-PLC", "Unit controller, PLC + I/O", "Controls", "ea", 12, 4],
  ["CTL-SNS-PT", "Pressure transmitter", "Controls", "ea", 70, 24],
  ["NET-SW-008", "Industrial Ethernet switch, 8-port", "Controls", "ea", 20, 6],
  ["RFID-UHF-TAG", "UHF RFID asset tag", "RFID", "ea", 5000, 1500],
  ["RFID-RDR", "Fixed RFID reader, 4-port", "RFID", "ea", 8, 3],
  ["DEXI5-BATT", "DEXI-5 drone battery pack", "Robotics", "ea", 24, 8],
  ["DEXI5-PROP", "DEXI-5 propeller set", "Robotics", "set", 40, 12],
  ["GO2-FOOT-PAD", "Unitree Go2 foot pad", "Robotics", "ea", 32, 12],
  ["GO2-BATT", "Unitree Go2 battery", "Robotics", "ea", 6, 2],
  ["FST-M12-SS", "Hex bolt M12 × 40, stainless", "Fasteners", "ea", 4000, 1200],
  ["FST-M8-NUT", "Nylock nut M8, stainless", "Fasteners", "ea", 6000, 2000],
];

const BASE_TIME = Date.UTC(2026, 9, 14, 18, 0, 0);

export function sampleItems(count = 300, seed = 20261014): Item[] {
  const r = rng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const items: Item[] = [];
  const used = new Set<string>();
  for (let i = 0; items.length < count; i++) {
    const [prefix, desc, category, uom, stock, reorder] = FAMILIES[i % FAMILIES.length];
    const variant = Math.floor(i / FAMILIES.length) + 1;
    const part = `${prefix}-${String(variant * 10 + Math.floor(r() * 9)).padStart(3, "0")}`;
    if (used.has(part)) continue;
    used.add(part);
    const roll = r();
    // ~8% out, ~15% low, the rest healthy
    let onHand: number;
    if (roll < 0.08) onHand = 0;
    else if (roll < 0.23) onHand = Math.max(1, Math.round(reorder * (0.4 + r() * 0.8)));
    else onHand = Math.round(stock * (0.6 + r() * 1.2));
    const reserved = onHand === 0 ? 0 : Math.round(onHand * (r() < 0.5 ? 0 : r() * 0.35));
    const wh = pick(WAREHOUSES);
    const bin = wh.startsWith("Yard")
      ? `Y-${String(1 + Math.floor(r() * 24)).padStart(2, "0")}`
      : `${"ABCDEFGH"[Math.floor(r() * 8)]}-${String(1 + Math.floor(r() * 30)).padStart(2, "0")}-${1 + Math.floor(r() * 5)}`;
    const hoursAgo = Math.round(r() * r() * 24 * 21 * 10) / 10; // mostly recent, a long tail
    items.push({
      part,
      desc: variant > 1 ? `${desc} (rev ${String.fromCharCode(64 + variant)})` : desc,
      category,
      warehouse: wh,
      bin,
      onHand,
      reserved,
      reorder,
      uom,
      rfidAt: new Date(BASE_TIME - hoursAgo * 3600_000).toISOString(),
      rfidBy: wh.startsWith("Yard") ? pick(["DEXI-5 #1", "DEXI-5 #2", "DEXI-5 #3"]) : pick(DEVICES),
      source: "NetSuite",
    });
  }
  return items;
}

// ---------- view ----------

export type SortKey = "part" | "desc" | "location" | "onHand" | "reserved" | "available" | "reorder" | "status" | "rfidAt" | "source";

const STATUS_RANK: Record<Status, number> = { Out: 0, Low: 1, OK: 2 };

export function sortValue(it: Item, k: SortKey): string | number {
  switch (k) {
    case "location":
      return location(it);
    case "available":
      return available(it);
    case "status":
      return STATUS_RANK[statusOf(it)];
    case "rfidAt":
      return Date.parse(it.rfidAt);
    default:
      return it[k];
  }
}

export interface Filter {
  q: string;
  warehouse: string; // "" = all
  status: Status | "";
}

export function view(items: Item[], f: Filter, sort: { key: SortKey; dir: 1 | -1 } | null): Item[] {
  const q = f.q.trim().toLowerCase();
  const out = items.filter(
    (it) =>
      (!f.warehouse || it.warehouse === f.warehouse) &&
      (!f.status || statusOf(it) === f.status) &&
      (!q ||
        it.part.toLowerCase().includes(q) ||
        it.desc.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        location(it).toLowerCase().includes(q) ||
        (it.lot ?? "").toLowerCase().includes(q)),
  );
  if (sort) {
    const { key, dir } = sort;
    out.sort((a, b) => {
      const x = sortValue(a, key);
      const y = sortValue(b, key);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return c * dir || a.part.localeCompare(b.part) || location(a).localeCompare(location(b), undefined, { numeric: true }) || (a.lot ?? "").localeCompare(b.lot ?? "");
    });
  }
  return out;
}

export function relTime(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  const m = s / 60;
  if (m < 60) return `${Math.round(m)} min ago`;
  const h = m / 60;
  if (h < 36) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export const HEADERS = [
  "Part no.",
  "Description",
  "Category",
  "Warehouse",
  "Bin",
  "On hand",
  "Reserved",
  "Available",
  "Reorder point",
  "UoM",
  "Status",
  "RFID last seen",
  "RFID read by",
  "Source",
];

/** The export table (header row first); live rows add a Lot column at the end. */
export function toRows(items: Item[]): (string | number)[][] {
  const lots = items.some((it) => it.lot !== undefined);
  return [
    lots ? [...HEADERS, "Lot"] : HEADERS,
    ...items.map((it) => [
      it.part,
      it.desc,
      it.category,
      it.warehouse,
      it.bin,
      it.onHand,
      it.reserved,
      available(it),
      it.reorder,
      it.uom,
      statusOf(it),
      it.rfidAt.replace("T", " ").slice(0, 16) + "Z",
      it.rfidBy,
      it.source + (it.edited ? " (edited)" : ""),
      ...(lots ? [it.lot ?? ""] : []),
    ]),
  ];
}

/**
 * Merge an imported table (header row first) into the items, matching on Part no. Known parts
 * take the file's On hand / Reserved / Reorder point / location; unknown parts are added.
 */
export function mergeRows(items: Item[], rows: (string | number | boolean | null)[][]): { items: Item[]; updated: number; added: number } {
  if (rows.length < 2) return { items, updated: 0, added: 0 };
  const head = rows[0].map((h) => String(h ?? "").trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = {
    part: col("part no.", "part no", "part", "item", "item name/number", "sku"),
    desc: col("description", "desc"),
    category: col("category", "type"),
    warehouse: col("warehouse", "location"),
    bin: col("bin", "bin number"),
    onHand: col("on hand", "onhand", "qty on hand", "quantity on hand"),
    reserved: col("reserved", "committed", "qty committed"),
    reorder: col("reorder point", "reorder"),
    uom: col("uom", "units"),
  };
  if (ci.part < 0) throw new Error('The first row needs a "Part no." column.');
  const num = (v: unknown, d: number) => {
    const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, ""));
    return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : d;
  };
  const str = (v: unknown, d: string) => (v === null || v === undefined || String(v).trim() === "" ? d : String(v).trim());
  const byPart = new Map(items.map((it, i) => [it.part.toLowerCase(), i]));
  const next = items.slice();
  let updated = 0;
  let added = 0;
  for (const row of rows.slice(1)) {
    const part = str(row[ci.part], "");
    if (!part) continue;
    const at = byPart.get(part.toLowerCase());
    const get = (k: keyof typeof ci) => (ci[k] >= 0 ? row[ci[k]] : undefined);
    if (at !== undefined) {
      const it = next[at];
      next[at] = {
        ...it,
        desc: str(get("desc"), it.desc),
        category: str(get("category"), it.category),
        warehouse: str(get("warehouse"), it.warehouse),
        bin: str(get("bin"), it.bin),
        onHand: num(get("onHand"), it.onHand),
        reserved: num(get("reserved"), it.reserved),
        reorder: num(get("reorder"), it.reorder),
        uom: str(get("uom"), it.uom),
        edited: true,
      };
      updated++;
    } else {
      byPart.set(part.toLowerCase(), next.length);
      next.push({
        part,
        desc: str(get("desc"), ""),
        category: str(get("category"), "Uncategorized"),
        warehouse: str(get("warehouse"), WAREHOUSES[0]),
        bin: str(get("bin"), "—"),
        onHand: num(get("onHand"), 0),
        reserved: num(get("reserved"), 0),
        reorder: num(get("reorder"), 0),
        uom: str(get("uom"), "ea"),
        rfidAt: new Date(0).toISOString(),
        rfidBy: "—",
        source: "NetSuite",
        edited: true,
      });
      added++;
    }
  }
  return { items: next, updated, added };
}
