// "One-scan commissioning": the in-app guide, a drawer on the Commission and Sites pages (and
// what the Deployment overview's "Enrollment → EMS" goal opens). How the flow works, what to set
// up, demo mode, and what each error means.

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));

/** The flow as a sequence: who calls whom, in order. Theme colours only. */
function FlowDiagram() {
  const L = [76, 290, 494]; // lifelines: this machine, Omegastar, site EMS
  const top = 50;
  const rows: { y: number; from: number; to: number; label: string; back?: boolean; n?: string }[] = [
    { y: 92, from: 0, to: 0, label: "Parse the QR", n: "1" },
    { y: 128, from: 0, to: 1, label: "GET /p3/resolve", n: "2" },
    { y: 152, from: 1, to: 0, label: "provisioning doc", back: true },
    { y: 186, from: 0, to: 0, label: "Locate", n: "3" },
    { y: 222, from: 0, to: 1, label: "POST …/scan", n: "4" },
    { y: 246, from: 1, to: 0, label: "doc + commissioning", back: true },
    { y: 282, from: 0, to: 2, label: "POST /enrollments", n: "5" },
    { y: 306, from: 2, to: 0, label: "enrollment result", back: true },
    { y: 342, from: 0, to: 1, label: "POST …/enrolled", n: "6" },
    { y: 366, from: 1, to: 0, label: "linked · checklist", back: true },
  ];
  const heads = ["Omega Star", "Omegastar", "Site EMS"];
  const subs = ["this machine", "shared records", "site controller"];
  return (
    <figure className="cm-fig">
      <svg viewBox="0 0 570 392" role="img" aria-labelledby="cm-flow-t cm-flow-d">
        <title id="cm-flow-t">One-scan commissioning, call by call</title>
        <desc id="cm-flow-d">
          Omega Star parses the QR, resolves it in Omegastar, takes a position, records the scan in Omegastar, enrolls the unit in the site EMS, then reports the
          result back to Omegastar. Omegastar and the site EMS never call each other.
        </desc>
        <defs>
          <marker id="cm-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" className="cm-fig-head" />
          </marker>
        </defs>
        {L.map((x, i) => (
          <g key={i}>
            <rect x={x - 66} y={4} width={132} height={top - 10} rx={8} className="cm-fig-box" />
            <text x={x} y={23} textAnchor="middle" className="cm-fig-name">
              {heads[i]}
            </text>
            <text x={x} y={37} textAnchor="middle" className="cm-fig-sub">
              {subs[i]}
            </text>
            <line x1={x} y1={top - 6} x2={x} y2={384} className="cm-fig-life" />
          </g>
        ))}
        {rows.map((r, i) => {
          if (r.from === r.to) {
            const x = L[r.from];
            return (
              <g key={i}>
                <rect x={x - 6} y={r.y - 12} width={12} height={22} rx={3} className="cm-fig-act" />
                <text x={x + 14} y={r.y + 4} className="cm-fig-label">
                  <tspan className="cm-fig-n">{r.n}</tspan> {r.label}
                </text>
              </g>
            );
          }
          const x1 = L[r.from] + (r.to > r.from ? 7 : -7);
          const x2 = L[r.to] + (r.to > r.from ? -7 : 7);
          const mid = (L[r.from] + L[r.to]) / 2;
          return (
            <g key={i}>
              <line x1={x1} y1={r.y} x2={x2} y2={r.y} className={r.back ? "cm-fig-ret" : "cm-fig-call"} markerEnd="url(#cm-arr)" />
              <text x={Math.max(r.from, r.to) === 2 && Math.min(r.from, r.to) === 0 ? (L[0] + L[1]) / 2 : mid} y={r.y - 6} textAnchor="middle" className={r.back ? "cm-fig-label ret" : "cm-fig-label"}>
                {r.n && <tspan className="cm-fig-n">{r.n} </tspan>}
                {r.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>Omega Star carries every call. Omegastar and the site EMS never call each other, so each can sit on its own network.</figcaption>
    </figure>
  );
}

const TROUBLE: { code: string; what: string; fix: string }[] = [
  { code: "bad_qr", what: "The code isn't a P3 label (or a part of it is malformed).", fix: "The page names the part that's wrong. Rescan, or paste it exactly as printed." },
  { code: "not_found (404)", what: "Omegastar has no provisioning for this serial.", fix: "Plan the unit in Omegastar first (site, slot, OPC UA endpoint), then scan again." },
  { code: "qr_mismatch (409)", what: "The QR names a different serial than the provisioning.", fix: "Scan the label on this unit; check the label wasn't swapped." },
  { code: "unauthorized · auth_failed (401)", what: "A key or the site login was refused.", fix: "Sign in to Omegastar again (Settings › Account) or paste a fresh key, or check the site email and password (or exwk_ key) in Settings › Connections." },
  { code: "tls", what: "The site's certificate is self-signed.", fix: "Turn on Accept the site's self-signed certificate (that host only)." },
  { code: "timeout · unreachable", what: "No answer from Omegastar or the site.", fix: "Omegastar needs the office network or VPN; the site needs its allowlist or LAN. Then Retry." },
  { code: "wrong_site", what: "The unit belongs to another site than the EMS in Settings.", fix: "Point Settings at that site's EMS, or fix the unit's site in Omegastar." },
  { code: "endpoint_taken (409)", what: "Another unit already owns this OPC UA host:port on the site.", fix: "Fix the host or port in Omegastar, or unenroll the other unit on the site, then Retry." },
  { code: "system_id_taken · enrolled_as_other (409)", what: "The EMS system id is used by another unit, or this unit is on the site under another id.", fix: "Make Omegastar's EMS system id unique and matching, or unenroll the old one on the site." },
  { code: "unsupported_contract (422)", what: "The site controller doesn't speak this PLC contract version.", fix: "Update the site controller, or correct the contract in Omegastar." },
  { code: "ems_unavailable (503)", what: "The site EMS is starting, or its database is off.", fix: "Wait a minute, then Retry." },
  { code: "schema_major", what: "A server answered with a newer contract than this app reads.", fix: "Update Omega Star." },
  { code: "relay_pending", what: "In the web app: the site relay hasn't enrolled the scanned unit yet.", fix: "The scan is saved. Retry from Enroll to keep waiting; if it stays, the relay next to the site controller isn't running." },
  { code: "needs_desktop", what: "Live mode in a plain browser that isn't the Omega Star web app.", fix: "Open Omega Star's web app or the desktop app, or switch Settings › Connections › Mode to Demo." },
];

export function CommissionGuide({ onClose }: { onClose(): void }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus();
  }, []);
  return (
    <div className="cm-drawer" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="cm-scrim" onClick={onClose} aria-hidden />
      <aside ref={panel} className="cm-guide" role="dialog" aria-modal="true" aria-labelledby="cm-guide-title" tabIndex={-1}>
        <header className="cm-guide-head">
          <div>
            <div className="eyebrow">Guide</div>
            <h2 id="cm-guide-title">One-scan commissioning</h2>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close the guide">
            <X />
          </button>
        </header>
        <div className="cm-guide-body">
          <p className="cm-lede">
            Scanning the QR on a P3 does two things at once: it records the unit in Omegastar and enrolls it in the site's EMS so the site controller starts
            reading it. Every step is safe to repeat.
          </p>

          <h3>How it works</h3>
          <FlowDiagram />
          <ol className="cm-guide-steps">
            <li>
              <b>Parse.</b> The label reads <code>exowatt://p3-v0-5-1-20261015-P3-SIM-0101</code>: hardware 0.5.1, built 2026-10-15, serial P3-SIM-0101. Checked here, offline.
            </li>
            <li>
              <b>Resolve.</b> Omegastar answers with the unit's provisioning: site, slot, OPC UA host and port, PLC contract, module id (<code>exowatt.p3-provisioning/v1</code>).
            </li>
            <li>
              <b>Locate.</b> Location services if this machine has them, else the default position in Settings. Without either, the scan is recorded with no position and
              GPS-FIX stays open.
            </li>
            <li>
              <b>Record scan.</b> Omegastar stores the scan (who, where, which device) and opens the commissioning with its checklist: QR-SCAN, GPS-FIX, EMS-ENROLL, EMS-ONLINE.
            </li>
            <li>
              <b>Enroll.</b> The site EMS checks it can take the unit (site, protocol, contract), then creates or updates the P3 system. It answers created, updated or unchanged.
              If the PLC isn't answering yet, the page waits up to two minutes for the site to read it.
            </li>
            <li>
              <b>Link back.</b> Omegastar links the EMS ids and ticks EMS-ENROLL, and EMS-ONLINE once the site reads the PLC. The commissioning completes when all four pass;
              a unit still offline stays at EMS-ONLINE open until you run again from Enroll.
            </li>
          </ol>

          <h3>Set up</h3>
          <dl className="cm-guide-dl">
            <dt>Omegastar</dt>
            <dd>The URL (https://omegastar.exowatt.com) and a key from its key manager. Reachable from the office network or VPN.</dd>
            <dt>Site EMS</dt>
            <dd>
              The site API, e.g. <code>https://203.0.113.17/site-api</code>. Sign in with a site email and password, or an <code>exwk_</code> API key. Sites use their own
              certificate: accept it for that host only.
            </dd>
            <dt>Operator</dt>
            <dd>Your email, recorded with each scan (Omegastar prefers the key owner's email when it has one).</dd>
            <dt>Default position</dt>
            <dd>Latitude and longitude for machines without location services, e.g. a desktop in the site office.</dd>
            <dt>Mode</dt>
            <dd>Auto goes live once both connections are set up. Demo always uses the simulated servers; Live always the real ones.</dd>
          </dl>
          <p>
            <button className="btn" onClick={openSettings}>
              Open Settings › Connections
            </button>
          </p>

          <h3>Scanning</h3>
          <ul className="cm-guide-list">
            <li>A USB or Bluetooth scanner types the code and presses Enter: keep the cursor in the code field and scan.</li>
            <li>Paste a code and press Enter, or use the camera button to read the label with this machine's camera.</li>
            <li>
              <b>Run all</b> goes start to finish; <b>Step through</b> stops after each step so you can check it. A failed step shows the server's message and what to do;
              Retry runs it again.
            </li>
          </ul>

          <h3>Demo mode</h3>
          <p>
            With no connections (or Mode: Demo), a built-in Omegastar and site EMS answer with sim units tagged <code>p3-qr-sim</code> at Austin Lighthouse - Nucleus. Nothing
            leaves this machine. The sample codes show a clean run, a replay, a timeout that a Retry fixes, an endpoint conflict, a PLC slow to come online and a wrong-site
            guard.
          </p>

          <h3>Troubleshooting</h3>
          <div className="cm-guide-table" role="table" aria-label="Errors and what to do">
            {TROUBLE.map((t) => (
              <div key={t.code} className="cm-guide-row" role="row">
                <code role="cell">{t.code}</code>
                <span role="cell">
                  {t.what} <span className="muted">{t.fix}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
