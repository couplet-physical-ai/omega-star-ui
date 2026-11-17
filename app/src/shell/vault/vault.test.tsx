// Settings › Passwords in its states (no CLIs, signed out with Copper's sign-in to reuse, a
// two-step code pending, locked, unlocked with logins), the agent switch, and the picker / save
// offer drawn from Rust's events (test fakes in ./fake.ts). Nothing here holds a real secret.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PasswordsSection, promptLine } from "../settings/PasswordsSection";
import { EMPTY_STATUS, type CopperInfo, type Listed, type VaultStatus } from "./api";
import { fakePopups, fakeVault } from "./fake";
import { resetVaultForTests } from "./state";
import { VaultLayer } from "./VaultLayer";

afterEach(cleanup);

const demo = fakeVault("demo");
const bw = (p: Partial<VaultStatus["bitwarden"]>): VaultStatus => ({ ...EMPTY_STATUS, bitwarden: { ...EMPTY_STATUS.bitwarden, cli: "/opt/homebrew/bin/bw", ...p } });

async function show(status: VaultStatus, logins: Listed[] = [], copper: CopperInfo | null = demo.copper) {
  resetVaultForTests({ status, logins, copper });
  render(<PasswordsSection />);
  // Settings load asynchronously (the browser fallback here).
  await screen.findByRole("radiogroup", { name: "Save new passwords to" });
}

