// The admin portal end to end over the in-memory server (dev/mockServer): who sees what and why, toggles that
// ensure then write the audience's overlay, People/Plugins/History writes, and who gets the portal at all.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformMe } from "../types";

const who = vi.hoisted(() => ({ me: null as PlatformMe | null }));
vi.mock("../layout/hooks", async (orig) => ({ ...(await orig<typeof import("../layout/hooks")>()), useMe: () => who.me }));

import { ConnectError } from "../../omega/connect";
import { parseDeepLink, parseWebPath } from "../../shell/deepLink";
import { setPlatformTransport } from "../api";
import { customizeState, stopCustomize } from "../customize/state";
import { currentLayout } from "../layout/hooks";
import { layoutStore, syncSessionOverlay } from "../layout/store";
import AdminPage from "./AdminPage";
import { mockServer, meOf, type MockServer } from "./dev/mockServer";
import { AdminHost, AdminRow } from "./index";
import { isAdminLink, requestAdmin, resetAdminRoute } from "./route";

function serve(opts: Parameters<typeof mockServer>[0] = {}): MockServer {
  const s = mockServer(opts);
  setPlatformTransport(s.handle);
  return s;
}

const writes = (s: MockServer) => s.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path.replace("/api/v1/platform", "")}`);
const lastBody = (s: MockServer) => s.calls.filter((c) => c.method !== "GET").at(-1)?.body as { ops: unknown[] };
const eye = (name: RegExp) => screen.findByRole("button", { name });
const rowOf = (el: HTMLElement) => el.closest(".adm-line") as HTMLElement;
const hide = (target: string) => ({ op: "hide", target });
const navHidden = (page: string) => currentLayout().spaces.flatMap((sp) => sp.nav).find((n) => n.page === page)?.hidden;

afterEach(() => {
  cleanup();
  act(() => stopCustomize());
  layoutStore.setSessionOverlay(null);
  vi.restoreAllMocks();
  setPlatformTransport(null);
  resetAdminRoute();
  who.me = null;
});

describe("admin portal", () => {
  it("Visibility shows where each state comes from, and a toggle ensures then writes that audience's overlay", async () => {
    const s = serve();
    render(<AdminPage />);
    expect(await screen.findAllByText("Hidden for everyone")).toHaveLength(2);
    expect(screen.getByText("Purchase requests plugin")).toBeTruthy();

    // A department with no overlay yet: showing Orb (hidden for everyone) creates it, then appends one op.
    fireEvent.click(screen.getByRole("button", { name: /^Finance/ }));
    fireEvent.click(await eye(/^Show Orb for Finance/));
    const shown = within(rowOf(await screen.findByText("Shown for Finance"))).getByRole("button", { name: /^Hide Orb/ });
    expect(writes(s)).toEqual(["PUT /admin/audiences/department/Finance", "POST /overlays/dept-finance/ops"]);
    expect(lastBody(s).ops).toEqual([{ op: "show", target: "space:rnd/nav:orb.studio" }]);

    // Hiding it again takes the show back out (a whole-list PUT), and Everyone's rule decides once more.
    fireEvent.click(shown);
    await waitFor(() => expect(writes(s).at(-1)).toBe("PUT /overlays/dept-finance"));
    expect(lastBody(s).ops).toEqual([]);
    expect(await screen.findAllByText("Hidden for everyone")).toHaveLength(2);

    // Hide A, hide B, show A, show B: each removal starts from the server's copy, so the last PUT keeps neither.
    const mine = vi.spyOn(layoutStore, "markOwn").mockResolvedValue();
    const [inbound, orders] = ["space:procurement/nav:procurement.inbound", "space:procurement/nav:procurement.orders"];
    for (const [verb, page, next] of [["Hide", "Inbound", "Show"], ["Hide", "Purchase orders", "Show"]]) {
      fireEvent.click(await eye(new RegExp(`^${verb} ${page} for Finance`)));
      await eye(new RegExp(`^${next} ${page} for Finance`));
    }
    expect(lastBody(s).ops).toEqual([hide(orders)]);

    // Arrange: Customize on Finance's overlay, which doesn't reach me, resolved into my window for the session.
    fireEvent.click(screen.getByRole("button", { name: "Arrange…" }));
    await waitFor(() => expect(customizeState().target).toEqual({ kind: "overlay", slug: "dept-finance" }));
    expect(layoutStore.sessionOverlay()?.overlay.ops).toEqual([hide(inbound), hide(orders)]);
    expect(navHidden("procurement.inbound")).toBe(true);
    act(() => stopCustomize());
    syncSessionOverlay();
    expect(navHidden("procurement.inbound")).toBe(false);

    for (const [page, other] of [["Inbound", "Purchase orders"], ["Purchase orders", "Inbound"]]) {
      fireEvent.click(await eye(new RegExp(`^Show ${page} for Finance`)));
      await eye(new RegExp(`^Hide ${page} for Finance`));
      expect(screen.getByRole("button", { name: new RegExp(`^(Show|Hide) ${other} for Finance`) })).toBeTruthy();
      expect(s.calls.at(-2)).toMatchObject({ method: "GET", path: "/api/v1/platform/overlays/dept-finance" });
    }
    expect(screen.getByRole("button", { name: /^Hide Inbound for Finance/ })).toBeTruthy();
    expect(writes(s).slice(-2)).toEqual(["PUT /overlays/dept-finance", "PUT /overlays/dept-finance"]);
    expect(lastBody(s).ops).toEqual([]);
    expect(mine).toHaveBeenCalledWith("dept-finance");

    // A person: the server's preview, with their own Customize change marked and left alone.
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a person" }), { target: { value: "collin" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Collin Rijock/ }));
    const own = await screen.findByText("Collin hid this");
    expect(within(rowOf(own)).getByRole("button", { name: /^Show Purchase orders/ }).hasAttribute("disabled")).toBe(true);
    expect(await screen.findByText("Hidden for Collin")).toBeTruthy();
    expect(s.calls.some((c) => c.path.endsWith("/layout/resolved?as=crijock%40exowatt.com"))).toBe(true);
  });

  it("People grants roles and syncs Bingo; Plugins edits reach and install mode; History restores a version", async () => {
    const s = serve();
    render(<AdminPage initialTab="people" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Author: Dev Patel" }));
    await waitFor(() => expect(writes(s)).toContain("PUT /grants/dpatel%40exowatt.com/author"));
    expect(screen.getByRole("checkbox", { name: "Felipe Arce is a super admin" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Sync from Bingo now" }));
    expect(await screen.findByText(/2 of 15 people changed/)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Plugins" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit who gets Purchase requests" }));
    fireEvent.click(screen.getByRole("button", { name: /Chosen departments/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Finance/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes(s)).toContain("PATCH /plugins/exowatt.purchase-requests"));
    expect(lastBody(s)).toMatchObject({ audience: { everyone: false, departments: ["Finance"] }, install_mode: "prompt" });
    expect(await screen.findByText("Finance", { selector: "dd" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const item = (await screen.findByText("Hid Orb and Simulations for everyone")).closest("li") as HTMLElement;
    fireEvent.click(within(item).getByRole("button", { name: /Revert/ }));
    // The change made version 3 (the current one): version 2, before it, is the one picked to restore.
    const before = await within(item).findByRole("radio", { name: /^Version 2 · before this change/ });
    expect((before as HTMLInputElement).checked).toBe(true);
    expect(within(item).getByText(/now version 3, after this change/)).toBeTruthy();
    fireEvent.click(within(item).getByRole("button", { name: "Restore version 2…" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(writes(s)).toContain("POST /overlays/org/revert"));
    expect(lastBody(s)).toEqual({ revision: 2 });
  });

  it("toggles and Arrange wait for the layout rules; a failed load offers Retry; Everyone's org is never created", async () => {
    const s = mockServer();
    s.entries.splice(s.entries.findIndex((e) => e.overlay.scope === "org"), 1);
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    let failed = false;
    setPlatformTransport(async (method, path, body) => {
      if (method === "GET" && path.endsWith("/admin/audiences") && !failed) {
        await gate;
        failed = true;
        throw new ConnectError({ status: 503, code: "unavailable", message: "database restarting", hint: "" });
      }
      return s.handle(method, path, body);
    });
    render(<AdminPage />);
    const inboundEye = () => screen.getByRole("button", { name: /^Hide Inbound for everyone/ });
    await eye(/^Hide Inbound for everyone/);
    expect(inboundEye().hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Arrange…" }).hasAttribute("disabled")).toBe(true);

    release();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(inboundEye().hasAttribute("disabled")).toBe(false));
    // Loaded, but org isn't there: the toggle says so and writes nothing.
    fireEvent.click(inboundEye());
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
    expect(writes(s)).toEqual([]);
  });

  it("only super admins get the row and the portal; anyone else following an admin link lands on Home", async () => {
    for (const l of [parseDeepLink("omegastar://page/admin"), parseWebPath("/app/admin", ""), parseWebPath("/app/p/admin", "")]) expect(l && isAdminLink(l)).toBe(true);

    const s = serve({ me: "amoreno@exowatt.com" });
    who.me = s.me;
    const home = vi.fn();
    act(() => requestAdmin());
    const { unmount } = render(<><AdminRow /><AdminHost onHome={home} web={false} /></>);
    await waitFor(() => expect(home).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
    expect(s.calls).toEqual([]);
    unmount();

    who.me = meOf(s.people.find((p) => p.super_admin)!);
    s.me = who.me;
    render(<><AdminRow /><AdminHost onHome={home} web={false} /></>);
    fireEvent.click(screen.getByRole("button", { name: "Admin" }));
    expect(await screen.findByRole("heading", { name: "Admin" })).toBeTruthy();
    expect(await screen.findByRole("tab", { name: "Visibility", selected: true })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Visibility" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Admin" })).toBeNull());
    expect(home).toHaveBeenCalledTimes(1);
  });
});
