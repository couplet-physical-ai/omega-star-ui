import { describe, expect, it } from "vitest";
import { boxSize, fitDistance, formatBox, formatDeltas, formatLength, formatMm, gridStep, measure, midpoint, sectionOffset, VIEWS } from "../measure";

describe("measure", () => {
  it("reports distance and per-axis deltas in mm", () => {
    const m = measure([0, 0, 0], [30, 40, 0]);
    expect(m.distance).toBeCloseTo(50);
    expect(m).toMatchObject({ dx: 30, dy: 40, dz: 0 });
  });
  it("converts scene units (glTF metres) to mm", () => {
    const m = measure([0, 0, 0], [0, 0, -0.25], 1000);
    expect(m.distance).toBeCloseTo(250);
    expect(m.dz).toBeCloseTo(250);
  });
  it("finds the midpoint for the label", () => {
    expect(midpoint([0, 2, 4], [2, 4, 8])).toEqual([1, 3, 6]);
  });
});

describe("formatMm", () => {
  it.each([
    [0.0123, "0.012 mm"],
    [12.345, "12.35 mm"],
    [250, "250.0 mm"],
    [1234.56, "1 234.6 mm"],
    [12500, "12.5 m"],
    [-3.5, "-3.50 mm"],
    [NaN, "–"],
  ])("%s → %s", (v, want) => expect(formatMm(v)).toBe(want));
});

describe("box readout", () => {
  it("is the size in mm, X × Y × Z", () => {
    const s = boxSize([-10, 0, -5], [10, 40, 5]);
    expect(s).toEqual([20, 40, 10]);
    expect(formatBox(s)).toBe("20.0 × 40.0 × 10.0 mm");
    expect(boxSize([0, 0, 0], [0.5, 0.25, 0.1], 1000)).toEqual([500, 250, 100]);
  });
});

describe("one unit per readout", () => {
  it("picks the unit from the largest axis and prints it once", () => {
    // The P3 model: 14.546 m long; the old readout mixed m and mm ("14.546 m × 5 468.4 × 6 065.8").
    expect(formatBox([14546, 5468.4, 6065.8])).toBe("14.5 × 5.5 × 6.1 m");
    expect(formatBox([88.3, 82.1, 17])).toBe("88.3 × 82.1 × 17.0 mm");
    expect(formatBox([1200, 400, 90])).toBe("1.20 × 0.40 × 0.09 m");
    expect(formatBox([450, 120, 8])).toBe("450 × 120 × 8 mm");
  });

  it("does the same for measure deltas and single lengths", () => {
    expect(formatDeltas({ dx: 800, dy: 860, dz: 1760 })).toBe("Δx 0.80 · Δy 0.86 · Δz 1.76 m");
    expect(formatDeltas({ dx: 3.2, dy: 0, dz: 12 })).toBe("Δx 3.2 · Δy 0.0 · Δz 12.0 mm");
    expect(formatLength(1240)).toBe("1.24 m");
    expect(formatLength(-42)).toBe("−42.0 mm");
  });
});

describe("section plane", () => {
  it("spans the box on the chosen axis, padded so the ends show the whole part", () => {
    const min: [number, number, number] = [0, -50, 10];
    const max: [number, number, number] = [100, 50, 20];
    expect(sectionOffset(min, max, "x", 0.5)).toBeCloseTo(50);
    expect(sectionOffset(min, max, "y", 0.5)).toBeCloseTo(0);
    expect(sectionOffset(min, max, "z", 0)).toBeLessThan(10);
    expect(sectionOffset(min, max, "z", 1)).toBeGreaterThan(20);
    expect(sectionOffset(min, max, "x", 7)).toBe(sectionOffset(min, max, "x", 1));
  });
});

describe("camera fit", () => {
  it("backs off further for a narrower view and a wider aspect never brings it closer than the vertical fit", () => {
    const wide = fitDistance(100, 35, 2);
    const tall = fitDistance(100, 35, 0.5);
    expect(tall).toBeGreaterThan(wide);
    // the sphere fits: radius / sin(halfFov) with margin
    expect(wide).toBeCloseTo((100 * 1.15) / Math.sin((35 * Math.PI) / 360), 5);
  });
  it("standard views are unit vectors", () => {
    for (const v of Object.values(VIEWS)) expect(Math.hypot(...v)).toBeCloseTo(1);
  });
});

describe("grid step", () => {
  it("picks 1/2/5 × 10^n", () => {
    expect(gridStep(120)).toBe(10);
    expect(gridStep(240)).toBe(20);
    expect(gridStep(600)).toBe(50);
    expect(gridStep(1.2)).toBeCloseTo(0.1);
  });
});
