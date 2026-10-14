// @vitest-environment node
// The real STEP path: occt-import-js (OpenCascade WASM) reads STEP/IGES/BREP files, our worker
// script converts the result to typed arrays, and occtToObject builds the three.js tree.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { occtStats, occtToObject, type OcctResult } from "../occt";

const require = createRequire(import.meta.url);
const APP = resolve(__dirname, "../../../..");
const TESTFILES = resolve(APP, "node_modules/occt-import-js/test/testfiles");
const WINDCHILL_SAMPLE = "/tmp/research-cad/FCC/apps/api/fcc_api/services/windchill/sample/sample_bracket.step";

type Occt = { ReadFile(format: string, content: Uint8Array, params: unknown): OcctResult };
let occt: Occt;

/** public/cad/occt-import-js.js as a classic script would see it (the app package is ESM, so no require()). */
function loadPublicOcct() {
  const dir = resolve(APP, "public/cad");
  const file = resolve(dir, "occt-import-js.js");
  const src = readFileSync(file, "utf8");
  return new Function("require", "__filename", "__dirname", "module", "exports", `${src}\nreturn occtimportjs;`)(require, file, dir, undefined, undefined);
}

/** Runs public/cad/occt-worker.js as the browser would, with importScripts/postMessage stubbed. */
function runWorker(format: string, bytes: Uint8Array): Promise<OcctResult> {
  const src = readFileSync(resolve(APP, "public/cad/occt-worker.js"), "utf8").replace(/^onmessage =/m, "var onmessage =");
  return new Promise((done) => {
    const importScripts = () => ((globalThis as Record<string, unknown>).occtimportjs = loadPublicOcct());
    const onmessage = new Function("importScripts", "postMessage", `${src}\nreturn onmessage;`)(importScripts, done);
    onmessage({ data: { format, buffer: bytes, params: { linearUnit: "millimeter" } } });
  });
}

const read = (p: string) => new Uint8Array(readFileSync(p));

function boxOf(o: THREE.Object3D) {
  o.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
}

beforeAll(async () => {
  occt = await require("occt-import-js")();
}, 60_000);

describe("OpenCascade STEP import", () => {
  it("reads a single-part STEP into one named mesh", () => {
    const r = occt.ReadFile("step", read(resolve(TESTFILES, "simple-basic-cube/cube.stp")), null);
    expect(r.success).toBe(true);
    expect(r.meshes.length).toBe(1);
    const obj = occtToObject(r, "cube");
    const meshes: THREE.Mesh[] = [];
    obj.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    expect(meshes).toHaveLength(1);
    expect(meshes[0].geometry.index!.count).toBeGreaterThan(0);
    expect(obj.name).toBe("cube");
  });

  it("keeps the assembly tree of a CAx-IF assembly (as1_pe_203)", () => {
    const r = occt.ReadFile("step", read(resolve(TESTFILES, "cax-if/as1_pe_203.stp")), null);
    expect(r.success).toBe(true);
    const s = occtStats(r);
    expect(s.meshes).toBeGreaterThan(5);
    expect(s.triangles).toBeGreaterThan(100);
    const obj = occtToObject(r, "as1");
    const names: string[] = [];
    let depth = 0;
    const walk = (o: THREE.Object3D, d: number) => {
      names.push(o.name);
      depth = Math.max(depth, d);
      o.children.forEach((c) => walk(c, d + 1));
    };
    walk(obj, 0);
    // occt's unnamed root is unwrapped: the tree starts at the product
    expect(obj.name).toBe("AS1_PE_ASM");
    expect(depth).toBeGreaterThanOrEqual(1);
    expect(names).toEqual(expect.arrayContaining(["PLATE", "L_BRACKET_ASSEMBLY_ASM", "ROD_ASM"]));
    expect(names.filter((n) => n === "L_BRACKET_ASSEMBLY_ASM")).toHaveLength(2);
    // a product with one body names the body after itself (not OCCT's "SOLID")
    expect(obj.getObjectByName("PLATE")!.children[0].name).toBe("PLATE");
    const size = boxOf(obj);
    expect(Math.max(size.x, size.y, size.z)).toBeGreaterThan(50);
  });

  it("tessellates in millimetres whatever the file's unit", () => {
    // The same 1 m cube saved in mm, m and inch: all come out 1000 mm, so readouts can say mm.
    for (const f of ["cube-mm", "cube-m", "cube-in"]) {
      const r = occt.ReadFile("step", read(resolve(TESTFILES, `cube-units/${f}.step`)), null);
      expect(boxOf(occtToObject(r)).x).toBeCloseTo(1000, 3);
    }
  });

  it("reads IGES and BREP too", () => {
    const iges = occt.ReadFile("iges", read(resolve(TESTFILES, "cube-10x10mm/Cube 10x10.igs")), null);
    expect(iges.success).toBe(true);
    const size = boxOf(occtToObject(iges));
    expect(size.x).toBeCloseTo(10, 1);
    const brep = occt.ReadFile("brep", read(resolve(TESTFILES, "cax-if-brep/as1_pe_203.brep")), null);
    expect(brep.success).toBe(true);
    expect(brep.meshes.length).toBeGreaterThan(0);
  });

  it.skipIf(!existsSync(WINDCHILL_SAMPLE))("opens the Windchill sample bracket", () => {
    const r = occt.ReadFile("step", read(WINDCHILL_SAMPLE), null);
    expect(r.success).toBe(true);
    expect(occtStats(r).triangles).toBeGreaterThan(10);
  });
});

describe("the worker script (public/cad/occt-worker.js)", () => {
  it("returns typed arrays that occtToObject accepts", async () => {
    const r = await runWorker("step", read(resolve(TESTFILES, "cax-if/as1_pe_203.stp")));
    expect(r.success).toBe(true);
    expect(r.meshes[0].attributes.position.array).toBeInstanceOf(Float32Array);
    expect(r.meshes[0].index.array).toBeInstanceOf(Uint32Array);
    const obj = occtToObject(r, "as1");
    let n = 0;
    obj.traverse((o) => (o as THREE.Mesh).isMesh && n++);
    expect(n).toBe(r.meshes.length);
  });
  it("reports failure on garbage instead of throwing", async () => {
    const r = await runWorker("step", new TextEncoder().encode("not a step file"));
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/could not read/i);
  });
});
