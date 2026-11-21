// The app's own tools that a browser can serve (app/src-tauri/src/app_tools.rs and the
// omegastar_query / omegastar_status pair in app/src-tauri/src/omegastar.rs), with the same names,
// descriptions and schemas (web/tools.test.ts checks the descriptions against the Rust source).
// Signing in and out, updates, Bingo and mcp.json servers are desktop-only (NATIVE_ONLY).

import { omega } from "../../../omega";
import type { Caller } from "./drivers";
import { out, tool, type Provider, type ToolOutput, type WebTool } from "./tools";

/** An omegastar_query answer longer than this is cut (agents should page with `limit`). */
export const MCP_MAX_BYTES = 256 * 1024;

export const APP_TOOLS: WebTool[] = [
  tool(
    "omegastar_sync",
    "Sync now (Settings › Account): fetch Omegastar's latest changes into the local mirror at once instead of waiting for the next poll. Returns the status after starting it.",
    {},
    [],
    false,
  ),
  tool(
    "omegastar_clear_cache",
    "Drop the query cache and this account's local mirror (memory and disk), then download everything again (Settings › Account › Clear local copy). Slow on a big account; only when asked or when the mirror is clearly wrong.",
    {},
    [],
    true,
  ),
  tool(
    "omega_intelligence_status",
    "What Omegastar provides for models (Settings › Intelligence): whether the router (gateway) and Jev keys are provided, when they were fetched, the last outcome and its reason. Never a key.",
    {},
    [],
    false,
  ),
  tool("omega_intelligence_refresh", "Ask Omegastar for the model keys again now (Settings › Intelligence › Check now). Returns the same status as omega_intelligence_status.", {}, [], false),
  tool("omega_agent_test", "Settings › Intelligence › Test: one tiny question to the agent pane's model on its current lane, to see that it answers. Returns what it said, or the error.", {}, [], false),
  tool("omega_agent_chat", "The agent pane's conversation as the window shows it: messages, tool activity rows, whether it is running, the model and lane.", {}, [], false),
  tool(
    "omega_agent_ask",
    "Ask the agent pane (⌘E) a question, as the person typing in it would: it answers in the pane with its own model and the same tools. Returns at once; read the answer with omega_agent_chat. Not for the pane itself or Jev.",
    {
      text: { type: "string", description: "The question." },
      withPage: { type: "boolean", description: "Put the page in front into the question (default: Settings › agent.pageContext)." },
    },
    ["text"],
    true,
  ),
  tool("omega_agent_stop", "Stop the agent pane's current answer (its Stop button).", {}, [], true),
  tool("omega_agent_new_chat", "Clear the agent pane's conversation and start a new chat.", {}, [], true),
  tool(
    "omegastar_query",
    "Read Omegastar, Exowatt's shared hardware records (parts, BOMs, inventory, lots, serials and genealogy, work orders, faults, NCRs, sites, people), as the person signed in to Omega Star. GET any /api/v1 path, e.g. /parts?part_number=HIVE-LENS, /search?q=hive&kinds=part, /lots/{id}/where-used, /serials/{id}/trace. Read-only; returns the server's JSON (from the app's cache when fresh).",
    {
      path: { type: "string", description: "An /api/v1 path, with or without the /api/v1 prefix; may carry ?query." },
      query: { type: "object", description: 'More query parameters, e.g. {"limit": 50, "status": "open"} (arrays join with commas).' },
      maxAgeMs: { type: "integer", minimum: 0, description: "Accept a cached answer up to this old (default 30000; 0 always asks the server)." },
    },
    ["path"],
    false,
  ),
  tool("omegastar_status", "Whether Omega Star is signed in to Omegastar and as whom, the server, and the local mirror: seq, rows per type, online, last sync, the last error.", {}, [], false),
];

/** What the app tools reach in the web runtime. */
export interface AppHost {
  keysStatus(): unknown;
  keysRefresh(): Promise<unknown>;
  test(): Promise<string>;
  chat(): unknown;
  ask(text: string, withPage: boolean): Promise<void>;
  stop(): void;
  newChat(): void;
  pageContext(): boolean;
}

/** The body, or its first MCP_MAX_BYTES with a note on how to ask for less. */
export function clip(body: string): string {
  const bytes = new TextEncoder().encode(body);
  if (bytes.length <= MCP_MAX_BYTES) return body;
  const head = new TextDecoder().decode(bytes.slice(0, MCP_MAX_BYTES)).replace(/\uFFFD$/, "");
  return `${head}\n…(cut: the answer is ${Math.floor(bytes.length / 1024)} KB; ask for less with limit, filters or the next cursor)`;
}

type QueryArgs = Record<string, string | number | boolean | null | undefined>;

function queryOf(v: unknown): QueryArgs | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, Array.isArray(x) ? x.join(",") : (x as QueryArgs[string])]));
}

export class AppTools implements Provider {
  constructor(private host: AppHost) {}

  tools() {
    return APP_TOOLS;
  }

  call(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> | null {
    if (!APP_TOOLS.some((t) => t.name === name)) return null;
    return this.run(name, args, caller).catch((e) => out.error(e instanceof Error ? e.message : String(e)));
  }

  private async run(name: string, args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> {
    const h = this.host;
    switch (name) {
      case "omegastar_sync":
        await omega.data.syncNow();
        return out.json(await omega.data.status());
      case "omegastar_clear_cache":
        await omega.data.clearCache();
        return out.json(await omega.data.status());
      case "omegastar_status":
        return out.json(await omega.data.status());
      case "omegastar_query":
        return this.query(args);
      case "omega_intelligence_status":
        return out.json(h.keysStatus());
      case "omega_intelligence_refresh":
        return out.json(await h.keysRefresh());
      case "omega_agent_test":
        return out.json({ ok: true, answer: await h.test() });
      case "omega_agent_chat":
        return out.json(h.chat());
      case "omega_agent_ask":
        return this.ask(args, caller);
      case "omega_agent_stop":
        h.stop();
        return out.text("stopped");
      default:
        h.newChat();
        return out.text("a new chat");
    }
  }

  private async ask(args: Record<string, unknown>, caller: Caller): Promise<ToolOutput> {
    if (caller.kind !== "mcp") return out.error("omega_agent_ask is for outside agents; the pane and Jev can't ask the pane");
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text) return out.error("give text: the question");
    await this.host.ask(text, typeof args.withPage === "boolean" ? args.withPage : this.host.pageContext());
    return out.text("asked");
  }

  private async query(args: Record<string, unknown>): Promise<ToolOutput> {
    const raw = typeof args.path === "string" ? args.path.trim() : "";
    if (!raw) return out.error("path is required, e.g. /parts?limit=20");
    const path = raw.replace(/^\/?api\/v1(?=\/|$)/, "") || "/";
    const maxAgeMs = typeof args.maxAgeMs === "number" && args.maxAgeMs >= 0 ? args.maxAgeMs : 30_000;
    const body = await omega.data.query(path.startsWith("/") ? path : `/${path}`, queryOf(args.query), { maxAgeMs, networkOnly: maxAgeMs === 0 });
    return out.text(clip(typeof body === "string" ? body : JSON.stringify(body)));
  }
}
