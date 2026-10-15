import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mirror, setDataBackend, SIGNED_OUT, type OsMirror } from "../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../omega/data/fake";
import { SignInGate } from "./SignInGate";
import { AccountSection } from "./settings/AccountSection";
import { AccountPill } from "./AccountPill";
import { AppGate, appGateState } from "./AppGate";
import { clock, initials } from "./osFormat";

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
    expect(await screen.findByRole("heading", { name: "Sign in to Omegastar" })).toBeTruthy();
    expect(screen.getByText("omegastar.exowatt.com")).toBeTruthy();
    let finish!: () => void;
    fake.signIn = () => new Promise<void>((r) => (finish = r));
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Exowatt" }));
    expect(screen.getByRole("status").textContent).toMatch(/Signing in…|Waiting for your browser…/);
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
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with Exowatt" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in with Exowatt" })).toBeTruthy();
  });

  it("offers only the Exowatt sign-in: no API key, no skip", async () => {
    setup({ ...SIGNED_OUT });
    render(<SignInGate>{page}</SignInGate>);
    await screen.findByRole("button", { name: "Sign in with Exowatt" });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Sign in with Exowatt"]);
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(screen.queryByText(/Continue without data/)).toBeNull();
    expect(screen.queryByTestId("page")).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Exowatt" }));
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

  it("a pasted key never opens it, even for an Exowatt account; the SSO sign-in does", async () => {
    setup(signedInStatus({ via: "personal_key" }));
    render(<AppGate>{app}</AppGate>);
    expect(await screen.findByText(/signed in with a pasted key/)).toBeTruthy();
    noWayPast();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Exowatt" }));
    expect(await screen.findByTestId("app")).toBeTruthy();
  });

  it("says why the server signed it out", async () => {
    setup({ ...SIGNED_OUT, error: "Omegastar refused the saved key (revoked or expired); sign in again" });
    render(<AppGate>{app}</AppGate>);
    expect((await screen.findByRole("alert")).textContent).toMatch(/refused the saved key/);
    noWayPast();
  });

  it("the rule: SSO via, an @exowatt.com email (any case); the dev proxy only in a browser", () => {
    const as = (email: string, via: string | null) => signedInStatus({ via, account: { email, name: "", personId: "p" } });
    expect(appGateState(as("ada@exowatt.com", "oauth_key"), true, true)).toBe("ok");
    expect(appGateState(as(" Ada@Exowatt.COM ", "oauth"), true, true)).toBe("ok");
    expect(appGateState(as("ada@exowatt.com", "dev"), true, false)).toBe("ok");
    expect(appGateState(as("ada@exowatt.com", "session"), true, false), "web build: Google SSO cookie session").toBe("ok");
    expect(appGateState(as("ada@gmail.com", "session"), true, false)).toBe("wrong-account");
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
  it("shows the account, sync state and counts; Sync now, Clear cache, Sign out", async () => {
    setup(signedInStatus({ seq: 1234, counts: { parts: 6, stock_levels: 1200 }, serverUrl: "https://omegastar.exowatt.com" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AccountSection />);
    expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("ada@exowatt.com")).toBeTruthy();
    expect(screen.getByText("https://omegastar.exowatt.com")).toBeTruthy();
    expect(screen.getByText("Exowatt sign-in")).toBeTruthy();
    expect(screen.getByText("Live")).toBeTruthy();
    expect(screen.getByText(/seq 1,234/)).toBeTruthy();
    expect(screen.getByText("stock levels")).toBeTruthy();
    expect(screen.getByText("1,200")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Clear cache" }));
    await act(async () => {});
    expect(fake.calls.map((c) => c.method)).toEqual(["SYNC", "CLEAR"]);

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("button", { name: "Sign in with Exowatt" })).toBeTruthy();
    confirm.mockRestore();
  });

  it("does nothing when Sign out is not confirmed, and shows server errors", async () => {
    setup(signedInStatus({ online: false, error: "connect timeout" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const out = vi.spyOn(fake, "signOut");
    render(<AccountSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(out).not.toHaveBeenCalled();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("connect timeout");
    confirm.mockRestore();
  });
});

describe("AccountPill", () => {
  it("shows the person and the sync tone; signed in it opens the account menu, signed out Settings › Account", async () => {
    setup();
    const opened = vi.fn();
    addEventListener("omega:open-settings", (e) => opened((e as CustomEvent).detail));
    render(<AccountPill />);
    const pill = await screen.findByRole("button", { name: "Account, Ada Lovelace: Live" });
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
