import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MODEL_POSTER, MODEL_URL } from "./media";
import "./model.css";

interface ModelView {
  setVisible(value: boolean): void;
  setStage(stage: string): void;
  reset(): void;
  dispose(): void;
}

type LoadState = "loading" | "ready" | "fallback";

function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    list.forEach((material) => materials.add(material));
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => {
    Object.values(material).forEach((value: unknown) => {
      if (value instanceof THREE.Texture) value.dispose();
    });
    material.dispose();
  });
}

function lighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const generator = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const target = generator.fromScene(room, 0.035);
  disposeObject(room);
  generator.dispose();
  scene.environment = target.texture;
  scene.environmentIntensity = 0.7;
  scene.add(new THREE.HemisphereLight(0xeaf4ff, 0x88745b, 0.6));
  const key = new THREE.DirectionalLight(0xffedda, 2.0);
  key.position.set(-12, 24, 18);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 100 });
  key.shadow.bias = -0.001;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xa3d5ed, 0.7);
  rim.position.set(15, 10, -12);
  scene.add(rim);
  return target;
}

function ground(scene: THREE.Scene) {
  const geometry = new THREE.CircleGeometry(30, 96);
  const material = new THREE.MeshStandardMaterial({ color: 0x111b17, roughness: 0.97, metalness: 0.02, transparent: true, opacity: 0.7 });
  const floor = new THREE.Mesh(geometry, material);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.025;
  floor.receiveShadow = true;
  scene.add(floor);
}

function prepareModel(model: THREE.Object3D) {
  model.traverse((object) => { if ((object as THREE.Mesh).isMesh) object.castShadow = true; });
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
  return bounds.getSize(new THREE.Vector3());
}

function fitModel(camera: THREE.PerspectiveCamera, controls: OrbitControls, size: THREE.Vector3) {
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const width = Math.max(size.x, size.z * 0.95);
  const distance = Math.max(width / camera.aspect, size.y * 2.2, size.z * 0.8) / (2 * Math.tan(halfFov)) * 1.18;
  controls.target.set(0, size.y * 0.42, 0);
  const direction = new THREE.Vector3(1.2, 0.86, 1.65).normalize();
  camera.position.copy(controls.target).addScaledVector(direction, distance);
  camera.near = Math.max(distance / 200, 0.01);
  camera.far = distance * 12;
  camera.updateProjectionMatrix();
  controls.minDistance = distance * 0.35;
  controls.maxDistance = distance * 2.3;
  controls.update();
  controls.saveState();
}

function statusMaterials(model: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const result: THREE.MeshStandardMaterial[] = [];
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !object.name.endsWith("StatusRim")) return;
    const original = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!(original instanceof THREE.MeshStandardMaterial)) return;
    if (!result.includes(original)) result.push(original);
  });
  return result;
}

function createView(host: HTMLDivElement, onState: (state: LoadState) => void): ModelView {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Interactive source CAD P3 model. Drag to orbit, pinch or scroll to zoom. Reset view restores its position.");
  host.append(canvas);
  const scene = new THREE.Scene();
  const environment = lighting(renderer, scene);
  ground(scene);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 500);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minPolarAngle = Math.PI * 0.1;
  const state = { disposed: false, visible: true, stage: "planned", frame: 0, size: new THREE.Vector3(18, 4, 15), materials: [] as THREE.MeshStandardMaterial[] };
  const abort = new AbortController();

  function draw() {
    state.frame = 0;
    if (state.disposed || !state.visible || document.hidden) return;
    renderer.render(scene, camera);
  }

  function invalidate() {
    if (!state.frame && !state.disposed && state.visible && !document.hidden) state.frame = requestAnimationFrame(draw);
  }

  function resize() {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    fitModel(camera, controls, state.size);
    invalidate();
  }

  function setStage(stage: string) {
    state.stage = stage;
    const color = ["online", "commissioned"].includes(stage) ? 0x65bba0 : 0xd9a76a;
    state.materials.forEach((material) => {
      material.color.setHex(color);
      material.emissive.setHex(color);
      material.emissiveIntensity = 0.16;
    });
    invalidate();
  }

  async function load() {
    try {
      const response = await fetch(MODEL_URL, { signal: abort.signal, credentials: "same-origin" });
      if (!response.ok) throw new Error("Model unavailable");
      const buffer = await response.arrayBuffer();
      if (state.disposed) return;
      const gltf = await new GLTFLoader().parseAsync(buffer, "");
      if (state.disposed) return disposeObject(gltf.scene);
      state.size = prepareModel(gltf.scene);
      scene.add(gltf.scene);
      state.materials = statusMaterials(gltf.scene);
      setStage(state.stage);
      resize();
      onState("ready");
    } catch {
      if (!state.disposed) onState("fallback");
    }
  }

  function contextLost(event: Event) {
    event.preventDefault();
    onState("fallback");
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);
  controls.addEventListener("change", invalidate);
  document.addEventListener("visibilitychange", invalidate);
  canvas.addEventListener("webglcontextlost", contextLost);
  resize();
  void load();

  return {
    setVisible(visible) { state.visible = visible; invalidate(); },
    setStage,
    reset() { controls.reset(); invalidate(); },
    dispose() {
      state.disposed = true;
      abort.abort();
      cancelAnimationFrame(state.frame);
      observer.disconnect();
      controls.removeEventListener("change", invalidate);
      document.removeEventListener("visibilitychange", invalidate);
      canvas.removeEventListener("webglcontextlost", contextLost);
      controls.dispose();
      disposeObject(scene);
      environment.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

export function P3Model({ visible, stage }: { visible: boolean; stage: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ModelView | null>(null);
  const [state, setState] = useState<LoadState>("loading");

  useEffect(() => {
    if (!host.current) return;
    try { view.current = createView(host.current, setState); }
    catch { setState("fallback"); }
    return () => { view.current?.dispose(); view.current = null; };
  }, []);

  useEffect(() => { view.current?.setVisible(visible); }, [visible]);
  useEffect(() => { view.current?.setStage(stage); }, [stage]);
  useEffect(() => {
    if (state !== "fallback") return;
    view.current?.dispose();
    view.current = null;
  }, [state]);

  return <div className="p3-model" data-stage={stage}>
    {state !== "ready" && <img className="p3-model__poster" src={MODEL_POSTER} alt="Recorded Isaac Sim scene showing the source CAD P3 hardware and a crane." />}
    <div className="p3-model__viewport" ref={host} hidden={state === "fallback"} />
    <div className="p3-model__top"><div><span className="p3-model__eyebrow">P3 · source CAD</span><p className="p3-model__name">Built to be seen up close.</p></div><span className="p3-model__state">{stage}</span></div>
    {state === "loading" && <div className="p3-model__message" role="status">Loading the P3 model…</div>}
    {state === "fallback" && <div className="p3-model__message" role="status">Showing a recorded source render. The interactive model is unavailable on this device.</div>}
    <div className="p3-model__bottom"><span className="p3-model__caption"><strong>{state === "ready" ? "Drag to orbit · pinch to zoom" : "Recorded Isaac Sim"}</strong><br />{state === "ready" ? "CAD-derived representation · demo status" : "Illustrative hardware representation"}</span>{state === "ready" && <button className="p3-model__reset" onClick={() => view.current?.reset()}>Reset view</button>}</div>
  </div>;
}
