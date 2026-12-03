import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import type { Tab } from "../../omega/types";
import type { PageProps } from "../types";
import EmbedPage, { DOWN_RETRY_MS, LOAD_TIMEOUT_MS, SLOW_MS } from "./EmbedPage";
import { errorDocument, inspectFrame, isLocalUrl, localAccess, lookLocal, normalizeUrl, probe, refusesFraming, resolveTarget } from "./embed";

describe("resolveTarget", () => {
  it("finds an app by id", () => {
    const t = resolveTarget("app", { app: "gate" }, catalog);
    expect(t.title).toBe("Gate");
    expect(t.url).toBe("https://gate.apps.exowatt.com/");
    expect(t.defaultUrl).toBe(t.url);
    expect(t.icon).toBe("stamp");
  });
  it("lets params.url override and falls back to the host for unknown apps", () => {
    expect(resolveTarget("app", { app: "gate", url: "https://x.test/" }, catalog).url).toBe("https://x.test/");
    expect(resolveTarget("app", { url: "https://foo.example.com/a" }, catalog).title).toBe("foo.example.com");
  });
  it("uses the page's default params for the EMU pages", () => {
    expect(resolveTarget("emu.twin", {}, catalog).url).toBe("http://127.0.0.1:8810/");
    expect(resolveTarget("emu.global", undefined, catalog)).toMatchObject({
      title: catalog.pages.find((p) => p.kind === "emu.global")?.title,
      url: "https://cloud-ems.dev.example.internal/emu",
    });
  });
});

