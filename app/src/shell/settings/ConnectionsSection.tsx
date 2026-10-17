// Settings › Connections: two cards, each led by its status — Exowatt data (Omegastar: connected as
// whom, Test; the server and a fallback key folded away) and the site controller (EMS) that
// Commission and Sites call (Not set up → Set up) — then Scans (your name, a location when GPS is off).
// Keys and the site password go to the keychain (write-only). Test asks each server one cheap
// question through the same Rust command the pages use.

import { useEffect, useId, useState } from "react";
import { isDesktop } from "../../omega";
import { asConnectError, request, resetSiteLogin } from "../../omega/connect";
import { hasOmegastarKey, type SiteAuth } from "../../omega/settings";
import { useSettings } from "../agent/store";
import { Callout, SecretField, Segmented, TextField, Toggle } from "../agent/SettingsKit";
import { liveGaps } from "../../pages/commission/runtime";
import { useOsStatus } from "../../omega/data";
import { humanError } from "../../ui/human";
import { hostOf, openAccountSettings } from "../osFormat";

const AUTHS: { id: SiteAuth; title: string }[] = [
  { id: "password", title: "Email + password" },
  { id: "apiKey", title: "API key" },
];

type Test = { ok: boolean; text: string; hint?: string } | null;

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

export function ConnectionsSection() {
  const [s, patch] = useSettings();
  const [omegaTest, setOmegaTest] = useState<Test>(null);
  const [siteTest, setSiteTest] = useState<Test>(null);
  const [busy, setBusy] = useState<"" | "omegastar" | "site">("");
  const [siteOpen, setSiteOpen] = useState(false);
  const os = useOsStatus();
  if (!s) return null;
  const gaps = liveGaps(s);

  const test = async (which: "omegastar" | "site") => {
    setBusy(which);
    const set = which === "omegastar" ? setOmegaTest : setSiteTest;
    set(null);
    try {
      if (which === "site") await resetSiteLogin();
      const r =
        which === "omegastar"
          ? await request("omegastar", "GET", "/api/v1/sites?limit=1")
          : await request("site-ems", "GET", "/api/v1/enrollments/capabilities");
      const b = r.body as { ems_site_id?: string; plc_contract_versions?: string[] };
      set({
        ok: true,
        text:
          which === "omegastar"
            ? `Working. Answered in ${r.ms} ms.`
            : `Working. The site answered in ${r.ms} ms${b?.ems_site_id ? ` (${b.ems_site_id})` : ""}.`,
      });
    } catch (e) {
      const err = asConnectError(e);
      const w = humanError(err);
      set({ ok: false, text: `${w.title}. ${w.line}`, hint: [err.message, err.hint].filter(Boolean).join(" · ") || undefined });
    } finally {
      setBusy("");
    }
  };

  const Result = ({ t }: { t: Test }) =>
    t ? (
      t.ok ? (
        <p className="ag-set-ok cx-test">{t.text}</p>
      ) : (
        <Callout>
          {t.text}
          {t.hint && <span className="cx-hint">{t.hint}</span>}
        </Callout>
      )
    ) : null;

  const who = os.signedIn ? os.account?.name || os.account?.email : null;
  const omegaState = who ? { tone: "ok", text: `Connected as ${who}` } : hasOmegastarKey(s) ? { tone: "ok", text: "Connected with a saved key" } : { tone: "off", text: "Not connected: sign in" };
  const siteSet = !!s.siteEms.url;
  const showSite = siteSet || siteOpen;

  return (
    <div className="ag-set cx" aria-label="Connections settings">
      <section className="cx-card" aria-label="Exowatt data">
        <header className="cx-head">
          <h3>Exowatt data</h3>
          <span className={`cx-status ${omegaState.tone}`} role="status">
            <span className="cx-dot" aria-hidden />
            {omegaState.text}
          </span>
          {who || hasOmegastarKey(s) ? (
            // Live tests run in the desktop app; a browser shows the status alone, not a dead button.
            isDesktop && (
              <button type="button" className="btn" disabled={busy !== "" || !hasOmegastarKey(s)} onClick={() => void test("omegastar")}>
                {busy === "omegastar" ? "Testing…" : "Test"}
              </button>
            )
          ) : (
            <button type="button" className="btn primary" onClick={openAccountSettings}>
              Sign in
            </button>
          )}
        </header>
        <p className="ag-set-hint">Used by every page.</p>
        <Result t={omegaTest} />
        <details className="cx-more">
          <summary>Server and key</summary>
          <TextField label="Server" value={s.omegastar.url} mono placeholder="https://omegastar.exowatt.com" onCommit={(url) => url && patch({ omegastar: { url } })} />
          <SecretField label="Key" name="omegastarKey" saved={s.secrets.omegastarKey} placeholder="Paste a key (only when you can't sign in)" />
          <p className="ag-set-hint">Kept in the {isDesktop ? "keychain" : "browser's memory"}, never shown. Signing in is used first.</p>
        </details>
      </section>

      <section className="cx-card" aria-label="Site EMS">
        <header className="cx-head">
          <h3>Site EMS</h3>
          <span className={`cx-status ${siteSet ? "ok" : "off"}`} role="status">
            <span className="cx-dot" aria-hidden />
            {siteSet ? `Set up: ${hostOf(s.siteEms.url!)}` : "Not set up"}
          </span>
          {siteSet ? (
            isDesktop && (
              <button type="button" className="btn" disabled={busy !== ""} onClick={() => void test("site")}>
                {busy === "site" ? "Testing…" : "Test"}
              </button>
            )
          ) : (
            !siteOpen && (
              <button type="button" className="btn" onClick={() => setSiteOpen(true)}>
                Set up
              </button>
            )
          )}
        </header>
        <p className="ag-set-hint">Used by Commission and Sites.{gaps.length > 0 && siteSet ? ` Commissioning still needs ${gaps.join(", ")}.` : ""}</p>
        <Result t={siteTest} />
        {showSite && (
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
        )}
      </section>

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
    </div>
  );
}
