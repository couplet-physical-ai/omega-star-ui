// Settings › Connections: two cards, each led by its status — Exowatt data (Omegastar: connected as
// whom, Test; the server and a fallback key folded away) and the site controller (EMS) that
// Commission and Sites call (Not set up → Set up) — then Scans (your name, a location when GPS is off).
// Keys and the site password go to the keychain (write-only). Test asks each server one cheap
// question through the same command the pages use. In the web app: Exowatt data is this server,
// signed in by SSO (no key fields); the site goes through the site relay; Scans are the same.

import { useEffect, useId, useState } from "react";
import { isDesktop, type Settings, type SettingsPatch } from "../../omega";
import { caps, isMobileApp, isWebDeploy } from "../../omega/platform";
import { asConnectError, request, resetSiteLogin } from "../../omega/connect";
import { hasOmegastarKey, type SiteAuth } from "../../omega/settings";
import { useSettings } from "../agent/store";
import { SecretField, Segmented, TextField, Toggle } from "../agent/SettingsKit";
import { liveGaps } from "../../pages/commission/runtime";
import { useOsStatus } from "../../omega/data";
import { humanError } from "../../ui/human";
import { hostOf, openAccountSettings } from "../osFormat";

const AUTHS: { id: SiteAuth; title: string }[] = [
  { id: "password", title: "Email + password" },
  { id: "apiKey", title: "API key" },
];

type Test = { ok: boolean; text: string; hint?: string } | null;
type Which = "omegastar" | "site";
type Patch = (p: SettingsPatch) => unknown;

/** A decimal in [min, max] or empty (null), committed on blur or Return. */
function CoordField({ label, value, min, max, onCommit }: { label: string; value: number | null; min: number; max: number; onCommit(v: number | null): void }) {
  const [v, setV] = useState(value === null ? "" : String(value));
  const id = useId();
  useEffect(() => setV(value === null ? "" : String(value)), [value]);
  const commit = () => {
    const t = v.trim();
    if (!t) return value !== null && onCommit(null);
    const n = Number(t);
    if (!Number.isFinite(n)) return setV(value === null ? "" : String(value));
    const c = Math.min(max, Math.max(min, n));
    setV(String(c));
    if (c !== value) onCommit(c);
  };
  return (
    <span className="cx-coord">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field mono"
        inputMode="decimal"
        placeholder={label === "Latitude" ? "30.2672" : "-97.7431"}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </span>
  );
}

/** One cheap question to a server, through the same command the pages use; the answer in words. */
async function testOne(which: Which): Promise<NonNullable<Test>> {
  try {
    if (which === "site") await resetSiteLogin();
    const r = which === "omegastar" ? await request("omegastar", "GET", "/api/v1/sites?limit=1") : await request("site-ems", "GET", "/api/v1/enrollments/capabilities");
    const b = r.body as { ems_site_id?: string } | null;
    const text = which === "omegastar" ? `Working. Answered in ${r.ms} ms.` : `Working. The site answered in ${r.ms} ms${b?.ems_site_id ? ` (${b.ems_site_id})` : ""}.`;
    return { ok: true, text };
  } catch (e) {
    const err = asConnectError(e);
    const w = humanError(err);
    return { ok: false, text: `${w.title}. ${w.line}`, hint: [err.message, err.hint].filter(Boolean).join(" · ") || undefined };
  }
}

/** A test's answer: one plain line, its state by a glyph and the word's colour (no box). */
function Result({ t }: { t: Test }) {
  if (!t) return null;
  if (t.ok) return <p className="ag-set-ok cx-test">{t.text}</p>;
  return (
    <p className="cx-test cx-bad" role="alert">
      <span aria-hidden>× </span>
      {t.text}
      {t.hint && <span className="cx-hint">{t.hint}</span>}
    </p>
  );
}

function Status({ tone, text }: { tone: "ok" | "off"; text: string }) {
  return (
    <span className={`cx-status ${tone}`} role="status">
      <span className="cx-dot" aria-hidden />
      {text}
    </span>
  );
}

