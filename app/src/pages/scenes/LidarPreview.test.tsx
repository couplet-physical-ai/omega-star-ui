import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LidarPreview, niceStep } from "./LidarPreview";

afterEach(cleanup);

describe("recorded LiDAR preview", () => {
  it("draws the scan from above with numbered axes, a scale bar and a height legend", async () => {
    render(<LidarPreview text={"t_s,x_m,y_m,z_m,ground\n0,-42,-114,0.2,1\n0.5,-41,-113,0.3,0\n"} />);
    await screen.findByText("2 points · under 1 s");
    const plot = screen.getByRole("img", { name: /3D scan seen from above, in metres: x -42 to -41, y -114 to -113/ });
    expect(plot.querySelectorAll("circle")).toHaveLength(2);
    expect(plot.querySelectorAll(".lidar-axes text").length).toBeGreaterThan(4);
    expect(plot.querySelector(".lidar-scale text")?.textContent).toBe("0.2 m");
    expect(screen.getByText("Height")).toBeTruthy();
    expect(screen.getByText("0.2 m", { selector: ".lidar-legend-min" })).toBeTruthy();
    expect(screen.getByText(/not a map/)).toBeTruthy();
    expect(screen.getByText(/simulator label, not a measured classification/)).toBeTruthy();
  });

  it("picks round tick steps", () => {
    expect([niceStep(100), niceStep(37), niceStep(1), niceStep(0)]).toEqual([20, 5, 0.2, 1]);
  });

  it("makes invalid headers accessible without drawing a cloud", async () => {
    render(<LidarPreview text={"latitude,longitude,z\n1,2,3"} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't draw this scan.*requires/);
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("height colours", () => {
  it("spread over the 2nd–98th percentile so one tall object doesn't flatten the ground", async () => {
    const { heightDomain } = await import("./LidarPreview");
    const pts = Array.from({ length: 100 }, (_, i) => ({ z_m: i < 99 ? i / 100 : 50 }));
    expect(heightDomain(pts, { min: 0, max: 50 })).toEqual({ min: 0.02, max: 0.97, clipped: true });
    expect(heightDomain(pts.slice(0, 5), { min: 0, max: 1 })).toEqual({ min: 0, max: 1, clipped: false });
  });
});
