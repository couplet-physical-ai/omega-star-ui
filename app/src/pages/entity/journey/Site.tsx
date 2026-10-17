// Shipping (one vertical stepper: shipped → checked in at the gate → staged → installed, with the truck's
// live position while it is on the road) and At the site (site, slot, commissioning, site EMS, cables,
// scans). Raw ids and endpoints wait in the page's More details.

import { Check, MapPin, Truck, X } from "lucide-react";
import { useQuery, type Page } from "../../../omega/data";
import { accuracy, Empty, explainCode, looksLikeCode, MoreDetails, noteText, Section, Status, statusWord, Who } from "../../../ui/human";
import { useEntityNav } from "../parts";
import { allMoves, checksOf, commissioning, ems, vehicleName, where, type Provenance } from "./model";
import { CodeChip, RecordLink } from "./links";
import { checkNote } from "../serial/words";
import { TripCard } from "./Trip";
import type { DeployScan, Journey } from "./types";
import { actorOf, cableClass, checkTitle, dayText, fullTime, place, placeName, scanWord, shortDay, siteWords, slotWords } from "./words";

const ms = (ts: string | null | undefined) => (ts ? Date.parse(ts) : NaN);

// ---------- shipping ----------

interface Leg {
  key: string;
  at: string;
  text: string;
  code?: string | null;
  by?: string | null;
  count?: number;
}

/** Shipped, checked in, staged, installed: each move once, in time order. */
export function legs(j: Journey): Leg[] {
  const out: Leg[] = [];
  const installs = j.deployment?.installs ?? [];
  for (const m of allMoves(j)) {
    if (m.kind === "site_install" && installs.length) continue;
    const code = m.reference && looksLikeCode(m.reference) ? m.reference : null;
    const text = m.kind === "ship" ? `Shipped on ${vehicleName(m.to)}` : m.kind === "site_install" ? `Installed at ${placeName(m.to)}` : `${statusWord("stock_move", m.kind, "kind").label} to ${placeName(m.to)}`;
    out.push({ key: `m:${m.at}:${m.kind}`, at: m.at, text, code, by: m.by });
  }
  for (const s of j.deployment?.scans ?? []) {
    if (s.kind !== "checkin") continue;
    out.push({ key: `s:${s.at}`, at: s.at, text: `Checked in at ${placeName(s.location) || "the site"}`, by: s.by });
  }
  const site = j.deployment?.site;
  for (const i of installs) {
    const name = siteWords(i.site_code ?? site?.code, i.site_code === site?.code ? site?.name : null);
    out.push({ key: `i:${i.from}`, at: i.from, text: `Installed at ${name} · ${slotWords(i.slot_code) || i.slot_name}${i.until ? ` (until ${shortDay(i.until)})` : ""}`, by: i.by });
  }
  return out.sort((a, b) => ms(a.at) - ms(b.at));
}

export function ShippingSection({ j }: { j: Journey }) {
  const steps = legs(j);
  if (!hasShipping(j)) return null;
  // One actor for every leg (a simulation, one crew) is said once under the list.
  const bys = [...new Set(steps.map((l) => l.by ?? ""))];
  const oneBy = bys.length === 1 && bys[0] ? bys[0] : null;
  return (
    <Section id="jr-shipping" title="Shipping">
      {j.in_transit && <OnTheRoad j={j} />}
      {steps.length > 0 && (
        <ol className="jr-legs">
          {steps.map((l) => (
            <li key={l.key} className="jr-leg">
              <span className="jr-leg-dot" aria-hidden />
              <div className="jr-leg-main">
                <span className="jr-leg-text">{l.text}</span>
                {l.code && <CodeChip value={l.code} short={!!explainCode(l.code)} />}
                {l.code && l.key.includes(":ship") && <ShipmentLink reference={l.code} />}
              </div>
              <time className="jr-leg-when" dateTime={l.at} title={fullTime(l.at)}>{shortDay(l.at)}</time>
              {l.by && !oneBy && <Who actor={actorOf(l.by)} className="jr-leg-who" />}
            </li>
          ))}
        </ol>
      )}
      {oneBy && <p className="jr-foot jr-by">All by <Who actor={actorOf(oneBy)} /></p>}
    </Section>
  );
}

