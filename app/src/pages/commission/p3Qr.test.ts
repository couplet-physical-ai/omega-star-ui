import { describe, expect, it } from "vitest";
import { cleanScan, formatP3Qr, parseP3Qr, QR_EXAMPLE, type P3Qr, type QrProblem } from "./p3Qr";

const ok = (s: string) => {
  const r = parseP3Qr(s);
  if (!r.ok) throw new Error(`expected ${s} to parse: ${r.error}`);
  return r as P3Qr;
};
const no = (s: string) => {
  const r = parseP3Qr(s);
  if (r.ok) throw new Error(`expected ${s} not to parse`);
  return r as QrProblem;
};

describe("P3 QR grammar", () => {
  it("reads the PLAN's example", () => {
    const r = ok(QR_EXAMPLE);
    expect(r).toMatchObject({ qr: QR_EXAMPLE, hw: "0.5.1", manufacturedOn: "2026-10-15", serial: "P3-SIM-0101", params: {} });
    expect(r.segments.map((s) => s.text)).toEqual(["exowatt://", "p3", "v0-5-1", "20261015", "P3-SIM-0101"]);
    expect(r.segments.map((s) => s.text).join("-").replace("://-", "://")).toBe(QR_EXAMPLE);
  });

  it("is case-insensitive on scheme and kind, keeps the serial as written", () => {
    const r = ok("EXOWATT://P3-V0-5-1-20261015-P3-QRSIM-0101");
    expect(r.serial).toBe("P3-QRSIM-0101");
    expect(r.hw).toBe("0.5.1");
    expect(ok("Exowatt://p3-v12-0-100-20270101-abc.def_9").serial).toBe("abc.def_9");
  });

  it("keeps reserved query params but ignores them", () => {
    const r = ok(`${QR_EXAMPLE}?rev=B&lot=7`);
    expect(r.serial).toBe("P3-SIM-0101");
    expect(r.params).toEqual({ rev: "B", lot: "7" });
    expect(r.segments.at(-1)).toMatchObject({ part: "query", text: "?rev=B&lot=7" });
  });

  it("cleans what scanners and clipboards add", () => {
    expect(ok(`  ${QR_EXAMPLE}\r\n`).qr).toBe(QR_EXAMPLE);
    expect(ok(`"${QR_EXAMPLE}"`).serial).toBe("P3-SIM-0101");
    expect(ok(encodeURIComponent(QR_EXAMPLE)).serial).toBe("P3-SIM-0101");
    expect(cleanScan("\u0002abc\u0003")).toBe("abc");
  });

  it("says which part is wrong", () => {
    expect(no("").part).toBe("empty");
    expect(no("https://exowatt.com/p3").error).toMatch(/web link/);
    expect(no("P3-SIM-0101").part).toBe("scheme");
    expect(no("exowatt://hive-v1-0-0-20261015-H-1")).toMatchObject({ part: "kind" });
    expect(no("exowatt://p3-0-5-1-20261015-P3-1").part).toBe("hw");
    expect(no("exowatt://p3-v0-5-20261015-P3-1").part).toBe("hw");
    expect(no("exowatt://p3-v0-5-1-2026101-P3-1").part).toBe("date");
    expect(no("exowatt://p3-v0-5-1-20261345-P3-1")).toMatchObject({ part: "date", error: expect.stringMatching(/real date/) });
    expect(no("exowatt://p3-v0-5-1-20260230-P3-1").part).toBe("date");
    expect(no("exowatt://p3-v0-5-1-20261015-").part).toBe("serial");
    expect(no("exowatt://p3-v0-5-1-20261015--P3").error).toMatch(/start with a letter or digit/);
    expect(no("exowatt://p3-v0-5-1-20261015-P3 SIM").error).toMatch(/only hold/);
    expect(no(`exowatt://p3-v0-5-1-20261015-${"A".repeat(65)}`).error).toMatch(/most is 64/);
    expect(ok(`exowatt://p3-v0-5-1-20261015-${"A".repeat(64)}`).serial).toHaveLength(64);
    expect(no("exowatt://p3-v1000-5-1-20261015-P3-1").part).toBe("hw");
  });

  it("formats the label a unit carries", () => {
    expect(formatP3Qr("0.5.1", "2026-10-15", "P3-SIM-0101")).toBe(QR_EXAMPLE);
    const back = ok(formatP3Qr("1.12.0", "2027-01-02", "P3-QRSIM-0007"));
    expect([back.hw, back.manufacturedOn, back.serial]).toEqual(["1.12.0", "2027-01-02", "P3-QRSIM-0007"]);
  });
});
