// Bytes → a three.js object tree, for every format the viewer opens.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { baseName, detectFormat, formatInfo, occtFormat, type CadFormat } from "./formats";
import { importBrep, occtStats, occtToObject } from "./occt";
import { MissingFiles, type Resolve } from "./sidecars";

export interface LoadedModel {
  object: THREE.Object3D;
  format: CadFormat;
  mmPerUnit: number;
  unitsAssumed: boolean;
  stats: { meshes: number; triangles: number };
}

export interface LoadOptions {
  signal?: AbortSignal;
  onStage?(stage: string): void;
  /** Fetch a file next to the model (a .gltf's .bin and textures): a folder on desktop, picked files in a browser. */
  resolve?: Resolve;
}

export const defaultMaterial = () =>
  new THREE.MeshStandardMaterial({ color: 0xb8bcc6, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });

function countTriangles(o: THREE.Object3D) {
  let meshes = 0;
  let triangles = 0;
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles) };
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);

export async function loadModel(bytes: Uint8Array, name: string, opts: LoadOptions = {}): Promise<LoadedModel> {
  const format = detectFormat(name, bytes);
  if (!format) throw new Error(`${baseName(name)}: not a format this viewer opens (STEP, IGES, BREP, STL, glTF, OBJ).`);
  const info = formatInfo(format);
  const title = baseName(name).replace(/\.[^.]+$/, "");
  let object: THREE.Object3D;

  if (info.brep) {
    opts.onStage?.(`Tessellating ${info.label} with OpenCascade…`);
    const r = await importBrep(occtFormat(format), bytes, opts.signal);
    opts.onStage?.("Building meshes…");
    object = occtToObject(r, title);
    const s = occtStats(r);
    return { object, format, mmPerUnit: info.mmPerUnit, unitsAssumed: info.unitsAssumed, stats: { meshes: s.meshes, triangles: s.triangles } };
  }

  opts.onStage?.(`Reading ${info.label}…`);
  if (format === "stl") {
    const g = new STLLoader().parse(bytes.slice().buffer);
    if (!g.attributes.normal) g.computeVertexNormals();
    const colored = !!g.attributes.color;
    const mat = defaultMaterial();
    if (colored) mat.vertexColors = true;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = title;
    object = new THREE.Group();
    object.name = title;
    object.add(mesh);
  } else if (format === "obj") {
    const grp = new OBJLoader().parse(text(bytes));
    grp.name = title;
    grp.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh) {
        m.material = defaultMaterial();
        if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
      }
    });
    object = grp;
  } else {
    object = await loadGltf(bytes, format, opts);
    object.name = title;
  }
  return { object, format, mmPerUnit: info.mmPerUnit, unitsAssumed: info.unitsAssumed, stats: countTriangles(object) };
}

async function loadGltf(bytes: Uint8Array, format: CadFormat, opts: LoadOptions): Promise<THREE.Object3D> {
  const manager = new THREE.LoadingManager();
  const blobs: string[] = [];
  if (format === "gltf") {
    // External buffers/images: read them up front through the resolver and hand the loader blob URLs.
    const map = await sidecarUrls(sidecarUris(bytes), opts.resolve, blobs);
    if (map.size)
      manager.setURLModifier((url) => {
        for (const [u, blob] of map) if (url === u || url.endsWith("/" + u)) return blob;
        return url;
      });
  }
  try {
    const loader = new GLTFLoader(manager);
    const data: ArrayBuffer | string = format === "glb" ? bytes.slice().buffer : text(bytes);
    const gltf = await loader.parseAsync(data, "");
    const root = gltf.scene;
    root.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh) {
        // Clone shared materials so highlighting one part does not light up every copy.
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.side = THREE.DoubleSide;
      }
    });
    return root;
  } finally {
    // Textures are uploaded once decoded; keep blob URLs only for the parse.
    setTimeout(() => blobs.forEach((u) => URL.revokeObjectURL(u)), 10000);
  }
}

/** The relative URIs a .gltf's buffers and images point at (not data:, blob: or web URLs). */
export function sidecarUris(bytes: Uint8Array): string[] {
  const json = JSON.parse(text(bytes)) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  const uris = [...(json.buffers ?? []), ...(json.images ?? [])].map((x) => x.uri).filter((u): u is string => !!u && !/^(data:|blob:|https?:)/.test(u));
  return [...new Set(uris)];
}

/** URI → blob URL for every sidecar; throws `MissingFiles` naming each one that couldn't be read. */
async function sidecarUrls(uris: string[], resolve: Resolve | undefined, blobs: string[]) {
  const map = new Map<string, string>();
  const missing: string[] = [];
  for (const u of uris) {
    const b = resolve ? await resolve(decodeURIComponent(u)).catch(() => null) : null;
    if (!b) missing.push(decodeURIComponent(u));
    else map.set(u, URL.createObjectURL(new Blob([b.slice().buffer])));
  }
  blobs.push(...map.values());
  if (missing.length) {
    blobs.forEach((u) => URL.revokeObjectURL(u));
    throw new MissingFiles(missing);
  }
  return map;
}