/** "Open shipment" when the bill of lading names a tracked shipment (GET /shipments?reference=). */
function ShipmentLink({ reference }: { reference: string }) {
  const nav = useEntityNav();
  const q = useQuery<Page<{ id: string }>>("/shipments", { reference, limit: 1 }, { types: ["shipments"], maxAgeMs: 60_000 });
  const id = q.data?.items?.[0]?.id;
  if (!id || !nav.openTransit) return null;
  return <button type="button" className="jr-link" onClick={() => nav.openTransit!(id)}>Open shipment</button>;
}

function OnTheRoad({ j }: { j: Journey }) {
  const nav = useEntityNav();
  const t = j.in_transit!;
  const vehicle = vehicleName(t.vehicle);
  return (
    <div className="jr-road" role="status">
      <Truck size={16} aria-hidden className="jr-road-icon" />
      <div className="jr-road-main">
        <p className="jr-road-text">
          On the road{t.since ? ` since ${shortDay(t.since)}` : ""}{vehicle ? ` on ${vehicle}` : ""}
          {t.reference && looksLikeCode(t.reference) ? <> · <CodeChip value={t.reference} /></> : null}
        </p>
        {t.tracking === null && <p className="jr-road-none">No live GPS for this shipment yet.</p>}
        {t.tracking && <TripCard t={t.tracking} onOpen={nav.openTransit} />}
      </div>
    </div>
  );
}

// ---------- at the site ----------

const sightingsOf = (j: Journey) => (j.deployment?.scans ?? []).filter((s) => s.kind !== "checkin");

/** Anything to say about the site: a site, slot, commissioning, EMS, cables, scans, or a yard it waits in. */
export function hasSite(j: Journey): boolean {
  const d = j.deployment;
  const any = d && (d.site || d.installs.length || d.commissionings.length || d.provisionings.length || d.ems_links.length || d.cables.length || sightingsOf(j).length);
  return !!any || where(j).kind === "yard";
}

/** A road to tell: in transit, or a leg other than the install (which "At the site" already says). */
export const hasShipping = (j: Journey) => !!j.in_transit || legs(j).some((l) => !l.key.startsWith("i:") && !l.key.endsWith(":site_install"));

export function SiteSection({ j, p }: { j: Journey; p: Provenance }) {
  const d = j.deployment;
  const sightings = sightingsOf(j);
  if (!hasSite(j)) return null;
  return (
    <Section id="jr-site" title="At the site">
      <SiteFacts j={j} />
      <CommissioningBlock j={j} simClock={p.simClock} />
      <EmsBlock j={j} />
      {d && d.cables.length > 0 && <Cables j={j} />}
      {sightings.length > 0 && <Scans scans={sightings} sim={p.sim} />}
    </Section>
  );
}

function SiteFacts({ j }: { j: Journey }) {
  const nav = useEntityNav();
  const d = j.deployment;
  const w = where(j);
  const site = d?.site;
  const pos = d?.position ?? (site?.lat != null && site?.lon != null ? ([site.lat, site.lon] as [number, number]) : null);
  const leaf = d?.slot_path.at(-1);
  return (
    <dl className="jr-kv">
      {w.kind === "yard" && (
        <div className="wide"><dt>Now</dt><dd>At {w.text} — not installed in a slot yet.</dd></div>
      )}
      {(site || w.site) && (
        <div>
          <dt>Site</dt>
          <dd>
            <RecordLink type="site" id={site?.id ?? w.site?.id} title={site?.code ?? w.site?.code}>{siteWords(site?.code ?? w.site?.code, site?.name ?? w.site?.name)}</RecordLink>
            {site?.status && <Status entity="site" value={site.status} label={site.status === "planned" && w.kind === "site" ? "Planned · units already installed" : undefined} />}
          </dd>
        </div>
      )}
      {leaf && (
        <div>
          <dt>Slot</dt>
          <dd title={d!.slot_path.map((s) => s.code).join(" › ")}>{slotWords(leaf.code) || leaf.name}</dd>
        </div>
      )}
      {pos && (
        <div>
          <dt>Location</dt>
          <dd>
            <span className="num">{pos[0].toFixed(4)}, {pos[1].toFixed(4)}</span>{" "}
            <button type="button" className="jr-link" onClick={() => nav.openUrl(`https://www.openstreetmap.org/?mlat=${pos[0]}&mlon=${pos[1]}#map=17/${pos[0]}/${pos[1]}`, "Map")}>
              <MapPin size={12} aria-hidden /> Map
            </button>
          </dd>
        </div>
      )}
    </dl>
  );
}

