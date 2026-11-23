// catalog/layout.json is generated from catalog/layout/*.json (scripts/build-layout.mjs).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error the generator is plain ESM JavaScript with no types
import { buildLayout } from "../../../../scripts/build-layout.mjs";

it("has catalog/layout.json up to date (npm run build:layout)", () => {
  const committed = readFileSync(resolve(__dirname, "../../../../catalog/layout.json"), "utf8");
  expect(committed === (buildLayout() as string), "catalog/layout.json is stale: run `npm run build:layout` and commit it").toBe(true);
});
