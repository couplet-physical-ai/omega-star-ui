// Dev-only bundle check: builds each editor entry alone and reports gzip size and forbidden modules.
// Run from client/app: timeout 600 node src/docs/editor/dev/size.mjs
import { build } from "vite";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ENTRIES = {
  static: { file: here("../static.ts"), budget: 25 * 1024, forbid: /@tiptap|prosemirror|[\\/]yjs[\\/]|y-protocols|lib0|katex|mermaid|lowlight|highlight\.js/ },
  entry: { file: here("../index.ts"), budget: 60 * 1024, forbid: /@tiptap|prosemirror|katex|mermaid|lowlight|highlight\.js/ },
  editor: { file: here("../impl/DocEditorImpl.tsx"), budget: 300 * 1024, forbid: /mermaid|katex|highlight\.js|cytoscape|lowlight/ },
};

async function measure(name, { file, budget, forbid }) {
  const out = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [react()],
    build: {
      write: false,
      target: "es2022",
      minify: true,
      cssCodeSplit: true,
      assetsInlineLimit: 0,
      rollupOptions: { input: { [name]: file }, preserveEntrySignatures: "strict", external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client"] },
    },
  });
  const outputs = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output);
  let eager = 0;
  let lazy = 0;
  const bad = [];
  for (const o of outputs) {
    const code = o.type === "chunk" ? o.code : o.source;
    const gz = gzipSync(Buffer.from(code)).length;
    const isEntry = o.type === "chunk" ? isStaticImport(outputs, o.fileName) : o.fileName.endsWith(".css") && eagerCss(outputs).has(o.fileName);
    if (!o.fileName.endsWith(".js") && !o.fileName.endsWith(".css")) continue;
    if (isEntry) eager += gz;
    else lazy += gz;
    if (o.type === "chunk" && isEntry) for (const m of Object.keys(o.modules)) if (forbid.test(m)) bad.push(m.replace(/.*node_modules[\\/]/, ""));
  }
  const ok = eager <= budget && !bad.length;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: eager ${(eager / 1024).toFixed(1)} KB gz (budget ${budget / 1024} KB), lazy ${(lazy / 1024).toFixed(1)} KB gz`);
  for (const b of [...new Set(bad)].slice(0, 20)) console.log(`     forbidden in eager graph: ${b}`);
  return ok;
}

/** CSS files imported by eagerly reachable chunks. */
function eagerCss(outputs) {
  const css = new Set();
  for (const o of outputs) if (o.type === "chunk" && isStaticImport(outputs, o.fileName)) for (const c of o.viteMetadata?.importedCss ?? []) css.add(c);
  return css;
}

/** True when `file` is reachable from an entry chunk through static imports only. */
function isStaticImport(outputs, file) {
  const chunks = outputs.filter((o) => o.type === "chunk");
  const seen = new Set();
  const stack = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const c = chunks.find((x) => x.fileName === f);
    for (const i of c?.imports ?? []) stack.push(i);
  }
  return seen.has(file);
}

let all = true;
for (const [name, e] of Object.entries(ENTRIES)) all = (await measure(name, e)) && all;
process.exit(all ? 0 : 1);
