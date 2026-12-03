import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CameraPanel, cameraVideoConstraints, describe as describeCameraError } from "./CameraPanel";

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

  it("requests the rear camera on mobile without changing desktop constraints", () => {
    expect(cameraVideoConstraints(true)).toEqual({ facingMode: "environment" });
    expect(cameraVideoConstraints(false)).toEqual({ facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } });
  });

  it("gives native app users a clear Settings hint after camera access is refused", () => {
    expect(describeCameraError({ name: "NotAllowedError" }, "ios").detail).toMatch(/Open Settings.*Omega Star.*Camera/i);
    expect(describeCameraError({ name: "NotAllowedError" }, "android").detail).toMatch(/Open Settings.*Apps.*Omega Star.*Permissions.*Camera/i);
  });

  it("keeps mobile video inline and muted and offers a camera photo input", () => {
    const { container } = render(<CameraPanel onCode={() => {}} onClose={() => {}} />);
    const video = screen.getByLabelText("Camera picture") as HTMLVideoElement;
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(video.muted).toBe(true);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(input?.accept).toBe("image/*");
    expect(input?.getAttribute("capture")).toBe("environment");
  });
});