function CommissioningBlock({ j, simClock }: { j: Journey; simClock: boolean }) {
  const c = commissioning(j);
  if (!c) return null;
  const at = c.latest.completed_at ?? c.latest.created_at;
  const sharedRaw = c.sharedNote;
  const shared = sharedRaw ? noteText(sharedRaw).text : "";
  const earlier = (j.deployment?.commissionings ?? []).filter((x) => x !== c.latest).sort((a, b) => ms(b.completed_at ?? b.created_at) - ms(a.completed_at ?? a.created_at));
  return (
    <div className="jr-block">
      <h3 className="jr-block-h">
        Commissioning <Status entity="commissioning" value={c.latest.status} />
        <span className="jr-sum">
          {c.passed} of {c.checks.length} checks passed
          {at && (simClock ? <span title={`Omega Star recorded this on ${fullTime(at)}; the simulation's own time for it isn't known`}> · recorded {shortDay(at)}</span> : ` · ${shortDay(at)}`)}
        </span>
      </h3>
      {shared && <p className="jr-note">{shared}</p>}
      <ul className="jr-checks">
        {c.checks.map((k, i) => {
          const pass = k.status === "pass";
          // The serial page's words for the same notes: a name for the email, rounded coordinates, no controller ids.
          const said = k.note && k.note !== sharedRaw ? checkNote({ title: k.title ?? "", note: noteText(k.note).text || k.note, status: k.status ?? "" } as Parameters<typeof checkNote>[0]) : null;
          const note = said?.text ?? "";
          return (
            <li key={`${k.code}${i}`} className={pass ? "ok" : k.status === "fail" ? "bad" : ""} title={said?.tip ? `${k.code} · ${said.tip}` : k.code}>
              <span className="jr-check-mark" aria-hidden>{pass ? <Check size={13} /> : k.status === "fail" ? <X size={13} /> : "·"}</span>
              <span>{checkTitle(k.title, k.code)}</span>
              <span className="h-sr">{statusWord("commissioning_checklist", k.status).label}</span>
              {note && <span className="jr-check-note">{note}</span>}
            </li>
          );
        })}
      </ul>
      {earlier.length > 0 && (
        <MoreDetails label={`Latest of ${c.attempts} attempts — show earlier`}>
          <ul className="jr-attempts">
            {earlier.map((x, i) => {
              const ks = checksOf(x);
              return (
                <li key={x.id ?? i}>
                  <Status entity="commissioning" value={x.status} /> {dayText(x.completed_at ?? x.created_at)} · {ks.filter((k) => k.status === "pass").length} of {ks.length} passed
                </li>
              );
            })}
          </ul>
        </MoreDetails>
      )}
    </div>
  );
}

function EmsBlock({ j }: { j: Journey }) {
  const nav = useEntityNav();
  const e = ems(j);
  const prov = j.deployment?.provisionings.at(-1);
  if (!e) return null;
  return (
    <div className="jr-block jr-ems">
      <h3 className="jr-block-h">Site EMS</h3>
      <p>
        {e.link ? <span className="jr-ok"><Check size={13} aria-hidden /> Linked to the site EMS</span> : <span>{e.label}</span>}
        {prov && (e.link ? prov.status !== "enrolled" : false) && <> · controller {statusWord("provisioning", prov.status).label.toLowerCase()}</>}
        {prov?.nameplate_kw ? <> · {prov.nameplate_kw} kW</> : null}
        {e.link && nav.openUnit && <> <button type="button" className="jr-link" onClick={() => nav.openUnit!(j.serial_no)}>Open live view</button></>}
      </p>
    </div>
  );
}

