// The galactic chrome's sky (Settings › Appearance › Chrome): a non-repeating star field and astral
// clouds, drawn once as SVG data URIs and handed to CSS as --gal-stars / --gal-clouds.

/** mulberry32: small, fast, deterministic (the same sky every launch). */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const uri = (svg: string) => `url("data:image/svg+xml;utf8,${svg.replace(/"/g, "'").replace(/#/g, "%23").replace(/</g, "%3C").replace(/>/g, "%3E")}")`;

const W = 520;
const H = 1100;

/** ~480 stars of varied size and warmth, denser low in the column (where the clouds are); a few glow. */
export function starsSvg(seed = 7): string {
  const r = rng(seed);
  let dots = "";
  for (let i = 0; i < 480; i++) {
    const x = r() * W;
    const y = Math.pow(r(), 0.8) * H;
    const big = r() < 0.07;
    const rad = big ? 1 + r() * 0.8 : 0.45 + r() * 0.55;
    const a = big ? 0.85 + r() * 0.15 : 0.4 + r() * 0.5;
    const warm = r();
    const fill = warm < 0.15 ? "#ffc2c0" : warm < 0.3 ? "#cfdcff" : "#ffffff";
    if (big) dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(rad * 3.2).toFixed(2)}" fill="${fill}" opacity="${(a * 0.16).toFixed(2)}"/>`;
    dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad.toFixed(2)}" fill="${fill}" opacity="${a.toFixed(2)}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${dots}</svg>`;
}

/** Billowing red nebula (and a violet one in its shadow), fading out towards the top. */
export function cloudsSvg(): string {
  const cloud = (id: string, seed: number, freq: string, rgb: [number, number, number], gain: number, cut: number) =>
    `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="5" seed="${seed}"/>` +
    `<feColorMatrix values="0 0 0 0 ${rgb[0]}  0 0 0 0 ${rgb[1]}  0 0 0 0 ${rgb[2]}  ${gain} 0 0 0 ${cut}"/>` +
    `<feGaussianBlur stdDeviation="3"/></filter>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs>` +
    cloud("red", 11, "0.0045 0.0075", [1, 0.33, 0.36], 3.2, -1.35) +
    cloud("deep", 23, "0.006 0.009", [0.55, 0.06, 0.14], 3.0, -1.0) +
    cloud("violet", 5, "0.005 0.004", [0.42, 0.3, 1], 2.6, -1.3) +
    `<linearGradient id="fadeA" x1="0" y1="0" x2="0" y2="1"><stop offset="0.3" stop-color="#fff" stop-opacity="0"/><stop offset="0.75" stop-color="#fff" stop-opacity="0.8"/><stop offset="1" stop-color="#fff"/></linearGradient>` +
    `<linearGradient id="fadeB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<mask id="mA"><rect width="100%" height="100%" fill="url(#fadeA)"/></mask><mask id="mB"><rect width="100%" height="100%" fill="url(#fadeB)"/></mask>` +
    `</defs>` +
    `<g mask="url(#mA)"><rect width="100%" height="100%" filter="url(#deep)" opacity="0.7"/><rect width="100%" height="100%" filter="url(#red)" opacity="0.5"/></g>` +
    `<g mask="url(#mB)"><rect width="100%" height="100%" filter="url(#violet)" opacity="0.35"/></g>` +
    `</svg>`
  );
}

export const STARS = uri(starsSvg());
export const CLOUDS = uri(cloudsSvg());