function TestButton({ which, busy, disabled, onTest }: { which: Which; busy: "" | Which; disabled?: boolean; onTest(w: Which): void }) {
  return (
    <button type="button" className="btn" disabled={busy !== "" || disabled} onClick={() => onTest(which)}>
      {busy === which ? "Testing…" : "Test"}
    </button>
  );
}

export function ConnectionsSection({ web = isWebDeploy }: { web?: boolean } = {}) {
  const [s, patch] = useSettings();
  const [tests, setTests] = useState<Record<Which, Test>>({ omegastar: null, site: null });
  const [busy, setBusy] = useState<"" | Which>("");
  if (!s) return null;
  const test = async (which: Which) => {
    setBusy(which);
    setTests((t) => ({ ...t, [which]: null }));
    const r = await testOne(which);
    setTests((t) => ({ ...t, [which]: r }));
    setBusy("");
  };
  const testing = { busy, onTest: (w: Which) => void test(w) };
  const mobileRelay = isMobileApp && !caps.directSiteEms;
  return (
    <div className="ag-set cx" aria-label="Connections settings">
      {web ? <WebData result={tests.omegastar} {...testing} /> : <DesktopData s={s} patch={patch} result={tests.omegastar} {...testing} />}
      {web || mobileRelay ? <SiteRelay mobile={mobileRelay} /> : <DesktopSite s={s} patch={patch} result={tests.site} {...testing} />}
      <Scans s={s} patch={patch} />
    </div>
  );
}

type CardProps = { result: Test; busy: "" | Which; onTest(w: Which): void };

/** The web app: Omegastar is the server this page came from, signed in by SSO; a browser keeps no key. */
function WebData({ result, busy, onTest }: CardProps) {
  const os = useOsStatus();
  const who = os.signedIn ? os.account?.name || os.account?.email : null;
  const host = typeof location === "undefined" ? "" : location.host;
  return (
    <section className="cx-card" aria-label="Exowatt data">
      <header className="cx-head">
        <h3>Exowatt data</h3>
        <Status tone={who ? "ok" : "off"} text={who ? `Connected as ${who}` : "Not signed in"} />
        {who ? <TestButton which="omegastar" busy={busy} onTest={onTest} /> : (
          <button type="button" className="btn primary" onClick={openAccountSettings}>
            Sign in
          </button>
        )}
      </header>
      <p className="ag-set-hint">Used by every page. This is the Omegastar server at {host}, signed in with your Exowatt Google account; a browser never keeps a key.</p>
      <Result t={result} />
    </section>
  );
}

/** The web app can't reach a site controller (site network, its own certificate): the site relay does. */
function SiteRelay({ mobile = false }: { mobile?: boolean }) {
  return (
    <section className="cx-card" aria-label="Site EMS">
      <header className="cx-head">
        <h3>Site EMS</h3>
        <Status tone="off" text="Through the site relay" />
      </header>
      <p className="ag-set-hint">
        {mobile ? "On mobile, Commission and Sites go through the site relay next to each site controller: your scans go to Omegastar and the relay enrolls the units." : "In a browser, Commission and Sites go through the site relay next to each site controller: your scans go to Omegastar and the relay enrolls the units."}
      </p>
      <p className="ag-set-hint">
        {mobile ? "Connecting straight to a site controller isn't available in the mobile app." : "Connecting straight to a site controller needs the site network, so it is set up in the Omega Star desktop app."}
      </p>
    </section>
  );
}

function DesktopData({ s, patch, result, busy, onTest }: CardProps & { s: Settings; patch: Patch }) {
  const os = useOsStatus();
  const who = os.signedIn ? os.account?.name || os.account?.email : null;
  const state = who ? { tone: "ok" as const, text: `Connected as ${who}` } : hasOmegastarKey(s) ? { tone: "ok" as const, text: "Connected with a saved key" } : { tone: "off" as const, text: "Not connected: sign in" };
  return (
    <section className="cx-card" aria-label="Exowatt data">
      <header className="cx-head">
        <h3>Exowatt data</h3>
        <Status {...state} />
        {who || hasOmegastarKey(s) ? (
          // Live tests run in the desktop app; a plain browser shows the status alone, not a dead button.
          isDesktop && <TestButton which="omegastar" busy={busy} disabled={!hasOmegastarKey(s)} onTest={onTest} />
        ) : (
          <button type="button" className="btn primary" onClick={openAccountSettings}>
            Sign in
          </button>
        )}
      </header>
      <p className="ag-set-hint">Used by every page.</p>
      <Result t={result} />
      <details className="cx-more">
        <summary>Server and key</summary>
        <TextField label="Server" value={s.omegastar.url} mono placeholder="https://omegastar.exowatt.com" onCommit={(url) => url && patch({ omegastar: { url } })} />
        <SecretField label="Key" name="omegastarKey" saved={s.secrets.omegastarKey} placeholder="Paste a key (only when you can't sign in)" />
        <p className="ag-set-hint">Kept in the {isDesktop ? "keychain" : "browser's memory"}, never shown. Signing in is used first.</p>
      </details>
    </section>
  );
}

