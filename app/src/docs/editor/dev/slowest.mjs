// The five slowest tests across the gate's suite runs (vitest JSON reports), so slowness stays visible under the
// generous 30 s per-test timeout. Usage: node slowest.mjs report.json [report.json ...]
import { readFileSync } from "node:fs";

const worst = new Map();
for (const file of process.argv.slice(2)) {
  for (const suite of JSON.parse(readFileSync(file, "utf8")).testResults ?? []) {
    const where = suite.name.replace(/^.*\/src\/docs\//, "");
    for (const t of suite.assertionResults ?? []) {
      const key = `${where} > ${t.fullName}`;
      worst.set(key, Math.max(worst.get(key) ?? 0, t.duration ?? 0));
    }
  }
}
const top = [...worst].sort((a, b) => b[1] - a[1]).slice(0, 5);
for (const [name, ms] of top) console.log(`slowest ${(ms / 1000).toFixed(2)} s  ${name}`);
