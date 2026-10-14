# Agents in Omega Star: MCP, the agent pane, Jev, and who is driving

Omega Star gives agents what Copper gives them, for our pages instead of websites:

1. **The MCP server** (`127.0.0.1:4124/mcp`): every setting and every use of the app is a tool.
   That covers the session (spaces, tabs, split, layout), settings, the page in front (read it,
   click, type, screenshot), each page's own data (sheet cells, inventory rows, POs,
   milestones, O&M cards, CAD files, Orb plan/apply, canvases) and Jev.
2. **The agent pane** (⌘E, ⌘⇧E with the page in front): a chat with Claude (Haiku, Sonnet or
   Opus) that calls the same tools locally, plus your own MCP servers from `mcp.json`.
3. **Jev** (`jev_run`, `jev_step`, `jev_observe`, `jev_extract`): hand over a goal and the
   ultrafast loop works the page until DONE or BLOCKED, as in Copper.
4. **Who is driving**: whenever a hand that isn't yours is on a page, a pill in the stage's
   top-right corner names it (*Claude Code is driving*, *Jev is driving*), a warm ring sits just
   inside the stage, and the driver's card (⌥⌘J) shows its steps. **Stop** takes the app back:
   that driver's acting calls are refused for 30 s with Copper's message.

## The tool registry (Rust)

`crates/omega-mcp/src/provider.rs`. Every tool comes from a `ToolProvider` in one
`ToolRegistry`. The HTTP server's `tools/list` / `tools/call` go through it, and so does the
agent pane's loop, so an outside agent and the pane always see the same tools. Each call
carries a `Caller` (`id`, `name`, `kind: Mcp | Pane | Jev`). Every tool's schema includes an
optional `reason` string, one sentence on what and why. It's never acted on, and it's shown
on the driver card. Tools with `acts: true` light the ring and are refused after Stop.

