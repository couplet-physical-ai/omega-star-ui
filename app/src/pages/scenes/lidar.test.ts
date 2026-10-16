import { describe, expect, it } from "vitest";
import { MAX_LIDAR_CSV_BYTES, MAX_LIDAR_POINTS, parseLidarCsv } from "./lidar";

const header = "t_s,x_m,y_m,z_m,ground";

function capture(count: number): string {
  const lines = [header];
  for (let i = 0; i < count; i++) lines.push(`${i / 10},${i},${-i},${i % 100},${i % 2}`);
  return lines.join("\n");
}

describe("recorded LiDAR CSV", () => {
  it("uses finite values from every valid row for sensor-frame/time bounds", async () => {
    const data = await parseLidarCsv(`${header}\n0.000,-42.588,-114.722,0.196,1\n0.5,1.25,2,-3,0\n`);
    expect(data).toMatchObject({ validCount: 2, invalidCount: 0, sampleStride: 1, hasGroundLabel: true,
      bounds: { t: { min: 0, max: 0.5 }, x: { min: -42.588, max: 1.25 },
        y: { min: -114.722, max: 2 }, z: { min: -3, max: 0.196 } } });
    expect(data.points).toEqual([
      { t_s: 0, x_m: -42.588, y_m: -114.722, z_m: 0.196, ground: true },
      { t_s: 0.5, x_m: 1.25, y_m: 2, z_m: -3, ground: false },
    ]);
  });

  it("accepts reordered required headers without ground, BOM and CRLF; point fields stay uniform", async () => {
    const data = await parseLidarCsv("\uFEFFz_m, y_m, x_m, t_s\r\n3,2,1,0\r\n-1,-2,-3,1e-3\r\n");
    expect(data.hasGroundLabel).toBe(false);
    expect(data.points).toEqual([
      { t_s: 0, x_m: 1, y_m: 2, z_m: 3, ground: null },
      { t_s: 0.001, x_m: -3, y_m: -2, z_m: -1, ground: null },
    ]);
    expect(data.invalidCount).toBe(0);
  });

  it("rejects missing, duplicate, unknown and oversized headers", async () => {
    for (const csv of ["", "t_s,x_m,y_m", "t_s,x_m,y_m,z_m,z_m", "t_s,x_m,y_m,z_m,unknown",
      `t_s,x_m,y_m,z_m,ground,\n0,1,2,3,1,`, `${"x".repeat(129)}\n0,1,2,3`]) {
      await expect(parseLidarCsv(csv)).rejects.toThrow(/header|requires/);
    }
  });

  it("counts blank, malformed, nonfinite, negative-time and invalid-label rows without poisoning the bounds", async () => {
    const rows = ["0,1,2,3,1", "", " ,2,3,4,1", "-0.01,1,2,3,0", "NaN,1,2,3,1",
      "1,Infinity,2,3,0", "1,2,-Infinity,3,1", "1,2,3,1e309,0", "1,2,3,4,maybe", "1,2,3", "2,4,5,6,0"];
    const data = await parseLidarCsv([header, ...rows].join("\n"));
    expect(data).toMatchObject({ validCount: 2, invalidCount: 9, bounds: {
      t: { min: 0, max: 2 }, x: { min: 1, max: 4 }, y: { min: 2, max: 5 }, z: { min: 3, max: 6 },
    } });
    expect(data.points.map((p) => p.ground)).toEqual([true, false]);
    const empty = await parseLidarCsv(`${header}\nNaN,1,2,3,1\n`);
    expect(empty).toMatchObject({ validCount: 0, invalidCount: 1, bounds: null, points: [] });
  });

  it("rejects CSV beyond 64 MiB before splitting or copying it", async () => {
    await expect(parseLidarCsv(`${header}\n${"x".repeat(MAX_LIDAR_CSV_BYTES)}`)).rejects.toThrow(/64 MiB/);
  });

  it("deterministically samples across the entire capture, not just the first 4,000 rows", async () => {
    const csv = capture(100_001);
    const first = await parseLidarCsv(csv), second = await parseLidarCsv(csv);
    expect(first).toMatchObject({ validCount: 100_001, invalidCount: 0,
      bounds: { t: { min: 0, max: 10_000 }, x: { min: 0, max: 100_000 },
        y: { min: -100_000, max: 0 }, z: { min: 0, max: 99 } } });
    expect(first.points.length).toBeLessThanOrEqual(MAX_LIDAR_POINTS);
    expect(first.points.length).toBeGreaterThan(1_000);
    expect(first.points[0].x_m).toBe(0);
    expect(first.points.at(-1)!.x_m).toBeGreaterThanOrEqual(100_000 - first.sampleStride);
    expect(first.points.every((p, i) => p.x_m === i * first.sampleStride)).toBe(true);
    expect(second).toEqual(first);
  });

  it("handles long invalid numeric tokens without catastrophic backtracking", async () => {
    const row = `0,${"9".repeat(900)}x,2,3,1\n`;
    const data = await parseLidarCsv(`${header}\n${row.repeat(8192)}`);
    expect(data).toMatchObject({ validCount: 0, invalidCount: 8192, points: [], bounds: null });
  });

  it("cooperatively stops parsing when the caller aborts", async () => {
    const ctl = new AbortController();
    const result = parseLidarCsv(capture(20_000), ctl.signal);
    ctl.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
});