function DesktopSite({ s, patch, result, busy, onTest }: CardProps & { s: Settings; patch: Patch }) {
  const [open, setOpen] = useState(false);
  const gaps = liveGaps(s);
  const set = !!s.siteEms.url;
  return (
    <section className="cx-card" aria-label="Site EMS">
      <header className="cx-head">
        <h3>Site EMS</h3>
        <Status tone={set ? "ok" : "off"} text={set ? `Set up: ${hostOf(s.siteEms.url!)}` : "Not set up"} />
        {set
          ? isDesktop && <TestButton which="site" busy={busy} onTest={onTest} />
          : !open && (
              <button type="button" className="btn" onClick={() => setOpen(true)}>
                Set up
              </button>
            )}
      </header>
      <p className="ag-set-hint">Used by Commission and Sites.{gaps.length > 0 && set ? ` Commissioning still needs ${gaps.join(", ")}.` : ""}</p>
      <Result t={result} />
      {(set || open) && <SiteFields s={s} patch={patch} />}
    </section>
  );
}

function SiteFields({ s, patch }: { s: Settings; patch: Patch }) {
  return (
    <div className="cx-fields">
      <TextField label="Address" value={s.siteEms.url ?? ""} mono placeholder="https://203.0.113.17/site-api" onCommit={(url) => patch({ siteEms: { url: url || null } })} />
      <Segmented label="Sign in with" value={s.siteEms.auth} options={AUTHS} onChange={(auth) => patch({ siteEms: { auth } })} />
      {s.siteEms.auth === "password" ? (
        <>
          <TextField label="Email" value={s.siteEms.email ?? ""} placeholder="admin@exowatt.com" onCommit={(email) => patch({ siteEms: { email: email || null } })} />
          <SecretField label="Password" name="siteEmsPassword" saved={s.secrets.siteEmsPassword} placeholder="The site login's password" />
        </>
      ) : (
        <SecretField label="API key" name="siteEmsApiKey" saved={s.secrets.siteEmsApiKey} placeholder="Paste the site's key" />
      )}
      <Toggle
        label="Trust this site's own certificate"
        hint="Only for this address."
        checked={s.siteEms.acceptSelfSigned}
        onChange={(acceptSelfSigned) => patch({ siteEms: { acceptSelfSigned } })}
      />
    </div>
  );
}

/** Who scanned and where, when location services are off: Commission reads these on every build. */
function Scans({ s, patch }: { s: Settings; patch: Patch }) {
  return (
    <section className="cx-card" aria-label="Scans">
      <h3>Scans</h3>
      <TextField label="Your name on scans" value={s.commission.operator ?? ""} placeholder="you@exowatt.com" onCommit={(operator) => patch({ commission: { operator: operator || null } })} />
      <div className="row">
        <label>Location when GPS is off</label>
        <span className="cx-coords">
          <CoordField label="Latitude" value={s.commission.gps.lat} min={-90} max={90} onCommit={(lat) => patch({ commission: { gps: { ...s.commission.gps, lat } } })} />
          <CoordField label="Longitude" value={s.commission.gps.lon} min={-180} max={180} onCommit={(lon) => patch({ commission: { gps: { ...s.commission.gps, lon } } })} />
        </span>
      </div>
      <p className="ag-set-hint cx-indent">Degrees, e.g. 30.2672 and -97.7431.</p>
    </section>
  );
}
