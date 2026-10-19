import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setDevProxy } from "../../omega/connect";
import type { RecentScan } from "./sitesData";
import type { PageProps } from "../types";
import CommissionPage, { recentGroups } from "./CommissionPage";

function props(): PageProps {
  return {
    tab: { id: "t-cm", page: { kind: "deploy.commission" }, title: "Commission", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "deployment", name: "Deployment", icon: "truck", color: "blue", lifecycle: "03", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

afterEach(() => {
  cleanup();
  setDevProxy(null);
});

describe("deploy.commission where nothing can scan", () => {
  it("says so once, with the way out, and shows no steps or dead scan controls", () => {
    render(<CommissionPage {...props()} />);
    const line = screen.getByRole("alert");
    expect(line.textContent).toContain("Can't commission here");
    within(line).getByRole("button", { name: /Open the web app ↗/ });
    // One line, not a header badge too.
    expect(document.body.textContent?.match(/commission (here|in this browser)/gi)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Scan with camera/ })).toBeNull();
    expect(screen.queryByLabelText("P3 label code")).toBeNull();
    expect(screen.queryByText("Find slot")).toBeNull();
  });
});

describe("deploy.commission where scanning works", () => {
  it("leads with the four steps and the camera", () => {
    setDevProxy({ enabled: true, omegastar: "127.0.0.1:8080", ems: [], writes: true } as Parameters<typeof setDevProxy>[0]);
    render(<CommissionPage {...props()} />);
    expect(screen.queryByRole("alert")).toBeNull();
    const cam = screen.getByRole("button", { name: /Scan with camera/ });
    expect((cam as HTMLButtonElement).disabled).toBe(false);
    for (const step of ["Scan", "Find slot", "Add to site", "Online"]) screen.getAllByText(step);
  });
});

describe("recent scans", () => {
  const scan = (over: Partial<RecentScan["row"]> = {}): RecentScan =>
    ({
      row: { id: "p1", serial: "P3-SIM-0101", serialId: "s1", siteId: "site-1", status: "enrolled", qr: "exowatt://p3-v0-5-1-20261015-P3-SIM-0101", scenario: null, lastScan: { at: "2026-10-19T10:00:00Z", operator: null }, ...over },
      site: { id: "site-1", name: "Austin Lighthouse", code: "AUS-1" },
      slot: null,
    }) as unknown as RecentScan;

  it("hands a row's code and serial to the page", () => {
    const pick = vi.fn();
    const [g] = recentGroups([scan()], [], () => false, pick, () => "");
    expect(g.label).toBe("Austin Lighthouse");
    g.rows[0].onOpen?.({} as never);
    expect(pick).toHaveBeenCalledWith("exowatt://p3-v0-5-1-20261015-P3-SIM-0101", "P3-SIM-0101");
  });
});
