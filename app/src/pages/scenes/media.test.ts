import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserMediaUrl, desktopMediaUrl, sha256 } from "./media";
import { uuid } from "./testScenes";

const bytes = new TextEncoder().encode("recorded clip");
let blob: { blobId: string; sha256: string; size: number; contentType: string };
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:clip"; } });
  blob = { blobId: uuid(2), sha256: await sha256(bytes), size: bytes.byteLength, contentType: "video/mp4" };
});
afterEach(() => vi.unstubAllGlobals());

describe("scene media transport", () => {
  it("streams browser builds from the same-origin blob content route", () => {
    expect(browserMediaUrl(uuid(2))).toBe(`/os-api/blobs/${uuid(2)}/content`);
    expect(() => browserMediaUrl("../auth/me")).toThrow();
  });

  it("asks the desktop app for the document's blob and checks size and hash again", async () => {
    const invoke = vi.fn().mockResolvedValue(bytes.buffer.slice(0));
    await expect(desktopMediaUrl(uuid(1), blob, new AbortController().signal, invoke)).resolves.toBe("blob:clip");
    expect(invoke).toHaveBeenCalledWith("os_survey_media", { documentId: uuid(1), blobId: uuid(2) });
    await expect(desktopMediaUrl(uuid(1), { ...blob, sha256: "0".repeat(64) }, new AbortController().signal, invoke)).rejects.toThrow(/hash/);
    await expect(desktopMediaUrl(uuid(1), { ...blob, size: 3 }, new AbortController().signal, invoke)).rejects.toThrow(/size/);
    await expect(desktopMediaUrl("not-a-uuid", blob, new AbortController().signal, invoke)).rejects.toThrow(/UUID/);
    const stopped = new AbortController(); stopped.abort();
    await expect(desktopMediaUrl(uuid(1), blob, stopped.signal, invoke)).rejects.toThrow();
  });

  it("surfaces the desktop app's error message", async () => {
    const invoke = vi.fn().mockRejectedValue({ status: 0, code: "invalid", message: "sign in before reading survey media" });
    await expect(desktopMediaUrl(uuid(1), blob, new AbortController().signal, invoke)).rejects.toThrow(/sign in/);
  });
});
