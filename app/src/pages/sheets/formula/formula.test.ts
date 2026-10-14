import { describe, expect, it } from "vitest";
import {
  Engine,
  colToName,
  err,
  formatValue,
  fromA1,
  isError,
  isFormula,
  nameToCol,
  parseLiteral,
  shiftFormula,
  toA1,
  type Value,
} from "./index";

/** Evaluates `formula` in ZZ1 of a fresh sheet whose other cells are `cells`. */
function calc(formula: string, cells: Record<string, string> = {}, engine = new Engine()): Value {
  engine.load("S", { ...cells, ZZ1: formula });
  return engine.get("S", "ZZ1");
}
function show(formula: string, cells: Record<string, string> = {}): string {
  return formatValue(calc(formula, cells));
}

describe("A1 helpers", () => {
  it("converts columns to names and back", () => {
    expect(colToName(0)).toBe("A");
    expect(colToName(25)).toBe("Z");
    expect(colToName(26)).toBe("AA");
    expect(colToName(701)).toBe("ZZ");
    expect(colToName(702)).toBe("AAA");
    expect(colToName(16383)).toBe("XFD");
    expect(nameToCol("A")).toBe(0);
    expect(nameToCol("aa")).toBe(26);
    expect(nameToCol("XFD")).toBe(16383);
    for (let c = 0; c < 2000; c += 37) expect(nameToCol(colToName(c))).toBe(c);
  });

  it("converts A1 strings, accepting $ and rejecting junk", () => {
    expect(toA1(0, 0)).toBe("A1");
    expect(toA1(2, 1)).toBe("B3");
    expect(fromA1("B3")).toEqual({ row: 2, col: 1 });
    expect(fromA1("$B$3")).toEqual({ row: 2, col: 1 });
    expect(fromA1("b$3")).toEqual({ row: 2, col: 1 });
    expect(fromA1("A0")).toBeNull();
    expect(fromA1("1A")).toBeNull();
    expect(fromA1("")).toBeNull();
    expect(fromA1("AAAA1")).toBeNull();
    expect(fromA1("A1:B2")).toBeNull();
  });
});

describe("parseLiteral / formatValue / isFormula", () => {
  it("parses numbers", () => {
    expect(parseLiteral("12")).toBe(12);
    expect(parseLiteral(" -1.5e3 ")).toBe(-1500);
    expect(parseLiteral("12%")).toBeCloseTo(0.12, 12);
    expect(parseLiteral("1,234.5")).toBe(1234.5);
    expect(parseLiteral(".5")).toBe(0.5);
    expect(parseLiteral("1,23")).toBe("1,23");
  });

  it("parses blanks, booleans, apostrophes and text", () => {
    expect(parseLiteral("")).toBeNull();
    expect(parseLiteral("   ")).toBeNull();
    expect(parseLiteral("TRUE")).toBe(true);
    expect(parseLiteral("false")).toBe(false);
    expect(parseLiteral("'0012")).toBe("0012");
    expect(parseLiteral("'TRUE")).toBe("TRUE");
    expect(parseLiteral("hello world")).toBe("hello world");
    expect(parseLiteral("12abc")).toBe("12abc");
  });

  it("formats non-numbers", () => {
    expect(formatValue(null)).toBe("");
    expect(formatValue(true)).toBe("TRUE");
    expect(formatValue(false)).toBe("FALSE");
    expect(formatValue("x")).toBe("x");
    expect(formatValue(err("#DIV/0!"))).toBe("#DIV/0!");
  });

  it("formats numbers like Excel General", () => {
    expect(formatValue(42)).toBe("42");
    expect(formatValue(-7)).toBe("-7");
    expect(formatValue(0.1 + 0.2)).toBe("0.3");
    expect(formatValue(1 / 3)).toBe("0.3333333333");
    expect(formatValue(2.5)).toBe("2.5");
    expect(formatValue(123456789012345)).toBe("123456789012345");
    expect(formatValue(1e15)).toBe("1E+15");
    expect(formatValue(1.5e20)).toBe("1.5E+20");
    expect(formatValue(1e-10)).toBe("1E-10");
    expect(formatValue(0.00000123)).toBe("0.00000123");
    expect(formatValue(-0)).toBe("0");
  });

  it("detects formulas", () => {
    expect(isFormula("=A1")).toBe(true);
    expect(isFormula("=")).toBe(false);
    expect(isFormula("A1")).toBe(false);
    expect(isFormula("")).toBe(false);
  });
});

