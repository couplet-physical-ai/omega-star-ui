// The CAD viewer's renderer: a framework-free three.js view (WebGL2 only, so it behaves the
// same in WKWebView and WebView2). CadViewer.tsx drives it; the Orb page reuses it for its
// world-graph preview.
//
// Renders on demand (only when something changed) and not at all while the tab is hidden.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { AXIS_INDEX, fitDistance, formatLength, gridStep, measure, sectionOffset, VIEWS, type Axis, type Measurement, type Vec3, type ViewName } from "./measure";

export type Projection = "perspective" | "orthographic";
export type UpAxis = "y" | "z";

export interface Section {
  axis: Axis;
  /** 0..1 along the model's box on that axis */
  t: number;
  /** keep the other side */
  flip: boolean;
}

export interface TreeNode {
  id: string;
  name: string;
  mesh: boolean;
  children: TreeNode[];
}

export interface ViewerEvents {
  onSelect?(id: string | null): void;
  onMeasure?(list: Measurement[], pending: boolean): void;
  /** Visibility changed from inside the viewer (isolate / show all). */
  onVisibility?(): void;
}

const HELPER = "omegaHelper";
const isHelper = (o: THREE.Object3D) => !!o.userData[HELPER];
const tag = <T extends THREE.Object3D>(o: T): T => {
  o.userData[HELPER] = true;
  return o;
};
const materials = (m: THREE.Mesh): THREE.Material[] => (Array.isArray(m.material) ? m.material : [m.material]);

/** Lines fade out toward the grid's edge, so the floor reads as a floor and not a fence. */
function fadeWithDistance(m: THREE.LineBasicMaterial, half: number) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFadeR = { value: half };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vGridXZ;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvGridXZ = position.xz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGridXZ;\nuniform float uFadeR;")
      .replace("#include <opaque_fragment>", "#include <opaque_fragment>\ngl_FragColor.a *= 1.0 - smoothstep(uFadeR * 0.35, uFadeR, length(vGridXZ));");
  };
}

