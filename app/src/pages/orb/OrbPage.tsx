// Orb page (orb.studio): a light Orb Studio. A project's .orb files, an OrbLang editor, and what
// the orb CLI says in plain sentences: Preview (orb plan) lists what Apply will change, Apply asks
// first and names anything it removes, Exports shows what each export wrote, World draws the twin
// in 3D. Without the CLI it says how to install it; in a browser it says Orb runs in the desktop app.

import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  FileCode,
  FolderOpen,
  LoaderCircle,
  MonitorDown,
  MoreHorizontal,
  Orbit,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Rocket,
  Save,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { omega } from "../../omega";
import { ConfirmDialog, MoreDetails } from "../../ui/human";
import type { PageProps } from "../types";
import { Menu, type MenuEntry } from "../../shell/Menus";
import { appLinkFor } from "../../shell/share/linkFor";
import { openOutside } from "../../shell/external";
import { Empty, FlowPage, InfoTip, PageHeader } from "../../ui/flow";
import { baseName, dirName } from "../cad/formats";
import { isToolMissing, parseEvents, parsePlanText, seamArgs, SEAMS, summarize, type Diagnostic, type Plan, type RunSummary } from "./events";
import {
  appliedText,
  applySummary,
  countPills,
  diagText,
  eventLine,
  exportsSummary,
  outputTitle,
  planGroups,
  plural,
  reconcileLabel,
  seamLabel,
  seamLine,
} from "./human";
import { OrbEditor, type OrbEditorHandle } from "./OrbEditor";
import { WorldPreview } from "./WorldPreview";
import type { IrWorld } from "./world";
import "./OrbPage.css";

/** From the Orb README › Install (Apple-silicon Macs, macOS 12+). */
export const INSTALL_LINES = [
  "gh auth setup-git",
  'export HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)"',
  "brew tap exowatt-labs/orb https://github.com/Exowatt-Labs/homebrew-orb.git",
  "brew trust exowatt-labs/orb || true",
  "brew install --cask orb-studio",
];
const CURL_LINE = 'curl -fsSL -H "Authorization: token $(gh auth token)" https://raw.githubusercontent.com/Exowatt-Labs/orb/main/packaging/install.sh | bash';
export const INSTALL_GUIDE = "https://github.com/Exowatt-Labs/orb#install";

type Project = { kind: "disk"; dir: string; files: string[] };
type Pane = "plan" | "apply" | "world" | "log";
type RunLog = {
  args: string[];
  stdout: string;
  stderr: string;
  code: number | null;
};
/** The last run's problem, shown over the results on every tab. */
type Problem = { d: Diagnostic; read: boolean };

const PANES: { id: Pane; label: string }[] = [
  { id: "plan", label: "Preview" },
  { id: "apply", label: "Exports" },
  { id: "world", label: "World" },
  { id: "log", label: "Log" },
];