describe("urls", () => {
  it("knows local addresses", () => {
    expect(isLocalUrl("http://127.0.0.1:8810/")).toBe(true);
    expect(isLocalUrl("http://localhost:5288")).toBe(true);
    expect(isLocalUrl("https://cloud-ems.dev.example.internal/emu")).toBe(false);
    expect(isLocalUrl("nonsense")).toBe(false);
  });
  it("normalises typed addresses", () => {
    expect(normalizeUrl("gate.apps.exowatt.com")).toBe("https://gate.apps.exowatt.com/");
    expect(normalizeUrl("127.0.0.1:8810")).toBe("http://127.0.0.1:8810/");
    expect(normalizeUrl("localhost:3000/x")).toBe("http://localhost:3000/x");
    expect(normalizeUrl(" https://a.b/c ")).toBe("https://a.b/c");
    expect(normalizeUrl("")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
  });
  it("probes with no-cors and treats a refusal as down", async () => {
    const ok = vi.fn().mockResolvedValue(new Response(null));
    expect(await probe("http://127.0.0.1:8810/", 100, ok)).toBe(true);
    expect(ok.mock.calls[0][1]).toMatchObject({ mode: "no-cors" });
    expect(await probe("http://127.0.0.1:8810/", 100, vi.fn().mockRejectedValue(new TypeError("refused")))).toBe(false);
  });
  it("reads the browser's local network permission, and waits for the person's answer when it will ask", async () => {
    const perms = (state: string | null) => ({ query: vi.fn(async ({ name }: { name: string }) => (state && name === "local-network-access" ? { state } : Promise.reject(new TypeError(name)))) });
    expect(await localAccess(perms("denied") as never)).toBe("denied");
    expect(await localAccess(perms(null) as never)).toBe("unknown");
    expect(await localAccess(undefined)).toBe("unknown");
    const up = vi.fn().mockResolvedValue(true);
    const ask = vi.fn();
    expect(await lookLocal("http://127.0.0.1:8810/", true, ask, { access: async () => "denied", probe: up })).toBe("blocked");
    expect(up).not.toHaveBeenCalled();
    expect(await lookLocal("http://127.0.0.1:8810/", true, ask, { access: async () => "prompt", probe: up })).toBe("up");
    expect(ask).toHaveBeenCalledOnce();
    expect(up.mock.calls[0][1]).toBe(60_000);
    // The desktop app never asks the browser's permission.
    const access = vi.fn();
    expect(await lookLocal("http://127.0.0.1:8810/", false, ask, { access, probe: vi.fn().mockResolvedValue(false) })).toBe("down");
    expect(access).not.toHaveBeenCalled();
  });
  it("knows which hosts refuse to be framed", () => {
    expect(refusesFraming("https://gate.apps.exowatt.com/")).toBe(true);
    expect(refusesFraming("https://sld-editor.apps.exowatt.com/x")).toBe(true);
    expect(refusesFraming("https://exowatt.zip.com/home")).toBe(false);
    expect(refusesFraming("http://127.0.0.1:8810/")).toBe(false);
    expect(refusesFraming("nonsense")).toBe(false);
  });
  it("sees a bare error document for what it is, and a real page as a page", () => {
    expect(errorDocument('{"error":"not_found"}')).toBe(404);
    expect(errorDocument('{"status":503,"error":"starting"}')).toBe(503);
    expect(errorDocument('{"error":"something odd"}')).toBe(0);
    expect(errorDocument("404 Not Found\nnginx/1.25.3")).toBe(404);
    expect(errorDocument("502 Bad Gateway")).toBe(502);
    expect(errorDocument("", "503 Service Unavailable")).toBe(503);
    expect(errorDocument("Page not found")).toBe(404);
    expect(errorDocument('{"items":[],"next_cursor":null}')).toBeNull();
    expect(errorDocument("Gate\nDrawings waiting for approval: 3\nRelease 500 parts")).toBeNull();
    expect(errorDocument(`Forge\n${"Part record ".repeat(80)} not found anywhere`)).toBeNull();
    expect(errorDocument("")).toBeNull();
    expect(errorDocument(null)).toBeNull();
  });
  it("sees a blank same-origin frame as refused", () => {
    const f = document.createElement("iframe");
    document.body.appendChild(f);
    expect(inspectFrame(f)).toBe("blank");
    f.remove();
  });
});

function props(kind: string, params: Record<string, string> = {}, title = "Internal app") {
  const tab: Tab = { id: "t-1", page: { kind, params }, title, parent: null, createdAt: "", lastSeen: "" };
  return {
    tab,
    space: { id: "operations", name: "Operations", icon: "activity", color: "green", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } satisfies PageProps;
}

describe("EmbedPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock("../../omega/platform");
    vi.resetModules();
  });

  async function mobileEmbedPage() {
    vi.resetModules();
    vi.doMock("../../omega/platform", async () => {
      const actual = await vi.importActual<typeof import("../../omega/platform")>("../../omega/platform");
      return { ...actual, isMobileApp: true, caps: { ...actual.caps, childWebviews: false } };
    });
    return (await import("./EmbedPage")).default;
  }

  it("names a catalog app with its blurb (not the agents' description) and, in a browser, sends it to its own window instead of a blank frame", async () => {
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const p = props("app", { app: "gate" });
    const { container } = render(<EmbedPage {...p} />);
    expect(screen.getByRole("heading", { level: 1, name: "Gate" })).toBeTruthy();
    // The blurb is the header's tip now, not a subtitle.
    expect(screen.queryByText("Drawing approvals")).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this page" }), { pointerType: "mouse" });
    expect((await screen.findByRole("tooltip")).textContent).toBe("Drawing approvals");
    expect(container.textContent).not.toContain("Windchill");
    expect(p.setTitle).toHaveBeenCalledWith("Gate");
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText("Gate can't show inside Omega Star")).toBeTruthy();
    expect(screen.queryByLabelText("Address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open Gate/ }));
    expect(pop).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
  });

  it("a mobile app tab avoids the native child webview and offers a browser card", async () => {
    const MobileEmbedPage = await mobileEmbedPage();
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    render(<MobileEmbedPage {...props("app", { app: "gate" })} />);

    expect(screen.getByText("Opens in your browser")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(pop).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
  });

  it("uses the system browser when the Rust bridge exists but child webviews are unavailable", async () => {
    await mobileEmbedPage();
    const { openInWindow } = await import("./embed");
    const pop = vi.spyOn(window, "open").mockReturnValue(null);

    await openInWindow("https://gate.apps.exowatt.com/", "Gate", true);

    expect(pop).toHaveBeenCalledWith("https://gate.apps.exowatt.com/", "_blank", "noopener,noreferrer");
  });

  it("a mobile app may keep using the web build's iframe path when framing is allowed", async () => {
    const MobileEmbedPage = await mobileEmbedPage();
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const { container } = render(<MobileEmbedPage {...props("app", { url: "https://exowatt.zip.com/home", title: "Zip" }, "Zip")} />);

    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("https://exowatt.zip.com/home");
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(pop).toHaveBeenCalledWith("https://exowatt.zip.com/home", "_blank", "noopener,noreferrer");
  });

  it("a built-in app tab (P3 Transit) offers its own page instead of framing the web app", () => {
    const p = props("app", { app: "p3-transit" });
    const { container } = render(<EmbedPage {...p} />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText("P3 Transit is built into Omega Star")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Transit" }));
    expect(p.open).toHaveBeenCalledWith({ kind: "deploy.transit" });
  });

  it("no address yet: no empty src on a frame, and app tiles show blurbs only", () => {
    const p = props("app", {});
    const { container } = render(<EmbedPage {...p} />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.textContent).not.toMatch(/Xource: company file storage|ExoLoop\./);
  });

  it("the EMU twin keeps its address behind Edit address and says plainly when it isn't one", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const p = props("emu.twin", {}, "Site in 3D");
    render(<EmbedPage {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit address…" }));
    const field = screen.getByLabelText("Address");
    expect(field.getAttribute("placeholder")).toBe("http://127.0.0.1:8810/");
    fireEvent.change(field, { target: { value: "twin dot local" } });
    fireEvent.submit(field.closest("form")!);
    expect(screen.getByRole("alert").textContent).toBe("That isn't a web address. Try something like 127.0.0.1:8810.");
    expect(p.setParams).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "127.0.0.1:8811" } });
    fireEvent.submit(field.closest("form")!);
    expect(p.setParams).toHaveBeenCalledWith({ url: "http://127.0.0.1:8811/" });
  });

  it("an app tab never offers to browse: no address to edit", () => {
    render(<EmbedPage {...props("app", { app: "gate" })} />);
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    cleanup();
    render(<EmbedPage {...props("app", { url: "http://10.255.255.1/", title: "Floor" }, "Floor")} />);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Reload"]);
    expect(screen.queryByLabelText("Address")).toBeNull();
  });

  it("frames another address, says it's opening, offers a way out when slow, and says when it never answers", () => {
    vi.useFakeTimers();
    const { container } = render(<EmbedPage {...props("app", { url: "http://10.255.255.1/", title: "Floor" }, "Floor")} />);
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("http://10.255.255.1/");
    expect(screen.getByText("Opening Floor…")).toBeTruthy();
    expect(screen.queryByText(/Taking a while/)).toBeNull();
    act(() => void vi.advanceTimersByTime(SLOW_MS + 10));
    expect(screen.getByText(/Taking a while/)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(LOAD_TIMEOUT_MS));
    expect(screen.getByRole("alert").textContent).toBe("Floor isn't answering. Check your connection.Retry");
    // Said once, by that line: no Offline badge repeating it in the header.
    expect(screen.queryByText("Offline")).toBeNull();
  });

  it("says the site twin isn't running, with the command to copy, and looks again by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("connection refused"));
    render(<EmbedPage {...props("emu.twin", {}, "EMU site twin")} />);
    // A browser (this test): the browser itself may have kept the page from asking.
    await waitFor(() => expect(screen.getByText("The site twin isn't running, or this browser didn't let Omega Star reach it")).toBeTruthy());
    expect(screen.getByText(/When your browser asks to let Omega Star reach apps on this device, choose Allow/)).toBeTruthy();
    expect(screen.getByText("emu-server")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByText("emu-server").closest(".embed-cmd")?.getAttribute("title")).toBe("Start it on this computer with this command, then Retry.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    // Gone: the "looking again every 10 s" sentence (the behaviour stays).
    expect(screen.queryByText(/Looking again/)).toBeNull();
    expect(screen.queryByText(/drawn on its GPU|NOT RUNNING/i)).toBeNull();
    const calls = fetch.mock.calls.length;
    await act(async () => void (await vi.advanceTimersByTimeAsync(DOWN_RETRY_MS + 10)));
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(calls));
  });

  it("frames the local twin when EMU answers, full-bleed under one header", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const { container } = render(<EmbedPage {...props("emu.twin", {}, "EMU site twin")} />);
    await waitFor(() => expect(container.querySelector("iframe")?.getAttribute("src")).toBe("http://127.0.0.1:8810/"));
    // From an https page the frame on 127.0.0.1 is delegated the browser's local network permission.
    expect(container.querySelector("iframe")?.getAttribute("allow")).toContain("local-network-access");
    expect(container.querySelector(".f-page.is-tool .embed-body > iframe")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Reload", "Edit address…"]);
  });

  it("in a browser that refused local network access: says so and how to allow it, never a frame", async () => {
    const query = vi.fn(async () => ({ state: "denied" }));
    vi.stubGlobal("navigator", { ...navigator, permissions: { query } });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const { container } = render(<EmbedPage {...props("emu.twin", {}, "Site in 3D")} />);
    await waitFor(() => expect(screen.getByText("This browser doesn't let Omega Star reach apps on this device")).toBeTruthy());
    expect(screen.getByText(/Allow local network access for this site/)).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("while the browser asks for local network access: says to choose Allow, and frames once it is allowed", async () => {
    vi.stubGlobal("navigator", { ...navigator, permissions: { query: vi.fn(async () => ({ state: "prompt" })) } });
    let answer: (r: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>((r) => (answer = r)));
    const { container } = render(<EmbedPage {...props("emu.twin", {}, "Site in 3D")} />);
    await waitFor(() => expect(screen.getByText(/Your browser may ask to let Omega Star reach apps on this device/)).toBeTruthy());
    await act(async () => answer(new Response(null)));
    await waitFor(() => expect(container.querySelector("iframe")?.getAttribute("src")).toBe("http://127.0.0.1:8810/"));
    vi.unstubAllGlobals();
  });

  it("says EMU Global runs in the EMU app instead of framing its fleet service", () => {
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const { container } = render(<EmbedPage {...props("emu.global", {}, "EMU Global")} />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText(/ runs in the EMU app$/)).toBeTruthy();
    expect(screen.queryByText(/not a web page/)).toBeNull();
    expect(screen.getByText("emu-desktop")).toBeTruthy();
    expect(screen.queryByText(/not_found/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open the fleet overview/ }));
    expect(pop).toHaveBeenCalledWith("https://cloud-ems.dev.example.internal/fleet", "_blank", "noopener,noreferrer");
  });

  it("an app tab with no app: one line and the space's other apps, which open outside Omega Star", () => {
    const pop = vi.spyOn(window, "open").mockReturnValue(null);
    const p = props("app");
    render(<EmbedPage {...p} />);
    expect(screen.getByText("Nothing open here")).toBeTruthy();
    // Gone: the address field and the tile grid that loaded apps inside Omega Star.
    expect(screen.queryByText("Open an app")).toBeNull();
    expect(screen.queryByLabelText("Address")).toBeNull();
    expect(screen.queryByRole("link", { name: /P3 Commissioning/ })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: /EMU Bench/ }));
    expect(pop).toHaveBeenCalledWith("https://emu-bench.apps.exowatt.com/", "_blank", "noopener,noreferrer");
    expect(p.setParams).not.toHaveBeenCalled();
    expect(p.open).not.toHaveBeenCalled();
  });

  it("the EMU pages explain themselves in people's words", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("refused"));
    render(<EmbedPage {...props("emu.twin", {}, "Site in 3D")} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this page" }), { pointerType: "mouse" });
    expect((await screen.findByRole("tooltip")).textContent).toBe("A live 3D view of one site. It runs on this computer: start it with emu-server.");
  });
});
