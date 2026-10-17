// The Commission guide, a drawer on the Commission and Sites pages (and what the Deployment
// overview's "Enrollment → EMS" goal opens). Site techs first (scan, wait, what to do when it's
// stuck); setup for the desktop; how it works, call by call, for engineers (collapsed).

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { MoreDetails } from "../../ui/human";

const openSettings = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));

interface Lane {
  name: string;
  sub: string;
}
interface Row {
  from: number;
  to: number;
  label: string;
  back?: boolean;
  n?: string;
}

/** A sequence diagram: who calls whom, in order. Theme colours only. */
function Sequence({ title, desc, lanes, rows, caption }: { title: string; desc: string; lanes: Lane[]; rows: Row[]; caption: string }) {
  const W = 620;
  const gap = W / lanes.length;
  const L = lanes.map((_, i) => Math.round(gap / 2 + i * gap));
  const top = 50;
  const H = top + 22 + rows.length * 34;
  const box = Math.min(132, gap - 12);
  const id = title.replace(/\W+/g, "-").toLowerCase();
  return (
    <figure className="cm-fig">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{desc}</desc>
        <defs>
          <marker id={`${id}-arr`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" className="cm-fig-head" />
          </marker>
        </defs>
        {L.map((x, i) => (
          <g key={i}>
            <rect x={x - box / 2} y={4} width={box} height={top - 10} rx={8} className="cm-fig-box" />
            <text x={x} y={23} textAnchor="middle" className="cm-fig-name">
              {lanes[i].name}
            </text>
            <text x={x} y={37} textAnchor="middle" className="cm-fig-sub">
              {lanes[i].sub}
            </text>
            <line x1={x} y1={top - 6} x2={x} y2={H - 4} className="cm-fig-life" />
          </g>
        ))}
        {rows.map((r, i) => {
          const y = top + 34 + i * 34;
          if (r.from === r.to) {
            const x = L[r.from];
            const right = r.from < lanes.length - 1;
            return (
              <g key={i}>
                <rect x={x - 6} y={y - 12} width={12} height={22} rx={3} className="cm-fig-act" />
                <text x={right ? x + 14 : x - 14} y={y + 4} textAnchor={right ? "start" : "end"} className="cm-fig-label">
                  <tspan className="cm-fig-n">{r.n}</tspan> {r.label}
                </text>
              </g>
            );
          }
          const dir = r.to > r.from ? 1 : -1;
          const x1 = L[r.from] + 7 * dir;
          const x2 = L[r.to] - 7 * dir;
          return (
            <g key={i}>
              <line x1={x1} y1={y} x2={x2} y2={y} className={r.back ? "cm-fig-ret" : "cm-fig-call"} markerEnd={`url(#${id}-arr)`} />
              <text x={(L[r.from] + L[r.to]) / 2} y={y - 6} textAnchor="middle" className={r.back ? "cm-fig-label ret" : "cm-fig-label"}>
                {r.n && <tspan className="cm-fig-n">{r.n} </tspan>}
                {r.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/** iPad and web: the page records the scan; the site relay enrolls the unit; the page waits on the Omega Star server. */
function RelayFlow() {
  return (
    <Sequence
      title="iPad and web: the site relay enrolls"
      desc="The device reads the label, looks the unit up on the Omega Star server and records the scan. The site relay next to the site controller picks the scan up, enrolls the unit in the site EMS and posts the result back. The device waits on the Omega Star server until the unit is enrolled and online."
      lanes={[
        { name: "iPad / browser", sub: "this device" },
        { name: "Omega Star", sub: "server" },
        { name: "Site relay", sub: "at the site" },
        { name: "Site EMS", sub: "site controller" },
      ]}
      rows={[
        { from: 0, to: 0, label: "Read the label", n: "1" },
        { from: 0, to: 1, label: "GET /p3/resolve", n: "2" },
        { from: 0, to: 1, label: "POST …/scan", n: "3" },
        { from: 2, to: 1, label: "picks up the scan", n: "4" },
        { from: 2, to: 3, label: "POST /enrollments", n: "5" },
        { from: 3, to: 2, label: "enrollment result", back: true },
        { from: 2, to: 1, label: "POST …/enrolled", n: "6" },
        { from: 0, to: 1, label: "GET …/{id} every 2 s", n: "7" },
      ]}
      caption="A browser never reaches a site EMS: the relay does, and the page follows the unit on the Omega Star server (up to 3 minutes)."
    />
  );
}

/** Desktop with the site EMS in Settings: this computer carries every call. */
function DirectFlow() {
  return (
    <Sequence
      title="Desktop with site access: this computer enrolls"
      desc="Omega Star on this computer reads the label, resolves it on the Omega Star server, takes a position, records the scan, enrolls the unit in the site EMS, then reports the result back. The server and the site EMS never call each other."
      lanes={[
        { name: "This computer", sub: "Omega Star app" },
        { name: "Omega Star", sub: "server" },
        { name: "Site EMS", sub: "site controller" },
      ]}
      rows={[
        { from: 0, to: 0, label: "Read the label", n: "1" },
        { from: 0, to: 1, label: "GET /p3/resolve", n: "2" },
        { from: 0, to: 0, label: "Location", n: "3" },
        { from: 0, to: 1, label: "POST …/scan", n: "4" },
        { from: 0, to: 2, label: "POST /enrollments", n: "5" },
        { from: 2, to: 0, label: "enrollment result", back: true },
        { from: 0, to: 1, label: "POST …/enrolled", n: "6" },
      ]}
      caption="The app carries every call, so the server and the site EMS can each sit on their own network."
    />
  );
}

/** When something goes wrong, by what you see (the code in the page's More details is in the last column). */
const TROUBLE: { symptom: string; fix: string; code: string }[] = [
  { symptom: "The label won't scan", fix: "Hold the label flat inside the frame, or take a photo of it, or type the code printed under the QR.", code: "bad_qr" },
  { symptom: '"Isn\'t planned at any site"', fix: "Ask the deployment lead to plan the unit in Omega Star (its site and slot), then scan again.", code: "not_found" },
  { symptom: '"This label belongs to a different unit"', fix: "Check the label is the one on this unit; labels can get swapped.", code: "qr_mismatch" },
  { symptom: 'Stuck on "Bring online"', fix: "The scan is saved. Wait up to 3 minutes; if it stays, check the site relay is running, then Keep waiting.", code: "relay_pending" },
  { symptom: '"Waiting to come online"', fix: "The site can't read the unit's controller yet. Check its power and network, then Keep waiting.", code: "EMS-ONLINE open" },
  { symptom: "The camera won't open", fix: "On an iPad: aA › Website Settings › Camera › Allow. In Chrome: the site-info icon left of the address › Camera. A photo of the label works meanwhile.", code: "camera" },
  { symptom: "No location", fix: "Allow Location for this page (on an iPad: aA › Website Settings › Location; in Chrome: the site-info icon › Location); commissioning can't finish without one.", code: "GPS-FIX" },
  { symptom: '"Planned for a different site"', fix: "Commission it at its own site, or move it in Omega Star.", code: "wrong_site" },
  { symptom: '"Another unit uses this controller address"', fix: "Fix the address on Sites, or remove the other unit from the site.", code: "endpoint_taken" },
  { symptom: "You're signed out", fix: "Sign in again (on the iPad: reload the page).", code: "unauthorized" },
  { symptom: "Can't reach Omega Star", fix: "It needs the office network or VPN. Check the Wi-Fi, then try again.", code: "timeout · unreachable" },
];

const CODES: { code: string; what: string }[] = [
  { code: "bad_qr", what: "The code isn't exowatt://p3-v<MAJ>-<MIN>-<PATCH>-<YYYYMMDD>-<SERIAL>." },
  { code: "not_found (404)", what: "The server has no provisioning for this serial." },
  { code: "qr_mismatch (409)", what: "The QR names a different serial than the provisioning." },
  { code: "unauthorized · auth_failed (401)", what: "A key, the session or the site login was refused." },
  { code: "tls", what: "The site's certificate is self-signed: accept it for that host only." },
  { code: "wrong_site", what: "The unit belongs to another site than the EMS in Settings." },
  { code: "endpoint_taken (409)", what: "Another unit owns this OPC UA host:port on the site." },
  { code: "system_id_taken · enrolled_as_other (409)", what: "The EMS system id is taken, or the unit is on the site under another id." },
  { code: "unsupported_contract (422)", what: "The site controller doesn't speak this PLC contract version." },
  { code: "ems_unavailable (503)", what: "The site EMS is starting, or its database is off." },
  { code: "schema_major", what: "A server answered with a newer contract than this app reads." },
  { code: "not_data", what: "A 200 that isn't JSON: a login or captive Wi-Fi page." },
  { code: "relay_pending", what: "The site relay hasn't enrolled the scanned unit within 3 minutes." },
  { code: "needs_desktop", what: "A plain browser that isn't the Omega Star web app." },
];

export function CommissionGuide({ onClose, relay = true, desktop = false }: { onClose(): void; relay?: boolean; desktop?: boolean }) {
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
            <h2 id="cm-guide-title">Commissioning a P3</h2>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close the guide">
            <X />
          </button>
        </header>
        <div className="cm-guide-body">
          <p className="cm-lede">One scan of the unit's label registers it at its site and brings it online. Scanning again is always safe.</p>

          <h3>For site techs</h3>
          <ol className="cm-guide-steps">
            <li>
              <b>Open Commission on an iPad.</b> On a computer, choose Open on iPad and point the iPad's camera at the code. Allow Camera and Location.
            </li>
            <li>
              <b>Scan the label.</b> Use the camera, a scanner, or type the code. The page finds the unit's site and slot and registers the scan.
            </li>
            <li>
              <b>Wait for "Online".</b> The site adds the unit and reads it, usually within a minute (up to 3). Then scan the next unit.
            </li>
          </ol>

          <h3>When something goes wrong</h3>
          <div className="cm-guide-table" role="table" aria-label="What you see and what to do">
            {TROUBLE.map((t) => (
              <div key={t.symptom} className="cm-guide-row" role="row">
                <b role="cell">{t.symptom}</b>
                <span role="cell">
                  {t.fix}{" "}
                  <span className="cm-guide-code" title="Error code, for support">
                    <span className="sr-only">Error code for support: </span>
                    {t.code}
                  </span>
                </span>
              </div>
            ))}
          </div>
          <p className="muted cm-guide-note">The small grey code after each fix is the error code. Quote it when you ask for help.</p>

          {desktop && (
            <>
              <h3>Set up (desktop)</h3>
              <dl className="cm-guide-dl">
                <dt>Omega Star</dt>
                <dd>The server address (https://omegastar.exowatt.com) and a key. Reachable from the office network or VPN.</dd>
                <dt>Site EMS</dt>
                <dd>
                  Optional. With it, this computer enrolls units itself; without it, the site relay does. Sign in with a site email and password, or an <code>exwk_</code> API key;
                  accept the site's own certificate for that host only.
                </dd>
                <dt>Operator</dt>
                <dd>Your email, saved with each scan.</dd>
                <dt>Default position</dt>
                <dd>A latitude and longitude for computers without location services, e.g. a desktop in the site office.</dd>
              </dl>
              <p>
                <button className="btn" onClick={openSettings}>
                  Open settings
                </button>
              </p>
            </>
          )}

          <MoreDetails label="How it works (engineers)" className="cm-guide-more">
            <p>
              The label reads <code>exowatt://p3-v0-5-1-20261015-P3-SIM-0101</code>: hardware 0.5.1, built 2026-10-15, serial P3-SIM-0101. The server answers the lookup with the
              unit's provisioning (<code>exowatt.p3-provisioning/v1</code>): site, slot, OPC UA host and port, PLC contract, module id. Recording the scan opens the commissioning
              with its checklist: QR-SCAN, GPS-FIX, EMS-ENROLL, EMS-ONLINE. It completes when all four pass.
            </p>
            {relay ? <RelayFlow /> : <DirectFlow />}
            <MoreDetails label={relay ? "The desktop path (with site access)" : "The iPad and web path (site relay)"}>{relay ? <DirectFlow /> : <RelayFlow />}</MoreDetails>
            <p>
              Every step is idempotent. A unit that enrolls but isn't online yet is polled (desktop: up to 2 minutes; relay: up to 3) before EMS-ONLINE is ticked. More details on
              the Commission page has the seven-step trace, the ids and every call as sent and received.
            </p>
            <div className="cm-guide-table" role="table" aria-label="Error codes">
              {CODES.map((t) => (
                <div key={t.code} className="cm-guide-row" role="row">
                  <code role="cell">{t.code}</code>
                  <span role="cell">{t.what}</span>
                </div>
              ))}
            </div>
          </MoreDetails>
        </div>
      </aside>
    </div>
  );
}
