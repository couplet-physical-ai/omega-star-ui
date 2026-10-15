import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mirror, setDataBackend, SIGNED_OUT, type OsMirror } from "../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../omega/data/fake";
import { SignInGate } from "./SignInGate";
import { AccountSection } from "./settings/AccountSection";
import { AccountPill } from "./AccountPill";
import { unskipSignIn } from "./signInSkip";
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
  unskipSignIn();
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

  it("an API key signs in; a bad one shows the error", async () => {
    setup({ ...SIGNED_OUT });
    render(<SignInGate>{page}</SignInGate>);
    fireEvent.click(await screen.findByRole("button", { name: /Use an API key/ }));
    const field = screen.getByLabelText("API key");
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Not an Omegastar key");
    fireEvent.change(field, { target: { value: "os_good" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId("page")).toBeTruthy();
  });

  it("Continue without data shows the page with a signed-out banner, in every gate", async () => {
    setup({ ...SIGNED_OUT });
    render(
      <>
        <SignInGate>{page}</SignInGate>
        <SignInGate>
          <i>second</i>
        </SignInGate>
      </>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Continue without data" }))[0]);
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(screen.getByText("second")).toBeTruthy();
    expect(screen.getAllByText(/Signed out — no Omegastar data/)).toHaveLength(2);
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
  it("shows initials and the sync tone, and opens Settings › Account", async () => {
    setup();
    const opened = vi.fn();
    addEventListener("omega:open-settings", (e) => opened((e as CustomEvent).detail));
    render(<AccountPill />);
    const pill = await screen.findByRole("button", { name: "Account, Ada Lovelace: Live" });
    expect(pill.textContent).toBe("AL");
    expect(pill.querySelector(".os-dot.live")).toBeTruthy();
    act(() => fake.setStatus({ online: false }));
    expect(pill.querySelector(".os-dot.offline")).toBeTruthy();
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
