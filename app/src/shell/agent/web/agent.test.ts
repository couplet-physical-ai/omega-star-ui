// The web agent loop against a mocked fetch (crates/omega-agent/tests/loop.rs, for the browser):
// a tool-call round trip on the gateway with the keys from /api/v1/intelligence, Stop, New chat,
// the chat kept per person, the keys asked again on a 401 and on rotation, the pane as a driver,
// and the gateway body with its prompt-cache marks (model.rs gateway_golden).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataBackend } from "../../../omega/data/client";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { localChatStore, sealed, CANCELLED, type ChatStore } from "./agent";
import { createRuntime } from "./index";
import { gatewayBody, sorted, type Obj } from "./model";
import type { DriverPayload } from "./drivers";

const ROUTER = "https://llm.test";
type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const keysBody = (key: string, updated = "2026-11-01T00:00:00Z") => ({ router: { key, url: ROUTER }, jev: { key: "jev-secret", endpoint: "https://api.typesafe.test/v1/systemone", model: "jev-latest" }, updated_at: updated });
const reply = (message: Obj, finish = "stop") => json(200, { model: "claude-sonnet-test", choices: [{ message, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 2 } });

/** A fetch that answers the keys and the gateway from scripts and keeps every request. */
function net(keys: (() => Response)[], gateway: Handler[]) {
  const seen: { url: string; body: Obj | null; auth: string | null; signal?: AbortSignal | null }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ url, body: init.body ? JSON.parse(String(init.body)) : null, auth: headers.Authorization ?? null, signal: init.signal });
    if (url.endsWith("/intelligence")) return (keys.length > 1 ? keys.shift()! : keys[0])();
    const next = gateway.shift();
    if (!next) return json(500, { error: "no more answers" });
    return next(url, init);
  }) as unknown as typeof globalThis.fetch;
  return { fetch: fetcher, seen, gatewayCalls: () => seen.filter((s) => s.url.startsWith(ROUTER)) };
}

function memoryStore(): ChatStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } as unknown as Storage;
  return Object.assign(localChatStore(storage), { data });
}

const page = vi.fn(async (op: string) => (op === "text" ? "Purchase orders\n12 requests, 4 waiting" : { ok: true }));

async function runtime(n: ReturnType<typeof net>, store = memoryStore(), clock = { t: 1_000_000 }) {
  const rt = createRuntime({ fetch: n.fetch, base: "/api/v1", store, page, startKeys: false, now: () => clock.t });
  await rt.ready;
  await rt.keys.refresh();
  return { rt, store, clock };
}

beforeEach(() => {
  setDataBackend(fakeData({ status: signedInStatus() }));
  page.mockClear();
});
afterEach(() => setDataBackend(null));