describe("operators", () => {
  it("follows Excel precedence", () => {
    expect(calc("=1+2*3")).toBe(7);
    expect(calc("=(1+2)*3")).toBe(9);
    expect(calc("=-2^2")).toBe(4);
    expect(calc("=2^3^2")).toBe(64);
    expect(calc("=2*-3")).toBe(-6);
    expect(calc("=10-4-3")).toBe(3);
    expect(calc("=12/3/2")).toBe(2);
    expect(calc("=1+2&3")).toBe("33");
    expect(calc("=1+1=2")).toBe(true);
  });

  it("supports percent after literals, refs and expressions", () => {
    expect(calc("=50%")).toBe(0.5);
    expect(calc("=A1%", { A1: "20" })).toBe(0.2);
    expect(calc("=(1+1)%")).toBe(0.02);
    expect(calc("=200%*3")).toBe(6);
  });

  it("parses number and string literals", () => {
    expect(calc("=.5+1.5e3")).toBe(1500.5);
    expect(calc('="a""b"')).toBe('a"b');
    expect(calc('=""')).toBe("");
    expect(calc("=TRUE")).toBe(true);
  });

  it("concatenates with &", () => {
    expect(calc('="a"&1&TRUE')).toBe("a1TRUE");
    expect(calc('="x"&B1&"y"')).toBe("xy");
    expect(calc('=0.1+0.2&""')).toBe("0.3");
  });

  it("compares numbers, strings case-insensitively and mixed types", () => {
    expect(calc("=1<2")).toBe(true);
    expect(calc("=2>=2")).toBe(true);
    expect(calc("=1<>1")).toBe(false);
    expect(calc('="abc"="ABC"')).toBe(true);
    expect(calc('="a"<"B"')).toBe(true);
    expect(calc('=1<"a"')).toBe(true);
    expect(calc('="z"<TRUE')).toBe(true);
    expect(calc("=FALSE<TRUE")).toBe(true);
    expect(calc("=B1=0")).toBe(true);
    expect(calc('=B1=""')).toBe(true);
    expect(calc("=0.1+0.2=0.3")).toBe(true);
  });

  it("coerces in arithmetic", () => {
    expect(calc('="3"+1')).toBe(4);
    expect(calc("=TRUE+1")).toBe(2);
    expect(calc("=B1+1")).toBe(1);
    expect(calc("=A1*2", { A1: "'5" })).toBe(10);
    expect(calc('="abc"+1')).toEqual(err("#VALUE!"));
    expect(calc("=A1+1", { A1: "hello" })).toEqual(err("#VALUE!"));
    expect(calc('=-"x"')).toEqual(err("#VALUE!"));
  });

  it("displays computed results without float noise", () => {
    expect(show("=0.1+0.2")).toBe("0.3");
    expect(show("=1/3")).toBe("0.3333333333");
    expect(show("=10^15")).toBe("1E+15");
    expect(show("=1=1")).toBe("TRUE");
    expect(show("=1/0")).toBe("#DIV/0!");
  });

  it("returns 0 for a bare reference to a blank cell", () => {
    expect(calc("=B7")).toBe(0);
  });
});

