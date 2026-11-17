// The gateway lane on the wire, from the browser: crates/omega-agent/src/model.rs and cache.rs.
// The transcript is kept in OpenAI's chat shape and sent as is to `{gateway}/v1/chat/completions`
// (LiteLLM answers CORS for any origin). No temperature, no thinking, tool_choice auto,
// prompt-cache marks (system end, last tool, the rolling pair), keys sorted so the same history
// is the same bytes every turn. The Anthropic lane is desktop-only: its key never enters a browser.

import { family, gatewayReady, modelName, setupHint, type Effective } from "./intelligence";
import { localAccess, type LocalAccess } from "../../../pages/embed/embed";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = { [k: string]: Json };
/** One reply in the chat shape plus `_stop`, `_model`, `_usage`. */
export type Reply = Obj;

/** Output tokens a reply may take (a big tool call has to fit). */
export const OUTPUT_LIMIT = 16_000;
/** The old ceiling, for a gateway model that refuses the new one. */
export const FALLBACK_LIMIT = 4_096;
/** Long enough for a 16k-token reply from a slow model. */
export const TIMEOUT_MS = 300_000;
/** Anthropic's ceiling on cache_control marks in one request. */
export const MARK_LIMIT = 4;

export type Marks = "none" | "prefix" | "rolling";

const MARK: Obj = { type: "ephemeral" };

/** Whether a model behind the gateway takes cache_control: any spelling of a Claude tier does. */
export const gatewayCaches = (model: string) => family(model) !== null;

/** Whether an error answer says the marks were the problem. */
export function marksRefused(data: string): boolean {
  const t = data.slice(0, 4000).toLowerCase();
  return t.includes("prompt caching") || t.includes("cache_control") || t.includes("cachepoint");
}

/** JSON with every object's keys sorted, recursively: the one byte order for a cache key. */
export function sorted(v: Json): Json {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object") {
    const out: Obj = {};
    for (const k of Object.keys(v).sort()) out[k] = sorted(v[k]);
    return out;
  }
  return v;
}

const role = (m: Json) => (m && typeof m === "object" && !Array.isArray(m) && typeof m.role === "string" ? m.role : "");

/** The previous request's last message and this one's, by role; only `takes` roles are marked. */
export function rollingIndices(roles: string[], takes: string[]): number[] {
  const last = roles.length - 1;
  if (last < 0) return [];
  const out: number[] = [];
  const reply = roles.lastIndexOf("assistant");
  if (reply > 0 && reply - 1 !== last && takes.includes(roles[reply - 1])) out.push(reply - 1);
  if (takes.includes(roles[last])) out.push(last);
  return out;
}

/** A message whose content is a non-empty string, as one text part. */
export function asParts(m: Obj): Obj {
  if (typeof m.content === "string" && m.content) return { ...m, content: [{ type: "text", text: m.content }] };
  return { ...m };
}

function markable(b: Json): boolean {
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  const t = b.type;
  if (t === "thinking" || t === "redacted_thinking" || t === undefined || t === null) return false;
  if (t === "text") return typeof b.text === "string" && b.text !== "";
  return true;
}

/** The message with its last content part marked; null when nothing a mark can sit on. */
export function marked(m: Obj): Obj | null {
  const out = asParts(m);
  const parts = out.content;
  if (!Array.isArray(parts) || !parts.length) return null;
  const last = parts[parts.length - 1];
  if (!markable(last)) return null;
  out.content = [...parts.slice(0, -1), { ...(last as Obj), cache_control: MARK }];
  return out;
}

