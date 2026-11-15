// Ten clients on one harness room (server.mjs + vite running): client 0 types, the others time each character and
// caret move rendering. CHROME=<headless shell> timeout 600 node src/docs/editor/dev/ten.mjs (CLIENTS, N, GAP).
const N = Number(process.env.N || 120), CLIENTS = Number(process.env.CLIENTS || 10), GAP = Number(process.env.GAP || 60);
const ROOM = `ten-${Date.now()}`;
const base = (i) => `http://127.0.0.1:5372/src/docs/editor/dev/index.html?room=${ROOM}&id=dev-person-${i}&name=Person%20${i}${i === 0 && process.env.BIG ? `&big=${process.env.BIG}` : ""}`;
import { spawn } from "node:child_process";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(process.env.CHROME, ["--headless", "--remote-debugging-port=9334", "--no-sandbox", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--window-size=1200,900", "about:blank"], { stdio: "ignore" });
let version;
for (let i = 0; i < 50 && !version; i += 1) { await sleep(200); version = await fetch("http://127.0.0.1:9334/json/version").then((r) => r.json()).catch(() => null); }
async function page() {
  const t = await fetch("http://127.0.0.1:9334/json/new?about:blank", { method: "PUT" }).then((r) => r.json());
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const waiting = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) waiting.get(m.id)(m), waiting.delete(m.id); });
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
  return { send, ev, close: () => ws.close() };
}
const pages = [];
for (let i = 0; i < CLIENTS; i += 1) {
  const p = await page();
  await p.send("Page.navigate", { url: base(i) });
  pages.push(p);
  await sleep(i === 0 ? 2500 : 600);
}
for (const p of pages) for (let k = 0; k < 100 && !(await p.ev("!!document.querySelector('.ProseMirror')?.editor && !!window.__hxProvider?.synced")); k += 1) await sleep(200);
await sleep(1500);
// Each client puts its caret somewhere (so every page draws nine carets), then client 0 goes to the end of the doc.
for (const p of pages) await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
for (const [i, p] of pages.entries()) await p.ev(`(() => { const e = document.querySelector('.ProseMirror').editor; e.commands.focus(); e.commands.setTextSelection(Math.min(${2 + i * 3}, e.state.doc.content.size - 1)); return true; })()`);
const typer = pages[0];
await typer.send("Page.bringToFront");
await typer.send("Emulation.setFocusEmulationEnabled", { enabled: true });
const typerClient = await typer.ev("window.__hxProvider.awareness.clientID");
await typer.ev(`(() => { const e = document.querySelector('.ProseMirror').editor; e.commands.focus('end'); e.commands.insertContent({ type: 'paragraph' }); window.__keys = []; window.addEventListener('keydown', () => window.__keys.push(performance.timeOrigin + performance.now()), true); return true; })()`);
const before = await pages[1].ev("document.querySelector('.ProseMirror').textContent.length");
for (const p of pages.slice(1)) await p.ev(`(() => { const pm = document.querySelector('.ProseMirror'); const base = pm.textContent.length; window.__seen = []; window.__caret = [];
  new MutationObserver((ms) => { const t = performance.timeOrigin + performance.now(); const n = pm.textContent.length - base; while (window.__seen.length < n) window.__seen.push(t);
    const c = pm.querySelector('.os-caret[data-client="${typerClient}"]'); if (c) { const r = document.createRange(); r.setStart(pm, 0); r.setEndBefore(c); const at = r.toString().length; if (at !== window.__at) { window.__at = at; window.__caret.push(t); } } }).observe(pm, { childList: true, subtree: true, characterData: true }); return base; })()`);
await sleep(500);
const letters = "abcdefghijklmnopqrstuvwxyz";
for (let k = 0; k < N; k += 1) {
  const ch = letters[k % 26];
  await typer.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
  await typer.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
  await sleep(GAP);
}
await sleep(1500);
// Caret moves without typing: arrow-left M times.
const M = 40;
await typer.ev("window.__moves = []");
for (const p of pages.slice(1)) await p.ev("window.__caret = []");
for (let k = 0; k < M; k += 1) {
  await typer.ev(`(() => { const e = document.querySelector('.ProseMirror').editor; const to = e.state.selection.from - 1; window.__moves.push(performance.timeOrigin + performance.now()); e.commands.setTextSelection(to); return to; })()`);
  await sleep(GAP * 2);
}
await sleep(1000);
const keys = await typer.ev("window.__keys");
const moves = await typer.ev("window.__moves");
const text = [], caret = [];
let complete = 0;
for (const p of pages.slice(1)) {
  const seen = await p.ev("window.__seen");
  const cs = await p.ev("window.__caret");
  if (seen.length >= N) complete += 1;
  for (let k = 0; k < Math.min(N, seen.length, keys.length); k += 1) text.push(seen[k] - keys[k]);
  if (process.env.DEBUG) console.error(JSON.stringify({ caretEvents: cs.length }));
  // Each move's first caret re-render after it.
  for (const t0 of moves) { const t = cs.find((x) => x >= t0); if (t !== undefined && t - t0 < 2000) caret.push(t - t0); }
}
const q = (xs, f) => { const s = [...xs].sort((a, b) => a - b); return +(s[Math.min(s.length - 1, Math.floor(f * s.length))] ?? NaN).toFixed(1); };
const colours = await pages[1].ev(`[...new Set([...window.__hxProvider.awareness.getStates().values()].map((s) => s.user?.color))]`);
const carets = await pages[1].ev("document.querySelectorAll('.os-caret').length");
const load = (await import("node:os")).loadavg()[0].toFixed(1);
console.log(JSON.stringify({ load, clients: CLIENTS, keys: keys.length, receiversComplete: `${complete}/${CLIENTS - 1}`, textChars: before, text: { n: text.length, p50: q(text, 0.5), p95: q(text, 0.95), max: q(text, 1) }, caret: { n: caret.length, p50: q(caret, 0.5), p95: q(caret, 0.95), max: q(caret, 1) }, distinctColours: colours.length, caretsOnPage1: carets }));
for (const p of pages) p.close();
chrome.kill();