const enc = new TextEncoder();
const dec = new TextDecoder();
const sep = (dir: string) => (dir.includes("\\") && !dir.includes("/") ? "\\" : "/");
const join = (dir: string, f: string) => (f.startsWith("/") || /^[A-Za-z]:[\\/]/.test(f) ? f : dir.replace(/[\\/]$/, "") + sep(dir) + f.replace(/^\.\//, ""));
const CAD_EXT = /\.(glb|gltf|step|stp|stl|obj)$/i;

/** "this Mac" only on a Mac running the desktop app. */
const thisComputer = () =>
  omega.isDesktop && typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent) ? "this Mac" : "this computer";

/** What Orb is, behind the header's (i): the page's explanation is never a paragraph. */
const ORB_TIP = "An Orb project describes a site's 3D model in .orb files. Preview and Apply run Orb on this computer.";

/** The compile / read stages: the files themselves are wrong. */
const READ_STAGES = /^(compile|parse|load|check|plan)$/;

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
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planKey, setPlanKey] = useState("");
  const [apply, setApply] = useState<RunSummary | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ir, setIr] = useState<IrWorld | null>(null);
  const [log, setLog] = useState<RunLog | null>(null);
  const [cli, setCli] = useState<"unknown" | "ok" | "missing">(omega.isDesktop ? "unknown" : "missing");
  const [pane, setPane] = useState<Pane>("plan");
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [folded, setFolded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  const files = project?.files ?? [];
  const name = project ? baseName(project.dir) : "";
  const dirty = Object.entries(buffers)
    .filter(([, b]) => b.text !== b.saved)
    .map(([f]) => f);
  /** What a preview was made from: the files' text and the export choice. */
  const key = useMemo(() => [seam, ...files.map((f) => buffers[f]?.text ?? "")].join("\u0000"), [seam, files, buffers]);
  const fresh = !!plan && planKey === key;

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
    setProblem(null);
    setIr(null);
    cb.current.setTitle(`Orb · ${baseName(dir)}`);
    cb.current.setParams({ dir, files: ok.join("\n") });
    if (failed.length) setNotice({ text: `Couldn't open ${failed.join(", ")}`, bad: true });
  }, []);

  const pickProject = useCallback(async () => {
    try {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const picked = await openDialog({
        multiple: true,
        directory: false,
        title: "Select the project's .orb files",
        filters: [{ name: "OrbLang", extensions: ["orb"] }],
        defaultPath: project?.dir,
      });
      const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []) as string[];
      if (!paths.length) return;
      const dir = dirName(paths[0]);
      const names = paths
        .filter((p) => dirName(p) === dir)
        .map(baseName)
        .sort();
      await loadDisk(dir, names);
    } catch (e) {
      setNotice({
        text: `Couldn't open the file picker: ${(e as Error).message}`,
        bad: true,
      });
    }
  }, [loadDisk, project]);

  // ---------- editing ----------
  const save = useCallback(
    async (only?: string) => {
      if (!project) return 0;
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
      setNotice({
        text: `Couldn't save ${active}: ${(e as Error).message}`,
        bad: true,
      });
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
  // Reopen what this tab had.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (omega.isDesktop && params.dir) void loadDisk(params.dir, (params.files ?? "").split("\n").filter(Boolean));
  }, [loadDisk, params.dir, params.files]);

  /** Runs orb; resolves with the preview it made (plan), or null. */
  const run = useCallback(
    async (what: "plan" | "apply"): Promise<Plan | null> => {
      if (!omega.isDesktop || !project) return null;
      const dir = project.dir;
      const madeFrom = key;
      setRunning(what);
      setStartedAt(Date.now());
      setPane(what);
      let made: Plan | null = null;
      try {
        if (dirty.length) {
          await save();
          setNotice({ text: `Saved ${plural(dirty.length, "file")} first` });
        }
        const args = what === "plan" ? ["plan", ".", ...seamArgs(seam)] : ["apply", ".", "--json", ...seamArgs(seam)];
        const r = await omega.tool("orb", args, dir);
        if (isToolMissing(null, r)) {
          setCli("missing");
          return null;
        }
        setCli("ok");
        setLog({ args, stdout: r.stdout, stderr: r.stderr, code: r.code });
        if (what === "plan") {
          made = parsePlanText(`${r.stdout}\n${r.stderr}`);
          setPlan(made);
          setPlanKey(madeFrom);
          setProblem(made.errors[0] ? { d: made.errors[0], read: true } : null);
        } else {
          const ev = parseEvents(r.stdout);
          const s = summarize(ev, r.code);
          if (!ev.length && r.code !== 0)
            s.error = {
              stage: "apply",
              message: r.stderr.trim() || `Orb stopped (exit ${r.code}).`,
            };
          setApply(s);
          // A failed apply leaves no plan worth showing: clear the old one rather than keep it.
          setPlan(s.plan);
          setPlanKey(s.plan ? madeFrom : "");
          setProblem(s.error ? { d: s.error, read: READ_STAGES.test(s.error.stage) } : null);
        }
        // the world graph for the 3D view (cheap: orb ir only compiles)
        const g = await omega.tool("orb", ["ir", "."], dir);
        if (g.code === 0) {
          try {
            setIr(JSON.parse(g.stdout) as IrWorld);
          } catch {
            /* not JSON: leave the last one */
          }
        }
      } catch (e) {
        if (isToolMissing(e)) {
          setCli("missing");
        } else {
          const msg = String((e as Error).message ?? e);
          setLog({ args: [what, "."], stdout: "", stderr: msg, code: null });
          setNotice({
            text: what === "plan" ? `Preview didn't run: ${msg}` : `Apply didn't run: ${msg}`,
            bad: true,
          });
        }
      } finally {
        setRunning(null);
      }
      return made;
    },
    [project, dirty, save, seam, key],
  );

  /** Apply always asks first, from a preview of the files as they are now. */
  const askApply = async () => {
    if (running || !project) return;
    const p = fresh ? plan : await run("plan");
    if (p && !p.errors.length) setConfirming(true);
  };

  const confirmApply = () => {
    setConfirming(false);
    void run("apply");
  };

  const openOutput = (file: string) => {
    if (!project) return;
    open({ kind: "cad.viewer", params: { path: join(project.dir, file) } });
  };

  const errorLines = useMemo(() => {
    const d = problem?.d;
    const ds = [...(plan?.errors ?? []), ...(d ? [d] : [])];
    return ds.filter((x) => x.location && baseName(x.location.file) === active).map((x) => x.location!.line);
  }, [plan, problem, active]);

  const buf = buffers[active];
  const busy = running !== null;

  if (!omega.isDesktop) {
    const href = appLinkFor({ page: tab.page }) ?? undefined;
    return (
      <FlowPage width="full" className="orb-web">
        <PageHeader title="Orb" icon={<Orbit />} tip={ORB_TIP} />
        <Empty
          icon={MonitorDown}
          action={
            <a className="btn" href={href}>
              Open in the desktop app
            </a>
          }
        >
          Orb runs in the Omega Star desktop app.
        </Empty>
      </FlowPage>
    );
  }

  const moreItems: MenuEntry[] = [
    { label: project ? "Open another project…" : "Open project…", run: () => void pickProject() },
    ...(project
      ? ([
          { label: "Reload files from disk", run: () => void loadDisk(project.dir, project.files) },
          "sep",
          { label: "Export to", header: true },
          ...[{ v: "", l: "Project default" }, ...SEAMS.map((v) => ({ v, l: seamLabel(v) }))].map(({ v, l }) => ({
            label: l,
            note: seam === v ? "✓" : undefined,
            run: () => {
              setSeam(v);
              setParams({ seam: v });
            },
          })),
        ] as MenuEntry[])
      : []),
  ];
  const toggleMore = () => {
    if (menuAt) return setMenuAt(null);
    const r = moreRef.current?.getBoundingClientRect();
    if (r) setMenuAt({ x: Math.max(8, r.right - 240), y: r.bottom + 4 });
  };

  return (
    <div className="page orb">
      {/* A quiet tool header: the project's name, Preview and Apply; opening, reloading and the export target sit behind ⋯. */}
      <div className="toolbar orb-bar">
        <Orbit className="orb-logo" aria-hidden />
        <h1 className="orb-title" title={project?.dir}>
          {project ? name : "Orb"}
        </h1>
        <InfoTip label="About Orb">{ORB_TIP}</InfoTip>
        {project && seam && <span className="pill orb-seam-pill" title="Where Apply writes the exports">{seamLabel(seam)}</span>}
        <span className="spacer" />
        {notice && (
          <span className={"pill " + (notice.bad ? "bad" : "ok")} role="status">
            {notice.text}
          </span>
        )}
        {project && (
          <>
            <button
              ref={moreRef}
              className="btn ghost icon"
              aria-label="More for this project"
              title="Open, reload, export to"
              aria-haspopup="menu"
              aria-expanded={!!menuAt}
              onClick={toggleMore}
            >
              <MoreHorizontal aria-hidden />
            </button>
            {menuAt && <Menu x={menuAt.x} y={menuAt.y} items={moreItems} onClose={() => setMenuAt(null)} label="Project options" />}
            <button className="btn" disabled={busy} onClick={() => void run("plan")} title="Preview what Apply will change">
              {running === "plan" ? <LoaderCircle className="spin" aria-hidden /> : <Play aria-hidden />} Preview
            </button>
            <button className="btn primary" disabled={busy} onClick={() => void askApply()} title="Update the twin and write the exports (asks first)">
              {running === "apply" ? <LoaderCircle className="spin" aria-hidden /> : <Rocket aria-hidden />} Apply…
            </button>
          </>
        )}
      </div>

      {!project ? (
        <div className="empty">
          <div className="orb-start">
            <Orbit className="orb-start-icon" aria-hidden />
            <h2>Open an Orb project</h2>
            <div className="orb-start-actions">
              <button className="btn primary" onClick={pickProject}>
                <FolderOpen aria-hidden /> Open project…
              </button>
            </div>
            {cli === "missing" && <InstallCard onGuide={() => openOutside(INSTALL_GUIDE)} />}
          </div>
        </div>
      ) : (
        <div className={"orb-body" + (folded ? " folded" : "")}>
          <aside className="orb-files" aria-label="Files">
            <div className="eyebrow orb-side-head">Files</div>
            {files.map((f) => (
              <button key={f} className={"orb-file" + (f === active ? " on" : "")} onClick={() => setActive(f)} title={join(project.dir, f)}>
                <FileCode aria-hidden />
                <span className="orb-file-name">{f}</span>
                {buffers[f] && buffers[f].text !== buffers[f].saved && <span className="orb-dirty" title="Not saved yet" aria-label="not saved yet" />}
              </button>
            ))}
            <div className="orb-dir mono">{project.dir}</div>
          </aside>

          <section className="orb-center">
            <div className="orb-editor-head">
              <span className="mono orb-file-label">{active}</span>
              <select className="field orb-file-select" value={active} aria-label="File" onChange={(e) => setActive(e.target.value)}>
                {files.map((f) => (
                  <option key={f} value={f}>
                    {f}
                    {buffers[f] && buffers[f].text !== buffers[f].saved ? " •" : ""}
                  </option>
                ))}
              </select>
              <span className="spacer" />
              <button className="btn ghost orb-mini" disabled={!buf || buf.text === buf.saved} onClick={onSave} title="Save (Ctrl/Cmd+S)">
                <Save aria-hidden /> Save
              </button>
            </div>
            {buf ? (
              <OrbEditor
                ref={editor}
                value={buf.text}
                marks={errorLines}
                onSave={onSave}
                onChange={(text) =>
                  setBuffers((all) => ({
                    ...all,
                    [active]: { ...all[active], text },
                  }))
                }
              />
            ) : (
              <div className="empty">Pick a file on the left.</div>
            )}
          </section>

          {folded ? (
            <button className="orb-unfold" onClick={() => setFolded(false)} aria-label="Show results" title="Show results">
              <PanelRightOpen aria-hidden /> <span>Results</span>
            </button>
          ) : (
            <section className="orb-right">
              <div className="orb-tabs">
                <div role="tablist" className="orb-tablist">
                  {PANES.map((p) => (
                    <button
                      key={p.id}
                      role="tab"
                      aria-selected={pane === p.id}
                      className={"orb-tab" + (pane === p.id ? " on" : "")}
                      onClick={() => setPane(p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <span className="spacer" />
                <button className="btn ghost icon orb-fold" onClick={() => setFolded(true)} aria-label="Hide results" title="Hide results">
                  <PanelRightClose aria-hidden />
                </button>
              </div>

              {problem && !running && pane !== "log" && <ProblemBar problem={problem} onJump={goTo} />}

              <div className="orb-pane">
                {cli === "missing" && pane !== "world" ? (
                  <InstallCard onGuide={() => openOutside(INSTALL_GUIDE)} />
                ) : (
                  <>
                    {running && pane !== "world" && (
                      <div className="orb-running" role="status">
                        <LoaderCircle className="spin" aria-hidden /> {running === "plan" ? "Previewing…" : "Applying…"}{" "}
                        <span className="muted">{((now - startedAt) / 1000).toFixed(1)} s</span>
                      </div>
                    )}
                    {pane === "plan" && !running && <PlanView plan={plan} stale={!!plan && !fresh} hasProblem={!!problem} onJump={goTo} />}
                    {pane === "apply" && !running && <ApplyView run={apply} onOpen={openOutput} dir={project.dir} />}
                    {pane === "world" && <WorldPreview ir={ir} visible={visible && pane === "world"} />}
                    {pane === "log" && !running && <LogView log={log} />}
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {plan && (
        <ConfirmDialog
          open={confirming}
          title={plan.noChanges ? "Write the exports again?" : "Apply to the twin?"}
          verb={plan.noChanges ? "Write exports" : "Apply changes"}
          danger={plan.counts.destroy > 0}
          onConfirm={confirmApply}
          onCancel={() => setConfirming(false)}
        >
          <ApplySheet plan={plan} seam={seam} />
        </ConfirmDialog>
      )}
    </div>
  );
}

/** What Apply will do, for the confirm sheet: removals named, then the exports it writes. */
function ApplySheet({ plan, seam }: { plan: Plan; seam: string }) {
  const removed = planGroups(plan).find((g) => g.op === "-");
  return (
    <div className="orb-sheet">
      <p>{applySummary(plan)}</p>
      {removed && (
        <ul className="orb-sheet-removes" aria-label="Removed">
          {removed.rows.slice(0, 8).map((r) => (
            <li key={r.name}>
              <span className="orb-op minus" aria-hidden>
                −
              </span>{" "}
              <b>{r.name}</b> <span className="muted">({r.type === "item" ? "tracked item" : r.type})</span>
            </li>
          ))}
          {removed.rows.length > 8 && <li className="muted">and {removed.rows.length - 8} more</li>}
        </ul>
      )}
      <p className="muted">{exportsSummary(plan, seam)}</p>
    </div>
  );
}

function ProblemBar({ problem, onJump }: { problem: Problem; onJump(d: Diagnostic): void }) {
  const lead = problem.read ? "Orb couldn't read your files" : "Apply stopped";
  return (
    <div className="orb-problem" role="alert">
      <CircleAlert aria-hidden />
      <span>
        <b>{lead}</b> — {diagText(problem.d)}
      </span>
      {problem.d.location && (
        <button className="btn orb-mini" onClick={() => onJump(problem.d)}>
          Go to line
        </button>
      )}
    </div>
  );
}

const MAX_ROWS = 8;

function PlanView({ plan, stale, hasProblem, onJump }: { plan: Plan | null; stale: boolean; hasProblem: boolean; onJump(d: Diagnostic): void }) {
  const [all, setAll] = useState<Record<string, boolean>>({});
  if (!plan) return hasProblem ? null : <div className="empty orb-hint">Press Preview to see what Apply will change.</div>;
  if (hasProblem && !plan.changes.length && plan.errors.length <= 1) return null;
  const groups = planGroups(plan);
  const pills = countPills(plan);
  return (
    <div className="orb-plan">
      {stale && <p className="muted orb-note">Your files changed since this preview. Press Preview to see it again.</p>}
      {plan.noChanges && !plan.errors.length ? (
        <div className="orb-nochange">No changes: the twin matches your files.</div>
      ) : (
        groups.length > 0 && (
          <>
            <div className="orb-plan-head">
              <h3 className="orb-h">Apply will</h3>
              <div className="orb-counts">
                {pills.map((p) => (
                  <span key={p.text} className={`pill ${p.tone}`}>
                    {p.text}
                  </span>
                ))}
              </div>
            </div>
            {groups.map((g) => {
              const open = all[g.op] || g.rows.length <= MAX_ROWS;
              const rows = open ? g.rows : g.rows.slice(0, MAX_ROWS - 2);
              return (
                <section key={g.op} className={`orb-group op-${g.op === "-" ? "minus" : g.op === "+" ? "plus" : "tilde"}`}>
                  <div className="orb-group-head">
                    <b>{g.verb}</b> {g.heading}
                  </div>
                  <ul className="orb-rows">
                    {rows.map((r, i) => (
                      <li key={i}>
                        <span className="orb-op" aria-hidden>
                          {g.op === "-" ? "−" : g.op}
                        </span>
                        <span>{r.text}</span>
                      </li>
                    ))}
                  </ul>
                  {!open && (
                    <button className="btn ghost orb-mini" onClick={() => setAll((a) => ({ ...a, [g.op]: true }))}>
                      Show all {g.rows.length}
                    </button>
                  )}
                </section>
              );
            })}
          </>
        )
      )}
      {plan.reconcile.length > 0 && (
        <section className="orb-group">
          <h3 className="orb-h">Scan vs your files</h3>
          <ul className="orb-rows">
            {plan.reconcile.map((r, i) => (
              <li key={i} className={`st-${r.status}`}>
                <span className="orb-status">{reconcileLabel(r.status)}</span>
                <span>
                  {r.address.replace(/_/g, " ")}
                  {r.detail ? <span className="muted"> — {r.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {plan.seams.length > 0 && (
        <section className="orb-group">
          <h3 className="orb-h">Exports</h3>
          <ul className="orb-rows">
            {plan.seams.map((s) => {
              const l = seamLine(s);
              return (
                <li key={s.name}>
                  <span>
                    <b>{l.label}</b> → <span className="mono">{l.dir}</span>
                    {l.notes.length > 0 && <span className="muted"> — {l.notes.join("; ")}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {plan.errors.slice(1).map((d, i) => (
        <button key={`e${i}`} className="orb-diag" onClick={() => onJump(d)} disabled={!d.location}>
          <CircleAlert aria-hidden />
          <span>{diagText(d)}</span>
        </button>
      ))}
      {plan.warnings.map((d, i) => (
        <button key={i} className="orb-diag warn" onClick={() => onJump(d)} disabled={!d.location}>
          <CircleAlert aria-hidden />
          <span>{diagText(d)}</span>
        </button>
      ))}
    </div>
  );
}

function ApplyView({ run, onOpen, dir }: { run: RunSummary | null; onOpen(f: string): void; dir: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (f: string) => void navigator.clipboard?.writeText(join(dir, f)).then(() => setCopied(f), () => {});
  if (!run) return <div className="empty orb-hint">Press Apply… to update the twin and write the exports.</div>;
  return (
    <div className="orb-plan">
      {run.ok ? (
        <div className="orb-applied">{appliedText(run)}</div>
      ) : (
        <div className="orb-failed">{run.error ? (run.outputs.length ? "Apply stopped partway. These exports were written:" : "Nothing was written.") : "Apply didn't finish. The Log tab has what Orb said."}</div>
      )}
      {run.outputs.map((o) => {
        const k = o.seam + (o.main ?? "");
        const canOpen = !!o.main && CAD_EXT.test(o.main);
        return (
          <div key={k} className="orb-out">
            <div className="orb-out-row">
              <span className="orb-out-title">{outputTitle(o.seam, o.main)}</span>
              <span className="muted">
                {plural(o.files.length, "file")}
                {o.seconds !== undefined ? ` · ${o.seconds.toFixed(1)} s` : ""}
              </span>
              <span className="spacer" />
              {canOpen ? (
                <button className="btn orb-mini" onClick={() => onOpen(o.main!)}>
                  Open {/\.(step|stp)$/i.test(o.main!) ? "model" : "scene"}
                </button>
              ) : (
                o.main && (
                  // MuJoCo XML and USD scenes open in their own apps: hand over the path.
                  <button className="btn orb-mini" onClick={() => copy(o.main!)} title={join(dir, o.main)}>
                    <Copy aria-hidden /> {copied === o.main ? "Copied" : "Copy scene path"}
                  </button>
                )
              )}
              {o.files.length > 0 && (
                <button className="btn ghost orb-mini" aria-expanded={shown === k} onClick={() => setShown(shown === k ? null : k)}>
                  {shown === k ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />} {shown === k ? "Hide files" : "Show files"}
                </button>
              )}
            </div>
            {shown === k && (
              <ul className="orb-out-files mono">
                {o.files.map((f) => (
                  <li key={f}>
                    <span>{f}</span>
                    {CAD_EXT.test(f) && f !== o.main && (
                      <button className="orb-link" onClick={() => onOpen(f)}>
                        Open
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {run.warnings.map((w, i) => (
        <div key={i} className="orb-diag warn">
          <CircleAlert aria-hidden />
          <span>{w}</span>
        </div>
      ))}
    </div>
  );
}

function LogView({ log }: { log: RunLog | null }) {
  const [raw, setRaw] = useState(false);
  if (!log) return <div className="empty orb-hint">Nothing has run yet.</div>;
  const events = parseEvents(log.stdout);
  const text = `$ orb ${log.args.join(" ")}\n${log.stdout}${log.stderr ? "\n" + log.stderr : ""}${log.code !== null ? `\n(exit ${log.code})` : ""}`;
  return (
    <div className="orb-logwrap">
      <div className="orb-log-head">
        <span className="muted">
          Ran <span className="mono">orb {log.args.join(" ")}</span>
          {log.code !== null && (log.code === 0 ? " · finished" : " · stopped with an error")}
        </span>
        <span className="spacer" />
        {events.length > 0 && (
          <button className="btn ghost orb-mini" aria-pressed={raw} onClick={() => setRaw((r) => !r)}>
            {raw ? "Show steps" : "Show raw"}
          </button>
        )}
      </div>
      {events.length > 0 && !raw ? (
        <ol className="orb-steps mono">
          {events.map((e, i) => (
            <li key={i} className={e.event === "error" ? "bad" : e.event === "warning" ? "warn" : ""}>
              {eventLine(e)}
            </li>
          ))}
        </ol>
      ) : (
        <pre className="orb-log mono">{text}</pre>
      )}
    </div>
  );
}

function InstallCard({ onGuide }: { onGuide(): void }) {
  const text = INSTALL_LINES.join("\n");
  const [copied, setCopied] = useState(false);
  return (
    <div className="card orb-install">
      <h3 className="orb-install-head">Orb isn't installed on {thisComputer()}</h3>
      <p className="muted">Install it with Homebrew, then press Preview again.</p>
      <pre className="mono orb-install-lines">{text}</pre>
      <div className="orb-install-foot">
        <button
          className="btn primary orb-mini"
          onClick={() =>
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => {},
            )
          }
        >
          <Copy aria-hidden /> {copied ? "Copied" : "Copy install command"}
        </button>
        <button className="btn ghost orb-mini" onClick={onGuide}>
          <ExternalLink aria-hidden /> Install guide
        </button>
      </div>
      <MoreDetails label="Without Homebrew">
        <span className="mono orb-curl">{CURL_LINE}</span>
      </MoreDetails>
    </div>
  );
}
