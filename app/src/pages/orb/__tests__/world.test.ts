import * as THREE from "three";
import { describe, expect, it } from "vitest";
import ir from "../fixtures/ir-go2-office.json";
import { addressOf, geomMesh, worldToObject, type IrWorld } from "../world";

describe("world graph → preview", () => {
  it("draws the go2-office site, its fixtures and the dog (real `orb ir` output)", () => {
    const { object, stats } = worldToObject(ir as unknown as IrWorld);
    expect(stats).toMatchObject({ sites: 1, zones: 3, fixtures: 4, items: 1 }); // calf-L-0042 is inside go2-01; calf-L-0043 was removed
    expect(stats.geoms).toBeGreaterThan(10);
    object.updateMatrixWorld(true);
    const bench = object.getObjectByName("fixture bench")!;
    expect(addressOf(bench.children[0])).toBe("site.austin_office.fixture.bench");
    const box = new THREE.Box3().setFromObject(bench);
    // bench: 1.8 × 0.8 × 0.75 m at [1.8, 2.2, 0], resting on the floor (Z up)
    expect(box.min.z).toBeCloseTo(0);
    expect(box.max.z).toBeCloseTo(0.75);
    expect((box.min.x + box.max.x) / 2).toBeCloseTo(1.8);
    const dog = object.getObjectByName("item go2-01")!;
    expect(dog.position.toArray()).toEqual([1.5, 0.5, 0.3]);
    expect(dog.getObjectByName("link FL_calf")).toBeTruthy();
  });
  it("turns Orb cylinders (Z axis) into three cylinders the same way round", () => {
    const { mesh } = geomMesh({ shape: "cylinder", radius: 0.1, length: 1 });
    mesh.updateMatrixWorld(true);
    const s = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
    expect(s.z).toBeCloseTo(1);
    expect(s.x).toBeCloseTo(0.2);
  });
  it("marks mesh geoms as placeholders", () => {
    expect(geomMesh({ shape: "mesh", file: "meshes/go2/base_0.obj" }).placeholder).toBe(true);
  });
});
