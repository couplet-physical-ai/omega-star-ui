import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../../omega/types";
import { copyViewLink, focusedTab, isCopyLinkKey, leftBehind, setShareServer, setShareSession, spaceOf } from "./copy";
import { addressOf } from "./addressBar";
import { desktopReport } from "./presence";
import { clickedLink, interceptLinkClicks, ourLinkIn, withOurLinks } from "./intercept";

const ID = "0190a000-0000-7000-8000-00000000000a";
const key = (k: Partial<KeyboardEvent>) => ({ key: "c", code: "KeyC", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...k });

function session(): Session {
  const t = (id: string, kind: string, params?: Record<string, string>) => ({ id, page: { kind, params }, title: id, parent: null, createdAt: "", lastSeen: "" });
  return {
    activeSpace: "deployment",
    spaces: [
      { id: "procurement", name: "Procure", icon: "box", color: "blue", pinned: ["home-p"], tabs: ["a"], bookmarks: [], activeTab: "a" },
      // A split: the focused pane is the space's active tab.
      { id: "deployment", name: "Deploy", icon: "truck", color: "orange", pinned: ["home-d", "sites"], tabs: ["ncr"], bookmarks: [], activeTab: "ncr", split: { left: "sites", right: "ncr" } },
    ],
    tabsById: {
      a: t("a", "changewatch"),
      "home-p": t("home-p", "space.home"),
      "home-d": t("home-d", "space.home"),
      sites: t("sites", "deploy.sites", { view: "map" }),
      ncr: t("ncr", "os.entity", { type: "ncr", id: ID }),
    },
  } as unknown as Session;
}