describe("the web agent loop", () => {
  it("asks the gateway with Omegastar's router key, runs the tool call and answers", async () => {
    const n = net(
      [() => json(200, keysBody("rk-1"))],
      [
        () => reply({ role: "assistant", content: "Reading first.", tool_calls: [{ id: "c1", type: "function", function: { name: "page_text", arguments: "{}" } }] }, "tool_calls"),
        () => reply({ role: "assistant", content: "12 requests, 4 waiting for approval." }),
      ],
    );
    const { rt, store } = await runtime(n);
    const drivers: DriverPayload[] = [];
    rt.onDrivers((p) => drivers.push(p));
    expect(rt.chat().ready).toBe(true);
    await rt.ask("How many requests?", false);
    await rt.agent.settled();

    const s = rt.chat();
    expect(s.busy).toBe(false);
    expect(s.items.map((i) => i.kind)).toEqual(["user", "assistant", "tool", "assistant"]);
    const step = s.items[2];
    expect(step).toMatchObject({ tool: "page_text", ok: true, running: false, title: "Reading the page's text" });
    expect(step.text).toContain("→ Purchase orders");
    expect(s.items[3].text).toBe("12 requests, 4 waiting for approval.");
    expect(s.answeredBy).toBe("claude-sonnet-test");

    const [first, second] = n.gatewayCalls();
    expect(first.url).toBe(`${ROUTER}/v1/chat/completions`);
    expect(first.auth).toBe("Bearer rk-1");
    expect(first.body!.model).toBe("opus");
    expect(first.body!.tool_choice).toBe("auto");
    const names = (first.body!.tools as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(["omega_session", "omega_open_page", "page_text", "page_snapshot", "omegastar_query", "jev_run", "omega_driver_status"]));
    expect(names).not.toContain("omega_secret_set");
    const sys = (first.body!.messages as Obj[])[0];
    expect(JSON.stringify(sys)).toContain("You are the agent inside Omega Star");
    expect(JSON.stringify(sys)).toContain("web app in the user's browser");
    expect(JSON.stringify(second.body)).toContain("Purchase orders");
    expect(JSON.stringify(second.body).match(/cache_control/g)?.length).toBe(4);
    expect(page).toHaveBeenCalledWith("text", {}, null, expect.objectContaining({ id: "agent-pane", kind: "pane" }));

    // The pane drove: live while it ran, then let go.
    expect(drivers.some((p) => p.drivers.some((d) => d.id === "agent-pane" && d.name === "Agent" && d.kind === "pane" && d.goal === "How many requests?"))).toBe(true);
    expect(drivers.some((p) => p.drivers.some((d) => d.steps.some((st) => st.tool === "page_text" && st.ok)))).toBe(true);
    expect(rt.drivers().drivers).toEqual([]);

    // Saved per person, never with a key.
    const saved = store.data.get("omega-star.agent-chat.v1:p-ada")!;
    expect(saved).toContain("12 requests, 4 waiting for approval.");
    expect(saved).not.toMatch(/rk-1|jev-secret/);
    expect(rt.keys.get()).not.toHaveProperty("jevKey");
    expect(JSON.stringify(rt.keys.get())).not.toContain("jev-secret");
  });

  it("stops: the request is abandoned, the transcript says so and every call is answered", async () => {
    let aborted = false;
    const n = net(
      [() => json(200, keysBody("rk-1"))],
      [
        (_u, init) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new DOMException("aborted", "AbortError"));
            });
          }),
      ],
    );
    const { rt } = await runtime(n);
    await rt.ask("Do a long thing", false);
    await vi.waitFor(() => expect(n.gatewayCalls().length).toBe(1));
    expect(rt.chat().busy).toBe(true);
    await rt.stop();
    await rt.agent.settled();
    expect(aborted).toBe(true);
    const s = rt.chat();
    expect(s.busy).toBe(false);
    expect(s.status).toBe("Stopped");
    expect(s.items.at(-1)).toMatchObject({ kind: "note", text: "Stopped" });
    expect(rt.drivers().drivers).toEqual([]);
  });

  it("New chat clears the transcript and what is saved; a reload brings the chat back", async () => {
    const n = net([() => json(200, keysBody("rk-1"))], [() => reply({ role: "assistant", content: "Hello." }), () => reply({ role: "assistant", content: "Again." })]);
    const { rt, store } = await runtime(n);
    await rt.ask("Hi", false);
    await rt.agent.settled();
    expect(rt.chat().items.map((i) => i.text)).toEqual(["Hi", "Hello."]);

    const again = await runtime(n, store);
    expect(again.rt.chat().items.map((i) => i.text)).toEqual(["Hi", "Hello."]);
    await again.rt.newChat();
    expect(again.rt.chat().items).toEqual([]);
    expect(JSON.parse(store.data.get("omega-star.agent-chat.v1:p-ada")!).items).toEqual([]);
  });

  it("asks Omegastar again when the router refuses the key, and uses the rotated key", async () => {
    const n = net(
      [() => json(200, keysBody("rk-old", "2026-11-01T00:00:00Z")), () => json(200, keysBody("rk-new", "2026-11-02T00:00:00Z"))],
      [() => json(401, { error: { message: "invalid key" } }), () => reply({ role: "assistant", content: "Fine." })],
    );
    const { rt, clock } = await runtime(n);
    clock.t += 61_000;
    await rt.ask("Hi", false);
    await rt.agent.settled();
    expect(rt.chat().items.at(-1)).toMatchObject({ kind: "note", ok: false });
    expect(rt.chat().items.at(-1)!.text).toMatch(/^router 401/);
    await vi.waitFor(() => expect(rt.keys.status().updatedAt).toBe("2026-11-02T00:00:00Z"));
    await rt.ask("Hi again", false);
    await rt.agent.settled();
    expect(n.gatewayCalls().map((c) => c.auth)).toEqual(["Bearer rk-old", "Bearer rk-new"]);
    expect(rt.chat().items.at(-1)!.text).toBe("Fine.");
  });

  it("says what's missing when Omegastar provides no key, and reports a 401 as signed out", async () => {
    const n = net([() => json(401, { error: { code: "unauthorized" } })], []);
    const { rt } = await runtime(n);
    expect(rt.keys.status()).toMatchObject({ outcome: "signed out (401)", provides: [] });
    expect(rt.chat().ready).toBe(false);
    await rt.ask("Hi", false);
    expect(rt.chat().items.at(-1)!.text).toBe("Not set up yet — Omegastar hasn't provided a model key yet (Settings › Intelligence).");
    expect(n.gatewayCalls()).toEqual([]);
  });

  it("Settings › Intelligence › Test answers with the model's own name", async () => {
    const n = net([() => json(200, keysBody("rk-1"))], [() => reply({ role: "assistant", content: "ready" })]);
    const { rt } = await runtime(n);
    await expect(rt.test()).resolves.toBe("claude-sonnet-test");
    const [ask] = n.gatewayCalls();
    expect(ask.body!.max_tokens).toBe(20);
    expect(JSON.stringify(ask.body).match(/cache_control/g)?.length).toBe(1);
  });
});

