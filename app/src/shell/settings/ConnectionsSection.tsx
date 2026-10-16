// Settings › Connections: Omegastar and the site EMS that Deployment › Commission and Sites call,
// who scans (operator), where (a default position), and whether Commission and Sites run live or in demo.
// Keys and the site password go to the keychain (write-only). Test asks each server one cheap
// question through the same Rust command the pages use.

import { useEffect, useId, useState } from "react";
import { isDesktop } from "../../omega";
import { asConnectError, request, resetSiteLogin } from "../../omega/connect";
import { hasOmegastarKey, type CommissionMode, type SiteAuth } from "../../omega/settings";
import { useSettings } from "../agent/store";
import { Callout, SecretField, Segmented, TextField, Toggle } from "../agent/SettingsKit";
import { effectiveMode, liveGaps } from "../../pages/commission/runtime";

const MODES: { id: CommissionMode; title: string }[] = [
  { id: "auto", title: "Auto" },
  { id: "demo", title: "Demo" },
  { id: "live", title: "Live" },
];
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
  if (!s) return null;
  const mode = effectiveMode(s);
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
            ? `Omegastar answered in ${r.ms} ms.`
            : `The site EMS answered in ${r.ms} ms${b?.ems_site_id ? `: ${b.ems_site_id}` : ""}${b?.plc_contract_versions?.length ? `, contracts ${b.plc_contract_versions.join(", ")}` : ""}.`,
      });
    } catch (e) {
      const err = asConnectError(e);
      set({ ok: false, text: `${err.message}${err.status ? ` (${err.status})` : ""}`, hint: err.hint });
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

  return (
    <div className="ag-set cx" aria-label="Connections settings">
      <p className="ag-set-hint">
        Deployment › Commission and Sites call Omegastar and a site's EMS from this machine; Procurement reads Omegastar's stock and lots, signed in under Settings › Account or with the key below. Keys stay in the {isDesktop ? "keychain" : "browser's memory"}, never on screen.
      </p>

      <Segmented label="Commission mode" value={s.commission.mode} options={MODES} onChange={(m) => patch({ commission: { mode: m } })} />
      <p className="ag-set-hint cx-mode">
        Commission and Sites now <b>{mode === "live" ? "live" : "demo"}</b>
        {mode === "demo" && s.commission.mode === "auto" && gaps.length > 0 && <>: live needs {gaps.join(", ")}.</>}
        {mode === "demo" && s.commission.mode === "demo" && <>: a simulated Omegastar and site EMS (scenario p3-qr-sim).</>}
        {mode === "live" && s.commission.mode === "live" && gaps.length > 0 && <>, though {gaps.join(", ")} {gaps.length === 1 ? "is" : "are"} missing.</>}
      </p>
      <p className="ag-set-hint cx-mode">
        At a glance, Wiring &amp; cables, Unit, Inventory and Inbound always read <b>Omegastar</b> live, never demo data
        {hasOmegastarKey(s) ? <>; an inventory count records an adjust stock move</> : <>: sign in (Settings › Account) or paste a key below</>}.
      </p>

      <h3>Omegastar</h3>
      <TextField label="URL" value={s.omegastar.url} mono placeholder="https://omegastar.exowatt.com" onCommit={(url) => url && patch({ omegastar: { url } })} />
      <SecretField label="Key" name="omegastarKey" saved={s.secrets.omegastarKey} placeholder="Paste an os_… key (used when not signed in)" />
      <p className="ag-set-hint">
        {s.secrets.omegastarToken ? "Signed in (Settings › Account): calls use the sign-in; a key here is the fallback." : "Not signed in: calls use this key. Settings › Account signs in with Exowatt SSO instead."}
      </p>
      <div className="row">
        <button type="button" className="btn" disabled={!isDesktop || busy !== "" || !hasOmegastarKey(s)} onClick={() => void test("omegastar")}>
          {busy === "omegastar" ? "Testing…" : "Test"}
        </button>
        {!isDesktop && <span className="muted">Live calls need the desktop app.</span>}
      </div>
      <Result t={omegaTest} />

      <h3>Site EMS</h3>
      <TextField label="URL" value={s.siteEms.url ?? ""} mono placeholder="https://203.0.113.17/site-api" onCommit={(url) => patch({ siteEms: { url: url || null } })} />
      <Segmented label="Sign in with" value={s.siteEms.auth} options={AUTHS} onChange={(auth) => patch({ siteEms: { auth } })} />
      {s.siteEms.auth === "password" ? (
        <>
          <TextField label="Email" value={s.siteEms.email ?? ""} placeholder="admin@exowatt.com" onCommit={(email) => patch({ siteEms: { email: email || null } })} />
          <SecretField label="Password" name="siteEmsPassword" saved={s.secrets.siteEmsPassword} placeholder="The site login's password" />
        </>
      ) : (
        <SecretField label="API key" name="siteEmsApiKey" saved={s.secrets.siteEmsApiKey} placeholder="Paste an exwk_… key" />
      )}
      <Toggle
        label="Accept the site's self-signed certificate (this host only)"
        checked={s.siteEms.acceptSelfSigned}
        onChange={(acceptSelfSigned) => patch({ siteEms: { acceptSelfSigned } })}
      />
      <div className="row">
        <button type="button" className="btn" disabled={!isDesktop || busy !== "" || !s.siteEms.url} onClick={() => void test("site")}>
          {busy === "site" ? "Testing…" : "Test"}
        </button>
        {isDesktop && s.siteEms.auth === "password" && <span className="muted">Signs in again, then asks what the site can enroll.</span>}
      </div>
      <Result t={siteTest} />

      <h3>Scans</h3>
      <TextField label="Operator" value={s.commission.operator ?? ""} placeholder="you@exowatt.com" onCommit={(operator) => patch({ commission: { operator: operator || null } })} />
      <div className="row">
        <label>Default position</label>
        <span className="cx-coords">
          <CoordField label="Latitude" value={s.commission.gps.lat} min={-90} max={90} onCommit={(lat) => patch({ commission: { gps: { ...s.commission.gps, lat } } })} />
          <CoordField label="Longitude" value={s.commission.gps.lon} min={-180} max={180} onCommit={(lon) => patch({ commission: { gps: { ...s.commission.gps, lon } } })} />
        </span>
      </div>
      <p className="ag-set-hint cx-indent">Used when this machine has no location services. Degrees, e.g. 30.2672 and -97.7431.</p>
    </div>
  );
}