describe("⌘⇧C", () => {
  it("is ⌘⇧C on a Mac and Ctrl+Shift+C elsewhere; ⌘C and friends stay as they are", () => {
    expect(isCopyLinkKey(key({ metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isCopyLinkKey(key({ key: "C", metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isCopyLinkKey(key({ ctrlKey: true, shiftKey: true }), false)).toBe(true);
    // Plain copy, in a sheet, a grid or a text field, is never claimed.
    expect(isCopyLinkKey(key({ metaKey: true }), true)).toBe(false);
    expect(isCopyLinkKey(key({ ctrlKey: true }), false)).toBe(false);
    expect(isCopyLinkKey(key({ ctrlKey: true, shiftKey: true }), true)).toBe(false);
    expect(isCopyLinkKey(key({ metaKey: true, shiftKey: true, altKey: true }), true)).toBe(false);
    expect(isCopyLinkKey(key({ metaKey: true, shiftKey: true, isComposing: true }), true)).toBe(false);
    expect(isCopyLinkKey(key({ key: "Ç", code: "KeyC", metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isCopyLinkKey(key({ key: "v", code: "KeyV", metaKey: true, shiftKey: true }), true)).toBe(false);
  });

  it("names the focused pane of the active space", () => {
    expect(focusedTab(session())?.id).toBe("ncr");
    expect(focusedTab(null)).toBeNull();
  });

  describe("copyViewLink", () => {
    const writeText = vi.fn();
    let round = 0;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      vi.setSystemTime(Date.now() + 60_000 * ++round); // clear of the last test's copy (one press copies once)
      writeText.mockReset().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      setShareSession(() => session());
      setShareServer("https://omegastar.exowatt.com/api/v1");
    });
    afterEach(() => {
      vi.useRealTimers();
      document.body.innerHTML = "";
    });

    it("copies the focused view's link and says so, quietly", async () => {
      await expect(copyViewLink()).resolves.toBe(`https://omegastar.exowatt.com/e/ncr/${ID}?space=deployment`);
      expect(writeText).toHaveBeenCalledWith(`https://omegastar.exowatt.com/e/ncr/${ID}?space=deployment`);
      const toast = document.querySelector(".link-toast")!;
      expect(toast.getAttribute("role")).toBe("status");
      expect(toast.textContent).toContain("Link copied");
      expect(toast.textContent).toContain(`/e/ncr/${ID}`);
      await vi.advanceTimersByTimeAsync(3000);
      expect(document.querySelector(".link-toast")).toBeNull();
    });

    it("the menu and the key in one press copy once; a page passes its own tab", async () => {
      await copyViewLink();
      await copyViewLink();
      expect(writeText).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(500);
      await expect(copyViewLink({ page: { kind: "deploy.sites", params: { view: "map" } } })).resolves.toBe(
        "https://omegastar.exowatt.com/app/p/deploy.sites?space=deployment&view=map",
      );
    });

    it("S74: an Overview's link names its space, whichever space's Overview it is", async () => {
      const s = session();
      s.spaces[1].activeTab = "home-d";
      setShareSession(() => s);
      await expect(copyViewLink()).resolves.toBe("https://omegastar.exowatt.com/app/p/space.home?space=deployment");
      vi.setSystemTime(Date.now() + 1000);
      // A tab given by id (the tab menu, a page) is linked in its own space, not the active one.
      await expect(copyViewLink(s.tabsById["home-p"])).resolves.toBe("https://omegastar.exowatt.com/app/p/space.home?space=procurement");
      vi.setSystemTime(Date.now() + 1000);
      await expect(copyViewLink({ page: { kind: "space.home" }, space: "procurement" })).resolves.toBe("https://omegastar.exowatt.com/app/p/space.home?space=procurement");
      expect(spaceOf(s, "home-p")).toBe("procurement");
      expect(spaceOf(s, null)).toBe("deployment");
    });

    it("a local board has no link: nothing is copied", async () => {
      await vi.advanceTimersByTimeAsync(500);
      await expect(copyViewLink({ page: { kind: "canvas", params: { doc: "c-local" } } })).resolves.toBeNull();
      expect(writeText).not.toHaveBeenCalled();
      expect(document.querySelector(".link-toast")?.textContent).toContain("no link");
    });
  });
});

describe("the link choice as commands (R4a-30)", () => {
  it("⌘K and omega_command_run can set where links open", async () => {
    await import("./index");
    const { extensions } = await import("../extensions");
    const { getLinkPref } = await import("./handoff");
    const ids = extensions.commands.map((c) => c.id).filter((id) => id.startsWith("links.open-in."));
    expect(ids).toEqual(["links.open-in.auto", "links.open-in.app", "links.open-in.browser"]);
    extensions.commands.find((c) => c.id === "links.open-in.browser")!.run({} as never);
    expect(getLinkPref()).toBe("browser");
    extensions.commands.find((c) => c.id === "links.open-in.auto")!.run({} as never);
    expect(getLinkPref()).toBeNull();
  });
});

describe("a link that leaves something behind says so (R4b F16)", () => {
  it("a CAD file stays on this computer; an overlong value is too long to share", () => {
    const cad = { kind: "cad.viewer", params: { file: "/home/me/p3.step", up: "z" } };
    expect(leftBehind(cad, "https://os/app/p/cad.viewer?space=rnd&up=z")).toBe("the file (it's on this computer)");
    const long = { kind: "ops.board", params: { q: "x".repeat(2000) } };
    expect(leftBehind(long, "https://os/app/p/ops.board?space=operations")).toBe("some details (too long for a link)");
    expect(leftBehind({ kind: "ops.board", params: { q: "pond" } }, "https://os/app/p/ops.board?q=pond")).toBeNull();
  });
});

describe("the address bar", () => {
  it("names the focused tab under the app's base; nothing focused is the base", () => {
    expect(addressOf(session(), "/app/")).toBe(`/app/e/ncr/${ID}?space=deployment`);
    const s = session();
    s.spaces[1].activeTab = "sites";
    expect(addressOf(s, "/")).toBe("/p/deploy.sites?space=deployment&view=map");
    s.spaces[1].activeTab = "home-d";
    expect(addressOf(s, "/app/")).toBe("/app/p/space.home?space=deployment");
    s.spaces[1].activeTab = null as unknown as string;
    expect(addressOf(s, "/app")).toBe("/app/");
    expect(addressOf(null, "/app/")).toBeNull();
  });
});

describe("our links met inside Omega Star", () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  const ncr = { kind: "entity", type: "ncr", id: ID };

  it("a click on one of our links opens it here", () => {
    expect(clickedLink(`https://omegastar.exowatt.com/e/ncr/${ID}`, click, { desktop: false })).toEqual(ncr);
    expect(clickedLink(`omegastar://open/ncr/${ID}`, click, { desktop: true })).toEqual(ncr);
    expect(clickedLink("https://example.com/", click, { desktop: true })).toBeNull();
  });

  it("in a browser, new-tab clicks and omegastar:// stay the browser's", () => {
    const url = `https://omegastar.exowatt.com/e/ncr/${ID}`;
    expect(clickedLink(url, { ...click, metaKey: true }, { desktop: false })).toBeNull();
    expect(clickedLink(url, { ...click, target: "_blank" }, { desktop: false })).toBeNull();
    expect(clickedLink(url, { ...click, button: 1 }, { desktop: false })).toBeNull();
    expect(clickedLink(url, { ...click, defaultPrevented: true }, { desktop: true })).toBeNull();
    expect(clickedLink(`omegastar://open/ncr/${ID}`, click, { desktop: false })).toBeNull();
    expect(clickedLink(url, { ...click, metaKey: true, target: "_blank" }, { desktop: true })).toEqual(ncr);
  });

  it("a plain click on an anchor that opens itself (data-own-click) is left to it", () => {
    const open = vi.fn();
    const stop = interceptLinkClicks(open, { desktop: true });
    const link = (own: boolean) => {
      const a = Object.assign(document.createElement("a"), { href: `https://omegastar.exowatt.com/e/ncr/${ID}` });
      if (own) a.setAttribute("data-own-click", "");
      a.append(document.createElement("span"));
      document.body.append(a);
      return a;
    };
    const fire = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
    const own = link(true);
    expect(fire(own.firstElementChild!)).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(fire(link(false))).toBe(false);
    expect(open).toHaveBeenCalledWith(ncr);
    fire(own, { metaKey: true });
    expect(open).toHaveBeenCalledTimes(2);
    stop();
    document.body.replaceChildren();
  });

  it("⌘T on one of our addresses opens its tab, not a site", async () => {
    expect(ourLinkIn({ kind: "web", params: { url: `https://omegastar.exowatt.com/app/p/changewatch` } })).toEqual({ kind: "page", page: { kind: "changewatch" } });
    expect(ourLinkIn({ kind: "web", params: { url: "https://example.com" } })).toBeNull();
    expect(ourLinkIn({ kind: "deploy.sites" })).toBeNull();
    const s = session();
    const call = vi.fn(async (_op: string, _args: unknown) => s);
    const wrapped = withOurLinks(call as never, () => s);
    await wrapped("tab_open", { page: { kind: "web", params: { url: "https://example.com" } } });
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "web", params: { url: "https://example.com" } } });
    await wrapped("tab_open", { page: { kind: "web", params: { url: `https://omegastar.exowatt.com/app/p/changewatch` } } });
    // The open changewatch tab (in another space) is reused rather than a site tab opened.
    expect(call.mock.calls.some(([op, a]) => op === "tab_open" && (a as { page: { kind: string } } | undefined)?.page.kind === "web" && JSON.stringify(a).includes("changewatch"))).toBe(false);
  });
});

describe("the desktop app reports itself", () => {
  it("platform and version, or nothing", () => {
    expect(desktopReport("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "0.42.1")).toEqual({ platform: "macos", version: "0.42.1" });
    expect(desktopReport("Mozilla/5.0 (X11; Linux x86_64)", " 1.2.3-beta+4 ")).toEqual({ platform: "linux", version: "1.2.3-beta+4" });
    expect(desktopReport("Mozilla/5.0 (Macintosh)", "1.0 <x>")).toBeNull();
    expect(desktopReport("Mozilla/5.0", "1.0")).toBeNull();
  });
});