describe("the wire shape", () => {
  const tools: Obj[] = [
    { type: "function", function: { name: "page_text", description: "Read", parameters: { type: "object", properties: {} } } },
    { type: "function", function: { name: "orders_create", description: "Make", parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } } },
  ];
  const history: Obj[] = [
    { role: "user", content: "<page>\nPurchase orders\n</page>\n\nmake a PR" },
    { role: "assistant", content: "Reading first.", tool_calls: [{ id: "c1", type: "function", function: { name: "page_text", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c1", content: "12 requests" },
    { role: "user", content: [{ type: "text", text: "Screenshot from the tool call above:" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
  ];

  it("matches model.rs gateway_golden byte for byte", () => {
    const all = [{ role: "system", content: "You are the agent." }, ...history];
    const golden = {
      max_tokens: 16000,
      messages: [
        { content: [{ cache_control: { type: "ephemeral" }, text: "You are the agent.", type: "text" }], role: "system" },
        { content: [{ cache_control: { type: "ephemeral" }, text: "<page>\nPurchase orders\n</page>\n\nmake a PR", type: "text" }], role: "user" },
        { content: "Reading first.", role: "assistant", tool_calls: [{ function: { arguments: "{}", name: "page_text" }, id: "c1", type: "function" }] },
        { content: [{ text: "12 requests", type: "text" }], role: "tool", tool_call_id: "c1" },
        { content: [{ text: "Screenshot from the tool call above:", type: "text" }, { cache_control: { type: "ephemeral" }, image_url: { url: "data:image/png;base64,AAAA" }, type: "image_url" }], role: "user" },
      ],
      model: "sonnet",
      tool_choice: "auto",
      tools: [
        { function: { description: "Read", name: "page_text", parameters: { properties: {}, type: "object" } }, type: "function" },
        { cache_control: { type: "ephemeral" }, function: { description: "Make", name: "orders_create", parameters: { properties: { title: { type: "string" } }, required: ["title"], type: "object" } }, type: "function" },
      ],
    };
    expect(JSON.stringify(gatewayBody("sonnet", 16000, all, tools, "rolling"))).toBe(JSON.stringify(sorted(golden as unknown as Obj)));
    expect(JSON.stringify(gatewayBody("kimi", 100, all, tools, "rolling"))).not.toContain("cache_control");
  });

  it("seals the history: dangling calls answered, orphans dropped", () => {
    const out = sealed([
      { role: "tool", tool_call_id: "x", content: "orphan" },
      { role: "user", content: "hi" },
      { role: "assistant", tool_calls: [{ id: "a", type: "function", function: { name: "t", arguments: "{}" } }, { id: "b", type: "function", function: { name: "t", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "a", content: "done" },
    ]);
    expect(out.map((m) => [m.role, m.tool_call_id ?? null, m.content ?? null])).toEqual([
      ["user", null, "hi"],
      ["assistant", null, null],
      ["tool", "a", "done"],
      ["tool", "b", CANCELLED],
    ]);
  });
});

describe("the gateway out of reach in a browser", () => {
  it("says the server is on the work network, and how to allow it once the browser refused", async () => {
    const { unreachable } = await import("./model");
    const url = "https://llm.dev.example.internal/v1/chat/completions";
    expect(unreachable(url, "prompt")).toMatch(/llm\.dev\.exowatt\.com.*work network.*choose Allow/);
    expect(unreachable(url, "unknown")).toMatch(/connect to it or the VPN/);
    expect(unreachable(url, "denied")).toMatch(/blocks Omega Star.*Local network access.*Site settings/);
  });
});
