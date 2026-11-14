// UI hard rule as a test: no coloured borders, outlines or rings anywhere in the editor's CSS (state is a glyph and
// a text colour; selection is a neutral hairline). Keyboard focus rings on controls are the one exception.
import "../testing/setup";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import postcss from "postcss";

const ROOT = resolve(process.cwd(), "src/docs/editor");
const EDGE = /^(outline|border|box-shadow)/;
const COLOUR = /--(focus-ring|focus-color|accent[\w-]*|info|warn|bad|ok)\b|#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
const TINT = /--(accent[\w-]*|focus-ring|focus-color)\b/;
/** Keyboard focus on controls, and the collaborator caret (its colour is who it is). */
const EXEMPT_SELECTOR = /:focus-visible|:focus\b|\.os-caret/;

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "dev" || f === "node_modules" ? [] : cssFiles(p);
    return p.endsWith(".css") ? [p] : [];
  });
}

describe("editor CSS follows the no-coloured-border rule", () => {
  it("has no coloured outline, border or ring, and no accent tint", () => {
    const bad: string[] = [];
    for (const file of cssFiles(ROOT)) {
      postcss.parse(readFileSync(file, "utf8")).walkDecls((d) => {
        const rule = d.parent as postcss.Rule;
        const sel = rule.selector ?? "";
        if (EXEMPT_SELECTOR.test(sel)) return;
        const edge = EDGE.test(d.prop) && COLOUR.test(d.value);
        const tint = /^background/.test(d.prop) && TINT.test(d.value);
        if (edge || tint) bad.push(`${relative(ROOT, file)}: ${sel} { ${d.prop}: ${d.value} }`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("keeps the block grip draggable in WebKit (`all: unset` on its button class drops -webkit-user-drag)", () => {
    let ok = false;
    postcss.parse(readFileSync(join(ROOT, "impl/features/blocks/blocks.css"), "utf8")).walkDecls("-webkit-user-drag", (d) => {
      if ((d.parent as postcss.Rule).selector === ".os-blk-grip" && d.value === "element") ok = true;
    });
    expect(ok).toBe(true);
  });
});
