import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LidarPreview } from "./LidarPreview";

afterEach(cleanup);

describe("recorded LiDAR preview", () => {
  it("shows a plan-view, finite axis/time extents and honest provenance/sample labels", async () => {
    render(<LidarPreview text={"t_s,x_m,y_m,z_m,ground\n0,-42,-114,0.2,1\n0.5,-41,-113,0.3,0\n"} />);
    await screen.findByText(/2 valid points, 0 invalid rows/);
    const plot = screen.getByRole("img", { name: /recorded sensor-frame LiDAR XY plan view in metres/i });
    expect(plot.querySelectorAll("circle")).toHaveLength(2);
    expect(screen.getByText(/showing 2 sampled points \(one per 1 valid row\)/)).toBeTruthy();
    expect(screen.getByText(/x: -42 to -41 m; y: -114 to -113 m/)).toBeTruthy();
    expect(screen.getByText(/Capture time: 0 to 0.50 s/)).toBeTruthy();
    expect(screen.getByText(/simulator-provided label, not a measured ground classification/)).toBeTruthy();
    expect(screen.getByText(/not a georeferenced map or an engineering-accuracy survey/)).toBeTruthy();
  });

  it("makes invalid headers accessible without drawing a cloud", async () => {
    render(<LidarPreview text={"latitude,longitude,z\n1,2,3"} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/LiDAR preview unavailable.*requires/);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