/** The gateway's chat shape: messages (system first) and tools with the marks for `marks`. */
export function chatMarks(messages: Obj[], tools: Obj[], marks: Marks): [Obj[], Obj[]] {
  const msgs = messages.map((m) => ({ ...m }));
  const tls = tools.map((t) => ({ ...t }));
  if (marks === "none") return [msgs, tls];
  let used = 0;
  const sys = msgs.findIndex((m) => role(m) === "system");
  if (sys >= 0) {
    const w = marked(msgs[sys]);
    if (w) {
      msgs[sys] = w;
      used++;
    }
  }
  if (tls.length) {
    tls[tls.length - 1] = { ...tls[tls.length - 1], cache_control: MARK };
    used++;
  }
  if (marks !== "rolling") return [msgs, tls];
  for (let i = 0; i < msgs.length; i++) if (role(msgs[i]) === "user" || role(msgs[i]) === "tool") msgs[i] = asParts(msgs[i]);
  for (const i of rollingIndices(msgs.map(role), ["user", "tool"])) {
    if (used >= MARK_LIMIT) break;
    const w = marked(msgs[i]);
    if (w) {
      msgs[i] = w;
      used++;
    }
  }
  return [msgs, tls];
}

/** The gateway's chat-completions body. */
export function gatewayBody(model: string, maxTokens: number, messages: Obj[], tools: Obj[], marks: Marks): Obj {
  const [m, t] = chatMarks(messages, tools, gatewayCaches(model) ? marks : "none");
  const body: Obj = { model, max_tokens: maxTokens, messages: m };
  if (t.length) {
    body.tools = t;
    body.tool_choice = "auto";
  }
  return sorted(body) as Obj;
}

/** One turn's tokens: prompt, read from the cache, written, output. */
export function usageChat(payload: Obj): Obj | null {
  const u = payload.usage;
  if (!u || typeof u !== "object" || Array.isArray(u)) return null;
  const int = (v: Json | undefined) => (typeof v === "number" ? Math.trunc(v) : 0);
  const d = u.prompt_tokens_details && typeof u.prompt_tokens_details === "object" && !Array.isArray(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  return {
    prompt: int(u.prompt_tokens),
    cached: Math.max(int(d.cached_tokens), int(u.cache_read_input_tokens)),
    written: Math.max(int(u.cache_creation_input_tokens), int(d.cache_creation_tokens)),
    output: int(u.completion_tokens),
  };
}

/** A chat-completions answer's message, with `_stop`, `_model`, `_usage`. */
export function chatMessageFromGateway(payload: Json): Reply {
  const p = (payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}) as Obj;
  const choice = Array.isArray(p.choices) ? (p.choices[0] as Obj | undefined) : undefined;
  const msg = choice && typeof choice.message === "object" && choice.message && !Array.isArray(choice.message) ? { ...(choice.message as Obj) } : null;
  if (!msg) throw new Error("router answered with no choices");
  if (typeof choice!.finish_reason === "string") msg._stop = choice!.finish_reason;
  if (typeof p.model === "string") msg._model = p.model;
  const u = usageChat(p);
  if (u) msg._usage = u;
  return msg;
}

/** Whether the reply stopped because it ran out of output tokens. */
export const cutOff = (r: Reply) => r._stop === "length" || r._stop === "max_tokens";

export function textOf(content: Json | undefined): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === "object" && !Array.isArray(p) && typeof p.text === "string" ? p.text : "")).join("");
  return "";
}

/** The router refused Omegastar's key (rotated or revoked): time to ask Omegastar again. */
export const keyRefused = (error: string) => error.startsWith("router 401") || error.startsWith("router 403");

