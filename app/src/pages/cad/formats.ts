// What kind of CAD/mesh file a name or its first bytes say it is, and what that implies
// (which loader, which units). Pure: no three.js, no DOM, so it is unit-tested directly.

export type CadFormat = "step" | "iges" | "brep" | "stl" | "glb" | "gltf" | "obj";

export interface FormatInfo {
  format: CadFormat;
  label: string;
  /** Tessellated in the OpenCascade worker (B-rep formats) rather than a three.js loader. */
  brep: boolean;
  /** Millimetres per file unit. STEP/IGES are tessellated in mm; glTF is metres by spec. */
  mmPerUnit: number;
  /** True when the file says nothing about units and mm is an assumption. */
  unitsAssumed: boolean;
}

const INFO: Record<CadFormat, FormatInfo> = {
  step: { format: "step", label: "STEP", brep: true, mmPerUnit: 1, unitsAssumed: false },
  iges: { format: "iges", label: "IGES", brep: true, mmPerUnit: 1, unitsAssumed: false },
  brep: { format: "brep", label: "BREP", brep: true, mmPerUnit: 1, unitsAssumed: true },
  stl: { format: "stl", label: "STL", brep: false, mmPerUnit: 1, unitsAssumed: true },
  obj: { format: "obj", label: "OBJ", brep: false, mmPerUnit: 1, unitsAssumed: true },
  glb: { format: "glb", label: "glTF binary", brep: false, mmPerUnit: 1000, unitsAssumed: false },
  gltf: { format: "gltf", label: "glTF", brep: false, mmPerUnit: 1000, unitsAssumed: false },
};

const BY_EXT: Record<string, CadFormat> = {
  step: "step",
  stp: "step",
  p21: "step",
  iges: "iges",
  igs: "iges",
  brep: "brep",
  brp: "brep",
  stl: "stl",
  glb: "glb",
  gltf: "gltf",
  obj: "obj",
};

/** Extensions the open dialog and the file input accept. */
export const EXTENSIONS = ["step", "stp", "iges", "igs", "brep", "brp", "stl", "glb", "gltf", "obj"];
export const ACCEPT = EXTENSIONS.map((e) => "." + e).join(",");

export function formatInfo(f: CadFormat): FormatInfo {
  return INFO[f];
}

export function extOf(name: string): string {
  const base = baseName(name);
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
}

/** The file name of a path with either separator (Windows paths come from the dialog too). */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** The directory part of a path, keeping its separator style; "" when there is none. */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(0, i) : "";
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < Math.min(to, bytes.length); i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Sniff the content: wins over a wrong extension, decides when there is none. */
export function sniff(bytes: Uint8Array): CadFormat | null {
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === "glTF") return "glb";
  const head = ascii(bytes, 0, 2048).replace(/^﻿/, "");
  const t = head.trimStart();
  if (/^ISO-10303-21\s*;/.test(t)) return "step";
  if (/^DBRep_DrawableShape/.test(t) || /^CASCADE Topology/.test(t)) return "brep";
  if (t.startsWith("{") && /"asset"\s*:/.test(head)) return "gltf";
  // IGES: 80-column records whose column 73 is the section letter, starting with S (start).
  const firstLine = head.split(/\r?\n/)[0] ?? "";
  if (firstLine.length >= 73 && firstLine[72] === "S" && /^S\s*0*1$/.test(firstLine.slice(72, 80).trim())) return "iges";
  // Binary STL: an 80-byte header, a triangle count, 50 bytes per triangle.
  if (bytes.length >= 84) {
    const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + n * 50 === bytes.length) return "stl";
  }
  if (/^solid\b/.test(t) && /\bfacet\b/.test(head)) return "stl";
  // Comment and blank lines, then a keyword; the alternatives can't both match a line (no backtracking blow-up).
  if (/^(?:#[^\n]*\n|[ \t\r]*\n)*[ \t]*(?:v|vn|vt|o|g|mtllib|f)\s/m.test(head) && /^v\s+-?[\d.]/m.test(head)) return "obj";
  return null;
}

/** Name first (cheap, explicit); bytes when given decide ambiguous or wrong cases. */
export function detectFormat(name: string, bytes?: Uint8Array): CadFormat | null {
  const byName = BY_EXT[extOf(name)] ?? null;
  const byBytes = bytes ? sniff(bytes) : null;
  if (byBytes && byName && byBytes !== byName) {
    // An ASCII STL named .obj, or a STEP named .txt: trust the content. A binary STL header can
    // collide by chance with nothing else, so content wins everywhere.
    return byBytes;
  }
  return byName ?? byBytes;
}

/** The occt-import-js format string for a B-rep format. */
export function occtFormat(f: CadFormat): "step" | "iges" | "brep" {
  if (f === "step" || f === "iges" || f === "brep") return f;
  throw new Error(`${f} is not a B-rep format`);
}
