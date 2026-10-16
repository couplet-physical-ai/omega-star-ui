// Pair an iPad (or a phone) with this page: its camera reads the code below, which opens Commission
// in the web app with the camera on, signed in as the person holding it. Every scan lands in
// Omegastar, so this screen, At a glance, the unit's page and its history all follow it.

import { useEffect, useState } from "react";
import { Copy, Tablet, X } from "lucide-react";

/** The code as an SVG data URL (black modules on white, with a quiet zone). */
async function qrDataUrl(text: string): Promise<string> {
  const { default: qrcode } = await import("qrcode-generator");
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const quiet = 4;
  let path = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  const size = n + quiet * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function PairCard({ url, onClose }: { url: string; onClose(): void }) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void qrDataUrl(url).then((d) => alive && setImg(d));
    return () => {
      alive = false;
    };
  }, [url]);
  return (
    <section className="card cm-pair" aria-label="Scan with an iPad">
      <div className="cm-pair-qr">{img ? <img src={img} alt="Code that opens Commission on an iPad" /> : null}</div>
      <div className="cm-pair-body">
        <div className="cm-pair-head">
          <Tablet size={16} aria-hidden />
          <strong>Scan with an iPad</strong>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <ol>
          <li>Open the iPad's Camera and point it at this code.</li>
          <li>Tap the link: Commission opens in Safari with its camera on. Sign in with your Exowatt Google account if asked.</li>
          <li>Allow Camera and Location when Safari asks: the position is the scan's GPS-FIX, which completes the commissioning.</li>
          <li>Scan the P3's label. Scans are recorded under that person and show here, on At a glance and on the unit's page.</li>
        </ol>
        <div className="cm-pair-url">
          <code title={url}>{url}</code>
          <button type="button" className="btn ghost icon" onClick={() => void navigator.clipboard?.writeText(url).catch(() => {})} aria-label="Copy the link" title="Copy">
            <Copy />
          </button>
        </div>
        <p className="muted">The iPad reaches Omega Star the way this computer does: on the office network or VPN.</p>
      </div>
    </section>
  );
}
