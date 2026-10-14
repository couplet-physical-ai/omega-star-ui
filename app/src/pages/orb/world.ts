// The world graph (`orb ir`, SI units, Z up, quat = [w, x, y, z]) as simple three.js boxes for the
// preview: the site floor, zones, fixtures' primitive geoms, and items (assemblies as their
// links' primitive geoms, or a marker per link where the geometry is a mesh file).

import * as THREE from "three";

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

export interface IrGeom {
  role?: string;
  shape: "box" | "sphere" | "cylinder" | "capsule" | "mesh" | string;
  pos?: V3;
  quat?: Q4;
  size?: V3;
  radius?: number;
  length?: number;
  file?: string;
  color?: number[];
}
export interface IrLink {
  name: string;
  parent: string | null;
  pos?: V3;
  quat?: Q4;
  geoms?: IrGeom[];
}
export interface IrWorld {
  sites?: Record<
    string,
    {
      pos?: V3;
      floor?: [number, number];
      zones?: Record<string, { pos?: V3; size?: [number, number]; color?: number[] }>;
      fixtures?: Record<string, { pos?: V3; quat?: Q4; geoms?: IrGeom[] }>;
    }
  >;
  items?: Record<string, { of?: string; kind?: string; pos?: V3; quat?: Q4; installed_in?: string | null; stage?: string; location?: string | null }>;
  assemblies?: Record<string, { links?: IrLink[] }>;
  parts?: Record<string, { geoms?: IrGeom[]; visual?: IrGeom[]; collision?: IrGeom[] }>;
}

export interface WorldStats {
  sites: number;
  zones: number;
  fixtures: number;
  items: number;
  geoms: number;
  placeholders: number;
}

const quat = (q?: Q4) => (q ? new THREE.Quaternion(q[1], q[2], q[3], q[0]) : new THREE.Quaternion());
const vec = (p?: V3) => (p ? new THREE.Vector3(p[0], p[1], p[2]) : new THREE.Vector3());
const rgb = (c: number[] | undefined, fallback: number) =>
  c && c.length >= 3 ? new THREE.Color(c[0], c[1], c[2]) : new THREE.Color(fallback);

function mat(color: THREE.Color, opacity = 1) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.7,
    metalness: 0.05,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
  });
}

/** Address of an element, kept on its group so a click can say what it is. */
export function addressOf(o: THREE.Object3D | null): string | null {
  for (let p = o; p; p = p.parent) if (typeof p.userData.orb === "string") return p.userData.orb;
  return null;
}

/** One geom; mesh files become a small placeholder (the preview does not load meshes). */
export function geomMesh(g: IrGeom, fallback = 0xb8bcc6): { mesh: THREE.Mesh; placeholder: boolean } {
  let geo: THREE.BufferGeometry;
  let placeholder = false;
  const rot = new THREE.Quaternion();
  switch (g.shape) {
    case "box": {
      const s = g.size ?? [0.1, 0.1, 0.1];
      geo = new THREE.BoxGeometry(s[0], s[1], s[2]);
      break;
    }
    case "sphere":
      geo = new THREE.SphereGeometry(g.radius ?? 0.05, 24, 16);
      break;
    case "cylinder":
    case "capsule": {
      const r = g.radius ?? 0.05;
      const l = g.length ?? 0.1;
      geo = g.shape === "capsule" ? new THREE.CapsuleGeometry(r, l, 6, 16) : new THREE.CylinderGeometry(r, r, l, 24);
      rot.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2); // three's cylinders run along Y; MuJoCo/Orb along Z
      break;
    }
    default:
      geo = new THREE.BoxGeometry(0.04, 0.04, 0.04);
      placeholder = true;
  }
  const mesh = new THREE.Mesh(geo, mat(rgb(g.color, fallback), placeholder ? 0.6 : 1));
  mesh.name = placeholder ? `${g.role ?? "visual"} mesh ${g.file?.split("/").pop() ?? ""}`.trim() : `${g.role ?? "geom"} ${g.shape}`;
  mesh.position.copy(vec(g.pos));
  mesh.quaternion.copy(quat(g.quat)).multiply(rot);
  return { mesh, placeholder };
}

