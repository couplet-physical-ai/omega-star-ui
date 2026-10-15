// Omega Star app icon — SVG source generator (no dependencies).
//   node gen-svg.mjs            rewrites omega-star.svg, omega-star-small.svg and variants/*.svg next to this file
// The shipped icon is the design system's app tile ("raycast": the red mark on a near-black squircle
// with a red nebula and stars). Its full-size art is client/design-system/brand/logo-tile.svg (owned by
// brand/gen-astral.mjs there) and is copied as-is; its 16-32 px cut is generated here (no nebula or
// stars, which vanish at that size). "ember" (the Exowatt-orange tile), "night" and "nova" are kept as
// alternates in variants/.
// Every *-small.svg is the 16-32 px cut: near full-bleed tile, heavier Omega with edges on the 16 px grid.
// After editing, run ./build.sh to re-render the app icons.
import fs from "node:fs";
import path from "node:path";
const here = path.dirname(new URL(import.meta.url).pathname);
const SHIPPED = "raycast";
const TILE = path.resolve(here, "../../design-system/brand/logo-tile.svg");
const f = (n) => +n.toFixed(2);

// macOS squircle: superellipse n=5 fitted to the 824 body on the 1024 grid.
function squircle(cx, cy, half, n = 5, steps = 128) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const c = Math.cos(t), s = Math.sin(t);
    pts.push([cx + half * Math.sign(c) * Math.abs(c) ** (2 / n), cy + half * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  return "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L") + "Z";
}
// Five-point star, rounded via stroke-linejoin round when drawn.
function star(cx, cy, R, ratio = 0.46) {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? R * ratio : R;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    p.push(`${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`);
  }
  return "M" + p.join("L") + "Z";
}
// Omega as ONE filled contour (no stroke offsets, so no cusps): outer bowl + legs + feet, inner counter.
//  cx,cy: bowl centre; Ro/Ri: outer/inner bowl radius; leg: centre-to-leg-centre; base: baseline y;
//  footH: foot thickness; footOut: half-width of the feet; r: corner radius on foot ends.
function omega({ cx = 512, cy = 470, Ro = 238, Ri = 154, leg = 98, base = 742, footH = 60, footOut = 266, r = 12,
                 oa = 0.30, ob = 0.62, ia = 0.42, ib = 0.70 }) {
  const w = Ro - Ri, footTop = base - footH;
  const lo = cx - leg - w / 2, li = cx - leg + w / 2;   // left leg outer / inner x
  const ro = cx + leg + w / 2, ri = cx + leg - w / 2;   // right leg outer / inner x
  const L = cx - footOut, R = cx + footOut;
  const oy = footTop - (footTop - cy) * oa, iy = base - (base - cy) * ia;
  return [
    `M${L + r} ${base}`,
    `A${r} ${r} 0 0 1 ${L} ${base - r}`, `L${L} ${footTop + r}`, `A${r} ${r} 0 0 1 ${L + r} ${footTop}`,
    `L${lo} ${footTop}`,
    `C${lo} ${f(oy)} ${cx - Ro} ${f(cy + Ro * ob)} ${cx - Ro} ${cy}`,
    `A${Ro} ${Ro} 0 0 1 ${cx + Ro} ${cy}`,
    `C${cx + Ro} ${f(cy + Ro * ob)} ${ro} ${f(oy)} ${ro} ${footTop}`,
    `L${R - r} ${footTop}`, `A${r} ${r} 0 0 1 ${R} ${footTop + r}`, `L${R} ${base - r}`, `A${r} ${r} 0 0 1 ${R - r} ${base}`,
    `L${ri} ${base}`,
    `C${ri} ${f(iy)} ${cx + Ri} ${f(cy + Ri * ib)} ${cx + Ri} ${cy}`,
    `A${Ri} ${Ri} 0 0 0 ${cx - Ri} ${cy}`,
    `C${cx - Ri} ${f(cy + Ri * ib)} ${li} ${f(iy)} ${li} ${base}`,
    "Z",
  ].join("");
}

