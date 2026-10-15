// The P3 QR grammar (PLAN.md › QR grammar), parsed offline on the client:
//
//   exowatt://p3-v<MAJ>-<MIN>-<PATCH>-<YYYYMMDD>-<SERIAL>[?<k>=<v>&…]
//
// Scheme and kind are case-insensitive; the serial is `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` and may
// hold hyphens (P3-SIM-0101). Query parameters are reserved: v1 keeps them but ignores them.
// The QR identifies the unit only; everything about its deployment comes from Omegastar.

export const QR_EXAMPLE = "exowatt://p3-v0-5-1-20261015-P3-SIM-0101";

/** The PLAN's regex, verbatim. */
export const P3_QR_RE = /^exowatt:\/\/p3-v(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{8})-([A-Za-z0-9][A-Za-z0-9._-]{0,63})(\?.*)?$/i;

export interface QrSegment {
  part: "scheme" | "kind" | "hw" | "date" | "serial" | "query";
  label: string;
  text: string;
}

export interface P3Qr {
  ok: true;
  /** As scanned, trimmed. Sent to Omegastar as is. */
  qr: string;
  /** Hardware version, "0.5.1". */
  hw: string;
  /** Manufactured on, "2026-10-15". */
  manufacturedOn: string;
  serial: string;
  /** Reserved query parameters (ignored by v1). */
  params: Record<string, string>;
  /** The code cut into its parts, in order (for showing how it was read). */
  segments: QrSegment[];
}

export interface QrProblem {
  ok: false;
  qr: string;
  /** Which part is wrong, when one is. */
  part: QrSegment["part"] | "empty";
  error: string;
}

export type QrParse = P3Qr | QrProblem;

const bad = (qr: string, part: QrProblem["part"], error: string): QrProblem => ({ ok: false, qr, part, error });

function realDate(d: string): string | null {
  const y = +d.slice(0, 4), m = +d.slice(4, 6), day = +d.slice(6, 8);
  if (y < 2000 || m < 1 || m > 12 || day < 1) return null;
  const t = new Date(Date.UTC(y, m - 1, day));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== day) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

/** Undo what scanners and clipboards do to a code: surrounding space, quotes, %-encoding. */
export function cleanScan(raw: string): string {
  let s = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (/^["'].*["']$/.test(s)) s = s.slice(1, -1).trim();
  if (/^exowatt%3a/i.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch {
      /* keep it as it came */
    }
  }
  return s;
}

/** Parse a scanned or pasted P3 QR. Never throws; a problem names the part that is wrong. */
export function parseP3Qr(raw: string): QrParse {
  const qr = cleanScan(raw);
  if (!qr) return bad(qr, "empty", "Scan or paste a P3 QR code.");
  const m = P3_QR_RE.exec(qr);
  if (!m) return diagnose(qr);
  const [, maj, min, patch, date, serial, query] = m;
  const manufacturedOn = realDate(date);
  if (!manufacturedOn) return bad(qr, "date", `The manufactured date ${date} isn't a real date (YYYYMMDD).`);
  const params: Record<string, string> = {};
  if (query) for (const [k, v] of new URLSearchParams(query.slice(1))) params[k] = v;
  const scheme = qr.slice(0, "exowatt://".length);
  const kind = qr.slice(scheme.length, scheme.length + 2);
  const hwText = `${qr.slice(scheme.length + 3, scheme.length + 4)}${maj}-${min}-${patch}`;
  const segments: QrSegment[] = [
    { part: "scheme", label: "Scheme", text: scheme },
    { part: "kind", label: "Kind", text: kind },
    { part: "hw", label: "Hardware", text: hwText },
    { part: "date", label: "Built", text: date },
    { part: "serial", label: "Serial", text: serial },
  ];
  if (query) segments.push({ part: "query", label: "Reserved", text: query });
  return { ok: true, qr, hw: `${+maj}.${+min}.${+patch}`, manufacturedOn, serial, params, segments };
}

/** Why a code didn't match, as precisely as we can say. */
function diagnose(qr: string): QrProblem {
  const s = qr.toLowerCase();
  if (/^https?:\/\//.test(s)) return bad(qr, "scheme", "That's a web link, not a P3 code. P3 codes start with exowatt://p3-.");
  if (!s.startsWith("exowatt://")) return bad(qr, "scheme", "Not an Exowatt code: P3 codes start with exowatt://p3-.");
  const rest = qr.slice("exowatt://".length);
  const kind = /^([a-z0-9]+)-/i.exec(rest)?.[1];
  if (!kind || kind.toLowerCase() !== "p3") return bad(qr, "kind", `exowatt://${kind ?? rest.slice(0, 8)}… isn't a P3 code (expected exowatt://p3-…).`);
  const afterKind = rest.slice(3);
  const hw = /^v(\d{1,3})-(\d{1,3})-(\d{1,3})-/i.exec(afterKind);
  if (!hw) return bad(qr, "hw", "The hardware version should read like v0-5-1 after exowatt://p3-.");
  const afterHw = afterKind.slice(hw[0].length);
  const date = /^(\d+)(-|$)/.exec(afterHw);
  if (!date || date[1].length !== 8) return bad(qr, "date", "The manufactured date should be 8 digits, YYYYMMDD, after the version.");
  const serial = afterHw.slice(9).split("?")[0];
  if (!serial) return bad(qr, "serial", "The serial is missing after the date.");
  if (serial.length > 64) return bad(qr, "serial", `The serial is ${serial.length} characters; the most is 64.`);
  if (!/^[A-Za-z0-9]/.test(serial)) return bad(qr, "serial", "The serial must start with a letter or digit.");
  return bad(qr, "serial", "The serial may only hold letters, digits, dot, underscore and hyphen.");
}

/** The QR for a unit (the label Omegastar prints). */
export function formatP3Qr(hw: string, manufacturedOn: string, serial: string): string {
  const [maj = "0", min = "0", patch = "0"] = hw.split(".");
  return `exowatt://p3-v${+maj}-${+min}-${+patch}-${manufacturedOn.replace(/-/g, "")}-${serial}`;
}
