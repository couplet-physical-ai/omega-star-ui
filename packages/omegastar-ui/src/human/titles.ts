// A record's human title: what the thing IS, in words. Codes stay out of titles (they go in a Code chip
// next to it). "Frame + brackets kit for P3 #0088", "Build of P3 #0094", "TESS sub-assembly for P3 #0064".

import { explainCode, revWords, shortenCodes } from "./codes";

type Row = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface TitleContext {
  /** The record's part name, when the page has it (lots, serials, revisions). */
  partName?: string | null;
  /** A related serial's number (commissionings, installs, NCRs). */
  serialNo?: string | null;
}

/** The record's code: the identifier that goes in the Code chip beside the title. */
export function codeOf(kind: string, row: Row | null | undefined): string {
  if (!row) return "";
  const k: Record<string, string[]> = {
    lot: ["lot_code"], serial: ["serial_no"], part: ["part_number"], work_order: ["wo_number"], ncr: ["ncr_number"],
    site: ["code"], location: ["code"], station: ["code"], functional_location: ["code"], shipment: ["reference"], tool: ["asset_tag", "code"], machine: ["code", "name"],
  };
  for (const f of k[kind] ?? ["code", "reference"]) if (str(row[f])) return str(row[f]);
  return "";
}

/** What the record is, in words, for an `EntityTitle` / tab title. Never a raw UUID. */
export function humanTitle(kind: string, row: Row | null | undefined, ctx: TitleContext = {}): string {
  if (!row) return "";
  const code = codeOf(kind, row);
  const info = code ? explainCode(code) : null;
  const name = str(row.name) || str(row.title);
  const part = str(ctx.partName);
  const serial = ctx.serialNo ? explainCode(ctx.serialNo) : null;
  switch (kind) {
    case "lot":
      if (info?.kind === "lot") return info.short.replace(" · ", " for ");
      return part ? `${part} lot` : code;
    case "serial":
      if (info?.kind === "serial") return info.short.replace(" · ", " for ");
      return part ? `${part} ${code}`.trim() : code;
    case "part":
      return name || info?.short.replace(/ \(sim\)$/, "") || code;
    case "part_revision":
      return `${part || "Part"} · rev ${revWords(str(row.rev)) || "?"}`;
    case "work_order":
      if (info?.kind === "work_order") return info.short;
      return part ? `Build of ${part}` : code;
    case "commissioning":
      return `Commissioning of ${serial?.short ?? (ctx.serialNo || "a unit")}`;
    case "installed_asset":
      return serial ? `${serial.short} on site` : "Installed unit";
    case "document":
      return name ? shortenCodes(name) : "Document";
    case "shipment":
      return info?.short ?? (code ? `Shipment ${code}` : "Shipment");
    case "ncr":
    case "fault":
      return name ? shortenCodes(name) : info?.short ?? code;
    default:
      return name ? shortenCodes(name) : info?.short ?? code;
  }
}