export function worldToObject(ir: IrWorld): { object: THREE.Group; stats: WorldStats } {
  const stats: WorldStats = { sites: 0, zones: 0, fixtures: 0, items: 0, geoms: 0, placeholders: 0 };
  const root = new THREE.Group();
  root.name = "World";
  const add = (parent: THREE.Object3D, g: IrGeom, fallback?: number) => {
    const { mesh, placeholder } = geomMesh(g, fallback);
    parent.add(mesh);
    stats.geoms++;
    if (placeholder) stats.placeholders++;
  };

  for (const [sname, site] of Object.entries(ir.sites ?? {})) {
    stats.sites++;
    const sg = new THREE.Group();
    sg.name = `site ${sname}`;
    sg.userData.orb = `site.${sname}`;
    sg.position.copy(vec(site.pos));
    if (site.floor) {
      const floor = new THREE.Mesh(new THREE.BoxGeometry(site.floor[0], site.floor[1], 0.02), mat(new THREE.Color(0xe9e7e2)));
      floor.name = "floor";
      floor.position.z = -0.01;
      sg.add(floor);
    }
    for (const [zname, z] of Object.entries(site.zones ?? {})) {
      stats.zones++;
      const size = z.size ?? [1, 1];
      const zone = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], 0.006), mat(rgb(z.color, 0xff7212), 0.45));
      zone.name = `zone ${zname}`;
      zone.userData.flat = true;
      zone.userData.orb = `site.${sname}.zone.${zname}`;
      zone.position.copy(vec(z.pos)).setZ((z.pos?.[2] ?? 0) + 0.012); // clear of the floor: no depth fighting at room scale
      sg.add(zone);
    }
    for (const [fname, f] of Object.entries(site.fixtures ?? {})) {
      stats.fixtures++;
      const fg = new THREE.Group();
      fg.name = `fixture ${fname}`;
      fg.userData.orb = `site.${sname}.fixture.${fname}`;
      fg.position.copy(vec(f.pos));
      fg.quaternion.copy(quat(f.quat));
      for (const g of f.geoms ?? []) add(fg, g);
      sg.add(fg);
    }
    root.add(sg);
  }

  for (const [iname, item] of Object.entries(ir.items ?? {})) {
    if (item.installed_in) continue; // drawn as part of the item it is in
    stats.items++;
    const ig = new THREE.Group();
    ig.name = `item ${iname}`;
    ig.userData.orb = `item.${iname}`;
    ig.position.copy(vec(item.pos));
    ig.quaternion.copy(quat(item.quat));
    const asm = item.kind === "assembly" && item.of ? ir.assemblies?.[item.of] : undefined;
    if (asm?.links?.length) {
      const frames = new Map<string, THREE.Group>();
      for (const l of asm.links) {
        const lg = new THREE.Group();
        lg.name = `link ${l.name}`;
        lg.position.copy(vec(l.pos));
        lg.quaternion.copy(quat(l.quat));
        frames.set(l.name, lg);
        (l.parent ? (frames.get(l.parent) ?? ig) : ig).add(lg);
        const geoms = l.geoms ?? [];
        const prims = geoms.filter((g) => g.shape !== "mesh");
        // Prefer collision primitives; a link with only mesh visuals gets one marker.
        if (prims.length) prims.forEach((g) => add(lg, g, 0xff7212));
        else if (geoms.length) add(lg, { ...geoms[0], pos: [0, 0, 0] }, 0xff7212);
      }
    } else {
      const part = item.of ? ir.parts?.[item.of] : undefined;
      const geoms = part?.geoms ?? [...(part?.collision ?? []), ...(part?.visual ?? [])];
      const prims = geoms.filter((g) => g.shape !== "mesh");
      if (prims.length) prims.forEach((g) => add(ig, g, 0xff7212));
      else add(ig, { shape: "mesh", color: [1, 0.447, 0.07] });
    }
    root.add(ig);
  }
  return { object: root, stats };
}
