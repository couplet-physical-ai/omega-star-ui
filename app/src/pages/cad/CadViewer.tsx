// CAD viewer page (cad.viewer): STEP / IGES / BREP through OpenCascade in a worker, STL / glTF /
// OBJ through three.js. Orbit, standard views, ortho, edges, section, measure, assembly tree.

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
  Ruler,
  Scissors,
  Sparkles,
  Spline,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Box3, Matrix4, type Mesh, type Vector3 } from "three";
import { omega } from "../../omega";
import { useTabApi } from "../../omega/bridge";
import { store } from "../../omega/store";
import type { PageProps } from "../types";
import { ACCEPT, baseName, detectFormat, dirName, EXTENSIONS, formatInfo } from "./formats";
import { loadModel } from "./loaders";
import { formatBox, formatMm, type Axis, type Measurement, type ViewName } from "./measure";
import { buildSample, SAMPLE_NAME } from "./sample";
import type { RawCadInfo, RawCadModel, RawCadNode } from "./tools";
import { Viewer, type Projection, type TreeNode, type UpAxis } from "./viewer";
import "./CadViewer.css";

type Status =
  | { kind: "empty" }
  | { kind: "loading"; name: string; stage: string; started: number }
  | { kind: "error"; name: string; message: string }
  | { kind: "ready" };

interface ModelInfo {
  name: string;
  format: string;
  meshes: number;
  triangles: number;
  unitsAssumed: boolean;
}

const MAX_STORED = 64 * 1024 * 1024; // browser: keep the last file for reopen if it is under this

