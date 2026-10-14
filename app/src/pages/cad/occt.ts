// OpenCascade (occt-import-js) in a Web Worker: STEP / IGES / BREP bytes in, a part tree of
// typed-array meshes out. The worker is a plain script in public/cad/ (classic workers can
// importScripts the emscripten build, which is not an ES module).

import * as THREE from "three";

/** occt-import-js's result, as documented in its README (arrays may be typed arrays from our worker). */
export interface OcctMesh {
  name: string;
  color?: [number, number, number];
  brep_faces?: { first: number; last: number; color: [number, number, number] | null }[];
  attributes: {
    position: { array: ArrayLike<number> };
    normal?: { array: ArrayLike<number> };
  };
  index: { array: ArrayLike<number> };
}
export interface OcctNode {
  name: string;
  meshes: number[];
  children: OcctNode[];
}
export interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes: OcctMesh[];
  error?: string;
}

export interface OcctParams {
  linearUnit?: "millimeter" | "centimeter" | "meter" | "inch" | "foot";
  linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
  linearDeflection?: number;
  angularDeflection?: number;
}

export const DEFAULT_PARAMS: OcctParams = { linearUnit: "millimeter" };

const BASE = (import.meta.env?.BASE_URL ?? "/").replace(/\/?$/, "/");

/** Runs one import in a fresh worker and terminates it (OCCT keeps ~100 MB of heap alive). */
export function importBrep(
  format: "step" | "iges" | "brep",
  bytes: Uint8Array,
  signal?: AbortSignal,
  params: OcctParams = DEFAULT_PARAMS,
): Promise<OcctResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(`${BASE}cad/occt-worker.js`);
    const done = () => w.terminate();
    signal?.addEventListener("abort", () => {
      done();
      reject(new DOMException("Cancelled", "AbortError"));
    });
    w.onmessage = (ev: MessageEvent<OcctResult>) => {
      done();
      const r = ev.data;
      if (!r || !r.success) reject(new Error(r?.error || `OpenCascade could not read this ${format.toUpperCase()} file.`));
      else resolve(r);
    };
    w.onerror = (ev) => {
      done();
      reject(new Error(ev.message || "The OpenCascade worker failed to start."));
    };
    // Copy so the caller keeps its bytes (they may be re-used for a retry or the store).
    const copy = bytes.slice();
    w.postMessage({ format, buffer: copy, params }, [copy.buffer]);
  });
}

/** Counts for the status line. */
export function occtStats(r: OcctResult): { meshes: number; triangles: number; nodes: number } {
  let triangles = 0;
  for (const m of r.meshes) triangles += m.index.array.length / 3;
  let nodes = 0;
  const walk = (n: OcctNode) => {
    nodes++;
    n.children.forEach(walk);
  };
  walk(r.root);
  return { meshes: r.meshes.length, triangles, nodes };
}

const toF32 = (a: ArrayLike<number>) => (a instanceof Float32Array ? a : Float32Array.from(a));
const toIndex = (a: ArrayLike<number>) => (a instanceof Uint32Array ? a : Uint32Array.from(a));

export const DEFAULT_COLOR: [number, number, number] = [0.72, 0.74, 0.78];

/** One B-rep mesh as a three.js mesh with its own material (so it can be highlighted alone). */
export function occtMesh(m: OcctMesh): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(toF32(m.attributes.position.array), 3));
  if (m.attributes.normal) g.setAttribute("normal", new THREE.BufferAttribute(toF32(m.attributes.normal.array), 3));
  g.setIndex(new THREE.BufferAttribute(toIndex(m.index.array), 1));
  if (!m.attributes.normal) g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const c = m.color ?? DEFAULT_COLOR;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(c[0], c[1], c[2]),
    metalness: 0.15,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  // Faces with their own colour (a painted face in SolidWorks) get a material group each.
  const faces = m.brep_faces ?? [];
  if (faces.some((f) => f.color)) {
    const mats: THREE.MeshStandardMaterial[] = [mat];
    const byKey = new Map<string, number>();
    for (const f of faces) {
      let mi = 0;
      if (f.color) {
        const key = f.color.join(",");
        if (!byKey.has(key)) {
          byKey.set(key, mats.length);
          const fm = mat.clone();
          fm.color.setRGB(f.color[0], f.color[1], f.color[2]);
          mats.push(fm);
        }
        mi = byKey.get(key)!;
      }
      g.addGroup(f.first * 3, (f.last - f.first + 1) * 3, mi);
    }
    const mesh = new THREE.Mesh(g, mats);
    mesh.name = m.name || "Body";
    return mesh;
  }
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = m.name || "Body";
  return mesh;
}

/** Names OCCT gives bodies that carry no product name of their own. */
const GENERIC = /^(solid|shell|body|compound|face|mesh)?[ _-]?\d*$/i;

/** The STEP product structure as a three.js group tree, names kept. */
export function occtToObject(r: OcctResult, fileName = "Model"): THREE.Group {
  const build = (n: OcctNode, depth: number): THREE.Group => {
    const grp = new THREE.Group();
    grp.name = n.name || (depth === 0 ? fileName : "Component");
    for (const i of n.meshes) {
      const mesh = occtMesh(r.meshes[i]);
      // A node with exactly one mesh usually *is* that body: give the mesh the node's name.
      if (n.meshes.length === 1 && n.name && (!r.meshes[i].name || GENERIC.test(r.meshes[i].name))) mesh.name = n.name;
      grp.add(mesh);
    }
    for (const c of n.children) grp.add(build(c, depth + 1));
    return grp;
  };
  const root = build(r.root, 0);
  // occt wraps a single product in an unnamed root: unwrap it so the tree starts at the part.
  if (!r.root.name && r.root.meshes.length === 0 && root.children.length === 1) {
    const only = root.children[0];
    root.remove(only);
    return only as THREE.Group;
  }
  if (!r.root.name) root.name = fileName;
  return root;
}