describe("errors", () => {
  it("#DIV/0! and left-most propagation", () => {
    expect(calc("=1/0")).toEqual(err("#DIV/0!"));
    expect(calc("=1/B1")).toEqual(err("#DIV/0!"));
    expect(calc("=#N/A+1/0")).toEqual(err("#N/A"));
    expect(calc("=1/0+#N/A")).toEqual(err("#DIV/0!"));
    expect(calc('=A1&"x"', { A1: "=1/0" })).toEqual(err("#DIV/0!"));
  });

  it("#NAME? for unknown functions and identifiers", () => {
    expect(calc("=FOO(1)")).toEqual(err("#NAME?"));
    expect(calc("=foo+1")).toEqual(err("#NAME?"));
    expect(calc("=ABCD12")).toEqual(err("#NAME?"));
  });

  it("#ERROR! for syntax errors without throwing", () => {
    for (const f of ["=1+", "=SUM(1", '="abc', "=1 2", "=)", "= ", "=A1:", "={1,2}", "=1,2", "=SUM(1))"]) {
      expect(calc(f), f).toEqual(err("#ERROR!"));
    }
  });

  it("#VALUE! for a multi-cell range used as a scalar; 1x1 range yields its value", () => {
    expect(calc("=A1:A2+1", { A1: "1", A2: "2" })).toEqual(err("#VALUE!"));
    expect(calc("=A1:A2", { A1: "1", A2: "2" })).toEqual(err("#VALUE!"));
    expect(calc("=A1:A1+1", { A1: "1" })).toBe(2);
  });

  it("#REF! for an unknown sheet", () => {
    expect(calc("=Nope!A1")).toEqual(err("#REF!"));
    expect(calc("=SUM('No such'!A1:B2)")).toEqual(err("#REF!"));
  });

  it("isError recognises error values only", () => {
    expect(isError(err("#N/A"))).toBe(true);
    expect(isError("#N/A")).toBe(false);
    expect(isError(null)).toBe(false);
    expect(isError(0)).toBe(false);
  });
});