| Provider | Lives in | Tools |
|---|---|---|
| Session | `omega-mcp` | `omega_session`, `omega_catalog`, `omega_<op>` (existing) |
| Settings | `omega-mcp` + `omega-core/settings.rs` | `omega_settings_get`, `omega_settings_set`, `omega_secret_set`, `omega_secret_status` |
| Page bridge | `omega-mcp` (over `PageBridge`) | `page_snapshot`, `page_text`, `page_click`, `page_type`, `page_press_key`, `page_scroll`, `page_select_option`, `page_screenshot`, `page_wait_for`, `page_tools` |
| Page tools | forwarded through the bridge | one MCP tool per entry the window registers (e.g. `sheet_read`, `sheet_write`, `inventory_query`, `orders_create`, `timeline_add`, `ops_move`, `cad_open`, `orb_plan`, `canvas_read`, `canvas_apply`, `goals_set`) |
| Jev | `omega-agent` | `jev_run`, `jev_step`, `jev_observe`, `jev_extract` (only while Settings › Jev is on) |
| Driver | `omega-mcp` | `omega_driver_status` (who's driving, recent steps) |

## Settings

`app/src/omega/settings.ts` is the shape (Rust mirrors it in `omega-core/src/settings.rs`,
stored as `settings.json` next to `session.json`). Secrets (`gatewayKey`, `anthropicKey`,
`jevKey`, `cloudSession`, `cloudInstanceKey`) go to the OS keychain (`keyring` crate:
Keychain on macOS, Credential Manager on Windows, Secret Service on Linux). They are never
returned, only `secrets.<name>: bool`. The browser fallback keeps them in memory only.

Tauri commands: `settings_get`, `settings_set {patch}` (deep merge, validated and clamped, unknown
keys refused; returns the new settings), `secret_set {name, value: string | null}`. Event:
`settings` (payload: Settings). Bridge: `omega.settings.get()`, `omega.settings.set(patch)`,
`omega.settings.onChange(fn)`, `omega.settings.setSecret(name, value)`.

## The page bridge (window side)

Rust emits the Tauri event `page_request` `{id, op, args, tab}` and the window answers with
`invoke("page_response", {args: {id, ok, result?, error?}})`. Rust waits 30 s at most.
`app/src/omega/bridge/` runs it:

- **DOM ops** act on the shown page (the tab's pane, never the shell): `snapshot` returns an
  accessibility-style tree with `ref`s (`e12`), Playwright-shaped. `text` is the visible text.
  `click`, `type`, `press`, `scroll` and `select` take a `ref` (from the last snapshot) or a
  `selector`. `screenshot` is a PNG of the page (a 3D canvas included).
  - Input goes in as real DOM events, so React sees it: pointer, mouse and click events,
    native value setters plus `input`/`change` events, and key events.
  - If `tab` is given and isn't shown, the bridge selects it first and waits for it to mount.
  - Same-origin iframes (canvas) are reachable; cross-origin app tabs aren't, and say so.
- **Ops registered by features**: `registerPageOp(name, fn)` in `app/src/omega/bridge/index.ts`.
  Jev registers `jev_observe` and `jev_act` (the ultrafast page script: the indexed control table
  with a freshness marker, then guarded input) from `bridge/jev.ts`.
- **Page tools**: each page kind may export tools from `app/src/pages/<kind>/tools.ts`, as
  `{name, description, inputSchema, acts, run(args, ctx)}`. They work on the page's stored data
  (`omega/store.ts`), not on its DOM, so they work whether or not the tab is open. Once
  registered, the window reports the list with `invoke("page_tools_set", {args: {tools}})`.
  Rust lists them over MCP and forwards calls as `page_request {op: "tool", args: {name, args}}`.
  After a write, the store tells open pages to reload (`store.subscribe(prefix, fn)`).

## Drivers (who is driving)

Rust tracks drivers in the registry wrapper and emits the `driver` event:
`{drivers: [{id, name, kind, state: "acting" | "thinking", since, goal?, reason?, steps: [{tool,
reason?, element?, ok, error?, ms, at}]}]}`. A driver is live from its first acting call and
until 30 s after its last; Jev runs and pane questions are live while they run.

The window draws the pill, the ring and the cards. `invoke("driver_stop", {args: {id}})` ends a
Jev run before its next action. For an MCP client or the pane, it refuses acting calls for 30 s
with: *Stopped by the user in Omega Star: they took the app back. Do not retry; tell them what
you were doing and wait…* `invoke("driver_resume", {args: {id}})` lets it back in early.
`announce: false` in settings hides the pill and ring for outside agents only.

## The agent pane

`crates/omega-agent` owns:

- **The loop** (port of Copper's `Agent.swift` / copper-linux): tools from the registry with
  `Caller{kind: Pane}`, plus `mcp.json` servers as `server__tool`. Prompt caching follows Copper
  (`docs/intelligence.md` in Copper): at most 4 `cache_control` marks, stable prefix, sorted keys.
  No temperature, no thinking block, `tool_choice: auto`. The model's text before a tool call is
  shown as the step's words. The `maxTurns` budget applies.
- **The model lanes**:
  - gateway: OpenAI-compatible, LiteLLM, floating aliases `haiku`/`sonnet`/`opus`
  - Anthropic: the Messages API with an API key
  - cloud: keys from Copper Cloud's `GET /v1/intelligence` after pairing with a
    `copper-cloud://…#p=cp_…` code; the router key goes through the gateway lane and the Jev key
    to TypeSafe
- **Jev** (port of copper-linux `crates/copper-mcp/src/ultrafast.rs`): TypeSafe System One. The
  page side is `bridge/jev.ts`.
- **Tauri commands**: `agent_ask {text, withPage}`, `agent_stop`, `agent_new_chat`,
  `agent_chat_get`, `agent_servers_reload`, `cloud_pair {code}`, `cloud_unlink`.
- **Events**: `agent` (the chat: messages and activity rows, streamed).

The window side lives in `app/src/shell/agent/`: the pane, the markdown, the activity rows, the
driver pill, ring and cards, and the Intelligence, Agents and Jev settings sections. It
registers through `app/src/shell/extensions.ts`.

## Who owns which files (while this is being built)

| Workstream | Owns |
|---|---|
| MCP coverage | `crates/omega-mcp/**` (keep `provider.rs`'s public API), `crates/omega-core/src/settings.rs`, `app/src-tauri/**` except `agent.rs`, `app/src/omega/bridge/{index,dom}.ts`, `app/src/omega/index.ts` + `settings.ts` + `store.ts`, `app/src/pages/*/tools.ts`, page `.tsx` edits needed for store reloads, `app/src/shell/settings/**` (Look, Keyboard and the dialog frame) |
| Agent and Jev | `crates/omega-agent/**`, `app/src-tauri/src/agent.rs` (+ one line each in `lib.rs` and the handler list), `app/src/omega/bridge/jev.ts`, `app/src/shell/agent/**`, `app/src/shell/settings/{Intelligence,Agents,Jev,Cloud}Section.tsx` |
| Look and speed | `app/src/shell/*.tsx` and `*.css` (not `agent/` or `settings/`), `app/src/styles/**`, page `*.css`, `app/index.html`, `app/vite.config.ts`, `tauri.conf.json` window chrome keys |
