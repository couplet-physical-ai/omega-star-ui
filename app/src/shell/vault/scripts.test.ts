// Tests for the two page scripts Omega Star injects into web pages: fill.js (fills a saved
// login / code / card / identity, reports counts only) and detect.js (watches for fields and
// sign-ins). Both are plain ES5 evaluated as expressions, so they are loaded as raw text.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fillSrc from "../../../../crates/omega-vault/js/fill.js?raw";
import detectSrc from "../../../../crates/omega-vault/js/detect.js?raw";

interface Report {
  filled: number;
  fields: string[];
  submitted: boolean;
  site: string;
  error?: string;
}
interface Probe {
  site: string;
  hasPassword: boolean;
  hasUsername: boolean;
  hasOtp: boolean;
  hasCard: boolean;
  hasIdentity: boolean;
}
type Spec = Record<string, unknown>;

// `var f = <expr>` rather than `return <expr>`: the leading comments would otherwise trip
// automatic semicolon insertion.
const fillFn = new Function("var f = " + fillSrc + "\nreturn f;")() as (spec: Spec) => unknown;
const detectFn = new Function("var f = " + detectSrc + "\nreturn f;")() as (post: (e: Event2) => void) => void;
const fill = (spec: Spec) => fillFn(spec) as Report;
const probe = () => fillFn({ kind: "probe" }) as Probe;

type Event2 = Record<string, unknown> & { type: string };

