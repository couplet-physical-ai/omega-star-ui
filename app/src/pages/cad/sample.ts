// A built-in sample so the viewer is never empty: a small Fresnel-lens hive frame on two
// brackets, generated procedurally in millimetres with a real assembly tree.

import * as THREE from "three";

const R = 120; // hex cell circumradius, mm
const WALL = 9; // frame wall thickness, mm
const DEPTH = 40; // frame depth, mm
const SQ3 = Math.sqrt(3);

function hexPath(r: number, path: THREE.Path | THREE.Shape) {
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 3; // pointy top
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    if (k === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.closePath();
  return path;
}

function plateWithHoles(w: number, h: number, t: number, holes: [number, number, number][]) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, -h / 2);
  s.lineTo(w / 2, -h / 2);
  s.lineTo(w / 2, h / 2);
  s.lineTo(-w / 2, h / 2);
  s.closePath();
  for (const [x, y, r] of holes) {
    const p = new THREE.Path();
    p.absarc(x, y, r, 0, Math.PI * 2, true);
    s.holes.push(p);
  }
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 24 });
}

export const SAMPLE_NAME = "Sample — lens hive frame";

export function buildSample(): THREE.Group {
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa1ad, metalness: 0.55, roughness: 0.42, side: THREE.DoubleSide });
  const alu = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.35, roughness: 0.5, side: THREE.DoubleSide });
  const lens = new THREE.MeshPhysicalMaterial({
    color: 0xd7e9f2,
    metalness: 0,
    roughness: 0.08,
    transparent: true,
    opacity: 0.5,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const orange = new THREE.MeshStandardMaterial({ color: 0xff7212, metalness: 0.2, roughness: 0.5, side: THREE.DoubleSide });

  const root = new THREE.Group();
  root.name = SAMPLE_NAME;

  // Hive frame: 7 hex cells (axial radius 1).
  const frame = new THREE.Group();
  frame.name = "Hive frame";
  const lenses = new THREE.Group();
  lenses.name = "Lens panels";
  const ring = hexPath(R, new THREE.Shape()) as THREE.Shape;
  ring.holes.push(hexPath(R - WALL, new THREE.Path()) as THREE.Path);
  const ringGeo = new THREE.ExtrudeGeometry(ring, { depth: DEPTH, bevelEnabled: false });
  const lensShape = hexPath(R - WALL, new THREE.Shape()) as THREE.Shape;
  const lensGeo = new THREE.ExtrudeGeometry(lensShape, { depth: 3, bevelEnabled: false });
  const cy = 420;
  let n = 0;
  for (let r = -1; r <= 1; r++) {
    for (let q = -1; q <= 1; q++) {
      if (Math.abs(q + r) > 1) continue;
      n++;
      const x = SQ3 * R * (q + r / 2);
      const y = cy + 1.5 * R * r;
      const cell = new THREE.Mesh(ringGeo.clone(), alu.clone());
      cell.name = `Cell ${n}`;
      cell.position.set(x, y, 0);
      frame.add(cell);
      const panel = new THREE.Mesh(lensGeo.clone(), lens.clone());
      panel.name = `Fresnel lens ${n}`;
      panel.position.set(x, y, DEPTH / 2 - 1.5);
      // Concentric Fresnel grooves, drawn as thin rings on the panel's face.
      for (let k = 1; k <= 4; k++) {
        const groove = new THREE.Mesh(
          new THREE.RingGeometry(((R - WALL) * k) / 5.2 - 1.2, ((R - WALL) * k) / 5.2, 6 * 8),
          new THREE.MeshStandardMaterial({ color: 0xb6cfdc, roughness: 0.2, side: THREE.DoubleSide }),
        );
        groove.name = `Groove ${k}`;
        groove.position.z = 3.05;
        panel.add(groove);
      }
      lenses.add(panel);
    }
  }
  ringGeo.dispose();
  lensGeo.dispose();

  // Base rail and two L-brackets with bolt holes.
  const base = new THREE.Group();
  base.name = "Base";
  const rail = new THREE.Mesh(new THREE.BoxGeometry(640, 30, 120), steel.clone());
  rail.name = "Base rail";
  rail.position.set(0, 15, -25);
  base.add(rail);

  const brackets = new THREE.Group();
  brackets.name = "Mounting brackets";
  const fasteners = new THREE.Group();
  fasteners.name = "Fasteners";
  const boltGeo = new THREE.CylinderGeometry(4, 4, 34, 20);
  const headGeo = new THREE.CylinderGeometry(7.5, 7.5, 5, 6);
  for (const [side, x] of [["left", -SQ3 * R * 0.5], ["right", SQ3 * R * 0.5]] as const) {
    const br = new THREE.Group();
    br.name = `Bracket ${side}`;
    const foot = new THREE.Mesh(plateWithHoles(110, 70, 8, [[-32, 0, 5], [32, 0, 5]]), orange.clone());
    foot.name = "Foot plate";
    foot.rotation.x = -Math.PI / 2; // lay flat on the rail
    foot.position.set(x, 30, -43);
    const upright = new THREE.Mesh(plateWithHoles(110, 120, 8, [[-32, 30, 5], [32, 30, 5]]), orange.clone());
    upright.name = "Upright plate";
    upright.position.set(x, 30 + 60, -8); // against the frame's back face
    br.add(foot, upright);
    brackets.add(br);
    for (const dx of [-32, 32]) {
      const bolt = new THREE.Group();
      bolt.name = `Bolt M8 ${side} ${dx < 0 ? "A" : "B"}`;
      const shank = new THREE.Mesh(boltGeo, steel.clone());
      shank.name = "Shank";
      const head = new THREE.Mesh(headGeo, steel.clone());
      head.name = "Head";
      head.position.y = 17 + 2.5;
      bolt.add(shank, head);
      bolt.position.set(x + dx, 30 + 4, -43);
      fasteners.add(bolt);
    }
  }
  root.add(frame, lenses, base, brackets, fasteners);
  return root;
}
