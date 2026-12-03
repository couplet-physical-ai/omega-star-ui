// One identity, Omegastar's: the account row (signed in shows the person, never a sign-in button;
// signed out shows Omegastar's own sign-in), the menu, the picture borrowed from Bingo only for
// the same email, and Settings › Account with Bingo as an optional "Profile picture" line.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mirror, setDataBackend, SIGNED_OUT as OS_SIGNED_OUT, type OsMirror, type Person } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { AccountRow } from "./AccountRow";
import { SIGNED_OUT, type AccountStatus } from "./api";
import { identityOf } from "./identity";
import { __setAccountForTest, initials } from "./state";
import { AccountSection } from "../settings/AccountSection";

const ADA: Person = {
  id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", bingo_id: "b-ada", department: null, active: true, source: "bingo", synced_at: null,
} as Person;
const withAda: OsMirror = { seq: 1, entities: { people: [ADA] } };
/** Bingo connected, as `email`. */
const bingo = (patch: Partial<AccountStatus> = {}): AccountStatus => ({
  ...SIGNED_OUT, signedIn: true, role: "member", personId: "00000000-0000-4000-8000-000000000000",
  picture: "data:image/svg+xml;utf8,%3Csvg%2F%3E", keyName: "Omega Star · this browser", keyPrefix: "Ab3dE9xY",
  name: "Ada Lovelace", email: "ada@exowatt.com", profileUrl: "https://bingo.apps.exowatt.com/people/b-ada", ...patch,
});

let fake: FakeData;
function setup(status = signedInStatus(), m: OsMirror = withAda) {
  fake = fakeData({ status, mirror: m });
  setDataBackend(fake);
}

beforeEach(() => {
  mirror.dispose();
  __setAccountForTest(SIGNED_OUT, false);
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  __setAccountForTest(SIGNED_OUT, false);
  vi.restoreAllMocks();
});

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

describe("identityOf", () => {
  const os = signedInStatus();
  it("signed out of Omegastar: nobody, whatever Bingo says", () => {
    const me = identityOf(OS_SIGNED_OUT, null, bingo());
    expect(me).toMatchObject({ signedIn: false, name: null, picture: null, profileUrl: null });
  });
  it("Omegastar alone: the name, no picture, the Bingo page from the people row (else a search by email)", () => {
    expect(identityOf(os, ADA, SIGNED_OUT)).toMatchObject({
      signedIn: true, name: "Ada Lovelace", email: "ada@exowatt.com", picture: null, bingoLinked: false,
      profileUrl: "https://bingo.apps.exowatt.com/people/b-ada",
    });
    expect(identityOf(os, null, SIGNED_OUT).profileUrl).toBe("https://bingo.apps.exowatt.com/?q=ada%40exowatt.com");
  });
  it("Bingo connected for the same email (any case) lends its picture and profile", () => {
    const me = identityOf(os, ADA, bingo({ email: "Ada@Exowatt.com", profileUrl: "https://bingo.apps.exowatt.com/people/x" }));
    expect(me.bingoLinked).toBe(true);
    expect(me.picture).toMatch(/^data:image\//);
    expect(me.profileUrl).toBe("https://bingo.apps.exowatt.com/people/x");
  });
  it("the web app: Omegastar's own copy of the Bingo photo, on this origin (Bingo itself never connects there)", () => {
    expect(identityOf(os, ADA, SIGNED_OUT, true)).toMatchObject({ picture: "/api/v1/me/photo", bingoLinked: false });
    expect(identityOf(OS_SIGNED_OUT, null, SIGNED_OUT, true).picture).toBeNull();
    expect(identityOf(os, ADA, SIGNED_OUT, false).picture).toBeNull();
  });
  it("Bingo connected as someone else: not their picture", () => {
    const me = identityOf(os, ADA, bingo({ email: "crijock@exowatt.com", name: "Collin Rijock" }));
    expect(me).toMatchObject({ name: "Ada Lovelace", picture: null, bingoLinked: false, profileUrl: "https://bingo.apps.exowatt.com/people/b-ada" });
  });
  it("the demo reviewer has no Bingo photo or profile link, even in a web build", () => {
    const person = { ...ADA, id: "demo-person", email: "demo@exowatt.com", name: "Demo Reviewer", bingo_id: "demo-person" };
    const demoStatus = signedInStatus({ via: "demo", account: { email: "demo@exowatt.com", name: "Demo Reviewer", personId: person.id } });
    expect(identityOf(demoStatus, person, bingo({ email: "demo@exowatt.com" }), true)).toMatchObject({
      name: "Demo Reviewer", email: "demo@exowatt.com", picture: null, profileUrl: null, bingoLinked: false,
    });
  });
});

describe("AccountRow", () => {
  it("signed in to Omegastar: the person and the sync dot, no sign-in button; the gear on the far right", async () => {
    setup();
    const onSettings = vi.fn();
    const { container } = render(<AccountRow onSettings={onSettings} />);
    const who = await screen.findByRole("button", { name: /Account: Ada Lovelace, Up to date/ });
    expect(who.getAttribute("title")).toBe("Ada Lovelace · ada@exowatt.com · Up to date");
    expect(who.querySelector(".avatar.initials")?.textContent).toBe("AL");
    expect(who.querySelector(".os-dot.live")).toBeTruthy();
    expect(within(who).getByText("Ada Lovelace")).toBeTruthy();
    expect(container.querySelector(".account-signin")).toBeNull();
    expect(screen.queryByText(/Sign in/)).toBeNull();
    expect(container.textContent).not.toMatch(/Google/);
    expect(container.querySelector(".account-row")!.lastElementChild?.getAttribute("aria-label")).toBe("Settings");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onSettings).toHaveBeenCalled();
    act(() => fake.setStatus({ online: false }));
    expect(who.querySelector(".os-dot.offline")).toBeTruthy();
  });

  it("with Bingo connected as the same person: their picture", async () => {
    setup();
    act(() => __setAccountForTest(bingo()));
    render(<AccountRow onSettings={() => {}} />);
    const who = await screen.findByRole("button", { name: /Account: Ada Lovelace/ });
    expect(who.querySelector("img.avatar")?.getAttribute("src")).toMatch(/^data:image\//);
  });

  it("signed out of Omegastar: Omegastar's own sign-in, never Bingo's", async () => {
    setup({ ...OS_SIGNED_OUT });
    act(() => __setAccountForTest(bingo()));
    const signIn = vi.spyOn(fake, "signIn");
    const { container } = render(<AccountRow onSettings={() => {}} />);
    const sign = await screen.findByRole("button", { name: "Sign in with Google" });
    expect(container.textContent).not.toMatch(/Ada/);
    await act(async () => fireEvent.click(sign));
    expect(signIn).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: /Account: Ada Lovelace/ })).toBeTruthy();
  });

  it("the menu: who and sync, Open Bingo profile, Account settings, Sign out (asked in the app's own dialog)", async () => {
    setup();
    const confirm = vi.spyOn(window, "confirm");
    const opened = vi.fn();
    addEventListener("omega:open-settings", (e) => opened((e as CustomEvent).detail));
    render(<AccountRow onSettings={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
    let menu = screen.getByRole("menu", { name: "Account" });
    expect(within(menu).getByText("ada@exowatt.com")).toBeTruthy();
    expect(within(menu).getByText("Up to date")).toBeTruthy();
    expect(menu.textContent).not.toMatch(/Omegastar/);
    expect(within(menu).getByRole("menuitem", { name: /Open Bingo profile/ })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Account settings/ }));
    expect(opened).toHaveBeenCalledWith({ section: "account" });
    fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
    menu = screen.getByRole("menu", { name: "Account" });
    const out = vi.spyOn(fake, "signOut");
    await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: /Sign out/ })));
    const ask = screen.getByRole("alertdialog", { name: "Sign out?" });
    expect(ask.textContent).toMatch(/Your tabs stay/);
    expect(out).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(within(ask).getByRole("button", { name: "Sign out" })));
    expect(confirm).not.toHaveBeenCalled();
    expect(out).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
  });
});

