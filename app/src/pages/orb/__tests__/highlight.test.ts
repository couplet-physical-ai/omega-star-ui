import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { highlightHtml, tokenize, type TokenType } from "../highlight";

const kinds = (src: string) => tokenize(src).filter((t) => t.type !== "text").map((t) => `${t.type}:${t.text}`);
const of = (src: string, type: TokenType) => tokenize(src).filter((t) => t.type === type).map((t) => t.text);

describe("OrbLang highlighting", () => {
  it("blocks, labels, attributes, numbers with units", () => {
    expect(kinds('part "go2_hip" {\n  mass = 0.678 kg\n}')).toEqual([
      "keyword:part",
      'label:"go2_hip"',
      "punct:{",
      "attr:mass",
      "punct:=",
      "number:0.678",
      "unit:kg",
      "punct:}",
    ]);
  });
  it("compound units, units after lists, negative numbers", () => {
    expect(of("kp = 60 Nm/rad\ninertia = [1, 2] kg*m2\nrange = [-60, 60] deg\nv = 4.2 m", "unit")).toEqual(["Nm/rad", "kg*m2", "deg", "m"]);
    expect(of("range = [-60, 60] deg", "number")).toEqual(["-60", "60"]);
    // binary minus stays an operator
    expect(of("x = 3 - 1", "number")).toEqual(["3", "1"]);
  });
  it("several attributes on one line", () => {
    expect(of('joint "j" { axis = [1, 0, 0]  range = [-60, 60] deg  effort = 23.7 Nm }', "attr")).toEqual(["axis", "range", "effort"]);
  });
  it("comments, strings with interpolation, references, atoms", () => {
    const src = 'link "${name}_hip" {   # the hip\n  part = part.go2_hip\n  fixed_base = true\n}\n// done';
    expect(of(src, "comment")).toEqual(["# the hip", "// done"]);
    expect(of(src, "interp")).toEqual(["${name}"]);
    expect(of(src, "ref")).toEqual(["part.go2_hip"]);
    expect(of(src, "atom")).toEqual(["true"]);
    expect(of("location = site.austin_office.zone.robotics_bench", "ref")).toEqual(["site.austin_office.zone.robotics_bench"]);
  });
  it("let/param and module instances", () => {
    expect(kinds("module go2_leg {\n  param side\n}")).toEqual(["keyword:module", "label:go2_leg", "punct:{", "decl:param", "punct:}"]);
    expect(of('link "base" { go2_leg "FL" { side = 1 } }', "keyword")).toEqual(["link", "go2_leg"]);
  });
  it("keeps every character, and escapes HTML", () => {
    for (const f of ["go2.orb", "office.orb", "parts.orb", "lifecycle.orb"]) {
      const src = readFileSync(resolve(__dirname, "../fixtures", f), "utf8");
      expect(tokenize(src).map((t) => t.text).join("")).toBe(src);
    }
    expect(highlightHtml('note = "<b>&"')).toContain("&lt;b&gt;&amp;");
    expect(highlightHtml("a\n").endsWith("\n\n")).toBe(true);
  });
});
