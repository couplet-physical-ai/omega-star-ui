import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../omega";
import type { Tab } from "../../omega/types";
import type { PageProps } from "../types";
import EmbedPage, { LOAD_TIMEOUT_MS } from "./EmbedPage";
import { inspectFrame, isLocalUrl, normalizeUrl, probe, resolveTarget } from "./embed";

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
      title: "EMU Global",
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
    space: { id: "operations", name: "Continued Ops", icon: "activity", color: "green", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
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
  });

  it("shows an app in a frame, names its tab, and stores an edited URL", () => {
    const p = props("app", { app: "forge" });
    const { container } = render(<EmbedPage {...p} />);
    expect(screen.getByText("Forge")).toBeTruthy();
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("https://forge.apps.exowatt.com/");
    expect(p.setTitle).toHaveBeenCalledWith("Forge");
    const field = screen.getByLabelText("Address");
    fireEvent.change(field, { target: { value: "floor.apps.exowatt.com" } });
    fireEvent.submit(field.closest("form")!);
    expect(p.setParams).toHaveBeenCalledWith({ url: "https://floor.apps.exowatt.com/" });
  });

  it("says when a frame never loads", () => {
    vi.useFakeTimers();
    render(<EmbedPage {...props("emu.global", {}, "EMU Global")} />);
    act(() => void vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 10));
    expect(screen.getByText("This app doesn't allow embedding")).toBeTruthy();
    expect(screen.getAllByText(/Open in its own window/).length).toBe(2);
  });

  it("explains how to start EMU when the local twin is down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("connection refused"));
    render(<EmbedPage {...props("emu.twin", {}, "EMU site twin")} />);
    await waitFor(() => expect(screen.getByText("EMU isn't running on this machine")).toBeTruthy());
    expect(screen.getByText("emu-server")).toBeTruthy();
    expect(screen.getByText("http://127.0.0.1:8810/")).toBeTruthy();
  });

  it("frames the local twin when EMU answers", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const { container } = render(<EmbedPage {...props("emu.twin", {}, "EMU site twin")} />);
    await waitFor(() => expect(container.querySelector("iframe")?.getAttribute("src")).toBe("http://127.0.0.1:8810/"));
  });
});
