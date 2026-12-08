import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mirror, setDataBackend, SIGNED_OUT, type OsMirror } from "../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../omega/data/fake";
import { SignInGate } from "./SignInGate";
import { AccountSection } from "./settings/AccountSection";
import { AccountPill } from "./AccountPill";
import { AppGate, appGateState } from "./AppGate";
import { clock, initials } from "./osFormat";
import { setDocsOwner } from "./docsHost";
import { DEMO_STORAGE_KEY } from "../demo/mode";

const platformState = vi.hoisted(() => ({ mobile: false }));
vi.mock("../omega/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../omega/platform")>();
  return { ...actual, get isMobileApp() { return platformState.mobile; } };
});

let fake: FakeData;
const page = <div data-testid="page">page body</div>;
const withData = { seq: 7, entities: { parts: [{ id: "a" }] } };

function setup(status = signedInStatus({ seq: 7 }), m: OsMirror = withData) {
  fake = fakeData({ status, mirror: m });
  setDataBackend(fake);
}

beforeEach(() => {
  mirror.dispose();
  localStorage.clear();
  platformState.mobile = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mirror.dispose();
  setDataBackend(null);
});

describe("SignInGate", () => {
  it("signed out: the sign-in card, then the page once signed in", async () => {
    setup({ ...SIGNED_OUT, serverUrl: "https://omegastar.exowatt.com" });
    render(<SignInGate>{page}</SignInGate>);
    expect(await screen.findByRole("heading", { name: "Sign in to Omega Star" })).toBeTruthy();
    // One line, no server name: production needs no chip.
    expect(screen.getByText("Sign in with your Exowatt Google account.")).toBeTruthy();
    expect(screen.queryByText("omegastar.exowatt.com")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Omegastar|dev server's key/);
    let finish!: () => void;
    fake.signIn = () => new Promise<void>((r) => (finish = r));
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    expect(screen.getByRole("status").textContent).toMatch(/Signing in…|Finish in your browser…/);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    await act(async () => {
      fake.setStatus(signedInStatus({ seq: 7 }));
      finish();
    });
    expect(screen.getByTestId("page")).toBeTruthy();
  });

  it("Cancel stops waiting for the browser", async () => {
    setup({ ...SIGNED_OUT });
    fake.signIn = () => new Promise<void>(() => {});
    const cancel = vi.spyOn(fake, "cancelSignIn");
    render(<SignInGate>{page}</SignInGate>);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
  });

  it("a slow phone sign-in offers Try again, which starts a new one; back in the app it says Finishing", async () => {
    platformState.mobile = true;
    setup({ ...SIGNED_OUT });
    let calls = 0;
    const ends: (() => void)[] = [];
    fake.signIn = () => {
      calls += 1;
      return new Promise<void>((_, reject) => ends.push(() => reject(Object.assign(new Error("cancelled"), { code: "cancelled" }))));
    };
    fake.cancelSignIn = async () => ends.shift()?.();
    render(<SignInGate>{page}</SignInGate>);
    const button = await screen.findByRole("button", { name: "Sign in with Google" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button);
    expect(screen.getByRole("status").textContent).toMatch(/Waiting for Google…/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await act(async () => void vi.advanceTimersByTime(25_000));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.getByRole("status").textContent).toMatch(/Finishing sign-in…/);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(calls).toBe(2);
    expect(screen.getByRole("status").textContent).toMatch(/Waiting for Google…/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("offers Exowatt sign-in and the local demo: no API key", async () => {
    setup({ ...SIGNED_OUT });
    render(<SignInGate>{page}</SignInGate>);
    await screen.findByRole("button", { name: "Sign in with Google" });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Sign in with Google", "Explore a demo workspace"]);
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(screen.queryByText(/Continue without data/)).toBeNull();
    expect(screen.queryByTestId("page")).toBeNull();
  });

  it("on mobile, gives one short account instruction and a distinct Google button", async () => {
    platformState.mobile = true;
    setup({ ...SIGNED_OUT });
    render(<SignInGate>{page}</SignInGate>);
    expect(await screen.findByText("For Exowatt employees: sign in with your @exowatt.com account.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
    expect(screen.queryByText("Sign in with your Exowatt Google account.")).toBeNull();
  });

  it("signed in with an empty mirror: nothing for 120 ms, then the skeleton, then the page", async () => {
    vi.useFakeTimers();
    setup(signedInStatus({ seq: 0, syncing: true, lastSyncAt: null }), { seq: 0, entities: {} });
    const r = render(<SignInGate>{page}</SignInGate>);
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(r.container.innerHTML).toBe("");
    await act(async () => void (await vi.advanceTimersByTimeAsync(30)));
    expect(screen.getByLabelText("Loading Omegastar data")).toBeTruthy();
    await act(async () => {
      fake.emitDelta({ seq: 9, upserts: { parts: [{ id: "a" }] } });
      fake.setStatus({ seq: 9, syncing: false, lastSyncAt: new Date().toISOString() });
    });
    expect(screen.getByTestId("page")).toBeTruthy();
  });

  it("a warm mirror renders the page without a skeleton flash", async () => {
    setup();
    const r = render(<SignInGate>{page}</SignInGate>);
    await act(async () => {});
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(r.container.querySelector(".os-skeleton")).toBeNull();
  });

  it("offline: the page stays, with a slim banner and Retry; the page is not remounted", async () => {
    setup();
    let mounts = 0;
    const Page = () => {
      useMountCount(() => mounts++);
      return page;
    };
    render(
      <SignInGate>
        <Page />
      </SignInGate>,
    );
    await screen.findByTestId("page");
    act(() => fake.setStatus({ online: false, lastSyncAt: "2026-10-15T10:42:00" }));
    expect(screen.getByRole("status").textContent).toContain(`Offline — showing data from ${clock("2026-10-15T10:42:00")}`);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(fake.calls.at(-1)?.method).toBe("SYNC");
    act(() => fake.setStatus({ online: true }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(mounts).toBe(1);
  });
});

const app = <div data-testid="app">the app</div>;
const noWayPast = () => {
  expect(screen.queryByTestId("app")).toBeNull();
  expect(screen.queryByRole("button", { name: /Continue without data|skip|API key/i })).toBeNull();
  expect(document.querySelector("input")).toBeNull();
};

describe("AppGate", () => {
  it("shows only the sign-in until an Exowatt SSO sign-in; signing out comes back to it", async () => {
    setup({ ...SIGNED_OUT, serverUrl: "https://omegastar.exowatt.com" });
    render(<AppGate>{app}</AppGate>);
    expect(await screen.findByRole("heading", { name: "Sign in to Omega Star" })).toBeTruthy();
    noWayPast();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    expect(await screen.findByTestId("app")).toBeTruthy();
    await act(async () => void (await fake.signOut()));
    expect(screen.getByRole("heading", { name: "Sign in to Omega Star" })).toBeTruthy();
    noWayPast();
  });

  it("shows nothing at all until the sign-in state is known", async () => {
    setup();
    fake.status = () => new Promise(() => {});
    const r = render(<AppGate>{app}</AppGate>);
    await act(async () => {});
    expect(r.container.querySelector(".app-gate")).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
    noWayPast();
  });

  it("blocks an account outside exowatt.com, with Sign out back to the card", async () => {
    setup(signedInStatus({ account: { email: "ada@gmail.com", name: "Ada", personId: "p-ada" } }));
    render(<AppGate>{app}</AppGate>);
    expect(await screen.findByRole("heading", { name: "Use your Exowatt account" })).toBeTruthy();
    expect(screen.getByText("ada@gmail.com")).toBeTruthy();
    expect(screen.getByText(/isn't an Exowatt account/)).toBeTruthy();
    noWayPast();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in to Omega Star" })).toBeTruthy();
  });

  it("the wrong-account card's Sign out is an explicit sign-out: Docs removes the leaving person's confirmed copies first", async () => {
    const log: string[] = [];
    vi.stubGlobal("indexedDB", {
      deleteDatabase: (name: string) => {
        const req: { onsuccess?: () => void } = {};
        queueMicrotask(() => (log.push(`delete ${name}`), req.onsuccess?.()));
        return req;
      },
      open: () => {
        throw new Error("no kv here");
      },
    });
    localStorage.setItem("omega-docs-copies:p-ada", JSON.stringify(["C", "U"]));
    localStorage.setItem("omega-docs-saved:p-ada:C", "1");
    localStorage.setItem("omega-docs-kept:p-ada:U", JSON.stringify({ sv: "AA==" }));
    setDocsOwner(() => "p-ada");
    try {
      setup(signedInStatus({ account: { email: "ada@gmail.com", name: "Ada", personId: "p-ada" } }));
      const out = fake.signOut.bind(fake);
      fake.signOut = async () => (log.push("signed out"), out());
      render(<AppGate>{app}</AppGate>);
      fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("heading", { name: "Sign in to Omega Star" })).toBeTruthy();
      expect(log).toEqual(["delete omega-docs:p-ada:C", "signed out"]);
    } finally {
      setDocsOwner(() => null);
      vi.unstubAllGlobals();
    }
  });

  it("a pasted key never opens it, even for an Exowatt account; the SSO sign-in does", async () => {
    setup(signedInStatus({ via: "personal_key" }));
    render(<AppGate>{app}</AppGate>);
    expect(await screen.findByText("You're signed in another way. Sign in with Google to continue.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/pasted key/);
    noWayPast();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    expect(await screen.findByTestId("app")).toBeTruthy();
  });

  it("says why the server signed it out", async () => {
    setup({ ...SIGNED_OUT, error: "Omegastar refused the saved key (revoked or expired); sign in again" });
    render(<AppGate>{app}</AppGate>);
    const alert = await screen.findByRole("alert");
    // In words first; the server's own text only under Details.
    expect(alert.querySelector("p")!.textContent).toBe("Your sign-in expired. Sign in again to continue.");
    expect(alert.querySelector("details")!.textContent).toMatch(/refused the saved key/);
    noWayPast();
  });

  it("a test server shows as a small chip; sign-in failures read in plain words", async () => {
    setup({ ...SIGNED_OUT, serverUrl: "http://127.0.0.1:5391" });
    fake.signIn = () => Promise.reject(new TypeError("Failed to fetch"));
    render(<AppGate>{app}</AppGate>);
    expect((await screen.findByText(/Test server/)).textContent).toMatch(/127\.0\.0\.1:5391/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" })));
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("p")!.textContent).toBe("Can't reach Omega Star. Check you're on the Exowatt network or VPN.");
    expect(alert.querySelector("details")!.textContent).toMatch(/Failed to fetch/);
  });

  it("the rule: SSO via, an @exowatt.com email (any case); the dev proxy only in a browser", () => {
    const as = (email: string, via: string | null) => signedInStatus({ via, account: { email, name: "", personId: "p" } });
    expect(appGateState(as("ada@exowatt.com", "oauth_key"), true, true)).toBe("ok");
    expect(appGateState(as(" Ada@Exowatt.COM ", "oauth"), true, true)).toBe("ok");
    expect(appGateState(as("ada@exowatt.com", "dev"), true, false)).toBe("ok");
    expect(appGateState(as("ada@exowatt.com", "session"), true, false), "web build: Google SSO cookie session").toBe("ok");
    expect(appGateState(as("ada@gmail.com", "session"), true, false)).toBe("wrong-account");
    expect(appGateState(as("demo@exowatt.com", "demo"), true, true)).toBe("wrong-account");
    localStorage.setItem(DEMO_STORAGE_KEY, "1");
    expect(appGateState(as("demo@exowatt.com", "demo"), true, true)).toBe("ok");
    expect(appGateState(as("reviewer@example.test", "demo"), true, true)).toBe("wrong-account");
    localStorage.removeItem(DEMO_STORAGE_KEY);
    expect(appGateState(as("demo@exowatt.com", "demo"), true, true)).toBe("wrong-account");
    for (const [email, via] of [
      ["ada@exowatt.com", "dev"],
      ["ada@exowatt.com", "personal_key"],
      ["ada@exowatt.com", "personal"],
      ["ada@exowatt.com", null],
      ["ada@exowatt.com.evil.io", "oauth_key"],
      ["ada@notexowatt.com", "oauth_key"],
      ["", "oauth_key"],
    ] as const)
      expect(appGateState(as(email, via), true, true), `${email} ${via}`).toBe("wrong-account");
    expect(appGateState({ ...SIGNED_OUT }, true, true)).toBe("signed-out");
    expect(appGateState({ ...signedInStatus(), account: null }, true, true)).toBe("signed-out");
    expect(appGateState(signedInStatus(), false, true)).toBe("pending");
  });
});

function useMountCount(fn: () => void) {
  useEffect(() => void fn(), []);
}

describe("Settings › Account", () => {
  it("one status line with Sync now; counts (in words, no seq) under Show details; re-download and sign out ask first", async () => {
    setup(signedInStatus({ seq: 1234, counts: { parts: 6, stock_levels: 1200, bom_lines: 0 }, serverUrl: "https://omegastar.exowatt.com" }));
    const confirm = vi.spyOn(window, "confirm");
    const { container } = render(<AccountSection />);
    expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("ada@exowatt.com")).toBeTruthy();
    const line = container.querySelector(".os-status-line")!;
    expect(line.textContent).toMatch(/^Up to date · 1,206 records saved on this computer · synced /);
    // The production server is never named; nor the sequence number or table names.
    expect(container.textContent).not.toMatch(/omegastar\.exowatt\.com|seq|stock_levels|stock levels/);
    const details = container.querySelector("details.os-details")!;
    expect(details.querySelector("summary")!.textContent).toBe("Show details");
    expect(within(details as HTMLElement).getByText("1,200")).toBeTruthy();
    expect(within(details as HTMLElement).queryByText("0")).toBeNull(); // empty kinds are left out
    expect(details.textContent).toMatch(/Signed in with Google \(Exowatt\)/);

    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Re-download all data" }));
    const ask = screen.getByRole("alertdialog", { name: "Re-download all data?" });
    expect(ask.textContent).toMatch(/Fixes stale or missing records/);
    await act(async () => fireEvent.click(within(ask).getByRole("button", { name: "Re-download" })));
    expect(fake.calls.map((c) => c.method)).toEqual(["SYNC", "CLEAR"]);

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await act(async () => fireEvent.click(within(screen.getByRole("alertdialog", { name: "Sign out?" })).getByRole("button", { name: "Sign out" })));
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Sign in with Google" })).toBeTruthy();
    confirm.mockRestore();
  });

  it("Cancel keeps you signed in; a sync error reads in words, the raw text under Details; a test server is named", async () => {
    setup(signedInStatus({ online: false, error: "connect timeout", serverUrl: "http://127.0.0.1:5391" }));
    const out = vi.spyOn(fake, "signOut");
    const { container } = render(<AccountSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Sign out?" })).getByRole("button", { name: "Cancel" }));
    expect(out).not.toHaveBeenCalled();
    expect(container.querySelector(".os-status-line")!.textContent).toMatch(/^Offline: showing saved data/);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/^Omega Star took too long to answer\./);
    expect(alert.querySelector("details")!.textContent).toContain("connect timeout");
    expect(container.querySelector("details.os-details")!.textContent).toMatch(/Server: 127\.0\.0\.1:5391/);
  });
});

describe("AccountPill", () => {
  it("shows the person and the sync tone; signed in it opens the account menu, signed out Settings › Account", async () => {
    setup();
    const opened = vi.fn();
    addEventListener("omega:open-settings", (e) => opened((e as CustomEvent).detail));
    render(<AccountPill />);
    const pill = await screen.findByRole("button", { name: "Account, Ada Lovelace: Up to date" });
    expect(pill.textContent).toBe("AL");
    expect(pill.querySelector(".os-dot.live")).toBeTruthy();
    act(() => fake.setStatus({ online: false }));
    expect(pill.querySelector(".os-dot.offline")).toBeTruthy();
    fireEvent.click(pill);
    expect(screen.getByRole("menu", { name: "Account" }).textContent).toContain("ada@exowatt.com");
    fireEvent.click(pill);
    expect(screen.queryByRole("menu")).toBeNull();
    act(() => fake.setStatus({ ...SIGNED_OUT }));
    expect(pill.querySelector(".os-dot.out")).toBeTruthy();
    fireEvent.click(pill);
    expect(opened).toHaveBeenCalledWith({ section: "account" });
  });

  it("initials", () => {
    expect(initials("Ada King Lovelace", "")).toBe("AL");
    expect(initials("", "zed@exowatt.com")).toBe("Z");
    expect(initials("Cher", "")).toBe("CH");
  });
});
