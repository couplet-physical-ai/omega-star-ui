// Orb page (orb.studio): a light Orb Studio. A project's .orb files, an OrbLang editor, and the
// orb CLI's plan / apply shown as a Terraform-style plan, the files each seam wrote, and the
// world graph in 3D. Without the CLI (a browser, or orb not installed) it shows how to install
// it and a real plan captured from the Orb repo's go2-office example.

import {
  CircleAlert,
  Copy,
  FileCode,
  FolderOpen,
  LoaderCircle,
  Orbit,
  Play,
  RotateCcw,
  Rocket,
  Save,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { omega } from "../../omega";
import type { PageProps } from "../types";
import { baseName, dirName } from "../cad/formats";
import {
  isToolMissing,
  parseEvents,
  parsePlanText,
  seamArgs,
  SEAMS,
  STATUS_SYMBOL,
  summarize,
  type Diagnostic,
  type Plan,
  type RunSummary,
} from "./events";
import { OrbEditor, type OrbEditorHandle } from "./OrbEditor";
import { WorldPreview } from "./WorldPreview";
import type { IrWorld } from "./world";
import samplePlanText from "./fixtures/plan-changes.txt?raw";
import sampleApplyJsonl from "./fixtures/apply-changes.jsonl?raw";
import sampleIr from "./fixtures/ir-go2-office.json";
import go2Orb from "./sample/go2.orb?raw";
import lifecycleOrb from "./sample/lifecycle.orb?raw";
import officeOrb from "./sample/office.orb?raw";
import partsOrb from "./sample/parts.orb?raw";
import "./OrbPage.css";

const SAMPLE_FILES: Record<string, string> = {
  "office.orb": officeOrb,
  "go2.orb": go2Orb,
  "parts.orb": partsOrb,
  "lifecycle.orb": lifecycleOrb,
};
const SAMPLE_NAME = "go2-office";
const SAMPLE_IR = sampleIr as unknown as IrWorld;

/** From the Orb README › Install (Apple-silicon Macs, macOS 12+). */
export const INSTALL_LINES = [
  "gh auth setup-git",
  'export HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)"',
  "brew tap exowatt-labs/orb https://github.com/Exowatt-Labs/homebrew-orb.git",
  "brew trust exowatt-labs/orb || true",
  "brew install --cask orb-studio",
];
const CURL_LINE =
  'curl -fsSL -H "Authorization: token $(gh auth token)" https://raw.githubusercontent.com/Exowatt-Labs/orb/main/packaging/install.sh | bash';

type Project = { kind: "sample" } | { kind: "disk"; dir: string; files: string[] };
type Pane = "plan" | "apply" | "world" | "log";
type Source = "cli" | "sample";

const enc = new TextEncoder();
const dec = new TextDecoder();
const sep = (dir: string) => (dir.includes("\\") && !dir.includes("/") ? "\\" : "/");
const join = (dir: string, f: string) => (f.startsWith("/") || /^[A-Za-z]:[\\/]/.test(f) ? f : dir.replace(/[\\/]$/, "") + sep(dir) + f.replace(/^\.\//, ""));
const CAD_EXT = /\.(glb|gltf|step|stp|stl|obj)$/i;

export default function OrbPage({ tab, setParams, setTitle, open, visible }: PageProps) {
  const params = tab.page.params ?? {};
  const cb = useRef({ setParams, setTitle });
  cb.current = { setParams, setTitle };
  const editor = useRef<OrbEditorHandle>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [buffers, setBuffers] = useState<Record<string, { text: string; saved: string }>>({});
  const [active, setActive] = useState<string>("");
  const [seam, setSeam] = useState(params.seam ?? "");
  const [running, setRunning] = useState<null | "plan" | "apply">(null);
  const [startedAt, setStartedAt] = useState(0);
  const [plan, setPlan] = useState<{ plan: Plan; source: Source } | null>(null);
  const [apply, setApply] = useState<{ run: RunSummary; source: Source } | null>(null);
  const [ir, setIr] = useState<{ world: IrWorld; source: Source } | null>(null);
  const [log, setLog] = useState("");
  const [cli, setCli] = useState<"unknown" | "ok" | "missing">(omega.isDesktop ? "unknown" : "missing");
  const [pane, setPane] = useState<Pane>("plan");
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [now, setNow] = useState(Date.now());

  const files = project?.kind === "disk" ? project.files : project?.kind === "sample" ? Object.keys(SAMPLE_FILES) : [];
  const readOnly = project?.kind !== "disk";
  const name = project?.kind === "disk" ? baseName(project.dir) : project ? SAMPLE_NAME : "";
  const dirty = Object.entries(buffers).filter(([, b]) => b.text !== b.saved).map(([f]) => f);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // ---------- projects ----------
  const openSample = useCallback(() => {
    setProject({ kind: "sample" });
    setBuffers(Object.fromEntries(Object.entries(SAMPLE_FILES).map(([f, t]) => [f, { text: t, saved: t }])));
    setActive("office.orb");
    setPlan(null);
    setApply(null);
    setIr({ world: SAMPLE_IR, source: "sample" });
    cb.current.setTitle(`Orb · ${SAMPLE_NAME}`);
    if (omega.isDesktop) cb.current.setParams({ dir: "", files: "" });
  }, []);

  const loadDisk = useCallback(async (dir: string, names: string[]) => {
    const next: Record<string, { text: string; saved: string }> = {};
    const failed: string[] = [];
    for (const f of names) {
      try {
        const t = dec.decode(await omega.readFile(join(dir, f)));
        next[f] = { text: t, saved: t };
      } catch {
        failed.push(f);
      }
    }
    const ok = names.filter((f) => !failed.includes(f));
    setProject({ kind: "disk", dir, files: ok });
    setBuffers(next);
    setActive((a) => (ok.includes(a) ? a : (ok[0] ?? "")));
    setPlan(null);
    setApply(null);
    setIr(null);
    cb.current.setTitle(`Orb · ${baseName(dir)}`);
    cb.current.setParams({ dir, files: ok.join("\n") });
    if (failed.length) setNotice({ text: `Couldn't read ${failed.join(", ")}`, bad: true });
  }, []);

  const pickProject = useCallback(async () => {
    try {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const picked = await openDialog({
        multiple: true,
        directory: false,
        title: "Select the project's .orb files",
        filters: [{ name: "OrbLang", extensions: ["orb"] }],
        defaultPath: project?.kind === "disk" ? project.dir : undefined,
      });
      const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []) as string[];
      if (!paths.length) return;
      const dir = dirName(paths[0]);
      const names = paths.filter((p) => dirName(p) === dir).map(baseName).sort();
      await loadDisk(dir, names);
    } catch (e) {
      setNotice({ text: `The file dialog failed: ${(e as Error).message}`, bad: true });
    }
  }, [loadDisk, project]);

  // ---------- editing ----------
  const save = useCallback(
    async (only?: string) => {
      if (project?.kind !== "disk") return 0;
      const targets = only ? [only] : dirty;
      for (const f of targets) {
        const b = buffers[f];
        if (!b || b.text === b.saved) continue;
        await omega.writeFile(join(project.dir, f), enc.encode(b.text));
        setBuffers((all) => ({ ...all, [f]: { text: b.text, saved: b.text } }));
      }
      return targets.length;
    },
    [project, dirty, buffers],
  );

  const onSave = async () => {
    try {
      const n = await save(active);
      if (n) setNotice({ text: `Saved ${active}` });
    } catch (e) {
      setNotice({ text: `Couldn't save ${active}: ${(e as Error).message}`, bad: true });
    }
  };

  const goTo = (d: Diagnostic) => {
    if (!d.location) return;
    const f = files.find((x) => x === baseName(d.location!.file));
    if (!f) return;
    setActive(f);
    requestAnimationFrame(() => editor.current?.goTo(d.location!.line, d.location!.col));
  };

  // ---------- running orb ----------
  const showSample = useCallback((what: "plan" | "apply") => {
    if (what === "plan") {
      setPlan({ plan: parsePlanText(samplePlanText), source: "sample" });
      setLog(samplePlanText);
    } else {
      const ev = parseEvents(sampleApplyJsonl);
      setApply({ run: summarize(ev, 0), source: "sample" });
      setPlan({ plan: summarize(ev, 0).plan!, source: "sample" });
      setLog(sampleApplyJsonl);
    }
    setIr({ world: SAMPLE_IR, source: "sample" });
    setPane(what);
  }, []);

  // Reopen what this tab had.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (omega.isDesktop && params.dir) void loadDisk(params.dir, (params.files ?? "").split("\n").filter(Boolean));
    else if (!omega.isDesktop) {
      openSample();
      showSample("plan"); // no CLI in a browser: show what a plan looks like
    }
  }, [loadDisk, openSample, showSample, params.dir, params.files]);

  const run = useCallback(
    async (what: "plan" | "apply") => {
      if (!omega.isDesktop || project?.kind !== "disk" || cli === "missing") {
        showSample(what);
        return;
      }
      const dir = project.dir;
      setRunning(what);
      setStartedAt(Date.now());
      setPane(what);
      try {
        if (dirty.length) {
          await save();
          setNotice({ text: `Saved ${dirty.length} file${dirty.length > 1 ? "s" : ""} before ${what}` });
        }
        const args = what === "plan" ? ["plan", ".", ...seamArgs(seam)] : ["apply", ".", "--json", ...seamArgs(seam)];
        const r = await omega.tool("orb", args, dir);
        if (isToolMissing(null, r)) {
          setCli("missing");
          showSample(what);
          return;
        }
        setCli("ok");
        setLog(`$ orb ${args.join(" ")}\n${r.stdout}${r.stderr ? "\n" + r.stderr : ""}\n(exit ${r.code})`);
        if (what === "plan") setPlan({ plan: parsePlanText(`${r.stdout}\n${r.stderr}`), source: "cli" });
        else {
          const ev = parseEvents(r.stdout);
          const s = summarize(ev, r.code);
          if (!ev.length && r.code !== 0) s.error = { stage: "apply", message: r.stderr.trim() || `orb exited with ${r.code}` };
          setApply({ run: s, source: "cli" });
          if (s.plan) setPlan({ plan: s.plan, source: "cli" });
        }
        // the world graph for the 3D view (cheap: orb ir only compiles)
        const g = await omega.tool("orb", ["ir", "."], dir);
        if (g.code === 0) {
          try {
            setIr({ world: JSON.parse(g.stdout) as IrWorld, source: "cli" });
          } catch {
            /* not JSON: leave the last one */
          }
        }
      } catch (e) {
        if (isToolMissing(e)) {
          setCli("missing");
          showSample(what);
        } else {
          setLog(String((e as Error).message ?? e));
          setNotice({ text: `orb ${what} failed: ${(e as Error).message}`, bad: true });
        }
      } finally {
        setRunning(null);
      }
    },
    [project, cli, dirty, save, seam, showSample],
  );

  const openOutput = (file: string) => {
    if (project?.kind !== "disk") return;
    open({ kind: "cad.viewer", params: { path: join(project.dir, file) } });
  };

  const errorLines = useMemo(() => {
    const ds = [...(plan?.plan.errors ?? []), ...(apply?.run.error ? [apply.run.error] : [])];
    return ds.filter((d) => d.location && baseName(d.location.file) === active).map((d) => d.location!.line);
  }, [plan, apply, active]);

  const buf = buffers[active];
  const busy = running !== null;

  return (
    <div className="page orb">
      <div className="toolbar">
        <Orbit className="orb-logo" />
        <span className="title">Orb</span>
        {project && <span className="pill">{name}</span>}
        {readOnly && project && <span className="pill">sample · read-only</span>}
        {omega.isDesktop && (
          <button className="btn ghost" onClick={pickProject} title="Pick the .orb files of a project folder">
            <FolderOpen /> Open project…
          </button>
        )}
        {project?.kind === "disk" && (
          <button className="btn ghost icon" onClick={() => loadDisk(project.dir, project.files)} title="Reload from disk">
            <RotateCcw />
          </button>
        )}
        <span className="spacer" />
        {notice && <span className={"pill " + (notice.bad ? "bad" : "ok")}>{notice.text}</span>}
        <select
          className="field orb-seam"
          value={seam}
          onChange={(e) => {
            setSeam(e.target.value);
            setParams({ seam: e.target.value });
          }}
          title="Which seams to plan and apply"
        >
          <option value="">Project seams</option>
          {SEAMS.map((s) => (
            <option key={s} value={s}>
              --seam {s}
            </option>
          ))}
        </select>
        <button className="btn" disabled={!project || busy} onClick={() => run("plan")} title="orb plan: what apply will change">
          {running === "plan" ? <LoaderCircle className="spin" /> : <Play />} Plan
        </button>
        <button className="btn primary" disabled={!project || busy} onClick={() => run("apply")} title="orb apply --json: write the seams' outputs">
          {running === "apply" ? <LoaderCircle className="spin" /> : <Rocket />} Apply
        </button>
      </div>

      {!project ? (
        <div className="empty">
          <div className="orb-start">
            <Orbit className="orb-start-icon" />
            <h2>Open an Orb project</h2>
            <p className="muted">
              Pick the <span className="mono">.orb</span> files in a project folder (for example <span className="mono">~/Orb/my-room</span>). Plan and Apply run the{" "}
              <span className="mono">orb</span> CLI in that folder.
            </p>
            <div className="orb-start-actions">
              <button className="btn primary" onClick={pickProject}>
                <FolderOpen /> Open project…
              </button>
              <button className="btn" onClick={openSample}>
                Open the sample (go2-office)
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="orb-body">
          <aside className="orb-files">
            <div className="eyebrow orb-side-head">Files</div>
            {files.map((f) => (
              <button key={f} className={"orb-file" + (f === active ? " on" : "")} onClick={() => setActive(f)} title={project.kind === "disk" ? join(project.dir, f) : f}>
                <FileCode />
                <span className="orb-file-name">{f}</span>
                {buffers[f] && buffers[f].text !== buffers[f].saved && <span className="orb-dirty" title="Unsaved" />}
              </button>
            ))}
            {project.kind === "disk" && <div className="orb-dir mono">{project.dir}</div>}
          </aside>

          <section className="orb-center">
            <div className="orb-editor-head">
              <span className="mono">{active}</span>
              <span className="spacer" />
              {!readOnly && (
                <button className="btn ghost orb-mini" disabled={!buf || buf.text === buf.saved} onClick={onSave} title="Save (Ctrl/Cmd+S)">
                  <Save /> Save
                </button>
              )}
            </div>
            {buf ? (
              <OrbEditor
                ref={editor}
                value={buf.text}
                readOnly={readOnly}
                marks={errorLines}
                onSave={onSave}
                onChange={(text) => setBuffers((all) => ({ ...all, [active]: { ...all[active], text } }))}
              />
            ) : (
              <div className="empty">No file selected.</div>
            )}
          </section>

          <section className="orb-right">
            <div className="orb-tabs" role="tablist">
              {(["plan", "apply", "world", "log"] as const).map((p) => (
                <button key={p} role="tab" aria-selected={pane === p} className={"orb-tab" + (pane === p ? " on" : "")} onClick={() => setPane(p)}>
                  {{ plan: "Plan", apply: "Outputs", world: "World", log: "Log" }[p]}
                </button>
              ))}
            </div>

            {cli === "missing" && pane !== "world" && <InstallCard desktop={omega.isDesktop} />}

            <div className="orb-pane">
              {running && pane !== "world" && (
                <div className="orb-running">
                  <LoaderCircle className="spin" /> orb {running} running… <span className="mono">{((now - startedAt) / 1000).toFixed(1)} s</span>
                </div>
              )}
              {pane === "plan" && !running && <PlanView plan={plan?.plan ?? null} source={plan?.source} onJump={goTo} />}
              {pane === "apply" && !running && (
                <ApplyView run={apply?.run ?? null} source={apply?.source} canOpen={project.kind === "disk" && omega.isDesktop} onOpen={openOutput} onJump={goTo} />
              )}
              {pane === "world" && (
                <WorldPreview ir={ir?.world ?? null} visible={visible && pane === "world"} label={ir?.source === "sample" ? "sample world graph (orb ir)" : "orb ir"} />
              )}
              {pane === "log" && !running && (log ? <pre className="orb-log mono">{log}</pre> : <div className="empty">Nothing run yet.</div>)}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SourceNote({ source }: { source?: Source }) {
  if (source !== "sample") return null;
  return (
    <div className="orb-sample-note muted">
      Sample output: real <span className="mono">orb</span> output for the Orb repo's <span className="mono">examples/go2-office</span>, after moving the bench, re-weighing
      the hip and retiring the spare calf.
    </div>
  );
}

function PlanView({ plan, source, onJump }: { plan: Plan | null; source?: Source; onJump(d: Diagnostic): void }) {
  if (!plan)
    return (
      <div className="empty">
        <div>
          <p>
            <b>Plan</b> runs <span className="mono">orb plan</span>: what <b>Apply</b> would change in the twin, and what each seam will write.
          </p>
        </div>
      </div>
    );
  const c = plan.counts;
  return (
    <div className="orb-plan">
      <SourceNote source={source} />
      {plan.errors.length > 0 && (
        <div className="orb-errors">
          {plan.errors.map((d, i) => (
            <Diag key={i} d={d} onJump={onJump} />
          ))}
        </div>
      )}
      {plan.noChanges && !plan.errors.length ? (
        <div className="orb-nochange">No changes. The twin matches the code.</div>
      ) : (
        <div className="orb-counts">
          <span className="pill ok">+ {c.add} to add</span>
          <span className="pill warn">~ {c.change} to change</span>
          <span className="pill bad">− {c.destroy} to destroy</span>
        </div>
      )}
      <div className="orb-changes mono">
        {plan.changes.map((ch, i) => (
          <div key={i} className={`orb-change op-${ch.op === "-" ? "minus" : ch.op === "+" ? "plus" : "tilde"}`}>
            <div className="orb-change-line">
              <span className="orb-op">{ch.op === "-" ? "−" : ch.op}</span>
              <span className="orb-type">{ch.type}</span>
              <span className="orb-addr">{ch.name}</span>
              {ch.summary && <span className="orb-summary">({ch.summary})</span>}
            </div>
            {ch.details.map((d, j) => (
              <div key={j} className="orb-detail">
                <span className="orb-key">{d.key}:</span>{" "}
                {d.from !== undefined ? (
                  <>
                    <span className="orb-from">{d.from}</span> → <span className="orb-to">{d.to}</span>
                  </>
                ) : d.to !== undefined ? (
                  <span className="orb-to">{d.to}</span>
                ) : (
                  <span className="muted">(changed)</span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      {plan.reconcile.length > 0 && (
        <>
          <div className="eyebrow orb-h">Capture vs code</div>
          <div className="orb-changes mono">
            {plan.reconcile.map((r, i) => (
              <div key={i} className={`orb-change st-${r.status}`}>
                <div className="orb-change-line">
                  <span className="orb-op">{STATUS_SYMBOL[r.status]}</span>
                  <span className="orb-type">{r.status}</span>
                  <span className="orb-addr">{r.address}</span>
                  {r.detail && <span className="orb-summary">{r.detail}</span>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {plan.seams.length > 0 && (
        <>
          <div className="eyebrow orb-h">Seams</div>
          {plan.seams.map((s) => (
            <div key={s.name} className="orb-seam-card">
              <div>
                <span className="orb-seam-name">{s.name}</span> <span className="mono muted">→ {s.dir}/</span>
              </div>
              {s.notes.map((n, i) => (
                <div key={i} className="mono muted orb-note">
                  {n}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
      {plan.warnings.map((d, i) => (
        <Diag key={i} d={d} onJump={onJump} warn />
      ))}
    </div>
  );
}

function Diag({ d, onJump, warn }: { d: Diagnostic; onJump(d: Diagnostic): void; warn?: boolean }) {
  return (
    <button className={"orb-diag" + (warn ? " warn" : "")} onClick={() => onJump(d)} disabled={!d.location}>
      <CircleAlert />
      <span>
        {d.location && (
          <span className="mono orb-loc">
            {baseName(d.location.file)}:{d.location.line}:{d.location.col}
          </span>
        )}{" "}
        {d.message}
      </span>
    </button>
  );
}

function ApplyView(props: { run: RunSummary | null; source?: Source; canOpen: boolean; onOpen(f: string): void; onJump(d: Diagnostic): void }) {
  const { run, source } = props;
  const [openSeam, setOpenSeam] = useState<string | null>(null);
  if (!run)
    return (
      <div className="empty">
        <div>
          <p>
            <b>Apply</b> runs <span className="mono">orb apply --json</span>: each seam writes its twin under <span className="mono">build/&lt;seam&gt;/</span>, and the
            state is saved to <span className="mono">orb.state.json</span>.
          </p>
        </div>
      </div>
    );
  return (
    <div className="orb-plan">
      <SourceNote source={source} />
      <div className="orb-counts">
        <span className={"pill " + (run.ok ? "ok" : "bad")}>{run.ok ? "Apply complete" : "Apply failed"}</span>
        {run.elapsed !== undefined && <span className="pill mono">{run.elapsed.toFixed(2)} s</span>}
        <span className="pill">{run.files.length} files</span>
      </div>
      {run.error && <Diag d={run.error} onJump={props.onJump} />}
      {run.error && <div className="muted orb-note">Failed in stage {run.error.stage}.</div>}
      {run.outputs.map((o) => (
        <div key={o.seam + o.main} className="orb-seam-card">
          <button className="orb-out-head" onClick={() => setOpenSeam(openSeam === o.seam ? null : o.seam)}>
            <span className="orb-seam-name">{o.seam}</span>
            <span className="mono orb-main">{o.main}</span>
            <span className="spacer" />
            <span className="muted">
              {o.files.length} file{o.files.length === 1 ? "" : "s"}
              {o.seconds !== undefined ? ` · ${o.seconds.toFixed(1)} s` : ""}
            </span>
          </button>
          {o.main && CAD_EXT.test(o.main) && (
            <button className="btn ghost orb-mini" disabled={!props.canOpen} onClick={() => props.onOpen(o.main!)} title="Open in the CAD viewer">
              Open in CAD viewer
            </button>
          )}
          {openSeam === o.seam && (
            <div className="orb-out-files mono">
              {o.files.map((f) => (
                <div key={f}>
                  {f}
                  {CAD_EXT.test(f) && props.canOpen && f !== o.main && (
                    <button className="orb-link" onClick={() => props.onOpen(f)}>
                      open
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {run.warnings.map((w, i) => (
        <div key={i} className="pill warn">
          {w}
        </div>
      ))}
      {run.logs.length > 0 && (
        <div className="orb-out-files mono muted">
          {run.logs.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function InstallCard({ desktop }: { desktop: boolean }) {
  const text = INSTALL_LINES.join("\n");
  return (
    <div className="card orb-install">
      <div className="orb-install-head">
        <Terminal /> <b>{desktop ? "The orb CLI isn't installed" : "Plan and Apply need the Omega Star desktop app"}</b>
      </div>
      <p className="muted">
        {desktop ? "Install Orb Studio and the orb CLI with Homebrew (Apple-silicon Mac, macOS 12+; the tap is private, so give Homebrew a GitHub token once):" : "In the desktop app, Plan and Apply run the orb CLI in your project folder. To install it:"}
      </p>
      <pre className="mono orb-install-lines">{text}</pre>
      <div className="orb-install-foot">
        <button className="btn ghost orb-mini" onClick={() => navigator.clipboard?.writeText(text)}>
          <Copy /> Copy
        </button>
        <span className="muted">
          Without Homebrew: <span className="mono orb-curl">{CURL_LINE}</span>
        </span>
      </div>
      <p className="muted orb-note">Then check with <span className="mono">orb --version</span> and <span className="mono">orb doctor</span>. Below: a sample plan so you can see what you'd get.</p>
    </div>
  );
}