function icon({ name, tile, mark, star: starFill, small = false, glow }) {
  const half = small ? 496 : 412;           // small: near full-bleed tile for 16/32 px
  const body = squircle(512, 512, half);
  const o = small
    ? omega({ cx: 512, cy: 448, Ro: 320, Ri: 192, leg: 128, base: 832, footH: 64, footOut: 384, r: 8 }) // edges on the 16 px grid (64 u = 1 px)
    : omega({ cx: 512, cy: 470, Ro: 238, Ri: 154, leg: 98, base: 742, footH: 60, footOut: 262, r: 12 });
  const s = small ? star(512, 452, 136, 0.5) : star(512, 474, 116, 0.46);
  const sj = small ? 22 : 14; // corner rounding on the star
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <!-- Omega Star app icon — ${name}. ${name.startsWith("raycast") ? "Raycast" : "Exowatt"} palette. Geometry only (no fonts). -->
  <defs>
    ${tile.defs}
    ${mark.defs ?? ""}
    ${starFill.defs ?? ""}
    <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="${tile.sheen ?? 0.22}"/>
      <stop offset="0.45" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="${tile.rim ?? 0.55}"/>
      <stop offset="0.5" stop-color="#fff" stop-opacity="0.06"/>
      <stop offset="1" stop-color="#fff" stop-opacity="${(tile.rim ?? 0.55) * 0.45}"/>
    </linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/>
      <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0.07 0 0 0 -0.02"/>
    </filter>
    <clipPath id="body"><path d="${body}"/></clipPath>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${small ? 0 : 14}"/>
      <feOffset dy="${small ? 0 : 12}"/>
      <feComponentTransfer><feFuncA type="linear" slope="${small ? 0 : 0.28}"/></feComponentTransfer>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="markShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${small ? 6 : 10}"/>
      <feOffset dy="${small ? 4 : 10}"/>
      <feComponentTransfer><feFuncA type="linear" slope="${mark.shadow ?? 0.25}"/></feComponentTransfer>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    ${glow ? `<filter id="glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${small ? 10 : 22}"/></filter>` : ""}
  </defs>
  <g filter="url(#drop)">
    <path d="${body}" fill="${tile.fill}"/>
  </g>
  <g clip-path="url(#body)">
    ${tile.extra ?? ""}
    <path d="${body}" fill="url(#sheen)"/>
    ${small ? "" : `<rect x="100" y="100" width="824" height="824" filter="url(#grain)"/>`}
  </g>
  <path d="${body}" fill="none" stroke="url(#rim)" stroke-width="${small ? 0 : 3}" opacity="0.9"/>
  ${glow ? `<path d="${s}" fill="${glow}" stroke="${glow}" stroke-width="${sj}" stroke-linejoin="round" filter="url(#glow)" opacity="0.75"/>` : ""}
  <g filter="url(#markShadow)">
    <path d="${o}" fill="${mark.fill}"/>
    <path d="${s}" fill="${starFill.fill}" stroke="${starFill.fill}" stroke-width="${sj}" stroke-linejoin="round"/>
  </g>
</svg>
`.replace(/\n\s*\n/g, "\n");
}

const brandGrad = (id, flip) => `<linearGradient id="${id}" x1="${flip ? "0.15" : "0.85"}" y1="0" x2="${flip ? "0.85" : "0.15"}" y2="1">
      <stop offset="0" stop-color="#FF7212"/><stop offset="0.55" stop-color="#FF4111"/><stop offset="1" stop-color="#FF1010"/>
    </linearGradient>`;
const markGrad = `<linearGradient id="markGrad" x1="300" y1="250" x2="720" y2="760" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FF8A2E"/><stop offset="0.5" stop-color="#FF5A14"/><stop offset="1" stop-color="#FF2A10"/>
    </linearGradient>`;
const markGradSmall = markGrad.replace('x1="300" y1="250" x2="720" y2="760"', 'x1="230" y1="180" x2="790" y2="860"');
const darkTile = `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2A2B31"/><stop offset="1" stop-color="#121216"/>
    </linearGradient>
    <radialGradient id="warm" cx="0.5" cy="0.46" r="0.5"><stop offset="0" stop-color="#FF7212" stop-opacity="0.16"/><stop offset="1" stop-color="#FF7212" stop-opacity="0"/></radialGradient>`;

const raycastTile = `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1b1b1d"/><stop offset="1" stop-color="#07080a"/>
    </linearGradient>
    <radialGradient id="ember" cx="0.55" cy="0.42" r="0.6"><stop offset="0" stop-color="#FF2E4E" stop-opacity="0.22"/><stop offset="1" stop-color="#8A1223" stop-opacity="0"/></radialGradient>`;

const variants = {
  "raycast": { // the design system's app tile: near-black squircle, Raycast-red mark (small cut only; see TILE)
    tile: { defs: raycastTile, fill: "url(#tile)", sheen: 0.06, rim: 0.28, extra: `<rect width="1024" height="1024" fill="url(#ember)"/>` },
    mark: { fill: "#FF6363", shadow: 0.4 }, star: { fill: "#FF6363" },
  },
  "ember": { // orange brand-gradient tile, white mark
    tile: { defs: brandGrad("tile", true), fill: "url(#tile)", sheen: 0.24, rim: 0.6,
      extra: `<radialGradient id="hot" cx="0.3" cy="0.12" r="0.75"><stop offset="0" stop-color="#FFB070" stop-opacity="0.55"/><stop offset="1" stop-color="#FFB070" stop-opacity="0"/></radialGradient><rect width="1024" height="1024" fill="url(#hot)"/>` },
    mark: { fill: "#FFFFFF", shadow: 0.28 }, star: { fill: "#FFFFFF" },
  },
  "night": { // dark graphite tile, orange-gradient mark
    tile: { defs: darkTile, fill: "url(#tile)", sheen: 0.10, rim: 0.32, extra: `<rect width="1024" height="1024" fill="url(#warm)"/>` },
    mark: { defs: markGrad, fill: "url(#markGrad)", shadow: 0.45 }, star: { fill: "url(#markGrad)" },
  },
  "nova": { // dark tile, white omega, glowing orange star
    tile: { defs: darkTile, fill: "url(#tile)", sheen: 0.10, rim: 0.32, extra: `<rect width="1024" height="1024" fill="url(#warm)"/>` },
    mark: { fill: "#FFF6EE", shadow: 0.45, defs: markGrad }, star: { fill: "url(#markGrad)" }, glow: "#FF5A14",
  },
};
fs.mkdirSync(path.join(here, "variants"), { recursive: true });
for (const [k, v] of Object.entries(variants)) {
  const base = k === SHIPPED ? path.join(here, "omega-star") : path.join(here, "variants", `omega-star-${k}`);
  fs.writeFileSync(`${base}.svg`, k === SHIPPED ? fs.readFileSync(TILE, "utf8") : icon({ name: k, ...v }));
  const sv = { ...v, small: true };
  if (v.mark.defs) sv.mark = { ...v.mark, defs: markGradSmall };
  fs.writeFileSync(`${base}-small.svg`, icon({ name: k + " (16-32 px)", ...sv }));
}
