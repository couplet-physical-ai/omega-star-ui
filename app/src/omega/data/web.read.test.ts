import { createServer, type Server } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { webData } from "./web";

const nativeFetch = globalThis.fetch;
let server: Server | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  if (server) { server.closeAllConnections(); await new Promise<void>((done) => server!.close(() => done())); }
  server = undefined;
});

async function listen() {
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const address = server!.address();
  if (!address || typeof address === "string") throw new Error("HTTP fixture did not listen");
  return `http://127.0.0.1:${address.port}`;
}

it("network-only reads bypass a warm browser cache and propagate native failures", async () => {
  let failed = false, hits = 0;
  server = createServer((_req, res) => {
    hits++;
    res.writeHead(failed ? 503 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(failed ? { error: { message: "native GET failed" } } : { items: [] }));
  });
  const fetcher = vi.fn((input: string, init: RequestInit) => nativeFetch(input, init));
  vi.stubGlobal("fetch", fetcher);
  const backend = webData(await listen());
  expect(await backend.query("/documents")).toEqual({ items: [] });
  failed = true;
  expect(await backend.query("/documents", undefined, { maxAgeMs: 60000 })).toEqual({ items: [] });
  await expect(backend.query("/documents", undefined, { maxAgeMs: 60000, networkOnly: true })).rejects.toMatchObject({ message: "native GET failed", status: 503 });
  expect(hits).toBe(2);
  expect(fetcher.mock.calls[0][1].cache).toBeUndefined();
  expect(fetcher.mock.calls[1][1].cache).toBe("no-store");
});

it("aborts the actual hosted GET while its response body is stalled", async () => {
  let started!: () => void, closed!: () => void, reading!: () => void;
  const bodyStarted = new Promise<void>((done) => { started = done; });
  const bodyClosed = new Promise<void>((done) => { closed = done; });
  const bodyReading = new Promise<void>((done) => { reading = done; });
  server = createServer((_req, res) => {
    res.on("close", closed);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"items":['); started();
  });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const response = await nativeFetch(input, init);
    const read = response.text.bind(response);
    response.text = () => { const pending = read(); reading(); return pending; };
    return response;
  });
  const backend = webData(await listen());
  const controller = new AbortController();
  const pending = backend.query("/documents", undefined, { networkOnly: true, signal: controller.signal });
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await bodyStarted;
  await bodyReading;
  controller.abort();
  await rejected;
  await bodyClosed;
  await expect(backend.query("/documents", undefined, { networkOnly: true, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
});
