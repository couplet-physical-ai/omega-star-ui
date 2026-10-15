// Omega Star brand art: astral clouds (the "whoosh" backgrounds) and the Ω-with-star logo.
//   node brand/gen-astral.mjs          rewrites every brand/*.svg next to this file
//   node brand/gen-astral.mjs --css    also rewrites the CSS-only clouds and stars (--whoosh-*) in tokens/tokens.css
// No dependencies. Everything random comes from a seeded RNG, so the output is reproducible.
//
// Clouds: each cloud layer is an ellipse filled with a radial gradient (the soft falloff), run through
// an SVG filter: low-frequency feTurbulence displaces its edges (billows), a second fractal-noise pass
// becomes its alpha (wisps and holes), and a light blur softens it. Layers stack: a wide ambient glow,
// violet / teal shadows, the red body, a hot core, ridged filaments, and dark dust lanes cutting across.
// Stars: zero-length round-capped path segments ("M x y h0"), bucketed by size, brightness and tint,
// placed by rejection sampling so they crowd into and around the clouds and thin out elsewhere.
// The brightest few get a soft glow and a four-point twinkle. A faint noise grain over the clouds
// dithers the 8-bit banding some renderers show in wide, dark gradients.
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const W = 1600, H = 900;
const f = (n, d = 1) => +n.toFixed(d);

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ clouds
// c: { cx, cy, rx, ry, rot, stops: [[offset, color, alpha]], warp: [freq, octaves, seed, scale],
//      tex: [freq, octaves, seed, gain, bias, type], blur, opacity, blend }
function cloud(id, c) {
  const g = `<radialGradient id="g${id}">${c.stops.map(([o, col, a]) => `<stop offset="${o}" stop-color="${col}"${a === 1 ? "" : ` stop-opacity="${a}"`}/>`).join("")}</radialGradient>`;
  let fl = "";
  if (c.warp || c.tex || c.blur) {
    const p = [];
    let src = "SourceGraphic";
    if (c.warp) {
      const [fq, oct, seed, scale] = c.warp;
      p.push(`<feTurbulence type="fractalNoise" baseFrequency="${fq}" numOctaves="${oct}" seed="${seed}" result="w"/>`,
        `<feDisplacementMap in="SourceGraphic" in2="w" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="s"/>`);
      src = "s";
    }
    if (c.tex) {
      const [fq, oct, seed, gain, bias, type = "fractalNoise"] = c.tex;
      p.push(`<feTurbulence type="${type}" baseFrequency="${fq}" numOctaves="${oct}" seed="${seed}"/>`,
        `<feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${gain} 0 0 0 ${bias}" result="d"/>`,
        `<feComposite in="${src}" in2="d" operator="in"/>`);
    }
    if (c.blur) p.push(`<feGaussianBlur stdDeviation="${c.blur}"/>`);
    fl = `<filter id="f${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}" color-interpolation-filters="sRGB">${p.join("")}</filter>`;
  }
  const tr = c.rot ? ` transform="rotate(${c.rot} ${c.cx} ${c.cy})"` : "";
  const st = [c.blend ? `mix-blend-mode:${c.blend}` : ""].filter(Boolean).join(";");
  // the filter sits on an unrotated <g>, so its region (the whole canvas) is never rotated with the ellipse
  const ell = `<ellipse cx="${c.cx}" cy="${c.cy}" rx="${c.rx}" ry="${c.ry}"${tr} fill="url(#g${id})"/>`;
  const attrs = `${fl ? ` filter="url(#f${id})"` : ""}${c.opacity != null ? ` opacity="${c.opacity}"` : ""}`;
  let el = attrs ? `<g${attrs}>${ell}</g>` : ell;
  // a blend group is composited within its own bounding box, which ignores the displaced billows:
  // an invisible canvas-sized rect stretches the box so no hard edge appears
  if (st) el = `<g style="${st}"><rect width="${W}" height="${H}" fill-opacity="0"/>${el}</g>`;
  return { defs: g + fl, el };
}