function cssColor(el: HTMLElement, name: string, fallback: string): THREE.Color {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  try {
    return new THREE.Color(v || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private labels: CSS2DRenderer;
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget;
  private root = new THREE.Group(); // holds the model; rotated for Z-up files
  private helpers = new THREE.Group();
  private grid: THREE.GridHelper | null = null;
  private ground: THREE.Mesh;
  private key: THREE.DirectionalLight;
  private model: THREE.Object3D | null = null;
  private byId = new Map<string, THREE.Object3D>();
  private mmPerUnit = 1;
  private upAxis: UpAxis = "y";
  private edgesOn = false;
  private section: Section | null = null;
  private plane = new THREE.Plane();
  private capMat: THREE.MeshBasicMaterial;
  private selected: THREE.Object3D | null = null;
  private measureMode = false;
  private picks: THREE.Vector3[] = [];
  private measurements: { a: THREE.Vector3; b: THREE.Vector3; m: Measurement; objs: THREE.Object3D[] }[] = [];
  private pendingDot: CSS2DObject | null = null;
  private dirty = true;
  private active = true;
  private raf = 0;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number; ms: number } | null = null;
  private ro: ResizeObserver;
  private media: MediaQueryList | null;
  private down: { x: number; y: number; t: number } | null = null;
  private disposed = false;
  private readonly container: HTMLElement;
  private readonly events: ViewerEvents;

  constructor(container: HTMLElement, events: ViewerEvents = {}) {
    this.container = container;
    this.events = events;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!r.capabilities.isWebGL2) throw new Error("This viewer needs WebGL2.");
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.setClearColor(0x000000, 0);
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap; // soft via shadow.radius (PCFSoft is gone in r186)
    r.localClippingEnabled = true;
    r.domElement.className = "cad-canvas";
    container.appendChild(r.domElement);
    this.renderer = r;

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = "cad-labels";
    container.appendChild(this.labels.domElement);

    this.pmrem = new THREE.PMREMGenerator(r);
    const room = new RoomEnvironment();
    this.envTarget = this.pmrem.fromScene(room, 0.04);
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        materials(m).forEach((x) => x.dispose());
      }
    });
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.55;

    this.persp = new THREE.PerspectiveCamera(35, 1, 0.1, 1e6);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.camera = this.persp;
    this.persp.position.set(300, 250, 300);

    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.tween = null));

    // Studio: sky/ground fill, one soft key with a shadow, a rim; a shadow-catcher ground.
    const hemi = tag(new THREE.HemisphereLight(0xffffff, 0x8d8f96, 1.1));
    this.key = tag(new THREE.DirectionalLight(0xffffff, 1.9));
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0005;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 4;
    const rim = tag(new THREE.DirectionalLight(0xffffff, 0.55));
    rim.position.set(-1, 0.6, -1.2);
    this.ground = tag(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16, depthWrite: false })));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -1;
    this.helpers.add(hemi, this.key, this.key.target, rim, this.ground);
    tag(this.helpers);
    this.scene.add(this.helpers, this.root);

    this.capMat = new THREE.MeshBasicMaterial({
      color: 0xe0874a,
      side: THREE.BackSide,
      clippingPlanes: [this.plane],
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    this.media?.addEventListener("change", this.onTheme);
    addEventListener("omega:theme", this.onTheme); // Settings › Look changed the theme

    r.domElement.addEventListener("pointerdown", this.onDown);
    r.domElement.addEventListener("pointerup", this.onUp);
    this.resize();
    this.loop();
  }

  // ---------- model ----------

  /** Replace the model. `mmPerUnit` converts scene units to mm for readouts. */
  setModel(obj: THREE.Object3D | null, mmPerUnit = 1, opts: { upAxis?: UpAxis; view?: ViewName } = {}) {
    this.clearMeasurements();
    this.selected = null;
    if (this.model) {
      this.root.remove(this.model);
      disposeObject(this.model);
    }
    this.model = obj;
    this.mmPerUnit = mmPerUnit;
    this.byId.clear();
    if (obj) {
      obj.traverse((o) => {
        this.byId.set(o.uuid, o);
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          // userData.flat: decals and overlays (zones, markers) neither cast nor catch shadows
          m.castShadow = !m.userData.flat;
          m.receiveShadow = !m.userData.flat;
          for (const mat of materials(m)) mat.userData.side ??= mat.side;
        }
      });
      this.root.add(obj);
    }
    this.upAxis = opts.upAxis ?? "y";
    this.root.rotation.set(this.upAxis === "z" ? -Math.PI / 2 : 0, 0, 0);
    this.root.updateMatrixWorld(true);
    if (this.edgesOn) this.applyEdges(true);
    this.applySection();
    this.updateStage();
    this.fit(opts.view ?? "iso", false);
  }

  hasModel() {
    return !!this.model;
  }

  setUpAxis(up: UpAxis) {
    if (up === this.upAxis) return;
    this.upAxis = up;
    this.root.rotation.set(up === "z" ? -Math.PI / 2 : 0, 0, 0);
    this.root.updateMatrixWorld(true);
    this.clearMeasurements();
    this.applySection();
    this.updateStage();
    this.fit("iso", false);
  }

  /** The model's tree (helpers left out). */
  tree(): TreeNode | null {
    const walk = (o: THREE.Object3D): TreeNode => ({
      id: o.uuid,
      name: o.name || ((o as THREE.Mesh).isMesh ? "Body" : "Group"),
      mesh: !!(o as THREE.Mesh).isMesh,
      children: o.children.filter((c) => !isHelper(c)).map(walk),
    });
    return this.model ? walk(this.model) : null;
  }

  /** The scene object behind a tree / pick id. */
  object(id: string): THREE.Object3D | null {
    return this.byId.get(id) ?? null;
  }

  isVisible(id: string) {
    return this.byId.get(id)?.visible ?? false;
  }

  setVisible(id: string, v: boolean) {
    const o = this.byId.get(id);
    if (!o) return;
    o.visible = v;
    this.updateStage(false);
    this.dirty = true;
  }

  /** Show only `id` (and what it contains); null shows everything. */
  isolate(id: string | null) {
    if (!this.model) return;
    const target = id ? this.byId.get(id) : null;
    const keep = new Set<THREE.Object3D>();
    if (target) {
      target.traverse((o) => keep.add(o));
      target.traverseAncestors((o) => keep.add(o));
    }
    this.model.traverse((o) => {
      if (isHelper(o)) return;
      o.visible = !target || keep.has(o);
    });
    this.updateStage(false);
    this.events.onVisibility?.();
    if (target) this.fitObject(target);
    else this.dirty = true;
  }

  select(id: string | null) {
    const next = id ? (this.byId.get(id) ?? null) : null;
    if (next === this.selected) return;
    if (this.selected) this.highlight(this.selected, false);
    this.selected = next;
    if (next) this.highlight(next, true);
    this.dirty = true;
  }

  private highlight(o: THREE.Object3D, on: boolean) {
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || isHelper(m)) return;
      for (const mat of materials(m)) {
        const e = (mat as THREE.MeshStandardMaterial).emissive;
        if (!e) continue;
        if (on) {
          mat.userData.emissive ??= e.getHex();
          e.setHex(0xff7212);
          (mat as THREE.MeshStandardMaterial).emissiveIntensity = 0.35;
        } else if (mat.userData.emissive !== undefined) {
          e.setHex(mat.userData.emissive);
          (mat as THREE.MeshStandardMaterial).emissiveIntensity = 1;
        }
      }
    });
  }

  // ---------- box / readouts ----------

  /** The visible model's box in the model's own axes (before the Z-up turn), scene units. */
  modelBox(): THREE.Box3 {
    const box = new THREE.Box3();
    if (!this.model) return box;
    const rot = this.root.rotation.x;
    this.root.rotation.x = 0;
    this.root.updateMatrixWorld(true);
    this.expandVisible(box, this.model);
    this.root.rotation.x = rot;
    this.root.updateMatrixWorld(true);
    return box;
  }

  /** Bounding box size of what is visible, mm, in the model's axes. */
  boxSizeMm(): Vec3 | null {
    const b = this.modelBox();
    if (b.isEmpty()) return null;
    const s = b.getSize(new THREE.Vector3()).multiplyScalar(this.mmPerUnit);
    return [s.x, s.y, s.z];
  }

  private worldBox(): THREE.Box3 {
    const box = new THREE.Box3();
    if (this.model) this.expandVisible(box, this.model);
    return box;
  }

  private expandVisible(box: THREE.Box3, o: THREE.Object3D) {
    if (!o.visible || isHelper(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      const g = m.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox && !g.boundingBox.isEmpty()) box.union(g.boundingBox.clone().applyMatrix4(m.matrixWorld));
    }
    for (const c of o.children) this.expandVisible(box, c);
  }

  /** Ground, grid and shadow camera follow the model. */
  private updateStage(regrid = true) {
    const box = this.worldBox();
    if (box.isEmpty()) {
      this.ground.visible = false;
      if (this.grid) this.grid.visible = false;
      this.dirty = true;
      return;
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 1e-6);
    const y = box.min.y - radius * 0.002;
    this.ground.visible = true;
    this.ground.position.set(center.x, y, center.z);
    this.ground.scale.setScalar(radius * 12);
    if (regrid || !this.grid) {
      if (this.grid) {
        this.helpers.remove(this.grid);
        this.grid.geometry.dispose();
        (this.grid.material as THREE.Material).dispose();
      }
      const step = gridStep(Math.max(size.x, size.z) * 1.0);
      const cells = Math.max(10, Math.min(80, Math.ceil((radius * 4) / step)));
      // Dark: thin white lines at low opacity, not the near-white theme lines that fought the model.
      const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && !!this.media?.matches);
      const ink = dark ? new THREE.Color(1, 1, 1) : cssColor(this.container, "--line-2", "#c9ccd2");
      const ink2 = dark ? new THREE.Color(1, 1, 1) : cssColor(this.container, "--line", "#e3e5e9");
      this.grid = tag(new THREE.GridHelper(step * cells, cells, ink, ink2));
      const gm = this.grid.material as THREE.LineBasicMaterial;
      gm.transparent = true;
      gm.opacity = dark ? 0.12 : 0.7;
      gm.depthWrite = false;
      fadeWithDistance(gm, (step * cells) / 2);
      this.helpers.add(this.grid);
    }
    this.grid!.visible = true;
    this.grid!.position.set(center.x, y, center.z);
    const k = this.key;
    k.target.position.copy(center);
    k.position.copy(center).add(new THREE.Vector3(0.6, 1.4, 0.8).normalize().multiplyScalar(radius * 3));
    const sc = k.shadow.camera;
    sc.left = sc.bottom = -radius * 1.3;
    sc.right = sc.top = radius * 1.3;
    sc.near = radius * 0.1;
    sc.far = radius * 6;
    sc.updateProjectionMatrix();
    k.target.updateMatrixWorld();
    this.persp.near = radius / 200;
    this.persp.far = radius * 200;
    this.persp.updateProjectionMatrix();
    this.dirty = true;
  }

  private onTheme = () => this.updateStage(true);

  // ---------- camera ----------

  setProjection(p: Projection) {
    const want = p === "orthographic" ? this.ortho : this.persp;
    if (want === this.camera) return;
    const target = this.controls.target;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    if (want === this.ortho) {
      const dist = this.persp.position.distanceTo(target);
      const halfH = dist * tanHalf;
      this.ortho.position.copy(this.persp.position);
      this.ortho.quaternion.copy(this.persp.quaternion);
      this.setOrthoFrustum(halfH);
      this.ortho.zoom = 1;
    } else {
      const halfH = (this.ortho.top - this.ortho.bottom) / 2 / this.ortho.zoom;
      const dist = halfH / tanHalf;
      const dir = this.ortho.position.clone().sub(target).normalize();
      this.persp.position.copy(target).addScaledVector(dir, dist);
      this.persp.quaternion.copy(this.ortho.quaternion);
    }
    want.updateProjectionMatrix();
    this.camera = want;
    this.controls.object = want;
    this.controls.update();
    this.dirty = true;
  }

  get projection(): Projection {
    return this.camera === this.ortho ? "orthographic" : "perspective";
  }

  private setOrthoFrustum(halfH: number) {
    const aspect = this.aspect();
    this.ortho.left = -halfH * aspect;
    this.ortho.right = halfH * aspect;
    this.ortho.top = halfH;
    this.ortho.bottom = -halfH;
    this.ortho.updateProjectionMatrix();
  }

  private aspect() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    return w / h;
  }

  /** Frame the visible model from a standard view. */
  fit(view: ViewName = "iso", animate = true) {
    const box = this.worldBox();
    if (box.isEmpty()) return;
    this.frameBox(box, VIEWS[view], animate);
  }

  private fitObject(o: THREE.Object3D) {
    const box = new THREE.Box3();
    this.expandVisible(box, o);
    if (box.isEmpty()) return;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.frameBox(box, [dir.x, dir.y, dir.z], true);
  }

  /** Same framing, another direction (the view buttons). */
  setView(view: ViewName) {
    this.fit(view, true);
  }

  private frameBox(box: THREE.Box3, dirArr: Vec3, animate: boolean) {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 1e-6);
    const dir = new THREE.Vector3(...dirArr);
    if (Math.abs(dir.y) > 0.999) dir.z += 1e-3; // top/bottom: keep OrbitControls off its pole
    dir.normalize();
    const aspect = this.aspect();
    const dist = fitDistance(r, this.persp.fov, aspect);
    const to = sphere.center.clone().addScaledVector(dir, dist);
    if (this.camera === this.ortho) {
      this.setOrthoFrustum((r * 1.15) / Math.min(1, aspect));
      this.ortho.zoom = 1;
      this.ortho.updateProjectionMatrix();
    }
    if (animate && this.active) {
      this.tween = { from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: sphere.center.clone(), start: performance.now(), ms: 320 };
    } else {
      this.camera.position.copy(to);
      this.controls.target.copy(sphere.center);
      this.controls.update();
    }
    this.dirty = true;
  }

  // ---------- edges ----------

  setEdges(on: boolean) {
    this.edgesOn = on;
    this.applyEdges(on);
    this.dirty = true;
  }

  private applyEdges(on: boolean) {
    if (!this.model) return;
    const meshes: THREE.Mesh[] = [];
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !isHelper(m)) meshes.push(m);
    });
    for (const m of meshes) {
      let e = m.userData.edges as THREE.LineSegments | undefined;
      if (on && !e) {
        e = tag(
          new THREE.LineSegments(
            new THREE.EdgesGeometry(m.geometry, 28),
            new THREE.LineBasicMaterial({ color: 0x20232b, transparent: true, opacity: 0.55, clippingPlanes: this.section ? [this.plane] : null }),
          ),
        );
        e.raycast = () => {};
        m.userData.edges = e;
        m.add(e);
      }
      if (e) e.visible = on;
    }
  }

  // ---------- section ----------

  setSection(s: Section | null) {
    this.section = s;
    this.applySection();
    this.dirty = true;
  }

  private applySection() {
    if (!this.model) return;
    const on = !!this.section;
    if (this.section) {
      const box = this.modelBox();
      if (!box.isEmpty()) {
        const i = AXIS_INDEX[this.section.axis];
        const off = sectionOffset(box.min.toArray() as Vec3, box.max.toArray() as Vec3, this.section.axis, this.section.t);
        const n = new THREE.Vector3().setComponent(i, this.section.flip ? 1 : -1);
        // Keep n·x + c ≥ 0: below the plane normally, above it when flipped (model axes).
        this.plane.set(n, this.section.flip ? -off : off);
        this.plane.applyMatrix4(this.root.matrixWorld);
      }
    }
    const planes = on ? [this.plane] : null;
    const meshes: THREE.Mesh[] = [];
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !isHelper(m)) meshes.push(m);
      if ((o as THREE.LineSegments).isLineSegments && isHelper(o)) ((o as THREE.LineSegments).material as THREE.Material).clippingPlanes = planes;
    });
    for (const m of meshes) {
      for (const mat of materials(m)) {
        mat.clippingPlanes = planes;
        mat.clipShadows = on;
        // Solid caps: back faces drawn flat in the cap colour read as the cut surface.
        mat.side = on ? THREE.FrontSide : (mat.userData.side ?? THREE.DoubleSide);
        mat.needsUpdate = true;
      }
      let cap = m.userData.cap as THREE.Mesh | undefined;
      if (on && !cap) {
        cap = tag(new THREE.Mesh(m.geometry, this.capMat));
        cap.raycast = () => {};
        m.userData.cap = cap;
        m.add(cap);
      }
      if (cap) cap.visible = on && !isTransparent(m);
    }
  }

  // ---------- measure ----------

  setMeasureMode(on: boolean) {
    this.measureMode = on;
    this.picks = [];
    this.dropPending();
    this.renderer.domElement.style.cursor = on ? "crosshair" : "";
    this.emitMeasure();
  }

  clearMeasurements() {
    for (const m of this.measurements) for (const o of m.objs) this.disposeOverlay(o);
    this.measurements = [];
    this.picks = [];
    this.dropPending();
    this.emitMeasure();
    this.dirty = true;
  }

  private dropPending() {
    if (this.pendingDot) {
      this.disposeOverlay(this.pendingDot);
      this.pendingDot = null;
    }
  }

  private disposeOverlay(o: THREE.Object3D) {
    o.removeFromParent();
    if (o instanceof CSS2DObject) o.element.remove();
    const l = o as THREE.Line;
    if (l.isLine) {
      l.geometry.dispose();
      (l.material as THREE.Material).dispose();
    }
  }

  private emitMeasure() {
    this.events.onMeasure?.(
      this.measurements.map((m) => m.m),
      this.picks.length === 1,
    );
  }

  private dot(p: THREE.Vector3) {
    const el = document.createElement("div");
    el.className = "cad-dot";
    const o = tag(new CSS2DObject(el));
    o.position.copy(p);
    this.scene.add(o);
    return o;
  }

  private addMeasurement(a: THREE.Vector3, b: THREE.Vector3) {
    // Measure in model axes so dx/dy/dz match the file's X/Y/Z.
    const inv = this.root.matrixWorld.clone().invert();
    const la = a.clone().applyMatrix4(inv);
    const lb = b.clone().applyMatrix4(inv);
    const m = measure([la.x, la.y, la.z], [lb.x, lb.y, lb.z], this.mmPerUnit);
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const line = tag(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xff7212, depthTest: false, transparent: true })));
    line.renderOrder = 999;
    const el = document.createElement("div");
    el.className = "cad-measure-label";
    el.textContent = formatLength(m.distance);
    const label = tag(new CSS2DObject(el));
    label.position.copy(a).add(b).multiplyScalar(0.5);
    this.scene.add(line, label);
    const objs: THREE.Object3D[] = [line, label, this.dot(a), this.dot(b)];
    this.measurements.push({ a, b, m, objs });
  }

  // ---------- picking ----------

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || performance.now() - d.t > 500) return; // a drag
    const hit = this.pick(e.clientX, e.clientY);
    if (this.measureMode) {
      if (!hit) return;
      this.picks.push(hit.point.clone());
      if (this.picks.length === 1) {
        this.pendingDot = this.dot(hit.point);
      } else {
        this.dropPending();
        this.addMeasurement(this.picks[0], this.picks[1]);
        this.picks = [];
      }
      this.emitMeasure();
      this.dirty = true;
      return;
    }
    this.events.onSelect?.(hit ? hit.object.uuid : null);
  };

  /** The nearest visible, unclipped surface under a client point. */
  pick(clientX: number, clientY: number): THREE.Intersection | null {
    if (!this.model) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObject(this.model, true);
    for (const h of hits) {
      if (isHelper(h.object) || !shown(h.object)) continue;
      if (this.section && this.plane.distanceToPoint(h.point) < 0) continue;
      return h;
    }
    return null;
  }

  // ---------- loop ----------

  /** Hidden tabs stop drawing (and the rAF loop) entirely. */
  setActive(on: boolean) {
    if (on === this.active || this.disposed) return;
    this.active = on;
    if (on) {
      this.dirty = true;
      this.resize();
      this.loop();
    } else cancelAnimationFrame(this.raf);
  }

  requestRender() {
    this.dirty = true;
  }

  private loop = () => {
    if (!this.active || this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.start) / this.tween.ms);
      const s = k * k * (3 - 2 * k);
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, s);
      this.controls.target.lerpVectors(this.tween.tFrom, this.tween.tTo, s);
      if (k >= 1) this.tween = null;
      this.dirty = true;
    }
    if (this.controls.update()) this.dirty = true;
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  };

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.labels.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    const halfH = (this.ortho.top - this.ortho.bottom) / 2;
    this.setOrthoFrustum(halfH || 1);
    this.dirty = true;
  }

  /** Small PNG of the current view (for thumbnails or copy). */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.media?.removeEventListener("change", this.onTheme);
    removeEventListener("omega:theme", this.onTheme);
    this.renderer.domElement.removeEventListener("pointerdown", this.onDown);
    this.renderer.domElement.removeEventListener("pointerup", this.onUp);
    this.clearMeasurements();
    this.controls.dispose();
    disposeObject(this.scene);
    this.capMat.dispose();
    this.envTarget.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}

function shown(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

function isTransparent(m: THREE.Mesh) {
  return materials(m).every((x) => x.transparent && x.opacity < 0.95);
}

/** Free every geometry, material and texture under `root` (shared ones are freed once). */
export function disposeObject(root: THREE.Object3D) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) geos.add(m.geometry);
    if (m.material) materials(m).forEach((x) => mats.add(x));
  });
  geos.forEach((g) => g.dispose());
  mats.forEach((mat) => {
    for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
    mat.dispose();
  });
}