describe("functions", () => {
  const nums = { A1: "1", A2: "2", A3: "3", A4: "text", A5: "TRUE", A6: "" };

  it("SUM over ranges ignores text/booleans but counts direct scalars", () => {
    expect(calc("=SUM(A1:A6)", nums)).toBe(6);
    expect(calc("=SUM(A1:A3,10)", nums)).toBe(16);
    expect(calc('=SUM("3",TRUE,1)')).toBe(5);
    expect(calc("=SUM(A4)", nums)).toBe(0);
    expect(calc('=SUM("x")')).toEqual(err("#VALUE!"));
    expect(calc("=SUM()")).toBe(0);
    expect(calc("=sum(a1:a3)", nums)).toBe(6);
  });

  it("aggregates propagate errors found in ranges", () => {
    expect(calc("=SUM(A1:A3)", { A1: "1", A2: "=1/0", A3: "3" })).toEqual(err("#DIV/0!"));
    expect(calc("=MAX(A1:A3)", { A1: "1", A2: "=NOPE()", A3: "3" })).toEqual(err("#NAME?"));
  });

  it("AVERAGE, with #DIV/0! for nothing", () => {
    expect(calc("=AVERAGE(A1:A6)", nums)).toBe(2);
    expect(calc("=AVERAGE(B1:B9)")).toEqual(err("#DIV/0!"));
    expect(calc("=AVERAGE(A4)", nums)).toEqual(err("#DIV/0!"));
  });

  it("MIN / MAX, 0 for nothing", () => {
    expect(calc("=MIN(A1:A6)", nums)).toBe(1);
    expect(calc("=MAX(A1:A6)", nums)).toBe(3);
    expect(calc("=MIN(A1:A3,-5)", nums)).toBe(-5);
    expect(calc("=MAX(B1:B9)")).toBe(0);
    expect(calc("=MIN()")).toBe(0);
    expect(calc("=MEDIAN(A1:A3,10)", nums)).toBe(2.5);
  });

  it("COUNT / COUNTA", () => {
    expect(calc("=COUNT(A1:A6)", nums)).toBe(3);
    expect(calc("=COUNTA(A1:A6)", nums)).toBe(5);
    expect(calc('=COUNT(1,"2","x",TRUE)')).toBe(3);
    expect(calc("=COUNTA(B1:B5)")).toBe(0);
    expect(calc("=COUNTA(A1:A2,B1)", { A1: "=1/0", A2: '=""' })).toBe(2);
  });

  it("IF with 2/3 args, lazy branches", () => {
    expect(calc('=IF(1>0,"yes","no")')).toBe("yes");
    expect(calc('=IF(0,"yes","no")')).toBe("no");
    expect(calc('=IF(FALSE,"yes")')).toBe(false);
    expect(calc("=IF(TRUE,1,1/0)")).toBe(1);
    expect(calc("=IF(FALSE,1/0,2)")).toBe(2);
    expect(calc('=IF("maybe",1,2)')).toEqual(err("#VALUE!"));
    expect(calc("=IF(1/0,1,2)")).toEqual(err("#DIV/0!"));
    expect(calc("=IF(B1,1,2)")).toBe(2);
    expect(calc("=IF(1)")).toEqual(err("#VALUE!"));
  });

  it("IFERROR is lazy and catches any error", () => {
    expect(calc('=IFERROR(1/0,"oops")')).toBe("oops");
    expect(calc("=IFERROR(5,1/0)")).toBe(5);
    expect(calc("=IFERROR(NOPE(),0)")).toBe(0);
    expect(calc("=IFERROR(VLOOKUP(9,A1:B2,2),-1)", { A1: "1", B1: "x" })).toBe(-1);
  });

  it("ROUND half away from zero, negative digits", () => {
    expect(calc("=ROUND(2.5,0)")).toBe(3);
    expect(calc("=ROUND(-2.5,0)")).toBe(-3);
    expect(calc("=ROUND(1.005,2)")).toBe(1.01);
    expect(calc("=ROUND(1234.5,-2)")).toBe(1200);
    expect(calc("=ROUND(-1250,-2)")).toBe(-1300);
    expect(calc("=ROUND(3.14159,3)")).toBe(3.142);
    expect(calc("=ROUND(-0.4,0)")).toBe(0);
    expect(calc('=ROUND("x",1)')).toEqual(err("#VALUE!"));
  });

  it("ABS and small math extras", () => {
    expect(calc("=ABS(-3.5)")).toBe(3.5);
    expect(calc("=ABS(A1)", { A1: "-2" })).toBe(2);
    expect(calc("=MOD(7,3)")).toBe(1);
    expect(calc("=MOD(-1,3)")).toBe(2);
    expect(calc("=INT(-1.5)")).toBe(-2);
    expect(calc("=SQRT(-1)")).toEqual(err("#NUM!"));
  });

  it("CONCAT / CONCATENATE flatten ranges", () => {
    expect(calc('=CONCAT("a",1,TRUE)')).toBe("a1TRUE");
    expect(calc("=CONCAT(A1:B2)", { A1: "a", B1: "b", A2: "c", B2: "2" })).toBe("abc2");
    expect(calc('=CONCATENATE(A1,"-",A2)', { A1: "x", A2: "y" })).toBe("x-y");
    expect(calc("=CONCAT(A1:A2)", { A1: "x", A2: "=1/0" })).toEqual(err("#DIV/0!"));
  });

  it("logical and text extras", () => {
    expect(calc("=AND(TRUE,1)")).toBe(true);
    expect(calc("=AND(TRUE,0)")).toBe(false);
    expect(calc("=OR(FALSE,0,1)")).toBe(true);
    expect(calc("=NOT(TRUE)")).toBe(false);
    expect(calc('=LEN("hello")')).toBe(5);
    expect(calc('=UPPER("abc")&LOWER("DEF")')).toBe("ABCdef");
    expect(calc('=TRIM("  a   b ")')).toBe("a b");
    expect(calc("=ISBLANK(B1)")).toBe(true);
  });

  describe("SUMIF / COUNTIF", () => {
    const data = {
      A1: "1", B1: "10",
      A2: "5", B2: "20",
      A3: "7", B3: "30",
      A4: "2.5", B4: "40",
      A5: "apple", B5: "50",
      A6: "Apricot", B6: "60",
      A7: "banana", B7: "70",
      A8: "a*b", B8: "80",
    };

    it("numeric criteria", () => {
      expect(calc("=SUMIF(A1:A8,5,B1:B8)", data)).toBe(20);
      expect(calc('=SUMIF(A1:A8,">5",B1:B8)', data)).toBe(30);
      expect(calc('=SUMIF(A1:A8,">=2.5",B1:B8)', data)).toBe(90);
      expect(calc('=SUMIF(A1:A8,"<3",B1:B8)', data)).toBe(50);
      expect(calc('=SUMIF(A1:A8,"<>5",B1:B8)', data)).toBe(340);
      expect(calc('=SUMIF(A1:A8,"=7",B1:B8)', data)).toBe(30);
    });

    it("text criteria are case-insensitive with wildcards", () => {
      expect(calc('=SUMIF(A1:A8,"APPLE",B1:B8)', data)).toBe(50);
      expect(calc('=SUMIF(A1:A8,"=apple",B1:B8)', data)).toBe(50);
      expect(calc('=SUMIF(A1:A8,"a*",B1:B8)', data)).toBe(190);
      expect(calc('=SUMIF(A1:A8,"?anana",B1:B8)', data)).toBe(70);
      expect(calc('=SUMIF(A1:A8,"a~*b",B1:B8)', data)).toBe(80);
      expect(calc('=SUMIF(A1:A8,"<>apple",B1:B8)', data)).toBe(310);
      expect(calc('=SUMIF(A1:A8,">b",B1:B8)', data)).toBe(70);
    });

    it("without sum_range, with criteria from a cell, and COUNTIF", () => {
      expect(calc('=SUMIF(A1:A8,">1")', data)).toBe(14.5);
      expect(calc("=SUMIF(A1:A8,C1,B1:B8)", { ...data, C1: "7" })).toBe(30);
      expect(calc('=COUNTIF(A1:A8,"a*")', data)).toBe(3);
      expect(calc('=COUNTIF(A1:A9,"")', data)).toBe(1);
      expect(calc("=SUMIF(5,5)")).toEqual(err("#VALUE!"));
    });
  });

  describe("VLOOKUP", () => {
    const table = { A1: "1", B1: "one", C1: "uno", A2: "2", B2: "two", C2: "dos", A3: "Key", B3: "found", C3: "" };

    it("exact match on numbers and case-insensitive text", () => {
      expect(calc("=VLOOKUP(2,A1:C3,2,FALSE)", table)).toBe("two");
      expect(calc("=VLOOKUP(1,A1:C3,3)", table)).toBe("uno");
      expect(calc('=VLOOKUP("key",A1:C3,2,TRUE)', table)).toBe("found");
      expect(calc("=VLOOKUP(2,A1:C3,1)", table)).toBe(2);
    });

    it("#N/A when not found, #REF! past width, #VALUE! below 1", () => {
      expect(calc("=VLOOKUP(9,A1:C3,2,FALSE)", table)).toEqual(err("#N/A"));
      expect(calc("=VLOOKUP(1,A1:C3,4,FALSE)", table)).toEqual(err("#REF!"));
      expect(calc("=VLOOKUP(1,A1:C3,0,FALSE)", table)).toEqual(err("#VALUE!"));
      expect(calc("=VLOOKUP(1/0,A1:C3,2)", table)).toEqual(err("#DIV/0!"));
    });
  });

  it("TODAY uses the injected local date as an Excel serial", () => {
    const e = new Engine({ today: () => new Date(2024, 0, 15, 18, 30) });
    expect(calc("=TODAY()", {}, e)).toBe(45306);
    const e2 = new Engine({ today: () => new Date(1900, 0, 1) });
    expect(calc("=TODAY()", {}, e2)).toBe(2);
    const e3 = new Engine({ today: () => new Date(2024, 0, 15, 12, 0) });
    expect(calc("=NOW()", {}, e3)).toBe(45306.5);
  });
});