/** The first JSON object in a reply, fences and chatter ignored. */
export function jsonIn(text: string): Obj {
  const open = text.indexOf("{");
  const close = text.lastIndexOf("}");
  if (open < 0 || close <= open) return {};
  try {
    const v = JSON.parse(text.slice(open, close + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export interface Net {
  fetch: typeof fetch;
}

/**
 * Why a browser page could not reach the gateway: it is on the work network, so Chrome's Local Network Access
 * asks once (Allow) or, once refused, blocks it without a word; the desktop app never meets this.
 */
export function unreachable(url: string, access: LocalAccess): string {
  const host = URL.canParse(url) ? new URL(url).host : url;
  if (access === "denied")
    return `This browser blocks Omega Star from reaching Exowatt's model server (${host}, on the work network). Allow "Local network access" for this site (the icon left of the address, then Site settings) and try again.`;
  return `Couldn't reach Exowatt's model server (${host}). It is on the work network: connect to it or the VPN, and choose Allow if the browser asks to reach your local network.`;
}

/** POST JSON; returns status and body text. Transport failures as a sentence. */
async function post(net: Net, url: string, headers: Record<string, string>, body: string, timeoutMs: number, signal?: AbortSignal): Promise<[number, string]> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
  const off = () => ctl.abort(signal?.reason);
  signal?.addEventListener("abort", off);
  try {
    const res = await net.fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body, signal: ctl.signal, credentials: "omit" });
    return [res.status, await res.text()];
  } catch (e) {
    if (signal?.aborted) throw new Error("Stopped");
    if (ctl.signal.aborted) throw new Error(`The model took more than ${Math.round(timeoutMs / 60_000)} minutes to answer, so the request was given up. Try a smaller piece of the job.`);
    throw new Error(unreachable(url, await localAccess()));
  } finally {
    clearTimeout(t);
    signal?.removeEventListener("abort", off);
  }
}

const snippet = (s: string, n: number) => [...s].slice(0, n).join("");
const stringify = (v: Json) => JSON.stringify(sorted(v));

async function gatewayComplete(net: Net, eff: Effective, model: string, messages: Obj[], tools: Obj[], limit: number, marks: Marks, signal?: AbortSignal): Promise<Reply> {
  if (!gatewayReady(eff)) throw new Error("No model key from Omegastar yet — Settings › Intelligence");
  const url = `${eff.gatewayUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const [status, data] = await post(net, url, { Authorization: `Bearer ${eff.gatewayKey}` }, stringify(gatewayBody(model, limit, messages, tools, marks)), TIMEOUT_MS, signal);
  if (status !== 200 && marks !== "none" && marksRefused(data)) return gatewayComplete(net, eff, model, messages, tools, limit, "none", signal);
  if (status === 400 && limit > FALLBACK_LIMIT && snippet(data, 2000).includes("max_tokens")) return gatewayComplete(net, eff, model, messages, tools, FALLBACK_LIMIT, marks, signal);
  if (status !== 200) throw new Error(`router ${status}: ${snippet(data, 300)}`);
  let payload: Json;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new Error("router answered with no choices");
  }
  return chatMessageFromGateway(payload);
}

/** One turn on the lane in force (the gateway; the system prompt goes first). */
export async function complete(net: Net, eff: Effective, system: string, messages: Obj[], tools: Obj[], limit: number, marks: Marks, signal?: AbortSignal): Promise<Reply> {
  if (eff.lane !== "gateway") throw new Error(`No model configured — ${setupHint(eff)}`);
  return gatewayComplete(net, eff, modelName(eff), [{ role: "system", content: system }, ...messages], tools, limit, marks, signal);
}

export interface Ask {
  text: string;
  json: Obj;
  latencyMs: number;
  model: string;
}

/** One-shot: a system prompt and one question, marks on the prefix only. */
export async function ask(net: Net, eff: Effective, system: string, user: string, maxTokens: number, timeoutMs: number): Promise<Ask> {
  if (eff.lane !== "gateway" || !gatewayReady(eff)) throw new Error(`No model configured — ${setupHint(eff)}`);
  const started = performance.now();
  const model = modelName(eff);
  const all: Obj[] = [{ role: "system", content: system }, { role: "user", content: user }];
  const url = `${eff.gatewayUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const send = (marks: Marks) => post(net, url, { Authorization: `Bearer ${eff.gatewayKey}` }, stringify(gatewayBody(model, maxTokens, all, [], marks)), timeoutMs);
  let [status, data] = await send("prefix");
  if (status !== 200 && marksRefused(data)) [status, data] = await send("none");
  if (status !== 200) throw new Error(`router ${status}: ${snippet(data, 300)}`);
  let payload: Json;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new Error("router answered with no choices");
  }
  const reply = chatMessageFromGateway(payload);
  const text = textOf(reply.content);
  return { text, json: jsonIn(text), latencyMs: performance.now() - started, model: typeof reply._model === "string" ? reply._model : model };
}