function Cables({ j }: { j: Journey }) {
  const cables = j.deployment!.cables;
  return (
    <div className="jr-block">
      <h3 className="jr-block-h">Cables <span className="h-count">{cables.length}</span></h3>
      <div className="h-stack-wrap">
        <table className="table h-stack">
          <thead><tr><th>Cable</th><th>From</th><th>To</th><th className="num">Length</th><th>Status</th></tr></thead>
          <tbody>
            {cables.map((c, i) => (
              <tr key={c.id ?? `${c.code}${i}`}>
                <td data-label="Cable" title={c.code}>{cableClass(c.cable_class)}</td>
                <td data-label="From">{slotWords(c.from_slot)}{c.from_port ? ` · ${c.from_port}` : ""}</td>
                <td data-label="To">{slotWords(c.to_slot)}{c.to_port ? ` · ${c.to_port}` : ""}</td>
                <td data-label="Length" className="num">{c.length_m} m</td>
                <td data-label="Status">
                  <Status entity="cable_connection" value={c.status} />
                  {c.source_status && c.source_status !== "measured" && <Status entity="cable_source_status" value={c.source_status} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface ScanGroup {
  key: string;
  kind: string;
  where: string;
  first: string;
  last: string;
  n: number;
  acc: number | null;
}

/** Consecutive scans of one kind at one place fold into one line. */
function groupScans(scans: readonly DeployScan[]): ScanGroup[] {
  const sorted = [...scans].sort((a, b) => ms(a.at) - ms(b.at));
  const out: ScanGroup[] = [];
  for (const s of sorted) {
    const at = s.location ? place(s.location)?.name ?? s.location : s.lat != null && s.lon != null ? `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}` : "";
    const g = out.at(-1);
    if (g && g.kind === s.kind && g.where === at) {
      g.n++;
      g.last = s.at;
      g.acc = Math.max(g.acc ?? 0, s.accuracy_m ?? 0) || null;
      continue;
    }
    out.push({ key: s.id ?? s.at, kind: s.kind, where: at, first: s.at, last: s.at, n: 1, acc: s.accuracy_m });
  }
  return out;
}

function Scans({ scans, sim }: { scans: readonly DeployScan[]; sim: boolean }) {
  const groups = groupScans(scans);
  const label = explainCode(scans[0].payload)?.short;
  return (
    <div className="jr-block">
      <h3 className="jr-block-h">Scans <span className="h-count">{scans.length}</span>{label && <span className="jr-sum">{label}</span>}</h3>
      <ul className="jr-scans">
        {groups.map((g) => (
          <li key={g.key}>
            <strong>{scanWord(g.kind)}{g.n > 1 ? ` ${g.n} times` : ""}</strong>
            {g.where && <> at <span className={/^\d/.test(g.where) ? "num" : ""}>{g.where}</span></>}
            {g.acc ? <span className="muted"> ({accuracy(g.acc)})</span> : null}
            {" · "}
            <time dateTime={g.first} title={fullTime(g.first)}>{shortDay(g.first)}</time>
            {g.n > 1 && dayText(g.first) !== dayText(g.last) && <> – <time dateTime={g.last} title={fullTime(g.last)}>{shortDay(g.last)}</time></>}
          </li>
        ))}
      </ul>
      {sim && scans.length > 1 && groups.length === 1 && <p className="jr-foot">Scans from a simulation or a test device.</p>}
    </div>
  );
}

// ---------- the record's raw facts ----------

export function RawDetails({ j }: { j: Journey }) {
  const d = j.deployment;
  const prov = d?.provisionings.at(-1);
  const links = d?.ems_links ?? [];
  const rows: [string, string | null | undefined][] = [
    ["Serial number", j.serial_no],
    ["Part", `${j.part_number} · ${j.part_name}`],
    ["Stored status", j.status !== j.journey_status ? j.status : null],
    ["Status since", j.status_since ? fullTime(j.status_since) : null],
    ["Simulation", j.scenario ?? null],
    ["Unit QR", d?.qr],
    ["Site code", d?.site?.code],
    ["Slot path", d?.slot_path.map((s) => s.code).join(" › ") || null],
    ["EMS system", links.map((l) => `${l.ems_system_id} on ${l.ems_site_id}${l.active ? "" : " (inactive)"}`).join("; ") || null],
    ["Controller", prov ? `${prov.protocol} ${prov.endpoint}${prov.module_id != null ? ` · module ${prov.module_id}` : ""}` : null],
    ["Serial id", j.serial_id],
  ];
  const shown = rows.filter(([, v]) => v);
  return (
    <MoreDetails label="More details" className="jr-raw">
      <dl className="jr-dl">
        {shown.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
    </MoreDetails>
  );
}

export const NoDeployment = () => <Empty compact title="Not shipped yet." />;
