import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { baseName, detectFormat, dirName, extOf, formatInfo, occtFormat, sniff } from "../formats";

const TESTFILES = resolve(__dirname, "../../../../node_modules/occt-import-js/test/testfiles");
const file = (p: string) => new Uint8Array(readFileSync(resolve(TESTFILES, p)));
const bytes = (s: string) => new TextEncoder().encode(s);

describe("file names", () => {
  it("takes the extension case-insensitively, from either separator", () => {
    expect(extOf("C:\\Parts\\Bracket.STEP")).toBe("step");
    expect(extOf("/home/x/frame.v2.stp")).toBe("stp");
    expect(extOf("README")).toBe("");
    expect(extOf(".hidden")).toBe("");
  });
  it("splits base and directory names", () => {
    expect(baseName("C:\\Parts\\Bracket.STEP")).toBe("Bracket.STEP");
    expect(baseName("/a/b/c.glb")).toBe("c.glb");
    expect(dirName("/a/b/c.glb")).toBe("/a/b");
    expect(dirName("C:\\Parts\\Bracket.STEP")).toBe("C:\\Parts");
    expect(dirName("c.glb")).toBe("");
  });
});

describe("detectFormat by name", () => {
  it.each([
    ["part.step", "step"],
    ["part.stp", "step"],
    ["part.p21", "step"],
    ["part.iges", "iges"],
    ["part.IGS", "iges"],
    ["part.brep", "brep"],
    ["part.stl", "stl"],
    ["scene.glb", "glb"],
    ["scene.gltf", "gltf"],
    ["mesh.obj", "obj"],
    ["drawing.pdf", null],
    ["noext", null],
  ])("%s → %s", (name, want) => expect(detectFormat(name)).toBe(want));
});

describe("sniffing content", () => {
  it("knows STEP, IGES, BREP and binary STL from real files", () => {
    expect(sniff(file("simple-basic-cube/cube.stp"))).toBe("step");
    expect(sniff(file("cax-if/as1_pe_203.stp"))).toBe("step");
    expect(sniff(file("cube-10x10mm/Cube 10x10.igs"))).toBe("iges");
    expect(sniff(file("cax-if-brep/as1_pe_203.brep"))).toBe("brep");
    expect(sniff(file("cube-10x10mm/Cube 10x10.stl"))).toBe("stl");
  });
  it("knows glb, gltf JSON, ASCII STL and OBJ", () => {
    const glb = new Uint8Array(20);
    glb.set(bytes("glTF"), 0);
    expect(sniff(glb)).toBe("glb");
    expect(sniff(bytes('{ "asset": { "version": "2.0" }, "scenes": [] }'))).toBe("gltf");
    expect(sniff(bytes("solid cube\n facet normal 0 0 1\n  outer loop\n"))).toBe("stl");
    expect(sniff(bytes("# made by hand\no Cube\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"))).toBe("obj");
    expect(sniff(bytes("hello world"))).toBeNull();
    expect(sniff(bytes("\n\n  \r\n# c\nv 0 0 0\nf 1 1 1\n"))).toBe("obj");
    // 2 KB of blank lines once backtracked exponentially (CodeQL js/redos).
    const t0 = performance.now();
    expect(sniff(bytes("\n".repeat(2047) + "x"))).toBeNull();
    expect(performance.now() - t0).toBeLessThan(500);
  });
  it("trusts content over a wrong extension, and fills in a missing one", () => {
    expect(detectFormat("cube.txt", file("simple-basic-cube/cube.stp"))).toBe("step");
    expect(detectFormat("cube.obj", bytes("solid x\n facet normal 0 0 1\n"))).toBe("stl");
    expect(detectFormat("download", file("cube-10x10mm/Cube 10x10.igs"))).toBe("iges");
    // A STEP file whose header we can't confirm keeps its extension.
    expect(detectFormat("part.step", bytes("garbage"))).toBe("step");
  });
});

describe("format info", () => {
  it("assumes mm for B-rep (OpenCascade tessellates in mm) and metres for glTF", () => {
    expect(formatInfo("step")).toMatchObject({ brep: true, mmPerUnit: 1, unitsAssumed: false });
    expect(formatInfo("glb")).toMatchObject({ brep: false, mmPerUnit: 1000 });
    expect(formatInfo("stl").unitsAssumed).toBe(true);
    expect(occtFormat("iges")).toBe("iges");
    expect(() => occtFormat("stl")).toThrow();
  });
});