describe("Settings › Passwords", () => {
  it("in a browser: no controls that can't work, and where logins are filled instead", () => {
    resetVaultForTests({ unavailable: true, faked: false });
    const { container } = render(<PasswordsSection />);
    expect(screen.getByText("Your browser fills passwords here")).toBeTruthy();
    expect(screen.getByText("Omega Star's saved logins are in the desktop app")).toBeTruthy();
    // No imports, sign-ins, switches or a tinted callout box.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Choose File/)).toBeNull();
    expect(container.querySelector(".ag-callout")).toBeNull();
  });

  it("without the CLIs: how to install them, the keychain store, agents off", async () => {
    await show({ ...EMPTY_STATUS, keychain: { backend: "memory", count: 0 } }, [], null);
    expect(screen.getAllByText("Not installed")).toHaveLength(2);
    // Install… copies the command; the command itself is only in the tooltip.
    const installs = screen.getAllByRole("button", { name: "Install…" });
    expect(installs.map((b) => b.getAttribute("title"))).toEqual([expect.stringContaining("brew install bitwarden-cli"), expect.stringContaining("brew install 1password-cli")]);
    expect(screen.queryByText("brew install bitwarden-cli")).toBeNull();
    expect(document.body.textContent).not.toMatch(/omega_sign_in|0600|CLIs/);
    expect(screen.getByText(/saved for this session only/)).toBeTruthy();
    const agents = screen.getByRole("radiogroup", { name: "Agents may use saved accounts" });
    expect(within(agents).getByRole("radio", { checked: true }).textContent).toBe("Off");
    expect(screen.getByText(/No saved logins yet/)).toBeTruthy();
  });

  it("signed out: the sign-in form, and Copper's Bitwarden to reuse", async () => {
    await show(bw({ state: "signedOut" }));
    const card = screen.getByRole("region", { name: "Bitwarden" });
    expect(within(card).getByLabelText("Server")).toBeTruthy();
    expect(within(card).getByLabelText("Email")).toBeTruthy();
    expect((within(card).getByLabelText("Master password") as HTMLInputElement).type).toBe("password");
    expect(within(card).getByText("Use Copper's Bitwarden")).toBeTruthy();
    expect(within(card).getByText(/opens without the master password/)).toBeTruthy();
    const signIn = within(card).getByRole("button", { name: "Sign in" }) as HTMLButtonElement;
    expect(signIn.disabled).toBe(true);
    fireEvent.change(within(card).getByLabelText("Email"), { target: { value: "someone@example.com" } });
    fireEvent.change(within(card).getByLabelText("Master password"), { target: { value: "placeholder" } });
    expect(signIn.disabled).toBe(false);
    fireEvent.click(within(card).getByRole("button", { name: "Use an API key" }));
    expect(within(card).getByLabelText("client_id")).toBeTruthy();
    // Password boxes in Settings are never watched for the picker or the save offer.
    expect(within(card).getByLabelText("Master password").hasAttribute("data-omega-vault-ignore")).toBe(true);
  });

  it("a two-step code pending: what to enter, Send again for email, Cancel", async () => {
    await show(bw({ state: "signedOut", pending: { email: "someone@example.com", prompt: { kind: "twoStep", method: 1 }, method: 1, expiresIn: 540 } }));
    const card = screen.getByRole("region", { name: "Bitwarden" });
    expect(within(card).getByText("Enter the code Bitwarden emailed")).toBeTruthy();
    expect(within(card).getByText(/waits 9 more minutes/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Send again" })).toBeTruthy();
    const go = within(card).getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(within(card).getByLabelText("Code"), { target: { value: "123456" } });
    expect(go.disabled).toBe(false);
    expect(within(card).getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("names each prompt as bw asks it", () => {
    expect(promptLine({ kind: "twoStep", method: 0 })).toBe("Enter your authenticator app code");
    expect(promptLine({ kind: "twoStep", method: null })).toBe("Enter your authenticator app code");
    expect(promptLine({ kind: "twoStep", method: 3 })).toBe("Touch your YubiKey");
    expect(promptLine({ kind: "newDevice" })).toMatch(/confirm this computer/);
  });

  it("locked: unlock with the master password, or sign out", async () => {
    await show(bw({ state: "locked", email: "someone@example.com", server: "https://vault.bitwarden.eu" }));
    const card = screen.getByRole("region", { name: "Bitwarden" });
    expect(within(card).getByText("Locked · someone@example.com")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Unlock" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("unlocked with logins: counts, the list, search, and per-account sharing", async () => {
    await show(demo.status, demo.logins);
    const card = screen.getByRole("region", { name: "Bitwarden" });
    expect(within(card).getByText(/214 logins, 2 cards, 1 identities/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Lock" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Saved logins" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search saved logins" }), { target: { value: "github" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    // The 1Password card offers the app.
    expect(screen.getByRole("button", { name: "Unlock with 1Password" })).toBeTruthy();
    // Sharing switches show while agents may use shared accounts.
    const agents = screen.getByRole("radiogroup", { name: "Agents may use saved accounts" });
    await act(async () => fireEvent.click(within(agents).getByRole("radio", { name: "Shared only" })));
    const toggle = (await screen.findByRole("switch", { name: /Agents may use github.com/ })) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(true);
    // Imports: each maker, and Copper's keychain when there is one.
    for (const t of ["From Copper", "From Bitwarden", "From 1Password", "From a browser", "Copper's saved passwords"]) expect(screen.getByText(t)).toBeTruthy();
    // No value anywhere in what the section drew.
    expect(document.body.textContent).not.toMatch(/pw-|correct-horse/);
  });
});

describe("the picker and the save offer", () => {
  it("lists usernames for the site and offers to unlock what's locked", async () => {
    render(<VaultLayer initial={fakePopups("picker")} />);
    const list = await screen.findByRole("listbox", { name: "Saved logins for github.com" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "jev-bot@example.comgithub.com · Bitwarden",
      "someone@example.comgithub.com · Keychain",
    ]);
    expect(within(list).getByText("Unlock 1Password…")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("offers to save after a sign-in", async () => {
    render(<VaultLayer initial={fakePopups("offer")} />);
    const offer = await screen.findByRole("dialog", { name: "Save password" });
    expect(offer.textContent).toContain("purchasing@example.com");
    expect(within(offer).getByRole("button", { name: "Save to Bitwarden" })).toBeTruthy();
    expect(within(offer).getByRole("button", { name: "Never for this site" })).toBeTruthy();
  });
});