export default function CadViewer({ tab, setParams, setTitle, visible }: PageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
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
  const [projection, setProjection] = useState<Projection>("perspective");
  const [edges, setEdges] = useState(false);
  const [section, setSection] = useState<{ axis: Axis; t: number; flip: boolean } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measures, setMeasures] = useState<{ list: Measurement[]; pending: boolean }>({ list: [], pending: false });
  const [upAxis, setUpAxis] = useState<UpAxis>(params.up === "z" ? "z" : "y");
  const upRef = useRef(upAxis);
  upRef.current = upAxis;
  const [dragging, setDragging] = useState(false);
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
      setStatus({ kind: "error", name: "", message: `3D is unavailable here: ${(e as Error).message}` });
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

  // ---------- opening ----------
  const openBytes = useCallback(
    async (bytes: Uint8Array, name: string, path?: string): Promise<string | null> => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const fmt = detectFormat(name, bytes);
      setStatus({ kind: "loading", name: baseName(name), stage: "Reading…", started: Date.now() });
      try {
        const m = await loadModel(bytes, name, {
          signal: ac.signal,
          onStage: (stage) => !ac.signal.aborted && setStatus({ kind: "loading", name: baseName(name), stage, started: Date.now() }),
          resolve: path && omega.isDesktop ? (rel) => omega.readFile(joinPath(dirName(path), rel)) : undefined,
        });
        if (ac.signal.aborted) return "the load was cancelled";
        showModel(m.object, m.mmPerUnit, {
          name: baseName(name),
          format: formatInfo(m.format).label,
          meshes: m.stats.meshes,
          triangles: m.stats.triangles,
          unitsAssumed: m.unitsAssumed,
        });
        if (modelRef.current) modelRef.current.path = path;
        if (path) cb.current.setParams({ path, sample: "" });
        else {
          cb.current.setParams({ path: "", file: baseName(name), sample: "" });
          if (bytes.byteLength <= MAX_STORED) store.set(storeKey, { name: baseName(name), bytes }).catch(() => {});
        }
        return null;
      } catch (e) {
        if (ac.signal.aborted || (e as Error).name === "AbortError") return "the load was cancelled";
        const message = (e as Error).message + (fmt ? "" : ` Supported: ${EXTENSIONS.map((x) => "." + x).join(" ")}`);
        setStatus({ kind: "error", name: baseName(name), message });
        return message;
      }
    },
    [showModel, storeKey],
  );

  const openPath = useCallback(
    (path: string) => {
      setStatus({ kind: "loading", name: baseName(path), stage: "Reading file…", started: Date.now() });
      const p = (async () => {
        try {
          const bytes = await omega.readFile(path);
          return await openBytes(bytes, path, path);
        } catch (e) {
          const message = `Could not read ${path}: ${(e as Error).message}`;
          setStatus({ kind: "error", name: baseName(path), message });
          return message;
        }
      })();
      loadRef.current = { path, p };
      void p.finally(() => loadRef.current?.p === p && (loadRef.current = null));
      return p;
    },
    [openBytes],
  );

  const openSample = useCallback(() => {
    abortRef.current?.abort();
    const obj = buildSample();
    let meshes = 0;
    let triangles = 0;
    obj.traverse((o) => {
      const m = o as import("three").Mesh;
      if (m.isMesh) {
        meshes++;
        triangles += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
      }
    });
    showModel(obj, 1, { name: SAMPLE_NAME, format: "Procedural", meshes, triangles: Math.round(triangles), unitsAssumed: false });
    if (modelRef.current) modelRef.current.path = undefined;
    cb.current.setParams({ sample: "1", path: "", file: "" });
  }, [showModel]);

  const pick = useCallback(async () => {
    if (omega.isDesktop) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const path = await open({ multiple: false, directory: false, filters: [{ name: "CAD and meshes", extensions: EXTENSIONS }] });
        if (typeof path === "string") await openPath(path);
      } catch (e) {
        setStatus({ kind: "error", name: "", message: `The file dialog failed: ${(e as Error).message}` });
      }
    } else fileInput.current?.click();
  }, [openPath]);

  const openFile = useCallback(
    async (f: File) => openBytes(new Uint8Array(await f.arrayBuffer()), f.name),
    [openBytes],
  );

  // What this tab showed last; called once the viewer exists.
  const reopen = useRef(() => {});
  reopen.current = () => {
    if (params.path && omega.isDesktop) void openPath(params.path);
    else if (params.sample === "1") openSample();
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

  const parents = useMemo(() => {
    const m = new Map<string, string>();
    const walk = (n: TreeNode) => n.children.forEach((c) => (m.set(c.id, n.id), walk(c)));
    if (tree) walk(tree);
    return m;
  }, [tree]);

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

  const setView = (v: ViewName) => viewerRef.current?.setView(v);
  const ready = status.kind === "ready" && !!info;

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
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

  return (
    <div className="page cad" tabIndex={-1} onKeyDown={onKey} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div className="toolbar cad-toolbar">
        <button className="btn" onClick={pick} title="Open a STEP, IGES, BREP, STL, glTF or OBJ file">
          <FolderOpen /> Open…
        </button>
        <button className="btn ghost" onClick={openSample} title="A procedural sample assembly">
          <Sparkles /> Sample
        </button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0]).finally(() => (e.target.value = ""))} />
        {info && (
          <span className="cad-file" title={params.path || info.name}>
            <span className="title">{info.name}</span>
            <span className="pill">{info.format}</span>
          </span>
        )}
        <span className="spacer" />
        <div className="cad-group" aria-label="Views">
          <button className="btn icon ghost" disabled={!ready} onClick={() => viewerRef.current?.fit("iso")} title="Fit to view (F)">
            <Maximize2 />
          </button>
          {(["front", "top", "right", "iso"] as const).map((v, i) => (
            <button key={v} className="btn ghost cad-view" disabled={!ready} onClick={() => setView(v)} title={`${cap(v)} view (${["1", "2", "3", "0"][i]})`}>
              {cap(v)}
            </button>
          ))}
        </div>
        <div className="cad-group">
          <button
            className={"btn ghost" + (projection === "orthographic" ? " on" : "")}
            disabled={!ready}
            onClick={() => setProjection((p) => (p === "perspective" ? "orthographic" : "perspective"))}
            title="Perspective / orthographic"
          >
            <Box /> {projection === "perspective" ? "Persp" : "Ortho"}
          </button>
          <button className={"btn ghost" + (upAxis === "z" ? " on" : "")} disabled={!ready} onClick={() => setUpAxis((u) => (u === "y" ? "z" : "y"))} title="Which model axis points up">
            {upAxis.toUpperCase()} up
          </button>
        </div>
        <div className="cad-group">
          <button className={"btn icon ghost" + (edges ? " on" : "")} disabled={!ready} onClick={() => setEdges((x) => !x)} title="Edges (E)">
            <Spline />
          </button>
          <button
            className={"btn icon ghost" + (section ? " on" : "")}
            disabled={!ready}
            onClick={() => setSection((s) => (s ? null : { axis: "x", t: 0.5, flip: false }))}
            title="Section plane"
          >
            <Scissors />
          </button>
          <button className={"btn icon ghost" + (measuring ? " on" : "")} disabled={!ready} onClick={() => setMeasuring((x) => !x)} title="Measure: click two points (M)">
            <Ruler />
          </button>
          <button className={"btn icon ghost" + (treeOpen ? " on" : "")} disabled={!ready} onClick={() => setTreeOpen((x) => !x)} title="Assembly tree">
            <ListTree />
          </button>
        </div>
      </div>

      <div className="cad-body">
        {ready && treeOpen && tree && (
          <aside className="cad-tree">
            <div className="cad-tree-head">
              <span className="eyebrow">Assembly</span>
              <span className="spacer" />
              <button className="btn ghost cad-mini" disabled={!selected} onClick={() => viewerRef.current?.isolate(selected)} title="Show only the selection">
                <Focus /> Isolate
              </button>
              <button className="btn ghost cad-mini" onClick={() => viewerRef.current?.isolate(null)} title="Show everything">
                Show all
              </button>
            </div>
            <div className="cad-tree-body">
              <TreeRow
                node={tree}
                depth={0}
                selected={selected}
                parents={parents}
                viewer={viewerRef.current}
                tick={visTick}
                onSelect={setSelected}
                onIsolate={(id) => viewerRef.current?.isolate(id)}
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
                <Box className="cad-empty-icon" />
                <h2>Open a CAD file</h2>
                <p className="muted">
                  STEP, IGES and BREP are tessellated by OpenCascade on this machine; STL, glTF and OBJ open directly.
                  {omega.isDesktop ? "" : " Or drop a file here."}
                </p>
                <div className="cad-empty-actions">
                  <button className="btn primary" onClick={pick}>
                    <FolderOpen /> Open file…
                  </button>
                  <button className="btn" onClick={openSample}>
                    <Sparkles /> Open sample
                  </button>
                </div>
                <p className="muted cad-hint mono">{EXTENSIONS.map((x) => "." + x).join("  ")}</p>
              </div>
            </div>
          )}

          {status.kind === "loading" && (
            <div className="cad-overlay cad-loading">
              <div className="card cad-progress">
                <LoaderCircle className="spin" />
                <div>
                  <div className="title">{status.name}</div>
                  <div className="muted">
                    {status.stage} <span className="mono">{((now - status.started) / 1000).toFixed(1)} s</span>
                  </div>
                </div>
                <button className="btn ghost icon" title="Cancel" onClick={() => (abortRef.current?.abort(), setStatus(info ? { kind: "ready" } : { kind: "empty" }))}>
                  <X />
                </button>
              </div>
            </div>
          )}

          {status.kind === "error" && (
            <div className="cad-overlay cad-loading">
              <div className="card cad-error">
                <CircleAlert />
                <div>
                  <div className="title">{status.name ? `Couldn't open ${status.name}` : "Something went wrong"}</div>
                  <div className="muted">{status.message}</div>
                </div>
                <button className="btn ghost icon" title="Dismiss" onClick={() => setStatus(info ? { kind: "ready" } : { kind: "empty" })}>
                  <X />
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
                <span className="pill mono" title="Bounding box of what is visible, in the model's X × Y × Z">
                  {formatBox(box)}
                </span>
              )}
              <span className="pill">
                {info.meshes.toLocaleString()} bodies · {info.triangles.toLocaleString()} triangles
              </span>
              {info.unitsAssumed && <span className="pill warn" title="This format carries no units">units assumed mm</span>}
              {selectedName && (
                <span className="pill accent" title="Selected">
                  {selectedName}
                </span>
              )}
            </div>
          )}

          {ready && (section || measuring || measures.list.length > 0) && (
            <div className="cad-panels">
              {section && (
                <div className="card cad-panel">
                  <div className="cad-panel-head">
                    <Scissors /> <span className="title">Section</span>
                    <span className="spacer" />
                    <button className="btn ghost icon cad-mini" onClick={() => setSection(null)} title="Close">
                      <X />
                    </button>
                  </div>
                  <div className="cad-seg">
                    {(["x", "y", "z"] as const).map((a) => (
                      <button key={a} className={"btn" + (section.axis === a ? " on" : "")} onClick={() => setSection({ ...section, axis: a })}>
                        {a.toUpperCase()}
                      </button>
                    ))}
                    <label className="cad-flip">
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
                    aria-label="Section position"
                  />
                </div>
              )}
              {(measuring || measures.list.length > 0) && (
                <div className="card cad-panel">
                  <div className="cad-panel-head">
                    <Ruler /> <span className="title">Measure</span>
                    <span className="spacer" />
                    {measures.list.length > 0 && (
                      <button className="btn ghost cad-mini" onClick={() => viewerRef.current?.clearMeasurements()}>
                        Clear
                      </button>
                    )}
                  </div>
                  {measuring && <div className="muted cad-note">{measures.pending ? "Click the second point." : "Click a point on a surface."}</div>}
                  {measures.list.map((m, i) => (
                    <div key={i} className="cad-measure">
                      <span className="mono cad-dist">{formatMm(m.distance)}</span>
                      <span className="mono muted">
                        Δx {formatMm(m.dx).replace(" mm", "")} · Δy {formatMm(m.dy).replace(" mm", "")} · Δz {formatMm(m.dz).replace(" mm", "")}
                      </span>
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

function TreeRow(props: {
  node: TreeNode;
  depth: number;
  selected: string | null;
  parents: Map<string, string>;
  viewer: Viewer | null;
  tick: number;
  onSelect(id: string | null): void;
  onIsolate(id: string): void;
  onToggle(): void;
}) {
  const { node, depth, selected, parents, viewer } = props;
  const [open, setOpen] = useState(depth < 2);
  const rowRef = useRef<HTMLDivElement>(null);
  // Open the branch that holds the selection, and bring the selected row into view.
  useEffect(() => {
    if (!selected) return;
    for (let p = parents.get(selected); p; p = parents.get(p)) if (p === node.id) setOpen(true);
    if (selected === node.id) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected, parents, node.id]);
  const vis = viewer?.isVisible(node.id) ?? true;
  const kids = node.children;
  return (
    <>
      <div
        ref={rowRef}
        className={"cad-row" + (selected === node.id ? " sel" : "") + (vis ? "" : " hidden")}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={() => props.onSelect(selected === node.id ? null : node.id)}
        onDoubleClick={() => props.onIsolate(node.id)}
        title={node.name}
      >
        <span className="cad-caret" onClick={(e) => (e.stopPropagation(), setOpen((o) => !o))}>
          {kids.length > 0 ? open ? <ChevronDown /> : <ChevronRight /> : null}
        </span>
        <span className="cad-name">{node.name}</span>
        {kids.length > 0 && <span className="cad-count">{kids.length}</span>}
        <button
          className="cad-eye"
          title={vis ? "Hide" : "Show"}
          onClick={(e) => {
            e.stopPropagation();
            viewer?.setVisible(node.id, !vis);
            props.onToggle();
          }}
        >
          {vis ? <Eye /> : <EyeOff />}
        </button>
      </div>
      {open && kids.map((c) => <TreeRow key={c.id} {...props} node={c} depth={depth + 1} />)}
    </>
  );
}