const body = (html: string) => {
  document.body.innerHTML = html;
};
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("fill.js: login", () => {
  const LOGIN = `
    <form id="f">
      <input id="u" type="email" name="email" />
      <input id="p" type="password" name="password" />
      <button id="go" type="submit">Sign in</button>
    </form>`;

  it("fills email + password, fires input/change, and never reports the password", () => {
    body(LOGIN);
    const seen: string[] = [];
    // A React-style listener at the root: sees bubbling input/change events.
    document.body.addEventListener("input", (e) => seen.push("input:" + (e.target as HTMLInputElement).id));
    document.body.addEventListener("change", (e) => seen.push("change:" + (e.target as HTMLInputElement).id));
    // React's value tracker shadows `value` on the node; the fill must go through the
    // prototype setter so the tracker stays stale and React notices the change.
    const u = $<HTMLInputElement>("#u");
    let tracked = "";
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    Object.defineProperty(u, "value", {
      configurable: true,
      get() {
        return native.get!.call(this);
      },
      set(v: string) {
        tracked = v;
        native.set!.call(this, v);
      },
    });

    const r = fill({ kind: "login", username: "me@example.com", password: "pw-example" });

    expect($<HTMLInputElement>("#u").value).toBe("me@example.com");
    expect($<HTMLInputElement>("#p").value).toBe("pw-example");
    expect(tracked).toBe("");
    expect(seen).toEqual(["input:u", "change:u", "input:p", "change:p"]);
    expect(r).toMatchObject({ filled: 2, fields: ["username", "password"], submitted: false });
    expect(JSON.stringify(r)).not.toContain("pw-example");
    expect(JSON.stringify(r)).not.toContain("me@example.com");
  });

  it("submit: true clicks the submit button", () => {
    body(LOGIN);
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    $("#f").addEventListener("submit", onSubmit);
    const onClick = vi.fn();
    $("#go").addEventListener("click", onClick);

    const r = fill({ kind: "login", username: "me@example.com", password: "pw-example", submit: true });

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(r.submitted).toBe(true);
    expect(r.filled).toBe(2);
    expect(JSON.stringify(r)).not.toContain("pw-example");
  });

  it("submit: true without a button requests the form submit", () => {
    body(`<form id="f"><input type="email" name="email" /><input type="password" /></form>`);
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    $("#f").addEventListener("submit", onSubmit);
    const r = fill({ kind: "login", username: "a@example.com", password: "pw-example", submit: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(r.submitted).toBe(true);
  });

  it("fills the focused field's form (data-omega-vault=focus)", () => {
    body(`
      <form id="a"><input id="ua" type="text" name="username" /><input id="pa" type="password" /></form>
      <form id="b"><input id="ub" type="text" name="username" /><input id="pb" type="password" /></form>`);
    $("#pb").setAttribute("data-omega-vault", "focus");

    const r = fill({ kind: "login", username: "bee", password: "pw-example" });

    expect($<HTMLInputElement>("#pb").value).toBe("pw-example");
    expect($<HTMLInputElement>("#ub").value).toBe("bee");
    expect($<HTMLInputElement>("#pa").value).toBe("");
    expect($<HTMLInputElement>("#ua").value).toBe("");
    expect(r.fields).toEqual(["username", "password"]);
  });

  it("fills only the focused username field when it is marked", () => {
    body(`<input id="u1" type="email" /><form><input id="u2" type="email" /><input type="password" /></form>`);
    $("#u1").setAttribute("data-omega-vault", "focus");
    const r = fill({ kind: "login", username: "x@example.com", password: "pw-example" });
    expect($<HTMLInputElement>("#u1").value).toBe("x@example.com");
    // The marked field is a username; the page's password box still gets the password.
    expect(r.fields).toContain("username");
  });

  it("handles a username-only step (no password field)", () => {
    body(`<form><input id="u" type="email" name="identifier" /><button type="submit">Next</button></form>`);
    const r = fill({ kind: "login", username: "me@example.com", password: "pw-example" });
    expect($<HTMLInputElement>("#u").value).toBe("me@example.com");
    expect(r).toMatchObject({ filled: 1, fields: ["username"] });
    expect(r.error).toBeUndefined();
  });

  it("does not fill a password the spec leaves empty", () => {
    body(LOGIN);
    const r = fill({ kind: "login", username: "me@example.com", password: "" });
    expect($<HTMLInputElement>("#p").value).toBe("");
    expect(r.fields).toEqual(["username"]);
  });

  it("reports an error on a page with no sign-in form", () => {
    const r = fill({ kind: "login", username: "me@example.com", password: "pw-example" });
    expect(r).toMatchObject({ filled: 0, fields: [], submitted: false });
    expect(r.error).toBe("No sign-in form on this page");
  });

  it("skips hidden, disabled and display:none fields", () => {
    body(`
      <form>
        <input type="hidden" name="user" value="x" />
        <input id="u" type="text" name="username" />
        <input id="hp" type="password" style="display:none" />
        <input id="dp" type="password" disabled />
        <input id="p" type="password" />
      </form>`);
    const r = fill({ kind: "login", username: "me", password: "pw-example" });
    expect($<HTMLInputElement>("#p").value).toBe("pw-example");
    expect($<HTMLInputElement>("#hp").value).toBe("");
    expect($<HTMLInputElement>("#dp").value).toBe("");
    expect(r.filled).toBe(2);
  });

  it("reports the site from data-omega-site, else location.host", () => {
    body(LOGIN);
    expect(fill({ kind: "login", username: "a@example.com", password: "pw-example" })?.site).toBe(location.host);
    body(`<div data-omega-site="example.test">${LOGIN}</div>`);
    expect(fill({ kind: "login", username: "a@example.com", password: "pw-example" })?.site).toBe("example.test");
  });
});

describe("fill.js: otp", () => {
  it("fills a single one-time-code box", () => {
    body(`<form><input id="c" autocomplete="one-time-code" /><button type="submit">Verify</button></form>`);
    const r = fill({ kind: "otp", otp: "123456" });
    expect($<HTMLInputElement>("#c").value).toBe("123456");
    expect(r).toMatchObject({ filled: 1, fields: ["otp"], submitted: false });
    expect(JSON.stringify(r)).not.toContain("123456");
  });

  it("fills a single box found by its label words", () => {
    body(`<input id="c" type="text" placeholder="Verification code" />`);
    const r = fill({ kind: "otp", otp: "654321" });
    expect($<HTMLInputElement>("#c").value).toBe("654321");
    expect(r.fields).toEqual(["otp"]);
  });

  it("fills six maxlength=1 boxes one digit each", () => {
    body(`<form id="f">${Array.from({ length: 6 }, (_, i) => `<input class="d" maxlength="1" inputmode="numeric" id="d${i}" />`).join("")}</form>`);
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    $("#f").addEventListener("submit", onSubmit);
    const r = fill({ kind: "otp", otp: "492817", submit: true });
    const got = Array.from(document.querySelectorAll<HTMLInputElement>(".d")).map((i) => i.value);
    expect(got).toEqual(["4", "9", "2", "8", "1", "7"]);
    expect(r).toMatchObject({ filled: 1, fields: ["otp"], submitted: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(r)).not.toContain("492817");
  });

  it("errors when there is no code box", () => {
    body(`<input type="text" name="q" />`);
    const r = fill({ kind: "otp", otp: "123456" });
    expect(r.error).toBe("No one-time-code box on this page");
    expect(r.filled).toBe(0);
  });
});

describe("fill.js: card", () => {
  it("fills holder, number, a combined expiry and the security code", () => {
    body(`
      <form>
        <input id="n" autocomplete="cc-name" />
        <input id="c" autocomplete="cc-number" />
        <input id="e" autocomplete="cc-exp" />
        <input id="v" autocomplete="cc-csc" />
      </form>`);
    const r = fill({ kind: "card", card: { holder: "Ada Lovelace", number: "4111111111111111", expMonth: 7, expYear: 2031, code: "123", brand: "visa" } });
    expect($<HTMLInputElement>("#n").value).toBe("Ada Lovelace");
    expect($<HTMLInputElement>("#c").value).toBe("4111111111111111");
    expect($<HTMLInputElement>("#e").value).toBe("07/31");
    expect($<HTMLInputElement>("#v").value).toBe("123");
    expect(r.fields).toEqual(["holder", "number", "expiry", "code"]);
    expect(r.filled).toBe(4);
    expect(JSON.stringify(r)).not.toContain("4111111111111111");
  });

  it("fills separate month/year selects", () => {
    body(`
      <form>
        <input autocomplete="cc-number" />
        <select id="m" autocomplete="cc-exp-month"><option value="">MM</option><option value="06">06</option><option value="07">07</option></select>
        <select id="y" autocomplete="cc-exp-year"><option value="">YYYY</option><option value="2030">2030</option><option value="2031">2031</option></select>
      </form>`);
    const r = fill({ kind: "card", card: { number: "4111111111111111", expMonth: "07", expYear: "2031" } });
    expect($<HTMLSelectElement>("#m").value).toBe("07");
    expect($<HTMLSelectElement>("#y").value).toBe("2031");
    expect(r.fields).toEqual(["number", "expiry"]);
  });

  it("fills separate month/year inputs, using two-digit years when maxlength=2", () => {
    body(`
      <form>
        <input autocomplete="cc-number" />
        <input id="m" autocomplete="cc-exp-month" maxlength="2" />
        <input id="y" autocomplete="cc-exp-year" maxlength="2" />
      </form>`);
    fill({ kind: "card", card: { number: "4111111111111111", expMonth: "07", expYear: "2031" } });
    expect($<HTMLInputElement>("#m").value).toBe("07");
    expect($<HTMLInputElement>("#y").value).toBe("31");
  });

  it("finds card fields by name when there is no autocomplete", () => {
    body(`<input id="c" name="cardnumber" /><input id="v" name="cvc" />`);
    const r = fill({ kind: "card", card: { number: "4111111111111111", code: "999" } });
    expect($<HTMLInputElement>("#c").value).toBe("4111111111111111");
    expect($<HTMLInputElement>("#v").value).toBe("999");
    expect(r.filled).toBe(2);
  });

  it("fills what exists when the page lacks some card fields (no throw)", () => {
    body(`<input id="c" autocomplete="cc-number" />`);
    const r = fill({ kind: "card", card: { holder: "Ada", number: "4111111111111111", expMonth: "07", expYear: "2031", code: "123", brand: "visa" } });
    expect($<HTMLInputElement>("#c").value).toBe("4111111111111111");
    expect(r).toMatchObject({ filled: 1, fields: ["number"] });
  });

  it("errors on a page with no card fields", () => {
    body(`<input name="q" />`);
    const r = fill({ kind: "card", card: { number: "4111111111111111" } });
    expect(r.error).toBe("No card fields on this page");
  });
});

describe("fill.js: identity", () => {
  it("fills name, email, address, postal code and a country select", () => {
    body(`
      <form>
        <input id="gn" autocomplete="given-name" />
        <input id="fn" autocomplete="family-name" />
        <input id="em" type="email" autocomplete="email" />
        <input id="a1" autocomplete="address-line1" />
        <input id="pc" autocomplete="postal-code" />
        <input id="ci" autocomplete="address-level2" />
        <select id="co" autocomplete="country"><option value="">Choose</option><option value="GB">United Kingdom</option><option value="US">United States</option></select>
      </form>`);
    const r = fill({
      kind: "identity",
      identity: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", address1: "1 Example Way", postalCode: "00000", city: "Exampleton", country: "United States" },
    });
    expect($<HTMLInputElement>("#gn").value).toBe("Ada");
    expect($<HTMLInputElement>("#fn").value).toBe("Lovelace");
    expect($<HTMLInputElement>("#em").value).toBe("ada@example.com");
    expect($<HTMLInputElement>("#a1").value).toBe("1 Example Way");
    expect($<HTMLInputElement>("#pc").value).toBe("00000");
    expect($<HTMLInputElement>("#ci").value).toBe("Exampleton");
    expect($<HTMLSelectElement>("#co").value).toBe("US");
    expect(r.fields).toEqual(["name", "email", "address", "city", "postal", "country"]);
    expect(JSON.stringify(r)).not.toContain("Lovelace");
  });

  it("fills a single full-name box", () => {
    body(`<input id="n" autocomplete="name" />`);
    const r = fill({ kind: "identity", identity: { firstName: "Ada", middleName: "B", lastName: "Lovelace" } });
    expect($<HTMLInputElement>("#n").value).toBe("Ada B Lovelace");
    expect(r.fields).toEqual(["name"]);
  });

  it("selects the country by value", () => {
    body(`<select id="co" name="country"><option value="GB">UK</option><option value="US">USA</option></select>`);
    fill({ kind: "identity", identity: { country: "us" } });
    expect($<HTMLSelectElement>("#co").value).toBe("US");
  });

  it("fills what exists when the page lacks some identity fields (no throw)", () => {
    body(`<input id="pc" autocomplete="postal-code" />`);
    const r = fill({ kind: "identity", identity: { firstName: "Ada", lastName: "L", email: "a@example.com", phone: "555", postalCode: "00000", country: "US" } });
    expect($<HTMLInputElement>("#pc").value).toBe("00000");
    expect(r).toMatchObject({ filled: 1, fields: ["postal"] });
  });

  it("errors on a page with no address fields", () => {
    body(`<input name="q" />`);
    expect(fill({ kind: "identity", identity: { firstName: "Ada" } })?.error).toBe("No address fields on this page");
  });
});

describe("fill.js: probe and unknown kinds", () => {
  it("reports what the page has, with the site from data-omega-site", () => {
    body(`
      <div data-omega-site="shop.example.test">
        <input type="email" name="email" />
        <input type="password" />
        <input autocomplete="one-time-code" />
        <input autocomplete="cc-number" />
        <input autocomplete="postal-code" />
      </div>`);
    expect(probe()).toEqual({ site: "shop.example.test", hasPassword: true, hasUsername: true, hasOtp: true, hasCard: true, hasIdentity: true });
  });

  it("reports an empty page, with location.host as the site", () => {
    expect(probe()).toEqual({ site: location.host, hasPassword: false, hasUsername: false, hasOtp: false, hasCard: false, hasIdentity: false });
  });

  it("detects a username field with no password field", () => {
    body(`<input type="text" name="username" />`);
    expect(probe()).toMatchObject({ hasPassword: false, hasUsername: true, hasOtp: false });
  });

  it("detects a password box with no username next to it", () => {
    body(`<input type="password" />`);
    expect(probe()).toMatchObject({ hasPassword: true, hasUsername: false });
  });

  it("says there is nothing to fill for an unknown kind", () => {
    expect(fill({ kind: "bogus" })?.error).toBe("Nothing to fill");
  });
});

describe("detect.js", () => {
  const SIGNIN = `
    <form id="f">
      <input id="u" type="text" name="username" />
      <input id="p" type="password" name="password" />
      <button type="submit">Sign in</button>
    </form>`;
  const registered: Array<[string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]> = [];
  let posts: Event2[];
  let post: (e: Event2) => void;
  let realAdd: typeof document.addEventListener;

  const install = () => detectFn(post);
  // jsdom has no layout (offsetParent is always null, no client rects), which the watcher reads
  // as "hidden"; give a box layout so tests can tell "still there" from "removed".
  const laidOut = (el: HTMLElement) => {
    Object.defineProperty(el, "offsetParent", { configurable: true, get: () => document.body });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    delete (window as unknown as Record<string, unknown>).__omegaVaultWatching;
    posts = [];
    post = (e) => posts.push(e);
    // Listeners land on `document`, which outlives each test; track them so they can be removed.
    realAdd = document.addEventListener;
    document.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
      registered.push([type, fn, opts]);
      realAdd.call(document, type, fn, opts);
    }) as typeof document.addEventListener;
  });

  afterEach(() => {
    document.addEventListener = realAdd;
    for (const [type, fn, opts] of registered.splice(0)) document.removeEventListener(type, fn, opts);
    delete (window as unknown as Record<string, unknown>).__omegaVaultWatching;
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("scoped (the main window): only forms naming their site count, never Omega Star's own boxes", () => {
    body(`
      <div data-omega-vault-ignore><input id="mp" type="password" /><button id="unlock" type="button">Unlock</button></div>
      <input id="loose" type="password" />
      <form data-omega-site="ems.example.com"><input id="su" type="email" name="email" /><input id="sp" type="password" /><button type="submit">Sign in</button></form>`);
    (detectFn as unknown as (p: (e: Event2) => void, o: { scoped: boolean }) => void)(post, { scoped: true });
    posts.length = 0;
    $<HTMLInputElement>("#mp").value = "master-pw";
    $("#mp").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    $("#unlock").click();
    $("#loose").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(posts).toEqual([]);
    $("#sp").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(posts[0]).toMatchObject({ type: "focus", field: "password", site: "ems.example.com" });
    expect(JSON.stringify(posts)).not.toContain("master-pw");
  });

  it("posts load first", () => {
    body(SIGNIN);
    install();
    expect(posts).toEqual([{ type: "load", site: location.host }]);
  });

  it("posts load with data-omega-site when present", () => {
    body(`<div data-omega-site="example.test">${SIGNIN}</div>`);
    install();
    expect(posts[0]).toEqual({ type: "load", site: "example.test" });
  });

  it("does not double-post when installed twice", () => {
    body(SIGNIN);
    install();
    install();
    expect(posts.filter((p) => p.type === "load")).toHaveLength(1);
    $<HTMLInputElement>("#p").focus();
    expect(posts.filter((p) => p.type === "focus")).toHaveLength(1);
  });

  it("focusing a password field posts focus with the username as hint and marks it", () => {
    body(SIGNIN);
    $<HTMLInputElement>("#u").value = "me@example.com";
    install();
    posts.length = 0;
    $<HTMLInputElement>("#p").focus();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ type: "focus", field: "password", site: location.host, hint: "me@example.com" });
    expect(posts[0].rect).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect($("#p").getAttribute("data-omega-vault")).toBe("focus");
    expect(JSON.stringify(posts)).not.toContain("pw-example");
  });

  it("moves the focus mark when another field is focused", () => {
    body(SIGNIN);
    install();
    $<HTMLInputElement>("#p").focus();
    $<HTMLInputElement>("#u").focus();
    expect($("#p").hasAttribute("data-omega-vault")).toBe(false);
    expect($("#u").getAttribute("data-omega-vault")).toBe("focus");
    expect(posts.filter((p) => p.type === "focus").map((p) => p.field)).toEqual(["password", "username"]);
  });

  it("posts blur 250 ms after a watched field loses focus", () => {
    body(SIGNIN);
    install();
    $<HTMLInputElement>("#p").focus();
    $<HTMLInputElement>("#p").blur();
    expect(posts.some((p) => p.type === "blur")).toBe(false);
    vi.advanceTimersByTime(250);
    expect(posts.filter((p) => p.type === "blur")).toHaveLength(1);
  });

  it("posts nothing for an unrelated search field", () => {
    body(`<form><input id="s" type="search" name="q" placeholder="Search" /></form>${SIGNIN}`);
    install();
    posts.length = 0;
    $<HTMLInputElement>("#s").focus();
    $<HTMLInputElement>("#s").blur();
    vi.advanceTimersByTime(1000);
    expect(posts).toEqual([]);
    expect($("#s").hasAttribute("data-omega-vault")).toBe(false);
  });

  it("ignores fields inside [data-omega-vault-ignore]", () => {
    body(`<div data-omega-vault-ignore><input id="p" type="password" /></div>`);
    install();
    posts.length = 0;
    $<HTMLInputElement>("#p").focus();
    expect(posts).toEqual([]);
  });

  it("classifies card, otp and identity fields", () => {
    body(`
      <input id="c" autocomplete="cc-number" />
      <input id="o" autocomplete="one-time-code" />
      <input id="a" autocomplete="address-line1" />`);
    install();
    posts.length = 0;
    for (const id of ["#c", "#o", "#a"]) $<HTMLInputElement>(id).focus();
    expect(posts.map((p) => p.field)).toEqual(["card", "otp", "identity"]);
  });

  it("posts submit with username and password, then formGone when the password box goes away", () => {
    body(SIGNIN);
    install();
    posts.length = 0;
    $("#f").addEventListener("submit", (e) => e.preventDefault());
    $<HTMLInputElement>("#u").value = "me@example.com";
    $<HTMLInputElement>("#p").value = "pw-example";
    laidOut($("#p"));

    ($("#f") as HTMLFormElement).requestSubmit();
    expect(posts).toEqual([{ type: "submit", site: location.host, username: "me@example.com", password: "pw-example" }]);

    // Still there after a few polls: no formGone.
    vi.advanceTimersByTime(1200);
    expect(posts.some((p) => p.type === "formGone")).toBe(false);

    $("#p").remove();
    vi.advanceTimersByTime(400);
    expect(posts[posts.length - 1]).toEqual({ type: "formGone", site: location.host });
    expect(posts.filter((p) => p.type === "formGone")).toHaveLength(1);

    // The watcher stopped; no further formGone.
    vi.advanceTimersByTime(2000);
    expect(posts.filter((p) => p.type === "formGone")).toHaveLength(1);
  });

  it("does not post submit when the password is empty", () => {
    body(SIGNIN);
    install();
    posts.length = 0;
    $("#f").addEventListener("submit", (e) => e.preventDefault());
    ($("#f") as HTMLFormElement).requestSubmit();
    expect(posts).toEqual([]);
  });

  it("posts one submit when the button is clicked (click + submit within 800 ms)", () => {
    body(SIGNIN);
    install();
    posts.length = 0;
    $("#f").addEventListener("submit", (e) => e.preventDefault());
    $<HTMLInputElement>("#p").value = "pw-example";
    $<HTMLButtonElement>("button").click();
    expect(posts.filter((p) => p.type === "submit")).toHaveLength(1);
  });

  it("stops polling for formGone after 15 s if the box stays", () => {
    body(SIGNIN);
    install();
    $("#f").addEventListener("submit", (e) => e.preventDefault());
    $<HTMLInputElement>("#p").value = "pw-example";
    laidOut($("#p"));
    ($("#f") as HTMLFormElement).requestSubmit();
    vi.advanceTimersByTime(16000);
    $("#p").remove();
    vi.advanceTimersByTime(2000);
    expect(posts.some((p) => p.type === "formGone")).toBe(false);
  });
});