describe("engine", () => {
  it("recalculates dependency chains", () => {
    const e = new Engine();
    e.load("S", { A1: "1", B1: "=A1*2", C1: "=B1+1", D1: "=C1&\"!\"" });
    expect(e.get("S", "D1")).toBe("3!");
    e.set("S", "A1", "10");
    expect(e.get("S", "B1")).toBe(20);
    expect(e.get("S", "C1")).toBe(21);
    expect(e.get("S", "D1")).toBe("21!");
    e.set("S", "B1", "=A1*3");
    expect(e.get("S", "C1")).toBe(31);
    e.set("S", "A1", "");
    expect(e.get("S", "C1")).toBe(1);
  });

  it("orders a diamond correctly", () => {
    const e = new Engine();
    e.load("S", { A1: "1", B1: "=A1+1", C1: "=A1+B1", D1: "=B1*C1" });
    expect(e.get("S", "D1")).toBe(6);
    e.set("S", "A1", "2");
    expect(e.get("S", "D1")).toBe(15);
  });

  it("range dependencies see a previously empty cell", () => {
    const e = new Engine();
    e.load("S", { A1: "1", A10: "=SUM(A1:A5)", B1: "=COUNT(A:A)" });
    expect(e.get("S", "A10")).toBe(1);
    e.set("S", "A4", "41");
    expect(e.get("S", "A10")).toBe(42);
    expect(e.get("S", "B1")).toBe(3);
    e.set("S", "A20", "5");
    expect(e.get("S", "B1")).toBe(4);
    expect(e.get("S", "A10")).toBe(42);
  });

  it("sums whole columns and rows within the used bounds", () => {
    const e = new Engine();
    e.load("S", { A1: "1", A2: "2", A3: "x", B5: "=SUM(A:A)", C9: "=SUM(1:2)" });
    expect(e.get("S", "B5")).toBe(3);
    expect(e.get("S", "C9")).toBe(3);
    e.set("S", "D1", "10");
    expect(e.get("S", "C9")).toBe(13);
  });

  it("absolute and mixed references evaluate like relative ones", () => {
    expect(calc("=$A$1+A$1+$A1", { A1: "2" })).toBe(6);
  });

  it("detects cycles and recovers when they are broken", () => {
    const e = new Engine();
    e.load("S", { A1: "=B1+1", B1: "=A1+1", C1: "=A1*2", D1: "=5" });
    expect(e.get("S", "A1")).toEqual(err("#CYCLE!"));
    expect(e.get("S", "B1")).toEqual(err("#CYCLE!"));
    expect(e.get("S", "C1")).toEqual(err("#CYCLE!"));
    expect(e.get("S", "D1")).toBe(5);
    e.set("S", "B1", "10");
    expect(e.get("S", "A1")).toBe(11);
    expect(e.get("S", "C1")).toBe(22);
  });

  it("flags self-reference and range self-inclusion as cycles", () => {
    const e = new Engine();
    e.load("S", { A1: "=A1", B1: "1", B3: "=SUM(B1:B5)", C1: "=IFERROR(A1,\"caught\")" });
    expect(e.get("S", "A1")).toEqual(err("#CYCLE!"));
    expect(e.get("S", "B3")).toEqual(err("#CYCLE!"));
    expect(e.get("S", "C1")).toBe("caught");
    e.set("S", "A1", "7");
    e.set("S", "B3", "=SUM(B1:B2)");
    expect(e.get("S", "A1")).toBe(7);
    expect(e.get("S", "B3")).toBe(1);
    expect(e.get("S", "C1")).toBe(7);
  });

  it("evaluates cross-sheet references including quoted names", () => {
    const e = new Engine();
    e.load("Build plan", { A1: "3", B1: "4", A2: "5" });
    e.load("Data", { A1: "100" });
    e.load("Main", { A1: "='Build plan'!A1*Data!A1", A2: "=SUM('build plan'!A1:B2)", A3: "=data!a1" });
    expect(e.get("Main", "A1")).toBe(300);
    expect(e.get("Main", "A2")).toBe(12);
    expect(e.get("Main", "A3")).toBe(100);
    e.set("Build plan", "B2", "8");
    expect(e.get("Main", "A2")).toBe(20);
    e.set("Data", "A1", "1");
    expect(e.get("Main", "A1")).toBe(3);
  });

  it("resolves a reference once the missing sheet is added", () => {
    const e = new Engine();
    e.load("Main", { A1: "=Later!A1+1" });
    expect(e.get("Main", "A1")).toEqual(err("#REF!"));
    e.addSheet("Later");
    expect(e.get("Main", "A1")).toBe(1);
    e.set("Later", "A1", "41");
    expect(e.get("Main", "A1")).toBe(42);
  });

  it("renameSheet rewrites formulas and returns them", () => {
    const e = new Engine();
    e.load("Data", { A1: "7", B1: "=Data!A1+1" });
    e.load("Main", { A1: "=Data!A1*2", A2: '="Data!A1"&Data!B1', A3: "=A1" });
    const changed = e.renameSheet("Data", "Build plan");
    expect(changed).toEqual(
      expect.arrayContaining([
        { sheet: "Build plan", a1: "B1", raw: "='Build plan'!A1+1" },
        { sheet: "Main", a1: "A1", raw: "='Build plan'!A1*2" },
        { sheet: "Main", a1: "A2", raw: '="Data!A1"&\'Build plan\'!B1' },
      ]),
    );
    expect(changed).toHaveLength(3);
    expect(e.sheetNames()).toEqual(["Build plan", "Main"]);
    expect(e.raw("Main", "A1")).toBe("='Build plan'!A1*2");
    expect(e.get("Main", "A1")).toBe(14);
    expect(e.get("Main", "A2")).toBe("Data!A18");
    e.set("Build plan", "A1", "1");
    expect(e.get("Main", "A1")).toBe(2);
    expect(e.renameSheet("Build plan", "It's")[0].raw).toBe("='It''s'!A1+1");
    expect(e.get("Main", "A1")).toBe(2);
    expect(e.renameSheet("Missing", "X")).toEqual([]);
  });

  it("removeSheet turns references into #REF!", () => {
    const e = new Engine();
    e.load("Data", { A1: "7" });
    e.load("Main", { A1: "=Data!A1", A2: "=A1+1", A3: "=SUM(Data!A1:A9)" });
    expect(e.get("Main", "A2")).toBe(8);
    e.removeSheet("Data");
    expect(e.sheetNames()).toEqual(["Main"]);
    expect(e.get("Main", "A1")).toEqual(err("#REF!"));
    expect(e.get("Main", "A2")).toEqual(err("#REF!"));
    expect(e.get("Main", "A3")).toEqual(err("#REF!"));
    expect(e.get("Data", "A1")).toBeNull();
    e.addSheet("data");
    expect(e.get("Main", "A1")).toBe(0);
  });

  it("setMany applies a batch and version tracks mutations", () => {
    const e = new Engine();
    const v0 = e.version;
    e.addSheet("S");
    e.addSheet("S");
    expect(e.sheetNames()).toEqual(["S"]);
    const v1 = e.version;
    expect(v1).toBeGreaterThan(v0);
    e.setMany("S", [
      ["A1", "2"],
      ["A2", "=A1*A3"],
      ["A3", "5"],
    ]);
    expect(e.get("S", "A2")).toBe(10);
    expect(e.version).toBeGreaterThan(v1);
    const v2 = e.version;
    e.set("S", "A3", "6");
    expect(e.version).toBeGreaterThan(v2);
    expect(e.get("S", "A2")).toBe(12);
  });

  it("raw / rawRC / getRC and clearing", () => {
    const e = new Engine();
    e.load("S", { B3: "=1+1", C1: "'007", D2: "hi" });
    expect(e.raw("S", "B3")).toBe("=1+1");
    expect(e.rawRC("S", 2, 1)).toBe("=1+1");
    expect(e.getRC("S", 2, 1)).toBe(2);
    expect(e.get("S", "C1")).toBe("007");
    expect(e.raw("S", "Z99")).toBe("");
    expect(e.get("S", "Z99")).toBeNull();
    expect(e.get("Nope", "A1")).toBeNull();
    expect(e.raw("S", "bad")).toBe("");
    e.set("S", "D2", "");
    expect(e.raw("S", "D2")).toBe("");
    expect(e.get("S", "D2")).toBeNull();
  });

  it("bounds track the used area, including after clears", () => {
    const e = new Engine();
    expect(e.bounds("S")).toEqual({ rows: 0, cols: 0 });
    e.load("S", {});
    expect(e.bounds("S")).toEqual({ rows: 0, cols: 0 });
    e.set("S", "C5", "1");
    e.set("S", "A2", "x");
    expect(e.bounds("S")).toEqual({ rows: 5, cols: 3 });
    e.set("S", "C5", "");
    expect(e.bounds("S")).toEqual({ rows: 2, cols: 1 });
    e.set("S", "A2", "");
    expect(e.bounds("S")).toEqual({ rows: 0, cols: 0 });
  });

  it("load replaces the sheet and notifies dependents elsewhere", () => {
    const e = new Engine();
    e.load("Data", { A1: "1", A2: "2" });
    e.load("Main", { A1: "=SUM(Data!A1:A9)", A2: "=Data!A2" });
    expect(e.get("Main", "A1")).toBe(3);
    e.load("Data", { A3: "10" });
    expect(e.get("Data", "A1")).toBeNull();
    expect(e.get("Main", "A1")).toBe(10);
    expect(e.get("Main", "A2")).toBe(0);
    expect(e.bounds("Data")).toEqual({ rows: 3, cols: 1 });
  });

  it("keeps formulas with syntax errors as #ERROR! and recovers on edit", () => {
    const e = new Engine();
    e.load("S", { A1: "=1+", B1: "=A1&\"\"" });
    expect(e.get("S", "A1")).toEqual(err("#ERROR!"));
    expect(e.get("S", "B1")).toEqual(err("#ERROR!"));
    e.set("S", "A1", "=1+1");
    expect(e.get("S", "B1")).toBe("2");
  });

  it("handles a long chain without stack overflow", () => {
    const e = new Engine();
    const cells: Record<string, string> = { A1: "1" };
    for (let r = 2; r <= 20000; r++) cells[`A${r}`] = `=A${r - 1}+1`;
    e.load("S", cells);
    expect(e.get("S", "A20000")).toBe(20000);
    e.set("S", "A1", "0");
    expect(e.get("S", "A20000")).toBe(19999);
  });

  it("meets the load / recalc performance target", () => {
    const cells: Record<string, string> = {};
    for (let r = 1; r <= 5000; r++) {
      cells[`A${r}`] = `Item ${r}`;
      cells[`B${r}`] = String(r % 17);
      cells[`C${r}`] = String((r % 5) + 0.5);
      cells[`D${r}`] = `=B${r}*C${r}`;
      cells[`E${r}`] = r % 2 ? "odd" : "even";
      cells[`F${r}`] = String(r);
    }
    cells.H1 = "=SUM(D1:D5000)";
    const e = new Engine();
    const t0 = performance.now();
    e.load("S", cells);
    const loadMs = performance.now() - t0;
    const before = e.get("S", "H1") as number;
    const t1 = performance.now();
    e.set("S", "B1", "100");
    const setMs = performance.now() - t1;
    expect(e.get("S", "D1")).toBe(150);
    expect(e.get("S", "H1")).toBeCloseTo(before - 1 * 1.5 + 150, 6);
    expect(loadMs).toBeLessThan(1000);
    expect(setMs).toBeLessThan(50);
  });
});

