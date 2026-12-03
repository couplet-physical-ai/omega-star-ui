// Settings › Connections in the web app: this server signed in by SSO with a working Test and no key fields,
// the site through the relay (no dead Set up), Scans that save; and the one settings store a browser keeps.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../../omega/connect", async (orig) => ({ ...(await orig<typeof import("../../omega/connect")>()), request: calls.request }));
vi.mock("../../omega/data", async (orig) => ({
  ...(await orig<typeof import("../../omega/data")>()),
  useOsStatus: () => ({ signedIn: true, account: { name: "Ada Lovelace", email: "ada@exowatt.com", personId: "p1" } }),
}));

import { ConnectionsSection } from "./ConnectionsSection";
import { ConnectError } from "../../omega/connect";
import { agentApi } from "../agent/api";
import { omega } from "../../omega";

afterEach(() => {
  cleanup();
  calls.request.mockReset();
  vi.doUnmock("../../omega/platform");
  vi.resetModules();
});

describe("Settings › Connections in the web app", () => {
  it("is this server signed in by SSO, with a Test that asks it once and no key to paste", async () => {
    calls.request.mockResolvedValue({ status: 200, body: [], contentType: "application/json", ms: 12 });
    const { container } = render(<ConnectionsSection web />);
    expect(await screen.findByText("Connected as Ada Lovelace")).toBeTruthy();
    expect(screen.getByText(/This is the Omegastar server at .*signed in with your Exowatt Google account; a browser never keeps a key/)).toBeTruthy();
    expect(screen.queryByText("Server and key")).toBeNull();
    expect(screen.queryByLabelText("Key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Working. Answered in 12 ms.")).toBeTruthy();
    expect(calls.request).toHaveBeenCalledWith("omegastar", "GET", "/api/v1/sites?limit=1");
    // A failure is a plain line in the error colour, never a tinted box.
    calls.request.mockRejectedValue(new ConnectError({ status: 401, code: "unauthorized", message: "sign in again" }));
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    const bad = await screen.findByRole("alert");
    expect(bad.className).toContain("cx-bad");
    expect(container.querySelector(".ag-callout")).toBeNull();
  });

  it("says the site goes through the site relay, and offers no Set up it couldn't keep", async () => {
    render(<ConnectionsSection web />);
    expect(await screen.findByText("Through the site relay")).toBeTruthy();
    expect(screen.getByText(/Commission and Sites go through the site relay/)).toBeTruthy();
    expect(screen.getByText(/needs the site network, so it is set up in the Omega Star desktop app/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    expect(screen.queryByLabelText("Address")).toBeNull();
  });

  it("keeps your name on scans and the fallback location, read by Commission from the same store", async () => {
    localStorage.clear();
    render(<ConnectionsSection web />);
    const name = await screen.findByLabelText("Your name on scans");
    fireEvent.change(name, { target: { value: "ada@exowatt.com" } });
    fireEvent.blur(name);
    const lat = screen.getByLabelText("Latitude");
    fireEvent.change(lat, { target: { value: "30.2672" } });
    fireEvent.blur(lat);
    await waitFor(async () => expect((await agentApi.settings()).commission).toMatchObject({ operator: "ada@exowatt.com", gps: { lat: 30.2672 } }));
    expect((await omega.settings.get()).commission.operator).toBe("ada@exowatt.com");
    expect(localStorage.getItem("omega-star.settings.v1")).toContain("ada@exowatt.com");
  });

  it("the desktop app keeps its own cards: the key fields and Set up", async () => {
    render(<ConnectionsSection web={false} />);
    expect(await screen.findByText("Server and key")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
  });

  it("mobile hides direct site configuration and routes Commission and Sites through the relay", async () => {
    vi.resetModules();
    vi.doMock("../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../omega/platform")>("../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, directSiteEms: false } };
    });
    const { ConnectionsSection: MobileConnectionsSection } = await import("./ConnectionsSection");

    render(<MobileConnectionsSection />);

    expect(await screen.findByText("Through the site relay")).toBeTruthy();
    expect(screen.getByText(/On mobile, Commission and Sites go through the site relay/)).toBeTruthy();
    expect(screen.getByText(/isn't available in the mobile app/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    expect(screen.queryByLabelText("Address")).toBeNull();
  });
});

describe("the browser's one settings store", () => {
  it("survives a reload: what agentApi saves is read back from localStorage", async () => {
    localStorage.clear();
    await act(async () => void (await agentApi.setSettings({ commission: { operator: "grace@exowatt.com" } })));
    vi.resetModules();
    const again = await import("../agent/api");
    expect((await again.agentApi.settings()).commission.operator).toBe("grace@exowatt.com");
    const fresh = await import("../../omega");
    expect((await fresh.omega.settings.get()).commission.operator).toBe("grace@exowatt.com");
  });
});
