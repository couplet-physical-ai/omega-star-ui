import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildSample, SAMPLE_NAME } from "../sample";

describe("the built-in sample", () => {
  it("is a real assembly tree in millimetres", () => {
    const s = buildSample();
    expect(s.name).toBe(SAMPLE_NAME);
    expect(s.children.map((c) => c.name)).toEqual(["Hive frame", "Lens panels", "Base", "Mounting brackets", "Fasteners"]);
    expect(s.children[0].children).toHaveLength(7); // 7 hex cells
    expect(s.children[4].children).toHaveLength(4); // 4 bolts
    s.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(s).getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(500);
    expect(size.x).toBeLessThan(800);
    expect(size.y).toBeGreaterThan(600);
  });
  it("gives every mesh its own material, so one part can be highlighted alone", () => {
    const mats = new Set<THREE.Material>();
    let meshes = 0;
    buildSample().traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !m.name.startsWith("Groove")) {
        meshes++;
        mats.add(m.material as THREE.Material);
      }
    });
    expect(mats.size).toBe(meshes);
  });
});
