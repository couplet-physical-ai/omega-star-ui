import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CameraPanel } from "./CameraPanel";

const css = readFileSync(resolve(__dirname, "commission.css"), "utf8");

afterEach(cleanup);

describe("CameraPanel without a camera (#43)", () => {
  it("says so, hides the empty picture and offers a photo instead", async () => {
    render(<CameraPanel onCode={() => {}} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/camera/i);
    expect((screen.getByLabelText("Camera picture") as HTMLVideoElement).hidden).toBe(true);
    expect(screen.getByText(/Take a photo instead/)).toBeTruthy();
  });

  it("the stylesheet lets [hidden] win over the video's display rule", () => {
    expect(css).toMatch(/\.cm-cam-view video\[hidden\]\s*\{\s*display:\s*none/);
  });
});
