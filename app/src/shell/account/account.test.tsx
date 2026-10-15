// The account row (signed out, signed in, the menu), the avatar's initials, the fake for
// screenshots, and Settings › Account.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountRow } from "./AccountRow";
import { fakeFromQuery, SIGNED_OUT, type AccountStatus } from "./api";
import { __setAccountForTest, initials } from "./state";
import { AccountSection } from "../settings/AccountSection";

const person = (patch: Partial<AccountStatus> = {}): AccountStatus => ({ ...fakeFromQuery("?account=fake")!, ...patch });

describe("initials", () => {
  it("takes the first and last names, else the email", () => {
    expect(initials("Collin Rijock", "crijock@exowatt.com")).toBe("CR");
    expect(initials("Mary Ann de la Cruz", null)).toBe("MC");
    expect(initials("Inês", null)).toBe("I");
    expect(initials("  ", "avery@exowatt.com")).toBe("A");
    expect(initials(null, null)).toBe("?");
    expect(initials("(Collin) Rijock", null)).toBe("CR");
  });
});

describe("the fake", () => {
  it("is only there when asked for", () => {
    expect(fakeFromQuery("")).toBeNull();
    expect(fakeFromQuery("?account=fake")?.signedIn).toBe(true);
    expect(fakeFromQuery("?account=fake&picture=0")?.picture).toBeNull();
    expect(fakeFromQuery("?account=fake&name=Avery%20Stone")?.name).toBe("Avery Stone");
  });
});

describe("AccountRow", () => {
  afterEach(() => {
    cleanup();
    __setAccountForTest(SIGNED_OUT, false);
  });

  it("signed out (a fake can sign in): Sign in with Google with the G, and the gear on the right", () => {
    act(() => __setAccountForTest({ ...SIGNED_OUT }, true));
    const onSettings = vi.fn();
    const { container } = render(<AccountRow onSettings={onSettings} />);
    const sign = screen.getByRole("button", { name: /Sign in with Google/ });
    expect(sign.querySelector("svg.google-g")).toBeTruthy();
    expect((sign as HTMLButtonElement).disabled).toBe(false);
    expect(container.querySelector(".account-row")!.lastElementChild?.getAttribute("aria-label")).toBe("Settings");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onSettings).toHaveBeenCalled();
    fireEvent.click(sign);
  });

  it("signed out in a browser: disabled, says it needs the desktop app", () => {
    render(<AccountRow onSettings={() => {}} />);
    const b = screen.getByRole("button", { name: /Sign in \(desktop app\)/ });
    expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("signed in: the picture and the name, email in the tooltip", () => {
    act(() => __setAccountForTest(person()));
    const { container } = render(<AccountRow onSettings={() => {}} />);
    const who = screen.getByRole("button", { name: /Account: Collin Rijock/ });
    expect(who.getAttribute("title")).toBe("Collin Rijock · crijock@exowatt.com");
    expect(who.querySelector("img.avatar")?.getAttribute("src")).toMatch(/^data:image\//);
    expect(within(who).getByText("Collin Rijock")).toBeTruthy();
    expect(container.querySelector(".account-signin")).toBeNull();
  });

  it("without a picture: initials on the space's colour", () => {
    act(() => __setAccountForTest(person({ picture: null })));
    render(<AccountRow onSettings={() => {}} />);
    const who = screen.getByRole("button", { name: /Account:/ });
    expect(who.querySelector("img")).toBeNull();
    expect(who.querySelector(".avatar.initials")?.textContent).toBe("CR");
  });

  it("the menu: who, Open Bingo profile, Sign out", async () => {
    act(() => __setAccountForTest(person()));
    render(<AccountRow onSettings={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
    const menu = screen.getByRole("menu", { name: "Account" });
    expect(within(menu).getByText("crijock@exowatt.com")).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Open Bingo profile/ })).toBeTruthy();
    await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: /Sign out/ })));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("button", { name: /Sign in with Google/ })).toBeTruthy();
  });
});

describe("Settings › Account", () => {
  afterEach(() => {
    cleanup();
    __setAccountForTest(SIGNED_OUT, false);
  });

  it("shows the profile and the key's name, never the key", () => {
    act(() => __setAccountForTest(person()));
    const { container } = render(<AccountSection />);
    expect(screen.getByText("Collin Rijock")).toBeTruthy();
    expect(screen.getByText(/Omega Star · this browser \(Ab3dE9xY…\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(container.textContent).not.toMatch(/token/i);
  });

  it("signed out: the Google button", () => {
    act(() => __setAccountForTest({ ...SIGNED_OUT, note: "Signed out of Bingo." }, true));
    render(<AccountSection />);
    expect(screen.getByText("Not signed in")).toBeTruthy();
    expect(screen.getByText("Signed out of Bingo.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign in with Google/ })).toBeTruthy();
  });
});