describe("shiftFormula", () => {
  it("shifts relative references", () => {
    expect(shiftFormula("=A1+B2", 1, 0)).toBe("=A2+B3");
    expect(shiftFormula("=SUM(A1:B2)", 2, 1)).toBe("=SUM(B3:C4)");
    expect(shiftFormula("=a1*2", 0, 1)).toBe("=B1*2");
  });

  it("keeps absolute parts and shifts mixed ones", () => {
    expect(shiftFormula("=$A$1+$A1+A$1", 3, 2)).toBe("=$A$1+$A4+C$1");
    expect(shiftFormula("=SUM($B$2:B2)", 1, 0)).toBe("=SUM($B$2:B3)");
    expect(shiftFormula("=SUM(A:A)+SUM(1:1)", 1, 1)).toBe("=SUM(B:B)+SUM(2:2)");
    expect(shiftFormula("=SUM($A:A)", 5, 1)).toBe("=SUM($A:B)");
  });

  it("turns references shifted off the sheet into #REF!", () => {
    expect(shiftFormula("=A1+1", -1, 0)).toBe("=#REF!+1");
    expect(shiftFormula("=B2+A1", 0, -1)).toBe("=A2+#REF!");
    expect(shiftFormula("=SUM(A1:B2)", -1, 0)).toBe("=SUM(#REF!)");
    expect(shiftFormula("=Data!A1", -1, 0)).toBe("=#REF!");
    expect(shiftFormula("=$A$1", -5, -5)).toBe("=$A$1");
    const e = new Engine();
    e.load("S", { A1: shiftFormula("=A1+1", -1, 0) });
    expect(e.get("S", "A1")).toEqual(err("#REF!"));
  });

  it("leaves strings, function names and sheet prefixes alone and keeps spacing", () => {
    expect(shiftFormula('=CONCAT("A1", A1)', 1, 0)).toBe('=CONCAT("A1", A2)');
    expect(shiftFormula("=LOG10(A1)", 1, 0)).toBe("=LOG10(A2)");
    expect(shiftFormula("=Sheet2!A1 +  'Build plan'!B$2", 1, 1)).toBe("=Sheet2!B2 +  'Build plan'!C$2");
    expect(shiftFormula("=SUM( A1 : A3 )", 1, 0)).toBe("=SUM( A2 : A4 )");
  });

  it("returns non-formulas and unparsable text unchanged", () => {
    expect(shiftFormula("A1", 1, 1)).toBe("A1");
    expect(shiftFormula("hello", 1, 1)).toBe("hello");
    expect(shiftFormula("=", 1, 1)).toBe("=");
    expect(shiftFormula('="unterminated A1', 1, 1)).toBe('="unterminated A1');
    expect(shiftFormula("=A1", 0, 0)).toBe("=A1");
  });
});
