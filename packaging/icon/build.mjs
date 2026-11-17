// Renders the Omega Star icon sources into the app. Called by build.sh (which supplies @resvg/resvg-js).
//   node build.mjs <deps-dir> <stage-dir>      stage 1: writes <stage>/icon-1024.png for `tauri icon`
//   node build.mjs <deps-dir> <stage-dir> post stage 2: small-size overrides, icon.ico, favicon, in-app mark
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const [deps, stage, phase] = process.argv.slice(2);
const { Resvg } = createRequire(path.join(deps, "noop.js"))("@resvg/resvg-js");
const here = path.dirname(new URL(import.meta.url).pathname);
const app = path.resolve(here, "../../app");
const icons = path.join(app, "src-tauri/icons");
const MAIN = path.join(here, "omega-star.svg");
const SMALL = path.join(here, "omega-star-small.svg");

const render = (svg, px, edit = (s) => s) =>
  Buffer.from(new Resvg(edit(fs.readFileSync(svg, "utf8")), { fitTo: { mode: "width", value: px }, font: { loadSystemFonts: false } }).render().asPng());

if (phase !== "post") {
  fs.writeFileSync(path.join(stage, "icon-1024.png"), render(MAIN, 1024));
} else {
  // 16-32 px use the grid-fitted small cut; larger sizes keep the full artwork (macOS grid margin).
  fs.writeFileSync(path.join(icons, "32x32.png"), render(SMALL, 32));
  const frames = [16, 24, 32, 48, 64, 256].map((s) => [s, render(s <= 32 ? SMALL : MAIN, s)]);
  // ICO with PNG-compressed entries (same layout `tauri icon` writes).
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
  let off = head.length;
  frames.forEach(([s, png], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(s % 256, e); head.writeUInt8(s % 256, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(off, e + 12);
    off += png.length;
  });
  fs.writeFileSync(path.join(icons, "icon.ico"), Buffer.concat([head, ...frames.map(([, p]) => p)]));
  // Web favicon (browser tab, 16-32 css px) and the full-res copy.
  fs.writeFileSync(path.join(app, "public/favicon-64.png"), render(SMALL, 64));
  fs.writeFileSync(path.join(app, "public/favicon.png"), render(MAIN, 1024));
  // The design system's marks for the app UI (Settings header, sign-in, About, the empty stage), as SVG.
  const ds = path.resolve(here, "../../design-system/brand");
  for (const f of ["logo-mark.svg", "logo-mark-small.svg", "logo-lockup.svg", "logo-lockup-light.svg"])
    fs.copyFileSync(path.join(ds, f), path.join(app, "public/brand", f));
  fs.writeFileSync(path.join(app, "public/brand/logo-tile.svg"), fs.readFileSync(MAIN, "utf8")
    .replace('viewBox="0 0 1024 1024" width="1024" height="1024"', 'viewBox="100 100 824 824" width="824" height="824"'));
  // In-app mark as a PNG (anything that can't take an SVG): the tile cropped to its body, without the drop shadow.
  // 192 and 512 are also the web app's manifest icons (client/app/webBuild.ts).
  for (const px of [192, 512])
    fs.writeFileSync(path.join(app, `public/brand/mark-${px}.png`), render(MAIN, px, (s) =>
      s.replace('viewBox="0 0 1024 1024" width="1024" height="1024"', 'viewBox="100 100 824 824" width="824" height="824"')
       .replace('<g filter="url(#drop)">', "<g>")));
}
