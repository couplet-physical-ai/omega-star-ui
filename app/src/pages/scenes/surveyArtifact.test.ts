import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256, type MediaBlob } from "./media";
import { BrowserScanError, loadSurveyFile } from "./surveyArtifact";
import { uuid } from "./testScenes";

const bytes = new TextEncoder().encode("t_s,x_m,y_m,z_m,ground\n0,1,2,3,1\n");
let blob: MediaBlob;
let request: ReturnType<typeof vi.fn>;
const makeUrl = vi.fn(() => "blob:survey");
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  makeUrl.mockClear();
  vi.stubGlobal("URL", class extends URL { static createObjectURL() { return makeUrl() as string; } });
  blob = { blobId: uuid(2), sha256: await sha256(bytes), size: bytes.byteLength, contentType: "text/csv" };
  request = vi.fn(async () => new Response(bytes, { headers: { "content-type": "text/csv; charset=utf-8" } }));
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());
const load = () => loadSurveyFile(uuid(1), blob, new AbortController().signal);

describe("verified survey CSV transport", () => {
  it("uses the same-origin authenticated blob endpoint and verifies before creating a download", async () => {
    const file = await load();
    expect(file).toEqual({ text: new TextDecoder().decode(bytes), url: "blob:survey" });
    expect(request).toHaveBeenCalledWith(`/os-api/blobs/${uuid(2)}/content?stream=true`, { credentials: "same-origin", redirect: "manual", signal: expect.any(AbortSignal) });
    expect(makeUrl).toHaveBeenCalledTimes(1);
  });

  it("refuses bad hashes, wrong MIME, and failed authentication", async () => {
    blob.sha256 = "0".repeat(64);
    await expect(load()).rejects.toMatchObject({ message: /doesn't match/, fix: /hash/ });
    request.mockResolvedValue(new Response("login", { headers: { "content-type": "text/html" } }));
    await expect(load()).rejects.toMatchObject({ fix: /not CSV/ });
    request.mockResolvedValue(new Response("", { status: 401 }));
    await expect(load()).rejects.toMatchObject({ status: 401, message: /sign-in/ });
    expect(makeUrl).not.toHaveBeenCalled();
  });

  it("bounds both declared and streamed bytes and refuses truncation", async () => {
    request.mockResolvedValue(new Response(bytes, { headers: { "content-type": "text/csv", "content-length": `${blob.size + 1}` } }));
    await expect(load()).rejects.toMatchObject({ fix: /exceeds/ });
    request.mockResolvedValue(new Response(bytes, { headers: { "content-type": "text/csv" } }));
    blob.size--;
    await expect(load()).rejects.toMatchObject({ fix: /exceeds/ });
    blob.size += 2;
    request.mockResolvedValue(new Response(bytes, { headers: { "content-type": "text/csv" } }));
    await expect(load()).rejects.toMatchObject({ fix: /size differs/ });
    expect(makeUrl).not.toHaveBeenCalled();
  });

  it("says plainly when the server redirects instead of streaming (R4a-02), never as a network failure", async () => {
    request.mockResolvedValue({ type: "opaqueredirect", ok: false, status: 0, headers: new Headers(), body: null } as unknown as Response);
    await expect(load()).rejects.toBeInstanceOf(BrowserScanError);
    expect(makeUrl).not.toHaveBeenCalled();
  });

  it("refuses unsupported artifacts before making requests", async () => {
    blob.contentType = "text/html";
    await expect(load()).rejects.toMatchObject({ fix: /Unsupported/ });
    expect(request).not.toHaveBeenCalled();
  });

  it("honors cancellation without publishing a URL", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(loadSurveyFile(uuid(1), blob, controller.signal)).rejects.toThrow();
    expect(makeUrl).not.toHaveBeenCalled();
  });
});
