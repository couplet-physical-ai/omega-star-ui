// CAD viewer page (cad.viewer): STEP / IGES / BREP through OpenCascade in a worker, STL / glTF /
// OBJ through three.js. Orbit, standard views, flat (orthographic) view, edges, a cut, measure, and
// the parts tree. Sizes read in one unit ("14.5 × 5.5 × 6.1 m"); errors say what to do next.

import {
  Box,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  Focus,
  FolderOpen,
  ListTree,
  LoaderCircle,
  Maximize2,
  MoreHorizontal,
  Ruler,
  Scissors,
  Spline,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Box3, Matrix4, type Mesh, type Vector3 } from "three";
import { omega } from "../../omega";
import { useTabApi } from "../../omega/bridge";
import { store } from "../../omega/store";
import { Menu, type MenuEntry } from "../../shell/Menus";
import { IconButton, MoreDetails, Segmented, When } from "../../ui/human";
import type { PageProps } from "../types";
import { ACCEPT, baseName, detectFormat, dirName, EXTENSIONS, formatInfo } from "./formats";
import { loadModel } from "./loaders";
import { formatBox, formatDeltas, formatLength, sectionOffset, type Axis, type Measurement, type ViewName } from "./measure";
import type { RawCadInfo, RawCadModel, RawCadNode } from "./tools";
import { partsInside, partsTree, pathTo, type PartRow } from "./tree";
import { Viewer, type Projection, type TreeNode, type UpAxis } from "./viewer";
import "./CadViewer.css";

/** What a person reads when something goes wrong; `raw` goes behind More details (and to agents). */
interface Trouble {
  title: string;
  body: string;
  raw?: string;
  /** offer "Open another file" */
  reopen?: boolean;
}

type Status =
  | { kind: "empty" }
  | { kind: "loading"; name: string; stage: string; started: number }
  | ({ kind: "error"; name: string; message: string } & Trouble)
  | { kind: "ready" };

interface ModelInfo {
  name: string;
  format: string;
  meshes: number;
  triangles: number;
  unitsAssumed: boolean;
}

interface Recent {
  path: string;
  at: number;
}

const MAX_STORED = 64 * 1024 * 1024; // browser: keep the last file for reopen if it is under this
const RECENT_KEY = "cad.viewer/recent";
const NARROW = 700;
const FORMATS = "STEP, IGES, STL, glTF or OBJ";

/** "Tessellating STEP with OpenCascade…" → "reading the STEP geometry". */
export function stageText(stage: string): string {
  const m = /^Tessellating (.+?) with/.exec(stage);
  if (m) return `reading the ${m[1]} geometry`;
  if (/^Building meshes/.test(stage)) return "getting the view ready";
  return "reading the file";
}

/** What went wrong opening `name`, in words; the raw message is kept for More details. */
export function troubleFor(name: string, raw: string, known: boolean): Trouble {
  if (!known || /not a format this viewer opens/.test(raw)) return { title: `${name} isn't a 3D model`, body: `Open a ${FORMATS} file.`, reopen: true };
  const occt = /^OpenCascade could not read this (\w+) file/i.exec(raw);
  if (occt || /OpenCascade/i.test(raw))
    return {
      title: `Couldn't open ${name}`,
      body: `This ${occt?.[1]?.toUpperCase() ?? "CAD"} file couldn't be read. It may be damaged or use features we don't support yet.`,
      raw,
      reopen: true,
    };
  if (/separate files \(\.bin, textures\)/.test(raw)) return { title: `Couldn't open ${name}`, body: "This glTF file keeps its geometry in separate files. Open it in the desktop app, or use a .glb file.", reopen: true };
  return { title: `Couldn't open ${name}`, body: "Something in the file stopped it from opening. Try another copy, or open it in the program that made it.", raw, reopen: true };
}

const AXIS_HINT: Record<UpAxis, Record<Axis, string>> = {
  y: { x: "Left–right", y: "Up–down", z: "Front–back" },
  z: { x: "Left–right", y: "Front–back", z: "Up–down" },
};