describe("Settings › Account", () => {
  it("in the web app: the photo comes from Bingo through Omegastar, with nothing to connect", async () => {
    setup();
    render(<AccountSection web />);
    expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText(/Your photo comes from Bingo/)).toBeTruthy();
    expect(screen.queryByText("Photo from Bingo")).toBeNull();
    expect(screen.queryByRole("button", { name: /Connect Bingo|Disconnect|Check now/ })).toBeNull();
  });

  it("one account, Omegastar's: who, Open Bingo profile; Bingo only as an optional picture", async () => {
    setup();
    act(() => __setAccountForTest({ ...SIGNED_OUT }, true)); // a fake can connect
    const { container } = render(<AccountSection />);
    expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Bingo profile" })).toBeTruthy();
    expect(screen.getByText("Photo from Bingo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect Bingo" })).toBeTruthy();
    expect(container.textContent).not.toMatch(/Sign in with Google/);
    expect(screen.getAllByRole("button", { name: "Sign out" })).toHaveLength(1);
  });

  it("Bingo connected: as whom, its key's name (never the key), Disconnect", async () => {
    setup();
    act(() => __setAccountForTest(bingo()));
    const { container } = render(<AccountSection />);
    const as = await screen.findByText(/^Connected as ada@exowatt.com/);
    // The key's name (never the key) is in the tooltip, not the line.
    expect(as.getAttribute("title")).toMatch(/Omega Star · this browser \(Ab3dE9xY…\)/);
    expect(container.querySelector(".os-who-head img.avatar")).toBeTruthy();
    expect(container.textContent).not.toMatch(/token/i);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Disconnect" })));
    expect(screen.getByRole("button", { name: "Connect Bingo" })).toBeTruthy();
    expect(container.querySelector(".os-who-head img")).toBeNull();
  });

  it("Bingo connected as someone else: says its picture isn't used", async () => {
    setup();
    act(() => __setAccountForTest(bingo({ email: "crijock@exowatt.com" })));
    render(<AccountSection />);
    expect(await screen.findByText(/Connected as crijock@exowatt.com, not ada@exowatt.com, so its photo isn't used/)).toBeTruthy();
  });
});
