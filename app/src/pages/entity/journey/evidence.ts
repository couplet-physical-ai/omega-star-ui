// Which journey stages the records show happened, and when: one answer for the serial page's rail and the
// Journey's, so a unit never reads "done" on one page and "No record" on the other. A newer server says
// `evidenced` itself; an older one leaves a reached stage undated, and its own build steps, site install
// and site scans date it here. Pure.

export interface EvidenceStage {
  key: string;
  state: string;
  at: string | null;
  detail?: string | null;
  evidenced?: boolean;
}

export interface EvidenceRecords {
  steps?: readonly { step_code: string; occurred_at: string }[];
  /** Units built into this one (role: subassembly, black_box, lens_panel …). */
  units?: readonly { role: string }[];
  /** Times the unit was seen or put in place at its site (scans, site moves, site installs). */
  arrivals?: readonly (string | null | undefined)[];
}

/** Stages whose date alone isn't proof: the server dates them from a status change, the detail names the record. */
const NEEDS_DETAIL = new Set(["received", "subassemblies", "black_box"]);
const SUB_STEP = /^build\/(?:tess|pcu|harness|sa-|sub)/i;
const BOX_STEP = /^build\/black-?box/i;

const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const lastOf = (xs: readonly string[]) => xs.reduce<string | null>((a, x) => (!a || t(x) > t(a) ? x : a), null);
const firstOf = (xs: readonly (string | null | undefined)[]) => xs.reduce<string | null>((a, x) => (x && !Number.isNaN(t(x)) && (!a || t(x) < t(a)) ? x : a), null);

/** One reached stage with its proof and date; a pending stage is returned as it is. */
export function withEvidence<S extends EvidenceStage>(s: S, r: EvidenceRecords): S & { evidenced: boolean } {
  if (s.state !== "done" && s.state !== "current") return { ...s, evidenced: s.evidenced ?? false };
  if (s.evidenced !== undefined) return { ...s, evidenced: s.evidenced };
  if (s.at && (!NEEDS_DETAIL.has(s.key) || !!s.detail)) return { ...s, evidenced: true };
  const steps = r.steps ?? [];
  const role = (x: string) => (r.units ?? []).some((u) => u.role === x);
  const by = (re: RegExp) => lastOf(steps.filter((x) => re.test(x.step_code)).map((x) => x.occurred_at));
  switch (s.key) {
    case "subassemblies": {
      const at = by(SUB_STEP);
      return at || role("subassembly") ? { ...s, at: s.at ?? at, evidenced: true } : { ...s, evidenced: false };
    }
    case "black_box": {
      const at = by(BOX_STEP);
      return at || role("black_box") ? { ...s, at: s.at ?? at, evidenced: true } : { ...s, evidenced: false };
    }
    case "in_deployment": {
      const at = s.at ?? firstOf(r.arrivals ?? []);
      return { ...s, at, evidenced: !!at };
    }
    default:
      return { ...s, evidenced: !!s.at && !NEEDS_DETAIL.has(s.key) };
  }
}

/** The records an older server's stages are checked against, from the Journey answer (either page's typing). */
export interface EvidenceSource {
  serial_no: string;
  steps?: readonly { step_code: string; occurred_at: string }[] | null;
  units?: readonly { role: string; serial_no: string }[] | null;
  moves?: readonly { kind?: string | null; at: string; to?: string | null }[] | null;
  deployment?: {
    scans?: readonly { at: string }[] | null;
    installs?: readonly { from: string }[] | null;
    logistics?: readonly { kind?: string | null; at: string; to?: string | null }[] | null;
  } | null;
}

export function recordsOf(j: EvidenceSource, isSite: (to: string | null | undefined) => boolean): EvidenceRecords {
  const d = j.deployment;
  const moves = [...(d?.logistics ?? []), ...(j.moves ?? [])];
  return {
    steps: j.steps ?? [],
    units: (j.units ?? []).filter((u) => u.serial_no !== j.serial_no),
    // On site: any scan there, a move to the site, or its install (whichever came first).
    arrivals: [
      ...(d?.scans ?? []).map((x) => x.at),
      ...moves.filter((m) => m.kind !== "ship" && (m.kind === "site_install" || isSite(m.to))).map((m) => m.at),
      ...(d?.installs ?? []).map((i) => i.from),
    ],
  };
}