export default function CadViewer({ tab, setParams, setTitle, visible }: PageProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const cb = useRef({ setParams, setTitle });
  cb.current = { setParams, setTitle };
  const params = tab.page.params ?? {};
  const storeKey = `cad.viewer/${tab.id}/file`;

  const [status, setStatus] = useState<Status>({ kind: "empty" });
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [visTick, setVisTick] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [projection, setProjection] = useState<Projection>("perspective");
  const [edges, setEdges] = useState(false);
  const [section, setSection] = useState<{ axis: Axis; t: number; flip: boolean } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measures, setMeasures] = useState<{ list: Measurement[]; pending: boolean }>({ list: [], pending: false });
  const [upAxis, setUpAxis] = useState<UpAxis>(params.up === "z" ? "z" : "y");
  const upRef = useRef(upAxis);
  upRef.current = upAxis;
  /** The person picked the up axis for this file (so a new file's format default doesn't override it). */
  const upChosen = useRef(!!params.up);
  const [dragging, setDragging] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [now, setNow] = useState(Date.now());
  // For page tools (cad_open / cad_info, ./tools.ts): what is shown, and the load in flight.
  const statusRef = useRef(status);
  statusRef.current = status;
  const modelRef = useRef<{ info: ModelInfo; mmPerUnit: number; path?: string } | null>(null);
  const loadRef = useRef<{ path: string; p: Promise<string | null> } | null>(null);

  // ---------- the viewer ----------
  useEffect(() => {
    const host = hostRef.current!;
    let v: Viewer;
    try {
      v = new Viewer(host, {
        onSelect: (id) => setSelected(id),
        onMeasure: (list, pending) => setMeasures({ list, pending }),
        onVisibility: () => setVisTick((t) => t + 1),
      });
    } catch (e) {
      const raw = (e as Error).message;
      setStatus({ kind: "error", name: "", message: `3D is unavailable here: ${raw}`, title: "3D isn't available in this window", body: "Omega Star couldn't start 3D drawing here. Restarting the app usually fixes it.", raw });
      return;
    }
    viewerRef.current = v;
    // page_screenshot asks an idle render-on-demand viewer for a fresh frame (omega/bridge/dom.ts).
    const onRender = () => v.requestRender();
    host.addEventListener("omega:render", onRender);
    // Reopen what this tab showed last (here, so a remount with a fresh viewer reopens too).
    reopen.current();
    return () => {
      host.removeEventListener("omega:render", onRender);
      abortRef.current?.abort();
      viewerRef.current = null;
      v.dispose();
    };
  }, []);

  // Narrow pane: the parts tree becomes a drawer over the model, closed by default.
  useEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < NARROW));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (narrow) setTreeOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (omega.isDesktop) store.get<Recent[]>(RECENT_KEY).then((r) => Array.isArray(r) && setRecent(r), () => {});
  }, []);

  useEffect(() => viewerRef.current?.setActive(visible), [visible]);
  useEffect(() => viewerRef.current?.select(selected), [selected]);
  useEffect(() => viewerRef.current?.setProjection(projection), [projection]);
  useEffect(() => viewerRef.current?.setEdges(edges), [edges]);
  useEffect(() => viewerRef.current?.setSection(section), [section]);
  useEffect(() => viewerRef.current?.setMeasureMode(measuring), [measuring]);
  useEffect(() => {
    viewerRef.current?.setUpAxis(upAxis);
    if ((params.up || "y") !== upAxis) cb.current.setParams({ up: upAxis });
    // params.up is only the remembered value; the state leads
  }, [upAxis]);

  useEffect(() => {
    if (status.kind !== "loading") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [status.kind]);

  const showModel = useCallback((obj: import("three").Object3D, mmPerUnit: number, next: ModelInfo) => {
    const v = viewerRef.current;
    if (!v) return;
    v.setModel(obj, mmPerUnit, { upAxis: upRef.current });
    modelRef.current = { info: next, mmPerUnit };
    setInfo(next);
    setTree(v.tree());
    setSelected(null);
    setMeasuring(false);
    setStatus({ kind: "ready" });
    cb.current.setTitle(next.name);
  }, []);

  const remember = useCallback((path: string) => {
    setRecent((r) => {
      const next = [{ path, at: Date.now() }, ...r.filter((x) => x.path !== path)].slice(0, 5);
      store.set(RECENT_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  // ---------- opening ----------
  const openBytes = useCallback(
    async (bytes: Uint8Array, name: string, path?: string): Promise<string | null> => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const fmt = detectFormat(name, bytes);
      const started = Date.now();
      setStatus({ kind: "loading", name: baseName(name), stage: "Reading…", started });
      try {
        const m = await loadModel(bytes, name, {
          signal: ac.signal,
          onStage: (stage) => !ac.signal.aborted && setStatus({ kind: "loading", name: baseName(name), stage, started }),
          resolve: path && omega.isDesktop ? (rel) => omega.readFile(joinPath(dirName(path), rel)) : undefined,
        });
        if (ac.signal.aborted) return "the load was cancelled";
        // CAD convention: STEP / IGES / BREP are Z-up; meshes (glTF) are Y-up. A person's own choice wins.
        if (!upChosen.current) {
          const want: UpAxis = formatInfo(m.format).brep ? "z" : "y";
          upRef.current = want;
          setUpAxis(want);
        }
        showModel(m.object, m.mmPerUnit, {
          name: baseName(name),
          format: formatInfo(m.format).label,
          meshes: m.stats.meshes,
          triangles: m.stats.triangles,
          unitsAssumed: m.unitsAssumed,
        });
        if (modelRef.current) modelRef.current.path = path;
        if (path) {
          cb.current.setParams({ path });
          if (omega.isDesktop) remember(path);
        } else {
          cb.current.setParams({ path: "", file: baseName(name) });
          if (bytes.byteLength <= MAX_STORED) store.set(storeKey, { name: baseName(name), bytes }).catch(() => {});
        }
        return null;
      } catch (e) {
        if (ac.signal.aborted || (e as Error).name === "AbortError") return "the load was cancelled";
        const raw = (e as Error).message;
        const message = raw + (fmt ? "" : ` Supported: ${EXTENSIONS.map((x) => "." + x).join(" ")}`);
        setStatus({ kind: "error", name: baseName(name), message, ...troubleFor(baseName(name), raw, !!fmt) });
        return message;
      }
    },
    [showModel, storeKey, remember],
  );

  const openPath = useCallback(
    (path: string) => {
      setStatus({ kind: "loading", name: baseName(path), stage: "Reading file…", started: Date.now() });
      const p = (async () => {
        try {
          const bytes = await omega.readFile(path);
          return await openBytes(bytes, path, path);
        } catch (e) {
          const raw = (e as Error).message;
          const message = `Could not read ${path}: ${raw}`;
          setStatus({
            kind: "error",
            name: baseName(path),
            message,
            title: `Couldn't open ${baseName(path)}`,
            body: "The file couldn't be read. It may have been moved, renamed or deleted.",
            raw: `${path}: ${raw}`,
            reopen: true,
          });
          return message;
        }
      })();
      loadRef.current = { path, p };
      void p.finally(() => loadRef.current?.p === p && (loadRef.current = null));
      return p;
    },
    [openBytes],
  );

  const pick = useCallback(async () => {
    if (omega.isDesktop) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const path = await open({ multiple: false, directory: false, filters: [{ name: "3D models", extensions: EXTENSIONS }] });
        if (typeof path === "string") {
          upChosen.current = false;
          await openPath(path);
        }
      } catch (e) {
        const raw = (e as Error).message;
        setStatus({ kind: "error", name: "", message: `The file dialog failed: ${raw}`, title: "Couldn't show the file picker", body: "Try again. If it keeps happening, restart Omega Star.", raw });
      }
    } else fileInput.current?.click();
  }, [openPath]);

  const openFile = useCallback(
    async (f: File) => {
      upChosen.current = false;
      return openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
    },
    [openBytes],
  );

  // What this tab showed last; called once the viewer exists.
  const reopen = useRef(() => {});
  reopen.current = () => {
    if (params.path && omega.isDesktop) void openPath(params.path);
    else if (params.file)
      store
        .get<{ name: string; bytes: Uint8Array }>(storeKey)
        .then((f) => f && openBytes(f.bytes, f.name))
        .catch(() => {});
  };

  // ---------- page tools (./tools.ts) ----------
  const describe = (status: RawCadInfo["status"] = statusRef.current.kind): RawCadInfo => {
    const st = statusRef.current;
    if (status === "loading" && st.kind === "loading") return { status, name: st.name, stage: st.stage };
    const m = modelRef.current;
    const v = viewerRef.current;
    const model = m && v?.hasModel() ? modelReport(v, m.mmPerUnit, m.info, m.path) : null;
    if (status === "error" && st.kind === "error") return { status, name: st.name, error: st.message, ...model };
    return model ? { status: "ready", ...model } : { status: "empty" };
  };
  useTabApi(tab.id, "cad_info", () => describe());
  useTabApi(tab.id, "cad_load", async (a) => {
    const path = String((a as { path?: unknown } | null)?.path ?? "");
    if (!path) throw new Error("path is required");
    const cur = loadRef.current;
    let err: string | null;
    if (cur?.path === path) err = await cur.p; // already opening it (a new tab reopening its params)
    else if (modelRef.current?.path === path && statusRef.current.kind === "ready") err = null;
    else err = await openPath(path);
    if (err) throw new Error(err);
    return describe("ready");
  });

  // ---------- drag and drop ----------
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void openFile(f);
  };

  // ---------- derived ----------
  const box = useMemo(() => {
    void visTick;
    return info && viewerRef.current ? viewerRef.current.boxSizeMm() : null;
    // upAxis: the box is in model axes, unaffected
  }, [info, visTick]);

  const rows = useMemo(() => (tree ? partsTree(tree) : null), [tree]);

  const selectedName = useMemo(() => {
    if (!selected || !tree) return null;
    let found: string | null = null;
    const walk = (n: TreeNode) => {
      if (n.id === selected) found = n.name;
      else n.children.forEach(walk);
    };
    walk(tree);
    return found;
  }, [selected, tree]);

  /** "Cut along X at 1.24 m": the plane's place in the model's own coordinates. */
  const cutAt = useMemo(() => {
    void visTick;
    const v = viewerRef.current;
    const m = modelRef.current;
    if (!section || !v || !m) return null;
    const b = v.modelBox();
    if (b.isEmpty()) return null;
    return sectionOffset(b.min.toArray() as [number, number, number], b.max.toArray() as [number, number, number], section.axis, section.t) * m.mmPerUnit;
  }, [section, visTick]);

  const setView = (v: ViewName) => viewerRef.current?.setView(v);
  const ready = status.kind === "ready" && !!info;
  const hasModel = !!info;
  const isolate = (id: string | null) => viewerRef.current?.isolate(id);
  const hide = (id: string) => {
    viewerRef.current?.setVisible(id, false);
    setSelected(null);
    setVisTick((t) => t + 1);
  };
  const toggleSection = () => setSection((s) => (s ? null : { axis: upAxis === "z" ? "z" : "y", t: 0.5, flip: false }));
  const dismiss = () => setStatus(info ? { kind: "ready" } : { kind: "empty" });

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, [role=tree]") || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "escape") {
      if (measuring) setMeasuring(false);
      else setSelected(null);
    } else if (!ready) return;
    else if (k === "f") viewerRef.current?.fit("iso");
    else if (k === "m") setMeasuring((x) => !x);
    else if (k === "e") setEdges((x) => !x);
    else if (k === "1") setView("front");
    else if (k === "2") setView("top");
    else if (k === "3") setView("right");
    else if (k === "0") setView("iso");
    else return;
    e.preventDefault();
  };

  const moreItems: MenuEntry[] = [
    { label: "Views", header: true },
    ...(["front", "top", "right", "iso"] as const).map((v, i) => ({ label: `${cap(v)} view`, keys: ["1", "2", "3", "0"][i], run: () => setView(v) })),
    "sep",
    { label: projection === "perspective" ? "Flat view" : "Perspective view", run: () => setProjection((p) => (p === "perspective" ? "orthographic" : "perspective")) },
    { label: `Up axis: ${upAxis === "y" ? "Z" : "Y"} instead`, run: () => ((upChosen.current = true), setUpAxis((u) => (u === "y" ? "z" : "y"))) },
    "sep",
    { label: "Edges", note: edges ? "On" : undefined, keys: "E", run: () => setEdges((x) => !x) },
    { label: "Cut", note: section ? "On" : undefined, run: toggleSection },
    { label: "Measure", note: measuring ? "On" : undefined, keys: "M", run: () => setMeasuring((x) => !x) },
    { label: treeOpen ? "Hide parts" : "Show parts", run: () => setTreeOpen((x) => !x) },
  ];

  const sharedPath = !omega.isDesktop && params.path ? baseName(params.path) : null;

  return (
    <div ref={pageRef} className={"page cad" + (narrow ? " narrow" : "")} tabIndex={-1} onKeyDown={onKey} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div className="toolbar cad-toolbar">
        <button className="btn" onClick={pick} title={`Open a ${FORMATS} file`}>
          <FolderOpen aria-hidden /> <span className="cad-open-label">Open…</span>
        </button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0]).finally(() => (e.target.value = ""))} />
        {status.kind === "error" && status.name ? (
          // A failed open names the file that failed, not the model still drawn behind it.
          <span className="cad-file" title={status.name}>
            <span className="title">{status.name}</span>
            <span className="pill">not opened</span>
          </span>
        ) : (
          info && (
            <span className="cad-file" title={params.path || info.name}>
              <span className="title">{info.name}</span>
              <span className="pill">{info.format}</span>
            </span>
          )
        )}
        <span className="spacer" />
        {hasModel && (
          <>
            <IconButton icon={Maximize2} label="Fit to view (F)" disabled={!ready} onClick={() => viewerRef.current?.fit("iso")} className="cad-fit" />
            <div className="cad-group cad-wide" role="group" aria-label="Views">
              {(["front", "top", "right", "iso"] as const).map((v, i) => (
                <button key={v} className="btn ghost cad-view" disabled={!ready} onClick={() => setView(v)} title={`${cap(v)} view (${["1", "2", "3", "0"][i]})`}>
                  {cap(v)}
                </button>
              ))}
            </div>
            <div className="cad-group cad-wide">
              <Segmented<Projection>
                size="sm"
                label="Projection"
                value={projection}
                onChange={setProjection}
                options={[
                  { value: "perspective", label: "Perspective", hint: "Things farther away look smaller" },
                  { value: "orthographic", label: "Flat", hint: "No perspective: parallel edges stay parallel (orthographic)" },
                ]}
              />
              <label className="cad-up" title="Which of the model's axes points up">
                <span>Up:</span>
                <select
                  className="field"
                  value={upAxis}
                  disabled={!ready}
                  aria-label="Up axis"
                  onChange={(e) => {
                    upChosen.current = true;
                    setUpAxis(e.target.value as UpAxis);
                  }}
                >
                  <option value="y">Y</option>
                  <option value="z">Z</option>
                </select>
              </label>
            </div>
            <div className="cad-group cad-wide">
              <IconButton icon={Spline} label="Edges (E)" pressed={edges} disabled={!ready} onClick={() => setEdges((x) => !x)} />
              <IconButton icon={Scissors} label="Cut through the model" pressed={!!section} disabled={!ready} onClick={toggleSection} />
              <IconButton icon={Ruler} label="Measure: click two points (M)" pressed={measuring} disabled={!ready} onClick={() => setMeasuring((x) => !x)} />
              <IconButton icon={ListTree} label={treeOpen ? "Hide parts" : "Show parts"} pressed={treeOpen} disabled={!ready} onClick={() => setTreeOpen((x) => !x)} />
            </div>
            <button
              ref={moreRef}
              className="btn ghost icon cad-more"
              aria-label="More view options"
              title="More view options"
              aria-haspopup="menu"
              aria-expanded={!!menuAt}
              disabled={!ready}
              onClick={() => {
                if (menuAt) return setMenuAt(null);
                const r = moreRef.current?.getBoundingClientRect();
                if (r) setMenuAt({ x: Math.max(8, r.right - 220), y: r.bottom + 4 });
              }}
            >
              <MoreHorizontal aria-hidden />
            </button>
            {menuAt && <Menu x={menuAt.x} y={menuAt.y} items={moreItems} onClose={() => setMenuAt(null)} label="View options" />}
          </>
        )}
      </div>

      <div className="cad-body">
        {ready && treeOpen && rows && (
          <aside className="cad-tree" aria-label="Parts">
            <div className="cad-tree-head">
              <span className="cad-tree-title">
                Parts <span className="muted">({info.meshes.toLocaleString("en-US")})</span>
              </span>
              <span className="spacer" />
              <button className="btn ghost cad-mini" disabled={!selected} onClick={() => isolate(selected)} title="Show only the selected part">
                <Focus aria-hidden /> Isolate
              </button>
              <button className="btn ghost cad-mini" onClick={() => isolate(null)} title="Show every part">
                Show all
              </button>
              {narrow && (
                <button className="btn ghost icon cad-mini" onClick={() => setTreeOpen(false)} aria-label="Close parts" title="Close parts">
                  <X aria-hidden />
                </button>
              )}
            </div>
            <div className="cad-tree-body" role="tree" aria-label="Parts">
              <PartTreeRow
                row={rows}
                root={rows}
                depth={0}
                parentKey=""
                selected={selected}
                viewer={viewerRef.current}
                tick={visTick}
                onSelect={setSelected}
                onIsolate={(id) => isolate(id)}
                onToggle={() => setVisTick((t) => t + 1)}
              />
            </div>
          </aside>
        )}

        <div className={"cad-stage" + (dragging ? " drop" : "")}>
          <div ref={hostRef} className="cad-host" />

          {status.kind === "empty" && (
            <div className="empty cad-overlay">
              <div className="cad-empty">
                <Box className="cad-empty-icon" aria-hidden />
                {sharedPath ? (
                  <>
                    <h2>{sharedPath} is on someone else's computer</h2>
                    <p className="muted">This link points to a file on the computer it was opened on. Ask for a copy of the file, then open it here.</p>
                  </>
                ) : (
                  <>
                    <h2>Open a 3D model</h2>
                    <p className="muted">
                      {FORMATS}. {omega.isDesktop ? "Choose a file" : "Drop a file here or choose one"} — it stays on this computer.
                    </p>
                  </>
                )}
                <div className="cad-empty-actions">
                  <button className="btn primary" onClick={pick}>
                    <FolderOpen aria-hidden /> Open file…
                  </button>
                </div>
                {omega.isDesktop && recent.length > 0 && (
                  <section className="cad-recent" aria-label="Recent files">
                    <h3 className="cad-recent-head">Recent files</h3>
                    <ul>
                      {recent.map((r) => (
                        <li key={r.path}>
                          <button className="cad-recent-row" onClick={() => openPath(r.path)} title={r.path}>
                            <span className="cad-recent-name">{baseName(r.path)}</span>
                            <span className="cad-recent-dir muted">{dirName(r.path)}</span>
                            <When ts={r.at} className="cad-recent-when muted" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          )}

          {status.kind === "loading" && (
            <div className="cad-overlay cad-loading">
              <div className="card cad-progress" role="status">
                <LoaderCircle className="spin" aria-hidden />
                <div>
                  <div className="title">Opening {status.name}…</div>
                  <div className="muted">
                    {stageText(status.stage)} · {Math.max(0, Math.round((now - status.started) / 1000))} s
                  </div>
                </div>
                <button className="btn ghost cad-mini" onClick={() => (abortRef.current?.abort(), dismiss())}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {status.kind === "error" && (
            <div className="cad-overlay cad-loading">
              <div className="card cad-error" role="alert">
                <CircleAlert aria-hidden />
                <div className="cad-error-text">
                  <div className="title">{status.title}</div>
                  <div className="muted">{status.body}</div>
                  {status.raw && <MoreDetails>{status.raw}</MoreDetails>}
                  {status.reopen && (
                    <div className="cad-error-actions">
                      <button className="btn cad-mini" onClick={pick}>
                        <FolderOpen aria-hidden /> Open another file
                      </button>
                    </div>
                  )}
                </div>
                <button className="btn ghost icon cad-mini" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>
                  <X aria-hidden />
                </button>
              </div>
            </div>
          )}

          {dragging && (
            <div className="cad-overlay cad-dropzone">
              <div>Drop to open</div>
            </div>
          )}

          {ready && (
            <div className="cad-readout">
              {box && (
                <span className="pill" title="Size of what's showing, along the model's X × Y × Z">
                  Size {formatBox(box)}
                </span>
              )}
              <span className="pill" title={`Model details: ${info.format}, ${info.triangles.toLocaleString("en-US")} triangles`}>
                {info.meshes.toLocaleString("en-US")} {info.meshes === 1 ? "part" : "parts"}
              </span>
              {info.unitsAssumed && (
                <span className="pill warn" title="This kind of file doesn't say what unit it's in">
                  No units in file — read as millimetres
                </span>
              )}
              {selected && selectedName !== null && (
                <span className="cad-selected" role="group" aria-label="Selection">
                  <span className="cad-selected-name" title={selectedName}>
                    Selected: <b>{selectedName}</b>
                  </span>
                  <button className="btn ghost cad-mini" onClick={() => isolate(selected)}>
                    Isolate
                  </button>
                  <button className="btn ghost cad-mini" onClick={() => hide(selected)}>
                    Hide
                  </button>
                  <button className="btn ghost icon cad-mini" aria-label="Clear the selection" title="Clear the selection" onClick={() => setSelected(null)}>
                    <X aria-hidden />
                  </button>
                </span>
              )}
            </div>
          )}

          {ready && (section || measuring || measures.list.length > 0) && (
            <div className="cad-panels">
              {section && (
                <div className="card cad-panel">
                  <div className="cad-panel-head">
                    <Scissors aria-hidden /> <span className="title">Cut</span>
                    <span className="spacer" />
                    <button className="btn ghost icon cad-mini" onClick={() => setSection(null)} aria-label="Close the cut" title="Close the cut">
                      <X aria-hidden />
                    </button>
                  </div>
                  <div className="cad-cut-at" aria-live="polite">
                    Cut along {section.axis.toUpperCase()}
                    {cutAt !== null && <> at {formatLength(cutAt)}</>}
                  </div>
                  <div className="cad-seg">
                    <Segmented<Axis>
                      size="sm"
                      label="Cut along"
                      value={section.axis}
                      onChange={(a) => setSection({ ...section, axis: a })}
                      options={(["x", "y", "z"] as const).map((a) => ({ value: a, label: a.toUpperCase(), hint: AXIS_HINT[upAxis][a] }))}
                    />
                    <label className="cad-flip" title="Keep the other side">
                      <input type="checkbox" checked={section.flip} onChange={(e) => setSection({ ...section, flip: e.target.checked })} /> Flip
                    </label>
                  </div>
                  <input
                    className="cad-slider"
                    type="range"
                    min={0}
                    max={1000}
                    value={Math.round(section.t * 1000)}
                    onChange={(e) => setSection({ ...section, t: Number(e.target.value) / 1000 })}
                    aria-label="Where to cut"
                    aria-valuetext={cutAt !== null ? formatLength(cutAt) : undefined}
                  />
                </div>
              )}
              {(measuring || measures.list.length > 0) && (
                <div className="card cad-panel">
                  <div className="cad-panel-head">
                    <Ruler aria-hidden /> <span className="title">Measure</span>
                    <span className="spacer" />
                    {measures.list.length > 0 && (
                      <button className="btn ghost cad-mini" onClick={() => viewerRef.current?.clearMeasurements()}>
                        Clear
                      </button>
                    )}
                  </div>
                  {measuring && (
                    <div className="muted cad-note">
                      {measures.pending ? "Click the second point." : measures.list.length ? "Click two more points to measure again." : "Click a point on a surface."}
                    </div>
                  )}
                  {measures.list.map((m, i) => (
                    <div key={i} className="cad-measure">
                      <span className="cad-dist">{formatLength(m.distance)}</span>
                      <span className="muted">{formatDeltas(m)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The model for page tools: sizes in mm in the model's axes (as the readout), with the tree. */
function modelReport(v: Viewer, mmPerUnit: number, info: ModelInfo, path?: string): RawCadModel {
  const t = v.tree();
  const root = t ? v.object(t.id) : null;
  const toModel = new Matrix4();
  if (root?.parent) toModel.copy(root.parent.matrixWorld).invert(); // undo the Z-up turn
  const mm = (p: Vector3): [number, number, number] => [p.x * mmPerUnit, p.y * mmPerUnit, p.z * mmPerUnit];
  // Each node's box in scene units (hidden parts included), its children's folded in.
  const walk = (n: TreeNode): { node: RawCadNode; box: Box3 } => {
    const box = new Box3();
    let triangles = 0;
    const mesh = v.object(n.id) as Mesh | null;
    if (mesh?.isMesh && mesh.geometry) {
      const g = mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox) box.union(g.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(toModel, mesh.matrixWorld)));
      triangles = Math.round((g.index?.count ?? g.attributes.position?.count ?? 0) / 3);
    }
    const children = n.children.map(walk);
    for (const c of children) box.union(c.box);
    const node = { name: n.name, mesh: n.mesh, triangles, box: box.isEmpty() ? null : { min: mm(box.min), max: mm(box.max) }, children: children.map((c) => c.node) };
    return { node, box };
  };
  const tree = t ? walk(t).node : null;
  return {
    name: info.name,
    path,
    format: info.format,
    unitsAssumed: info.unitsAssumed,
    meshes: info.meshes,
    triangles: info.triangles,
    box: tree?.box ?? null,
    visibleSize: v.boxSizeMm(),
    tree,
  };
}

function cap(s: string) {
  return s === "iso" ? "Iso" : s[0].toUpperCase() + s.slice(1);
}

function joinPath(dir: string, rel: string) {
  if (!dir) return rel;
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]$/, "") + sep + rel.replace(/^\.\//, "").replace(/[\\/]/g, sep);
}

/** Move focus among the tree's rows (↑ ↓ Home End), the WAI-ARIA tree pattern. */
function focusRow(from: HTMLElement, how: "next" | "prev" | "first" | "last" | { key: string }) {
  const tree = from.closest("[role=tree]");
  if (!tree) return;
  const rows = Array.from(tree.querySelectorAll<HTMLElement>("[role=treeitem]"));
  let to: HTMLElement | undefined;
  if (typeof how === "object") to = rows.find((r) => r.dataset.key === how.key);
  else if (how === "first") to = rows[0];
  else if (how === "last") to = rows[rows.length - 1];
  else to = rows[rows.indexOf(from) + (how === "next" ? 1 : -1)];
  to?.focus();
}

function PartTreeRow(props: {
  row: PartRow;
  root: PartRow;
  depth: number;
  parentKey: string;
  selected: string | null;
  viewer: Viewer | null;
  tick: number;
  onSelect(id: string | null): void;
  onIsolate(id: string): void;
  onToggle(): void;
}) {
  const { row, root, depth, selected, viewer } = props;
  const [open, setOpen] = useState(depth < 1);
  const ref = useRef<HTMLDivElement>(null);
  const kids = row.children;
  const isSel = !row.copies && !!selected && row.ids.includes(selected);
  // Open the branch that holds the selection, and bring the selected row into view.
  useEffect(() => {
    if (!selected) return;
    if (pathTo(root, selected).includes(row.key)) setOpen(true);
    if (isSel) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected, root, row.key, isSel]);
  const members = row.copies ?? [row.id];
  const vis = members.some((id) => viewer?.isVisible(id) ?? true);
  const setVis = (v: boolean) => {
    for (const id of members) viewer?.setVisible(id, v);
    props.onToggle();
  };
  const activate = () => (row.copies ? setOpen((o) => !o) : props.onSelect(isSel ? null : row.id));

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const el = e.currentTarget;
    const k = e.key;
    if (k === "ArrowDown") focusRow(el, "next");
    else if (k === "ArrowUp") focusRow(el, "prev");
    else if (k === "Home") focusRow(el, "first");
    else if (k === "End") focusRow(el, "last");
    else if (k === "ArrowRight") {
      if (kids.length && !open) setOpen(true);
      else if (kids.length) focusRow(el, "next");
    } else if (k === "ArrowLeft") {
      if (kids.length && open) setOpen(false);
      else if (props.parentKey) focusRow(el, { key: props.parentKey });
    } else if (k === "Enter" || k === " ") activate();
    else if (k.toLowerCase() === "h") setVis(!vis);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const label = row.copies ? `${row.name} ×${row.copies.length}` : row.name;
  return (
    <>
      <div
        ref={ref}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={isSel}
        aria-expanded={kids.length ? open : undefined}
        tabIndex={isSel || depth === 0 ? 0 : -1}
        data-key={row.key}
        className={"cad-row" + (isSel ? " sel" : "") + (vis ? "" : " hidden")}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={activate}
        onDoubleClick={() => !row.copies && props.onIsolate(row.id)}
        onKeyDown={onKey}
        title={row.path ?? label}
      >
        <span className="cad-caret" aria-hidden onClick={(e) => (e.stopPropagation(), setOpen((o) => !o))}>
          {kids.length > 0 ? open ? <ChevronDown /> : <ChevronRight /> : null}
        </span>
        <span className="cad-name">{label}</span>
        {kids.length > 0 && (
          <span className="cad-count" title={partsInside(row)}>
            {row.parts}
          </span>
        )}
        <button
          className="cad-eye"
          tabIndex={-1}
          aria-label={`${vis ? "Hide" : "Show"} ${label}`}
          aria-pressed={!vis}
          title={`${vis ? "Hide" : "Show"} (H)`}
          onClick={(e) => {
            e.stopPropagation();
            setVis(!vis);
          }}
        >
          {vis ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        </button>
      </div>
      {open && kids.map((c) => <PartTreeRow key={c.key} {...props} row={c} depth={depth + 1} parentKey={row.key} />)}
    </>
  );
}
