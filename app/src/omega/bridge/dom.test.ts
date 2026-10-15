import { act, cleanup, render } from "@testing-library/react";
import { createElement as h, useState, type FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../types";
import type { PageOp, PageOpContext } from "./index";
import { registerDomOps } from "./dom";

vi.mock("modern-screenshot", () => ({
  domToCanvas: vi.fn(async () => ({ width: 200, height: 100, toDataURL: () => "data:image/png;base64,QUJD", getContext: () => null })),
}));

const ops = new Map<string, PageOp>();
registerDomOps((name, fn) => {
  ops.set(name, fn);
});

const tab = { id: "t1", title: "Orders", page: { kind: "test" }, parent: null, createdAt: "", lastSeen: "" } as unknown as Tab;

function makePane(html = ""): HTMLElement {
  const pane = document.createElement("section");
  pane.className = "pane shown";
  pane.setAttribute("data-tab-id", "t1");
  pane.setAttribute("aria-hidden", "false");
  pane.innerHTML = `<div class="pane-head"><span>Orders</span><button title="Close split">x</button></div><div class="pane-body">${html}</div>`;
  document.body.appendChild(pane);
  return pane;
}

const ctxOf = (pane: HTMLElement): PageOpContext => ({ tab, pane, tools: {} as PageOpContext["tools"] });
const run = async (op: string, args: Record<string, unknown>, pane: HTMLElement) => ops.get(op)!(args, ctxOf(pane));
const snap = async (pane: HTMLElement, args: Record<string, unknown> = {}) => (await run("snapshot", args, pane)) as string;
const refOf = (s: string, line: RegExp) => {
  const l = s.split("\n").find((x) => line.test(x));
  const m = l?.match(/\[ref=(e\d+)\]/);
  if (!m) throw new Error(`no ref on a line matching ${line} in:\n${s}`);
  return m[1];
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("registerDomOps", () => {
  it("registers every DOM op", () => {
    expect([...ops.keys()].sort()).toEqual(["click", "press", "screenshot", "scroll", "select", "snapshot", "text", "type", "wait_for"]);
  });
});

describe("snapshot", () => {
  it("is a Playwright-style ARIA tree with refs on interactive elements", async () => {
    const pane = makePane(`
      <h2>Orders</h2>
      <p>Three open orders</p>
      <button>New request</button>
      <label for="v">Vendor</label><input id="v" value="Acme">
      <label><input type="checkbox" checked> Done</label>
      <a href="/x">Details</a>
      <select aria-label="Status"><option>Open</option><option selected>Closed</option></select>
      <ul><li>One</li><li>Two</li></ul>
      <table><tr><th>Item</th><th>Qty</th></tr><tr><td>Bolt</td><td>4</td></tr></table>
      <img alt="Logo" src="x.png">
      <div role="tablist"><div role="tab" aria-selected="true">Summary</div></div>
      <div>loose   text
         here</div>
      <button disabled>Nope</button>
      <div role="dialog" aria-label="Edit"><textarea aria-label="Notes">hi</textarea></div>
    `);
    const s = await snap(pane);
    const lines = s.split("\n");
    expect(lines[0]).toBe("# Orders (page)");
    expect(s).toContain('- heading "Orders" [level=2]');
    expect(s).toContain("- paragraph: Three open orders");
    expect(s).toMatch(/- button "New request" \[ref=e\d+\]/);
    expect(s).toMatch(/- textbox "Vendor" \[ref=e\d+\]: Acme/);
    expect(s).toMatch(/- checkbox "Done" \[checked\] \[ref=e\d+\]/);
    expect(s).toMatch(/- link "Details" \[ref=e\d+\]/);
    expect(s).toMatch(/- combobox "Status" \[ref=e\d+\]: Closed/);
    expect(s).toMatch(/ {2}- option "Closed" \[selected\] \[ref=e\d+\]/);
    expect(s).toContain("- list:");
    expect(s).toContain("  - listitem: One");
    expect(s).toMatch(/- row "Item Qty":/);
    expect(s).toContain('    - columnheader "Item"');
    expect(s).toContain('    - cell "Bolt"');
    expect(s).toContain('- img "Logo"');
    expect(s).toMatch(/- tab "Summary" \[selected\] \[ref=e\d+\]/);
    expect(s).toContain("- text: loose text here");
    expect(s).toMatch(/- button "Nope" \[disabled\] \[ref=e\d+\]/);
    expect(s).toMatch(/- dialog "Edit":\n {2}- textbox "Notes" \[ref=e\d+\]: hi/);
    // The split header belongs to the shell, not the page.
    expect(s).not.toContain("Close split");
  });

  it("skips hidden content", async () => {
    const pane = makePane(`
      <button>Shown</button>
      <button style="display:none">DisplayNone</button>
      <div style="visibility:hidden">VisHidden <span style="visibility:visible">ButThis</span></div>
      <div hidden>HiddenAttr</div>
      <div aria-hidden="true">AriaHidden</div>
      <div inert>Inert</div>
      <details><summary>More</summary>Folded</details>
      <script>var x = 1</script>
    `);
    const s = await snap(pane);
    expect(s).toContain("Shown");
    expect(s).toContain("ButThis");
    for (const gone of ["DisplayNone", "VisHidden", "HiddenAttr", "AriaHidden", "Inert", "Folded", "var x"]) expect(s).not.toContain(gone);
    expect(s).toMatch(/- button "More" \[ref=e\d+\]/);
  });

  it("keeps a ref for the same element across snapshots and narrows with a selector", async () => {
    const pane = makePane(`<div id="a"><button>A</button></div><div id="b"><button>B</button></div>`);
    const s1 = await snap(pane);
    const s2 = await snap(pane);
    expect(refOf(s1, /"A"/)).toBe(refOf(s2, /"A"/));
    const part = await snap(pane, { selector: "#b" });
    expect(part).toContain('button "B"');
    expect(part).not.toContain('button "A"');
  });

  it("gives refs to clickable generics and caps long output", async () => {
    const pane = makePane(`<div tabindex="0" aria-label="Card">x</div>` + "<p>word word word word word word word word word word</p>".repeat(200));
    expect(await snap(pane)).toMatch(/- generic "Card" \[ref=e\d+\]: x/);
    const s = await snap(pane, { max: 1000 });
    expect(s.length).toBeLessThan(1200);
    expect(s).toMatch(/truncated: \d+ more lines/);
  });

  it("reaches into same-origin iframes and says when one is cross-origin", async () => {
    const pane = makePane(`<iframe title="Canvas"></iframe><iframe title="Gate"></iframe>`);
    const [canvas, gate] = Array.from(pane.querySelectorAll("iframe"));
    canvas.contentDocument!.body.innerHTML = `<h1>Board</h1><button>Inside</button>`;
    Object.defineProperty(gate, "contentDocument", { get: () => null });
    const s = await snap(pane);
    expect(s).toContain('- iframe "Canvas":');
    expect(s).toContain('  - heading "Board" [level=1]');
    expect(s).toContain('- iframe "Gate" (cross-origin: not reachable)');
    let hits = 0;
    canvas.contentDocument!.querySelector("button")!.addEventListener("click", () => hits++);
    await run("click", { ref: refOf(s, /"Inside"/) }, pane);
    expect(hits).toBe(1);
    expect(await run("text", {}, pane)).toContain("Board\nInside");
  });
});

describe("refs and errors", () => {
  it("says when a ref is stale, when nothing is named, and when the element is disabled", async () => {
    const pane = makePane(`<button id="x">Go</button><button disabled>Off</button>`);
    const s = await snap(pane);
    const ref = refOf(s, /"Go"/);
    pane.querySelector("#x")!.remove();
    await expect(run("click", { ref }, pane)).rejects.toThrow(`ref ${ref} isn't on the page any more: take a new page_snapshot`);
    await expect(run("click", { ref: "e999" }, pane)).rejects.toThrow("isn't on the page any more");
    await expect(run("click", {}, pane)).rejects.toThrow(/pass a ref .* or a CSS selector/);
    await expect(run("click", { ref: refOf(s, /"Off"/) }, pane)).rejects.toThrow('button "Off" is disabled');
    await expect(run("click", { selector: ".nope" }, pane)).rejects.toThrow("nothing on the page matches");
  });

  it("never acts on the shell outside the pane", async () => {
    const outside = document.createElement("button");
    outside.className = "shell-btn";
    document.body.appendChild(outside);
    const pane = makePane(`<p>page</p>`);
    await expect(run("click", { selector: ".shell-btn" }, pane)).rejects.toThrow("nothing on the page matches");
  });
});

describe("input on plain DOM", () => {
  it("click fires the pointer and mouse sequence with modifiers", async () => {
    const pane = makePane(`<button>Go</button>`);
    const seen: string[] = [];
    const b = pane.querySelector(".pane-body button")!;
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) b.addEventListener(t, (e) => seen.push(`${t}${(e as MouseEvent).shiftKey ? "+shift" : ""}`));
    const r = await run("click", { selector: "button", modifiers: ["Shift"] }, pane);
    expect(r).toBe('clicked button "Go"');
    expect(seen).toEqual(["pointerdown+shift", "mousedown+shift", "pointerup+shift", "mouseup+shift", "click+shift"]);
    seen.length = 0;
    await run("click", { selector: "button", doubleClick: true }, pane);
    expect(seen.filter((x) => x === "click")).toHaveLength(2);
    expect(seen.at(-1)).toBe("dblclick");
    expect(document.activeElement).toBe(b);
  });

  it("press sends key events with modifiers to the focused element", async () => {
    const pane = makePane(`<input aria-label="Q">`);
    const input = pane.querySelector("input")!;
    input.focus();
    const keys: KeyboardEvent[] = [];
    input.addEventListener("keydown", (e) => keys.push(e));
    await run("press", { key: "Control+a" }, pane);
    expect(keys[0]).toMatchObject({ key: "a", code: "KeyA", ctrlKey: true, metaKey: false });
    await run("press", { key: "ArrowDown" }, pane);
    expect(keys[1]).toMatchObject({ key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
  });

  it("type sets the value through the native setter and fires input and change", async () => {
    const pane = makePane(`<input aria-label="Vendor" value="old"><div contenteditable="true" aria-label="Note">x</div>`);
    const input = pane.querySelector("input")!;
    const events: string[] = [];
    input.addEventListener("input", () => events.push(`input:${input.value}`));
    input.addEventListener("change", () => events.push("change"));
    await run("type", { selector: "input", text: "Acme" }, pane);
    expect(input.value).toBe("Acme");
    expect(events).toEqual(["input:Acme", "change"]);
    await run("type", { selector: "input", text: "!", clear: false, slowly: true }, pane);
    expect(input.value).toBe("Acme!");
    await run("type", { selector: "[contenteditable]", text: "hello" }, pane);
    expect(pane.querySelector("[contenteditable]")!.textContent).toBe("hello");
  });

  it("scroll moves the biggest scrollable and fires scroll", async () => {
    const pane = makePane(`<div id="s" style="overflow:auto"><p>a</p></div>`);
    const el = pane.querySelector<HTMLElement>("#s")!;
    let scrolled = 0;
    el.addEventListener("scroll", () => scrolled++);
    const r = (await run("scroll", { selector: "#s", dy: 100 }, pane)) as { scrollTop: number };
    expect(typeof r.scrollTop).toBe("number");
    expect(scrolled).toBe(1);
    expect(await run("scroll", { selector: "#s" }, pane)).toEqual({ scrolledIntoView: 'div "a"' });
  });

  it("selects ARIA options by clicking them", async () => {
    const pane = makePane(`
      <button role="combobox" aria-expanded="false" aria-controls="lb" aria-label="Fruit">Pick</button>
      <ul role="listbox" id="lb" hidden><li role="option">Apple</li><li role="option">Pear</li></ul>`);
    const combo = pane.querySelector(".pane-body button")!;
    const lb = pane.querySelector<HTMLElement>("#lb")!;
    combo.addEventListener("click", () => {
      lb.hidden = false;
      combo.setAttribute("aria-expanded", "true");
    });
    let chosen = "";
    lb.addEventListener("click", (e) => (chosen = (e.target as HTMLElement).textContent ?? ""));
    expect(await run("select", { selector: "button", values: ["pear"] }, pane)).toEqual({ selected: ["Pear"] });
    expect(chosen).toBe("Pear");
  });
});

describe("text and wait_for", () => {
  it("text is the visible text with block line breaks", async () => {
    const pane = makePane(`<h1>Title</h1><div>a <b>bold</b> word</div><p style="display:none">gone</p><table><tr><td>x</td><td>y</td></tr></table>`);
    expect(await run("text", {}, pane)).toBe("Title\na bold word\nx\ty");
  });

  it("wait_for resolves when text appears and goes, and times out clearly", async () => {
    const pane = makePane(`<p id="m">Loading…</p>`);
    setTimeout(() => (pane.querySelector("#m")!.textContent = "Saved 3 rows"), 120);
    const r = (await run("wait_for", { text: "Saved 3", textGone: "Loading" }, pane)) as string;
    expect(r).toMatch(/text "Saved 3" appeared and text "Loading" went after \d+ ms/);
    await expect(run("wait_for", { text: "never", timeout: 200 }, pane)).rejects.toThrow('timed out after 200 ms waiting for text "never" to appear');
    expect(await run("wait_for", { ms: 20 }, pane)).toBe("waited 20 ms");
  });
});

describe("screenshot", () => {
  it("returns base64 PNG without the data: prefix", async () => {
    const pane = makePane(`<p>hi</p>`);
    expect(await run("screenshot", {}, pane)).toEqual({ png: "QUJD", width: 200, height: 100 });
  });

  it("finishes CSS transitions for the picture (a window that isn't drawing never advances them), then puts them back", async () => {
    const { domToCanvas } = await import("modern-screenshot");
    const seen: (string | null)[] = [];
    vi.mocked(domToCanvas).mockImplementationOnce((async () => {
      seen.push(document.querySelector("style[data-omega-screenshot]")?.textContent ?? null);
      return { width: 1, height: 1, toDataURL: () => "data:image/png;base64,QQ", getContext: () => null };
    }) as never);
    const pane = makePane(`<p>hi</p>`);
    await run("screenshot", {}, pane);
    expect(seen[0]).toMatch(/transition: none !important/);
    expect(document.querySelector("style[data-omega-screenshot]")).toBeNull();
  });
});

describe("React sees the input", () => {
  function Form({ log }: { log: string[] }) {
    const [vendor, setVendor] = useState("");
    const [status, setStatus] = useState("open");
    const [clicks, setClicks] = useState(0);
    const submit = (e: FormEvent) => {
      e.preventDefault();
      log.push(`submit:${vendor}`);
    };
    return h(
      "form",
      { onSubmit: submit },
      h("label", { htmlFor: "vendor" }, "Vendor"),
      h("input", { id: "vendor", value: vendor, onChange: (e: { target: HTMLInputElement }) => setVendor(e.target.value) }),
      h(
        "select",
        { "aria-label": "Status", value: status, onChange: (e: { target: HTMLSelectElement }) => setStatus(e.target.value) },
        h("option", { value: "open" }, "Open"),
        h("option", { value: "closed" }, "Closed"),
      ),
      h("button", { type: "button", onClick: () => setClicks((c) => c + 1) }, `Clicked ${clicks}`),
      h("div", { onClick: () => log.push("card") }, "Card"),
      h("button", { type: "submit" }, "Save"),
      h("output", null, `${vendor}|${status}`),
    );
  }

  it("fires onChange, onClick and onSubmit", async () => {
    const pane = makePane();
    const log: string[] = [];
    render(h(Form, { log }), { container: pane.querySelector<HTMLElement>(".pane-body")! });
    let s = await snap(pane);
    await act(async () => {
      await run("type", { ref: refOf(s, /textbox "Vendor"/), text: "Acme" }, pane);
    });
    expect(pane.querySelector("output")!.textContent).toBe("Acme|open");
    await act(async () => {
      await run("select", { ref: refOf(s, /combobox "Status"/), values: ["Closed"] }, pane);
    });
    expect(pane.querySelector("output")!.textContent).toBe("Acme|closed");
    await act(async () => {
      await run("click", { ref: refOf(s, /button "Clicked 0"/) }, pane);
    });
    s = await snap(pane);
    expect(s).toMatch(/button "Clicked 1"/);
    // A div with a React onClick gets a ref.
    await act(async () => {
      await run("click", { ref: refOf(s, /generic.*Card/) }, pane);
    });
    expect(log).toContain("card");
    // Enter in the field submits the form once.
    await act(async () => {
      await run("press", { key: "Enter", ref: refOf(s, /textbox "Vendor"/) }, pane);
    });
    expect(log.filter((l) => l.startsWith("submit"))).toEqual(["submit:Acme"]);
    await act(async () => {
      await run("type", { ref: refOf(s, /textbox "Vendor"/), text: "Bolt Co", submit: true }, pane);
    });
    expect(log.filter((l) => l.startsWith("submit"))).toEqual(["submit:Acme", "submit:Bolt Co"]);
  });
});