// ------------------------------------------------------------------ stars
// opts: { n, seed, base, hot: [[x, y, rx, ry, weight]], tints: [[color, share]], sizes, alphas, bright, twinkle, box }
function starfield(o) {
  const r = rng(o.seed);
  const [bx, by, bw, bh] = o.box ?? [0, 0, W, H];
  const dens = (x, y) => {
    let v = o.base;
    for (const [hx, hy, rx, ry, wt] of o.hot) v += wt * Math.exp(-(((x - hx) / rx) ** 2 + ((y - hy) / ry) ** 2));
    return v;
  };
  let max = 0;
  for (let i = 0; i < 4000; i++) max = Math.max(max, dens(bx + r() * bw, by + r() * bh));
  const buckets = new Map();
  const pts = [];
  while (pts.length < o.n) {
    const x = bx + r() * bw, y = by + r() * bh;
    if (r() * max > dens(x, y)) continue;
    // power law: most stars are tiny and faint, a few are big and bright
    const m = r() ** 3.2;
    const size = o.sizes[Math.min(o.sizes.length - 1, Math.floor(m * o.sizes.length * 1.15))];
    const a = o.alphas[Math.min(o.alphas.length - 1, Math.floor((0.35 * r() + 0.65 * m + 0.25 * r()) * o.alphas.length))];
    let t = r(), tint = o.tints[0][0];
    for (const [col, share] of o.tints) { if (t < share) { tint = col; break; } t -= share; }
    pts.push({ x, y, size, a, tint, m });
    const k = `${tint}|${size}|${a}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(`M${Math.round(x)} ${Math.round(y)}h0`);
  }
  let out = `<g fill="none" stroke-linecap="round">`;
  for (const [k, d] of [...buckets].sort()) {
    const [tint, size, a] = k.split("|");
    out += `<path stroke="${tint}" stroke-width="${size}"${a === "1" ? "" : ` opacity="${a}"`} d="${d.join("")}"/>`;
  }
  out += `</g>`;
  // the brightest few: glow + four-point twinkle
  const bright = pts.sort((p, q) => q.m - p.m).slice(0, o.bright ?? 0);
  for (const p of bright) {
    const s = f(0.45 + r() * 0.6, 2);
    out += `<use href="#tw" transform="translate(${Math.round(p.x)} ${Math.round(p.y)}) scale(${s})"/>`;
  }
  return out;
}
const twinkle = ({ core = "#fff", glow = "#FF8884", spike = "#FFE6E4", glowA = 0.55 } = {}) =>
  `<radialGradient id="sg"><stop offset="0" stop-color="${core}" stop-opacity="0.95"/><stop offset="0.18" stop-color="${glow}" stop-opacity="${glowA}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>` +
  `<g id="tw"><circle r="12" fill="url(#sg)"/><path d="M0-15Q.45-.45 15 0Q.45.45 0 15Q-.45.45-15 0Q-.45-.45 0-15Z" fill="${spike}" opacity="0.7"/><path d="M0-5Q.4-.4 5 0Q.4.4 0 5Q-.4.4-5 0Q-.4-.4 0-5Z" fill="${spike}" opacity="0.45" transform="rotate(45)"/><circle r="1.5" fill="${core}"/></g>`;

function scene({ title, base, clouds, stars, starsUnder, tw, vignette }) {
  const parts = clouds.map((c, i) => cloud(i, c));
  const under = starsUnder ? starfield(starsUnder) : "";
  // dust lanes (dark clouds) go above the faint "under" stars and the cloud body, below the bright stars
  const body = parts.filter((_, i) => !clouds[i].lane).map((p) => p.el).join("\n");
  const lanes = parts.filter((_, i) => clouds[i].lane).map((p) => p.el).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" width="${W}" height="${H}">
<title>${title}</title>
<!-- generated by brand/gen-astral.mjs -->
<defs>
${parts.map((p) => p.defs).join("\n")}
${twinkle(tw)}
<filter id="grain" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="2"/><feColorMatrix values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 ${base === "#07080a" ? 0.06 : 0.04}"/></filter>
${vignette ? `<radialGradient id="vig" cx="${vignette[0]}" cy="${vignette[1]}" r="${vignette[2]}"><stop offset="0.45" stop-color="${base}" stop-opacity="0"/><stop offset="1" stop-color="${base}" stop-opacity="${vignette[3]}"/></radialGradient>` : ""}
</defs>
<rect width="${W}" height="${H}" fill="${base}"/>
${body}
${under}
${lanes}
${vignette ? `<rect width="${W}" height="${H}" fill="url(#vig)"/>` : ""}
<rect width="${W}" height="${H}" filter="url(#grain)"/>
${starfield(stars)}
</svg>
`;
}

// ------------------------------------------------------------------ palettes
const darkTints = [["#ffffff", 0.7], ["#FFD9D6", 0.2], ["#D6E4FF", 0.1]];
const darkSizes = [1, 1.2, 1.5, 1.9, 2.4, 3.1];
const darkAlphas = [0.35, 0.55, 0.75, 0.95];

const ember = scene({
  title: "Astral cloud: Ember (dark hero)",
  base: "#07080a",
  clouds: [
    { cx: 1000, cy: 330, rx: 950, ry: 560, stops: [[0, "#3A0610", 0.95], [0.55, "#2a0610", 0.5], [1, "#07080a", 0]] },
    { cx: 560, cy: 600, rx: 520, ry: 300, rot: -18, stops: [[0, "#2A1036", 0.85], [1, "#2A1036", 0]], warp: [0.002, 2, 21, 260], tex: [0.004, 4, 5, 2.2, -0.55], blur: 6 },
    { cx: 1380, cy: 140, rx: 340, ry: 220, rot: 10, stops: [[0, "#0A2A36", 0.8], [1, "#0A2A36", 0]], warp: [0.003, 2, 8, 220], tex: [0.005, 4, 13, 2.2, -0.5], blur: 6 },
    { cx: 960, cy: 360, rx: 780, ry: 380, rot: -28, stops: [[0, "#8A1223", 1], [0.5, "#5A0A18", 0.8], [1, "#3A0610", 0]], warp: [0.0024, 3, 3, 320], tex: [0.0045, 5, 41, 2.4, -0.7], blur: 3 },
    { cx: 600, cy: 540, rx: 480, ry: 190, rot: -30, stops: [[0, "#E8213C", 0.85], [1, "#8A1223", 0]], warp: [0.003, 3, 17, 280], tex: [0.006, 5, 29, 2.6, -0.95], blur: 2, blend: "screen" },
    { cx: 1050, cy: 300, rx: 440, ry: 230, rot: -30, stops: [[0, "#FF2E4E", 0.95], [0.45, "#C4191D", 0.6], [1, "#8A1223", 0]], warp: [0.003, 3, 7, 260], tex: [0.006, 5, 12, 2.8, -1.0], blur: 2, blend: "screen" },
    { cx: 970, cy: 340, rx: 600, ry: 300, rot: -28, stops: [[0, "#FF8884", 0.85], [0.6, "#FF6363", 0.35], [1, "#FF6363", 0]], warp: [0.0028, 2, 33, 240], tex: [0.007, 4, 9, -5.2, 1.2, "turbulence"], blur: 0.8, opacity: 0.6, blend: "screen" },
    { cx: 1090, cy: 275, rx: 210, ry: 125, rot: -24, stops: [[0, "#FFC2C0", 0.95], [0.35, "#FF8884", 0.65], [1, "#FF6363", 0]], warp: [0.004, 2, 19, 160], tex: [0.008, 4, 23, 2.2, -0.55], blur: 2.5, blend: "screen" },
    { lane: 1, cx: 930, cy: 395, rx: 560, ry: 70, rot: -24, stops: [[0, "#07080a", 0.9], [1, "#07080a", 0]], warp: [0.004, 3, 27, 220], tex: [0.009, 4, 31, 2.2, -0.45], blur: 2, opacity: 0.85 },
    { lane: 1, cx: 1240, cy: 210, rx: 230, ry: 46, rot: -36, stops: [[0, "#120408", 0.85], [1, "#120408", 0]], warp: [0.005, 2, 37, 160], tex: [0.01, 4, 3, 2.2, -0.5], blur: 1.5, opacity: 0.8 },
  ],
  starsUnder: { n: 560, seed: 101, base: 0.5, hot: [[1000, 330, 520, 300, 1.6]], tints: darkTints, sizes: [0.7, 0.9, 1.1], alphas: [0.25, 0.4, 0.55] },
  stars: { n: 880, seed: 7, base: 0.35, hot: [[1000, 330, 560, 300, 2.2], [620, 540, 380, 180, 0.9]], tints: darkTints, sizes: darkSizes, alphas: darkAlphas, bright: 10 },
  tw: {},
});

const distortion = scene({
  title: "Astral cloud: Rift (dark, teal shadows)",
  base: "#07080a",
  clouds: [
    { cx: 820, cy: 460, rx: 1000, ry: 560, stops: [[0, "#2a0610", 0.9], [1, "#07080a", 0]] },
    { cx: 1250, cy: 170, rx: 520, ry: 280, rot: 12, stops: [[0, "#0A2A36", 0.95], [0.6, "#0A2A36", 0.5], [1, "#0A2A36", 0]], warp: [0.0022, 3, 4, 380], tex: [0.004, 5, 15, 2.3, -0.5], blur: 5 },
    { cx: 380, cy: 700, rx: 460, ry: 260, rot: -10, stops: [[0, "#0d3442", 0.85], [1, "#0A2A36", 0]], warp: [0.0025, 3, 44, 360], tex: [0.0045, 5, 6, 2.3, -0.55], blur: 5 },
    { cx: 760, cy: 260, rx: 380, ry: 220, stops: [[0, "#2A1036", 0.8], [1, "#2A1036", 0]], warp: [0.003, 2, 50, 300], tex: [0.005, 4, 52, 2.2, -0.6], blur: 5 },
    { cx: 820, cy: 470, rx: 760, ry: 260, rot: -22, stops: [[0, "#8A1223", 1], [0.55, "#5A0A18", 0.75], [1, "#3A0610", 0]], warp: [0.0035, 4, 11, 460], tex: [0.005, 5, 60, 2.5, -0.75], blur: 2.5 },
    { cx: 860, cy: 450, rx: 520, ry: 170, rot: -22, stops: [[0, "#FF2E4E", 0.95], [0.5, "#C4191D", 0.55], [1, "#8A1223", 0]], warp: [0.004, 4, 61, 420], tex: [0.007, 5, 62, 2.8, -1.0], blur: 1.8, blend: "screen" },
    { cx: 820, cy: 470, rx: 700, ry: 240, rot: -22, stops: [[0, "#FF8884", 0.85], [1, "#FF6363", 0]], warp: [0.0035, 3, 63, 400], tex: [0.008, 4, 64, -5.4, 1.2, "turbulence"], blur: 0.7, opacity: 0.55, blend: "screen" },
    { cx: 930, cy: 420, rx: 190, ry: 90, rot: -20, stops: [[0, "#FFC2C0", 0.9], [0.4, "#FF8884", 0.55], [1, "#FF6363", 0]], warp: [0.005, 2, 65, 200], tex: [0.009, 4, 66, 2.2, -0.55], blur: 2, blend: "screen" },
    { lane: 1, cx: 700, cy: 520, rx: 300, ry: 120, rot: -30, stops: [[0, "#061a22", 0.95], [1, "#061a22", 0]], warp: [0.005, 3, 67, 300], tex: [0.008, 4, 68, 2.4, -0.6], blur: 2, opacity: 0.9 },
    { lane: 1, cx: 1080, cy: 360, rx: 260, ry: 80, rot: -14, stops: [[0, "#07080a", 0.95], [1, "#07080a", 0]], warp: [0.006, 3, 69, 260], tex: [0.01, 4, 70, 2.4, -0.6], blur: 1.5, opacity: 0.85 },
  ],
  starsUnder: { n: 560, seed: 202, base: 0.5, hot: [[820, 460, 640, 260, 1.6]], tints: darkTints, sizes: [0.7, 0.9, 1.1], alphas: [0.25, 0.4, 0.55] },
  stars: { n: 880, seed: 17, base: 0.4, hot: [[840, 460, 620, 240, 2.0], [1250, 170, 360, 200, 0.8]], tints: [["#ffffff", 0.65], ["#FFD9D6", 0.15], ["#C8F0FF", 0.2]], sizes: darkSizes, alphas: darkAlphas, bright: 8 },
  tw: { glow: "#FF8884" },
});

const corner = scene({
  title: "Astral cloud: Corner (subtle, behind UI)",
  base: "#07080a",
  clouds: [
    { cx: 1560, cy: 20, rx: 900, ry: 560, stops: [[0, "#3A0610", 0.9], [0.5, "#2a0610", 0.4], [1, "#07080a", 0]] },
    { cx: 1050, cy: 90, rx: 380, ry: 220, stops: [[0, "#2A1036", 0.7], [1, "#2A1036", 0]], warp: [0.003, 2, 71, 240], tex: [0.005, 4, 72, 2.2, -0.6], blur: 5 },
    { cx: 1420, cy: 110, rx: 640, ry: 300, rot: -30, stops: [[0, "#8A1223", 0.95], [0.55, "#5A0A18", 0.6], [1, "#3A0610", 0]], warp: [0.0028, 3, 73, 300], tex: [0.0055, 5, 74, 2.4, -0.75], blur: 2.5 },
    { cx: 1470, cy: 90, rx: 380, ry: 170, rot: -30, stops: [[0, "#FF2E4E", 0.75], [0.5, "#C4191D", 0.45], [1, "#8A1223", 0]], warp: [0.0035, 3, 75, 240], tex: [0.007, 5, 76, 2.8, -1.0], blur: 2, blend: "screen" },
    { cx: 1420, cy: 110, rx: 560, ry: 260, rot: -30, stops: [[0, "#FF8884", 0.7], [1, "#FF6363", 0]], warp: [0.0035, 2, 77, 220], tex: [0.008, 4, 78, -5.2, 1.15, "turbulence"], blur: 0.8, opacity: 0.45, blend: "screen" },
    { lane: 1, cx: 1360, cy: 150, rx: 300, ry: 46, rot: -28, stops: [[0, "#07080a", 0.85], [1, "#07080a", 0]], warp: [0.005, 3, 79, 180], tex: [0.01, 4, 80, 2.2, -0.5], blur: 1.5, opacity: 0.8 },
  ],
  starsUnder: { n: 420, seed: 303, base: 0.3, hot: [[1450, 80, 700, 380, 1.8]], tints: darkTints, sizes: [0.7, 0.9], alphas: [0.2, 0.35, 0.5] },
  stars: { n: 600, seed: 27, base: 0.25, hot: [[1450, 80, 640, 360, 2.2]], tints: darkTints, sizes: [1, 1.2, 1.5, 1.9, 2.4], alphas: [0.3, 0.5, 0.7, 0.9], bright: 5 },
  tw: {},
});

const light = scene({
  title: "Astral cloud: Light (soft pink, grey stars)",
  base: "#f2f2f2",
  clouds: [
    { cx: 1000, cy: 330, rx: 950, ry: 560, stops: [[0, "#FFDCDB", 0.95], [0.6, "#FBE6E6", 0.55], [1, "#f2f2f2", 0]] },
    { cx: 560, cy: 600, rx: 520, ry: 300, rot: -18, stops: [[0, "#DDD0EE", 0.95], [1, "#DDD0EE", 0]], warp: [0.002, 2, 21, 260], tex: [0.004, 4, 5, 2.2, -0.55], blur: 6 },
    { cx: 1380, cy: 140, rx: 340, ry: 220, rot: 10, stops: [[0, "#CFE4EA", 0.95], [1, "#CFE4EA", 0]], warp: [0.003, 2, 8, 220], tex: [0.005, 4, 13, 2.2, -0.5], blur: 6 },
    { cx: 960, cy: 360, rx: 780, ry: 380, rot: -28, stops: [[0, "#FFAAA7", 0.9], [0.5, "#FFC2C0", 0.7], [1, "#FFDCDB", 0]], warp: [0.0024, 3, 3, 320], tex: [0.0045, 5, 41, 2.4, -0.7], blur: 3 },
    { cx: 600, cy: 540, rx: 480, ry: 190, rot: -30, stops: [[0, "#FF9E9B", 0.7], [1, "#FFC2C0", 0]], warp: [0.003, 3, 17, 280], tex: [0.006, 5, 29, 2.6, -0.95], blur: 2 },
    { cx: 1050, cy: 300, rx: 440, ry: 230, rot: -30, stops: [[0, "#FF8884", 0.8], [0.45, "#FF9E9B", 0.6], [1, "#FFC2C0", 0]], warp: [0.003, 3, 7, 260], tex: [0.006, 5, 12, 2.8, -1.0], blur: 2 },
    { cx: 970, cy: 340, rx: 600, ry: 300, rot: -28, stops: [[0, "#FF6363", 0.55], [1, "#FF8884", 0]], warp: [0.0028, 2, 33, 240], tex: [0.007, 4, 9, -5.2, 1.2, "turbulence"], blur: 0.8, opacity: 0.55 },
    { cx: 1090, cy: 275, rx: 210, ry: 125, rot: -24, stops: [[0, "#ffffff", 0.95], [0.4, "#FFE9E8", 0.75], [1, "#FFE9E8", 0]], warp: [0.004, 2, 19, 160], tex: [0.008, 4, 23, 2.2, -0.55], blur: 2.5 },
    { lane: 1, cx: 930, cy: 395, rx: 560, ry: 70, rot: -24, stops: [[0, "#f6f3f3", 0.95], [1, "#f6f3f3", 0]], warp: [0.004, 3, 27, 220], tex: [0.009, 4, 31, 2.2, -0.45], blur: 2, opacity: 0.85 },
  ],
  stars: { n: 900, seed: 37, base: 0.35, hot: [[1000, 330, 600, 320, 2.0], [620, 540, 400, 200, 0.8]], tints: [["#434345", 0.5], ["#6a6b6c", 0.3], ["#C8303C", 0.2]], sizes: [1, 1.2, 1.5, 1.9, 2.4], alphas: [0.35, 0.5, 0.65, 0.85], bright: 6 },
  tw: { core: "#C8303C", glow: "#FF8884", spike: "#C8303C", glowA: 0.35 },
});

// ------------------------------------------------------------------ logo (geometry from client/packaging/icon/gen-svg.mjs)
function squircle(cx, cy, half, n = 5, steps = 128) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const c = Math.cos(t), s = Math.sin(t);
    pts.push([cx + half * Math.sign(c) * Math.abs(c) ** (2 / n), cy + half * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  return "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L") + "Z";
}
function star(cx, cy, R, ratio = 0.46) {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? R * ratio : R;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    p.push(`${f(cx + r * Math.cos(a), 2)} ${f(cy + r * Math.sin(a), 2)}`);
  }
  return "M" + p.join("L") + "Z";
}
function omega({ cx, cy, Ro, Ri, leg, base, footH, footOut, r, oa = 0.30, ob = 0.62, ia = 0.42, ib = 0.70 }) {
  const w = Ro - Ri, footTop = base - footH;
  const lo = cx - leg - w / 2, li = cx - leg + w / 2;
  const ro = cx + leg + w / 2, ri = cx + leg - w / 2;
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
// regular cut (32 px and up) and the heavier small cut (16-24 px), both on the 1024 icon grid
const MARK = { o: omega({ cx: 512, cy: 470, Ro: 238, Ri: 154, leg: 98, base: 742, footH: 60, footOut: 262, r: 12 }), s: star(512, 474, 116, 0.46), sw: 14, box: [248, 230, 528, 514] };
const MARK_SM = { o: omega({ cx: 512, cy: 448, Ro: 320, Ri: 192, leg: 128, base: 832, footH: 64, footOut: 384, r: 8 }), s: star(512, 452, 136, 0.5), sw: 22, box: [124, 124, 776, 712] };
const markPaths = (m, fill) => `<path d="${m.o}" fill="${fill}"/><path d="${m.s}" fill="${fill}" stroke="${fill}" stroke-width="${m.sw}" stroke-linejoin="round"/>`;
const markSvg = (m, fill, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${m.box.join(" ")}" width="${m.box[2] / 8}" height="${m.box[3] / 8}">
<title>${title}</title>
<!-- generated by brand/gen-astral.mjs -->
${markPaths(m, fill)}
</svg>
`;

function tile() {
  const body = squircle(512, 512, 412);
  const neb = [
    cloud("n0", { cx: 512, cy: 470, rx: 400, ry: 360, stops: [[0, "#8A1223", 0.95], [0.5, "#3A0610", 0.7], [1, "#3A0610", 0]], warp: [0.006, 3, 5, 160], tex: [0.009, 4, 11, 2.3, -0.6], blur: 3 }),
    cloud("n1", { cx: 560, cy: 420, rx: 300, ry: 180, rot: -30, stops: [[0, "#FF2E4E", 0.75], [0.5, "#C4191D", 0.45], [1, "#8A1223", 0]], warp: [0.007, 3, 9, 140], tex: [0.012, 4, 13, -5, 1.15, "turbulence"], blur: 1, blend: "screen" }),
    cloud("n2", { cx: 300, cy: 760, rx: 260, ry: 140, rot: -20, stops: [[0, "#2A1036", 0.8], [1, "#2A1036", 0]], warp: [0.006, 2, 15, 120], tex: [0.01, 4, 17, 2.2, -0.55], blur: 3 }),
  ].map((c) => ({ ...c, defs: c.defs.replace(`width="${W}" height="${H}"`, `width="1024" height="1024"`) }));
  // a few tiny stars around the mark (kept off the mark itself)
  const st = starfield({ n: 46, seed: 909, base: 1, hot: [], box: [130, 130, 764, 764], tints: [["#ffffff", 0.75], ["#FFD9D6", 0.25]], sizes: [3, 4, 5.5, 7], alphas: [0.35, 0.55, 0.8, 1], bright: 0 });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<title>Omega Star app tile</title>
<!-- generated by brand/gen-astral.mjs -->
<defs>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b1b1d"/><stop offset="1" stop-color="#07080a"/></linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.28"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.04"/><stop offset="1" stop-color="#fff" stop-opacity="0.12"/></linearGradient>
<clipPath id="body"><path d="${body}"/></clipPath>
<mask id="off" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/><g transform="translate(512 487) scale(1.12) translate(-512 -487)">${markPaths(MARK, "#000")}</g></mask>
${neb.map((c) => c.defs).join("\n")}
${twinkle({})}
<filter id="halo" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="26"/></filter>
</defs>
<path d="${body}" fill="url(#tile)"/>
<g clip-path="url(#body)">
${neb.map((c) => c.el).join("\n")}
<g mask="url(#off)">${st}
<use href="#tw" transform="translate(262 300) scale(1.6)"/><use href="#tw" transform="translate(790 236) scale(1.1)"/><use href="#tw" transform="translate(806 700) scale(1.35)"/></g>
</g>
<path d="${body}" fill="none" stroke="url(#rim)" stroke-width="3"/>
<path d="${MARK.s}" fill="#FF6363" stroke="#FF6363" stroke-width="${MARK.sw}" stroke-linejoin="round" filter="url(#halo)" opacity="0.7"/>
${markPaths(MARK, "#FF6363")}
</svg>
`;
}

// Wordmark: "Omega Star" in Inter 4 Semibold (wght 600), shaped with HarfBuzz (kerning on) and outlined
// with fontTools from fonts/InterVariable.woff2, so the lockup never depends on a font being installed.
// Font units (2048 UPM, y up = negative), baseline at 0, cap height 1490.
const WORDMARK = { w: 11066, cap: 1490,
  d: "M766 24Q567 24 410 -71Q253 -167 162 -340Q72 -512 72 -744Q72 -978 162 -1151Q253 -1324 410 -1419Q567 -1514 766 -1514Q966 -1514 1122 -1419Q1279 -1324 1369 -1151Q1460 -978 1460 -744Q1460 -512 1369 -339Q1279 -166 1122 -71Q966 24 766 24ZM766 -213Q888 -213 984 -275Q1081 -337 1137 -456Q1193 -574 1193 -744Q1193 -915 1137 -1034Q1081 -1153 984 -1215Q888 -1277 766 -1277Q645 -1277 548 -1215Q451 -1153 395 -1034Q338 -915 338 -744Q338 -574 395 -456Q451 -337 548 -275Q645 -213 766 -213ZM1623 0V-1056H1868V-826H1849Q1878 -910 1928 -966Q1979 -1022 2045 -1049Q2112 -1077 2185 -1077Q2307 -1077 2395 -1007Q2484 -937 2503 -826H2471Q2492 -901 2542 -958Q2593 -1014 2666 -1046Q2738 -1077 2825 -1077Q2925 -1077 3006 -1034Q3086 -991 3132 -906Q3179 -821 3179 -697V0H2926V-661Q2926 -765 2869 -814Q2812 -863 2731 -863Q2667 -863 2621 -836Q2575 -808 2549 -760Q2524 -712 2524 -648V0H2278V-673Q2278 -759 2225 -811Q2171 -863 2087 -863Q2030 -863 1982 -836Q1934 -810 1905 -758Q1876 -706 1876 -630V0ZM3848 24Q3690 24 3574 -47Q3458 -118 3396 -242Q3333 -367 3333 -527Q3333 -688 3397 -813Q3462 -938 3576 -1009Q3690 -1080 3838 -1080Q3952 -1080 4045 -1040Q4138 -1000 4205 -927Q4272 -853 4308 -753Q4344 -652 4344 -531V-462H3433V-636H4218L4105 -589Q4105 -679 4073 -744Q4040 -809 3981 -844Q3923 -880 3842 -880Q3762 -880 3703 -844Q3644 -809 3612 -744Q3580 -679 3580 -589V-480Q3580 -389 3612 -320Q3644 -251 3706 -213Q3767 -175 3854 -175Q3918 -175 3966 -194Q4015 -213 4048 -247Q4081 -281 4095 -326H4331Q4311 -223 4244 -144Q4176 -65 4074 -21Q3972 24 3848 24ZM4974 432Q4834 432 4733 391Q4631 351 4571 276Q4512 201 4497 98H4745Q4757 143 4789 174Q4820 205 4867 221Q4915 237 4974 237Q5092 237 5157 173Q5222 109 5222 -11V-173H5221Q5188 -111 5140 -71Q5092 -31 5032 -12Q4972 7 4903 7Q4765 7 4662 -62Q4559 -131 4502 -253Q4445 -375 4445 -533Q4445 -693 4503 -816Q4560 -939 4663 -1008Q4766 -1077 4901 -1077Q4970 -1077 5030 -1058Q5090 -1039 5139 -999Q5188 -960 5222 -899H5223V-1056H5473V-27Q5473 136 5408 237Q5343 338 5230 385Q5117 432 4974 432ZM4962 -201Q5045 -201 5106 -242Q5167 -284 5201 -359Q5234 -435 5234 -536Q5234 -638 5201 -713Q5167 -788 5106 -829Q5045 -871 4962 -871Q4884 -871 4825 -832Q4766 -793 4734 -719Q4701 -644 4701 -536Q4701 -428 4734 -354Q4766 -279 4825 -240Q4884 -201 4962 -201ZM6084 21Q5947 21 5844 -48Q5740 -117 5684 -241Q5627 -365 5627 -529Q5627 -691 5684 -815Q5741 -939 5844 -1008Q5947 -1077 6083 -1077Q6152 -1077 6212 -1059Q6272 -1040 6321 -1002Q6370 -965 6403 -909H6406V-1056H6654V0H6406V-159H6403Q6370 -99 6322 -59Q6273 -19 6213 1Q6153 21 6084 21ZM6144 -189Q6226 -189 6287 -231Q6348 -273 6382 -350Q6416 -426 6416 -529Q6416 -632 6382 -708Q6348 -784 6287 -826Q6226 -868 6144 -868Q6066 -868 6007 -828Q5948 -789 5915 -714Q5882 -638 5882 -529Q5882 -420 5915 -344Q5948 -268 6007 -229Q6066 -189 6144 -189ZM7850 24Q7666 24 7534 -37Q7402 -98 7331 -212Q7260 -326 7260 -486H7519Q7520 -396 7560 -332Q7600 -267 7674 -233Q7749 -199 7852 -199Q7946 -199 8015 -225Q8084 -252 8123 -300Q8161 -349 8161 -414Q8161 -466 8133 -506Q8105 -545 8045 -574Q7984 -603 7885 -626L7724 -662Q7501 -713 7395 -813Q7289 -913 7289 -1070Q7289 -1204 7358 -1303Q7426 -1403 7550 -1458Q7673 -1514 7838 -1514Q8004 -1514 8125 -1457Q8247 -1399 8314 -1293Q8382 -1186 8386 -1038H8135Q8127 -1156 8047 -1223Q7967 -1290 7837 -1290Q7754 -1290 7690 -1264Q7627 -1237 7590 -1191Q7554 -1144 7554 -1083Q7554 -1033 7581 -996Q7609 -960 7669 -932Q7728 -904 7825 -882L7976 -847Q8092 -821 8177 -784Q8261 -746 8316 -695Q8371 -644 8398 -578Q8424 -512 8424 -430Q8424 -291 8354 -189Q8284 -87 8155 -32Q8027 24 7850 24ZM9146 -1056V-853H8493V-1056ZM8678 -1344H8931V-303Q8931 -247 8954 -225Q8977 -203 9038 -203Q9062 -203 9094 -203Q9126 -203 9146 -203V0Q9120 0 9077 0Q9035 0 8994 0Q8832 0 8755 -65Q8678 -130 8678 -266ZM9676 21Q9539 21 9436 -48Q9332 -117 9276 -241Q9219 -365 9219 -529Q9219 -691 9276 -815Q9334 -939 9437 -1008Q9539 -1077 9675 -1077Q9744 -1077 9804 -1059Q9865 -1040 9913 -1002Q9962 -965 9995 -909H9998V-1056H10246V0H9998V-159H9995Q9962 -99 9914 -59Q9865 -19 9805 1Q9745 21 9676 21ZM9736 -189Q9818 -189 9879 -231Q9941 -273 9974 -350Q10008 -426 10008 -529Q10008 -632 9974 -708Q9941 -784 9879 -826Q9818 -868 9736 -868Q9658 -868 9599 -828Q9540 -789 9507 -714Q9474 -638 9474 -529Q9474 -420 9507 -344Q9540 -268 9599 -229Q9658 -189 9736 -189ZM10448 0V-1056H10692V-881H10695Q10724 -972 10786 -1019Q10849 -1066 10951 -1066Q10976 -1066 10997 -1065Q11018 -1064 11033 -1062V-838Q11019 -840 10985 -843Q10951 -846 10914 -846Q10855 -846 10806 -819Q10758 -791 10729 -736Q10701 -681 10701 -598V0Z" };

function lockup(ink, title) {
  const mh = 96;                          // mark height in lockup units
  const ms = mh / MARK.box[3];
  const mw = MARK.box[2] * ms;
  const cap = mh * 0.6;                   // cap height = 60% of the mark
  const ts = cap / WORDMARK.cap;
  const gap = mh * 0.3;
  const tw = WORDMARK.w * ts;
  const base = mh / 2 + cap / 2;          // caps centred on the mark
  const w = mw + gap + tw;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${mh}" width="${f(w * 2)}" height="${mh * 2}">
<title>${title}</title>
<!-- generated by brand/gen-astral.mjs -->
<g transform="scale(${f(ms, 5)}) translate(${-MARK.box[0]} ${-MARK.box[1]})">${markPaths(MARK, "#FF6363")}</g>
<path transform="translate(${f(mw + gap, 2)} ${f(base, 2)}) scale(${f(ts, 6)})" d="${WORDMARK.d}" fill="${ink}"/>
</svg>
`;
}

const out = {
  "whoosh-ember.svg": ember,
  "whoosh-distortion.svg": distortion,
  "whoosh-corner.svg": corner,
  "whoosh-light.svg": light,
  "logo-mark.svg": markSvg(MARK, "#FF6363", "Omega Star mark"),
  "logo-mark-white.svg": markSvg(MARK, "#FFFFFF", "Omega Star mark (white)"),
  "logo-mark-small.svg": markSvg(MARK_SM, "#FF6363", "Omega Star mark, small cut (16-24 px)"),
  "logo-tile.svg": tile(),
  "logo-lockup.svg": lockup("#f4f4f6", "Omega Star lockup (for dark backgrounds)"),
  "logo-lockup-light.svg": lockup("#151515", "Omega Star lockup (for light backgrounds)"),
};
for (const [name, svg] of Object.entries(out)) {
  fs.writeFileSync(path.join(here, name), svg.replace(/\n{2,}/g, "\n"));
  console.log(`${name.padEnd(24)} ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB`);
}

// ------------------------------------------------------------------ CSS-only versions (tokens/tokens.css)
// `--css` rewrites the blocks between the "@astral-css <theme>" markers in tokens/tokens.css.
// Clouds: dozens of small, irregular radial-gradient lumps scattered along a curved spine, coloured by
// how close they sit to the hot core, plus dark dust specks, violet / teal shadows and a wide ambient
// glow. .bg-whoosh* blur the stack (--whoosh-blur), so the lumps merge into billows.
// Stars: one dot per layer, each layer tiled at a different prime size, so the combined pattern only
// repeats after the product of the sizes: no visible grid.
const lerp = (a, b, t) => a + (b - a) * t;
function ramp(stops, t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
      const k = (t - t0) / (t1 - t0 || 1);
      return c0.map((v, j) => Math.round(lerp(v, c1[j], k)));
    }
  }
  return stops.at(-1)[1];
}
const rg = (w, h, x, y, rgb, a, fade = 70) => `radial-gradient(ellipse ${f(w)}% ${f(h)}% at ${f(x)}% ${f(y)}%, rgba(${rgb.join(", ")}, ${f(a, 2)}), transparent ${fade}%)`;
// lumps and dust are sized in px (12 px per unit), so they stay round however wide the box is
const rgpx = (w, h, x, y, rgb, a) => `radial-gradient(${Math.round(w * 12)}px ${Math.round(h * 12)}px at ${f(x)}% ${f(y)}%, rgba(${rgb.join(", ")}, ${f(a, 2)}), transparent 70%)`;
// spine: [[x%, y%], ...]; core: index along the spine (0..1) of the hottest point
function cssCloud({ seed, spine, core, lumps, spread, size, heat, alpha, dust, dustRgb, shadows, ambient, base }) {
  const r = rng(seed);
  const at = (t) => {
    const s = t * (spine.length - 1), i = Math.min(spine.length - 2, Math.floor(s)), k = s - i;
    return [lerp(spine[i][0], spine[i + 1][0], k), lerp(spine[i][1], spine[i + 1][1], k)];
  };
  const g = (n = 3) => { let v = 0; for (let i = 0; i < n; i++) v += r(); return (v / n - 0.5) * 2; };
  const hot = [], body = [], dk = [];
  for (let i = 0; i < lumps; i++) {
    const t = r(), [x, y] = at(t);
    const d = Math.abs(t - core);
    const h = Math.max(0, 1 - d * 2.2 + g() * 0.15);       // heat: 1 at the core, falling off along the spine
    const w = lerp(size[0], size[1], r()) * (0.7 + 0.6 * (1 - d));
    const lump = rgpx(w, w * lerp(0.6, 1.0, r()), x + g() * spread[0], y + g() * spread[1], ramp(heat, h), lerp(alpha[0], alpha[1], r()) * (0.6 + 0.4 * h));
    (h > 0.72 ? hot : body).push([h, lump]);
  }
  for (let i = 0; i < dust; i++) {
    const t = lerp(0.15, 0.85, r()), [x, y] = at(t), w = lerp(2.5, 6, r());
    dk.push(rgpx(w, w * lerp(0.45, 0.8, r()), x + g() * spread[0] * 0.6, y + g() * spread[1] * 0.6, dustRgb, lerp(0.45, 0.8, r())));
  }
  const byHeat = (a, b) => b[0] - a[0];
  return [...hot.sort(byHeat).map((l) => l[1]), ...dk, ...body.sort(byHeat).map((l) => l[1]),
    ...shadows.map((s) => rg(...s)), ...ambient.map((s) => rg(...s, 78)), base];
}
function cssStars(seed, cols) {
  const r = rng(seed);
  const primes = [97, 101, 109, 127, 137, 149, 163, 173, 191, 199, 211, 227, 239, 251, 263, 277, 293, 307, 331, 353, 373, 397, 419, 443];
  const imgs = [], sizes = [];
  primes.forEach((p, i) => {
    const q = primes[(i * 7 + 5) % primes.length];
    const x = Math.round(r() * p), y = Math.round(r() * q);
    const big = i % 6 === 0;                     // every sixth layer: a brighter star with a soft glow
    const rad = big ? 2.4 : f(0.9 + r() * 0.7, 1);
    const [col, a] = cols[i % cols.length];
    const alpha = f(big ? a : a * (0.3 + r() * 0.7), 2);
    const stops = big ? `rgba(${col}, ${alpha}) 0 22%, rgba(${col}, ${f(alpha * 0.3, 2)}) 48%, transparent` : `rgba(${col}, ${alpha}) 0 45%, transparent`;
    imgs.push(`radial-gradient(${rad}px ${rad}px at ${x}px ${y}px, ${stops})`);
    sizes.push(`${p}px ${q}px`);
  });
  return [imgs, sizes];
}
const RAMP_DARK = [[0, [70, 8, 20]], [0.35, [138, 18, 35]], [0.6, [196, 25, 29]], [0.78, [255, 46, 78]], [0.9, [255, 136, 132]], [1, [255, 194, 192]]];
const RAMP_LIGHT = [[0, [255, 205, 203]], [0.45, [255, 168, 165]], [0.75, [255, 136, 132]], [0.9, [255, 194, 192]], [1, [255, 255, 255]]];
function cssTheme(dark) {
  const base = dark ? "#07080a" : "#f2f2f2";
  const k = dark ? 1 : 0.75;                                   // light clouds are a touch thinner
  const heat = dark ? RAMP_DARK : RAMP_LIGHT;
  const dustRgb = dark ? [7, 8, 10] : [246, 243, 243];
  const teal = dark ? [10, 42, 54] : [178, 212, 224], teal2 = dark ? [13, 52, 66] : [190, 218, 228];
  const violet = dark ? [42, 16, 54] : [214, 200, 236];
  const amb = dark ? [[58, 6, 16], [90, 10, 24]] : [[255, 220, 219], [255, 194, 192]];
  const one = cssCloud({ seed: 11, base, heat, dustRgb, spine: [[26, 66], [38, 52], [54, 48], [62, 32], [74, 26], [88, 16]], core: 0.66,
    lumps: 72, spread: [13, 17], size: [2.5, 11], alpha: [0.16 * k, 0.38 * k], dust: dark ? 7 : 4,
    shadows: [[16, 14, 85, 12, teal, dark ? 0.6 : 0.5], [22, 18, 38, 68, violet, 0.55], [14, 12, 15, 72, violet, 0.4]],
    ambient: [[34, 26, 64, 31, amb[1], 0.6], [60, 50, 60, 36, amb[0], dark ? 0.85 : 0.75]] });
  const two = cssCloud({ seed: 23, base, heat, dustRgb: dark ? [6, 26, 34] : dustRgb, spine: [[16, 64], [28, 70], [42, 54], [56, 50], [68, 36], [82, 38], [92, 24]], core: 0.5,
    lumps: 64, spread: [12, 16], size: [2.5, 10], alpha: [0.16 * k, 0.38 * k], dust: dark ? 7 : 4,
    shadows: [[26, 22, 80, 17, teal, 0.85], [24, 26, 21, 77, teal2, 0.7], [20, 18, 45, 24, violet, 0.6]],
    ambient: [[40, 20, 52, 50, amb[1], 0.7], [65, 50, 50, 50, amb[0], dark ? 0.85 : 0.7]] });
  const corner = cssCloud({ seed: 37, base, heat, dustRgb, spine: [[66, 6], [76, 10], [86, 9], [94, 5], [100, 2]], core: 0.8,
    lumps: 34, spread: [8, 12], size: [2.5, 9], alpha: [0.16 * k, 0.36 * k], dust: 3,
    shadows: [[18, 16, 70, 5, violet, 0.5]],
    ambient: [[30, 30, 92, 8, amb[1], 0.5], [55, 50, 100, 0, amb[0], 0.8]] });
  const [imgs, sizes] = cssStars(dark ? 4242 : 4243, dark
    ? [["255, 255, 255", 0.95], ["255, 217, 214", 0.9], ["255, 255, 255", 0.8], ["214, 228, 255", 0.85]]
    : [["67, 67, 69", 0.7], ["106, 107, 108", 0.6], ["200, 48, 60", 0.55], ["67, 67, 69", 0.5]]);
  const list = (a) => "\n    " + a.join(",\n    ");
  // fine grain over the clouds: dithers 8-bit gradient banding in renderers that do not dither
  const grain = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 ${dark ? ".05" : ".035"}'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E")`;
  return `  --whoosh-base: ${base};
  --whoosh-1:${list(one)};
  --whoosh-2:${list(two)};
  --whoosh-corner:${list(corner)};
  --whoosh-blur: ${dark ? 9 : 7}px;
  --whoosh-stars:${list(imgs)};
  --whoosh-stars-size: ${sizes.join(", ")};
  --whoosh-grain: ${grain};
`;
}
if (process.argv.includes("--css")) {
  const file = path.join(here, "..", "tokens", "tokens.css");
  let css = fs.readFileSync(file, "utf8");
  for (const theme of ["light", "dark"]) {
    const re = new RegExp(`(/\\* @astral-css ${theme} \\*/\\n)[\\s\\S]*?(  /\\* @astral-css end \\*/)`);
    if (!re.test(css)) throw new Error(`no @astral-css ${theme} markers in tokens.css`);
    css = css.replace(re, (_, a, b) => a + cssTheme(theme === "dark") + b);
  }
  fs.writeFileSync(file, css);
  console.log("tokens/tokens.css: --whoosh-* rewritten (light + dark)");
}
