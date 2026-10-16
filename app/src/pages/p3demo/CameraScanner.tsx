import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Check, ImagePlus, RefreshCw, X } from "lucide-react";
import "./camera.css";

type CameraState = { kind: "starting" | "scanning" | "paused" | "captured" } | { kind: "error"; title: string; detail: string };
type Decoder = typeof import("jsqr").default;
interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }

function detector(): Detector | null {
  const Native = (globalThis as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => Detector }).BarcodeDetector;
  try { return Native ? new Native({ formats: ["qr_code"] }) : null; } catch { return null; }
}

function cameraError(e: unknown): CameraState {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return {
    kind: "error", title: "Allow the camera to scan",
    detail: "On iPad, open this HTTPS page in Safari, tap the page menu → Website Settings → Camera → Allow, then try again. Check Settings → Apps → Safari → Camera if it is still blocked.",
  };
  if (name === "NotFoundError" || name === "OverconstrainedError") return {
    kind: "error", title: "No camera was found", detail: "Open the paired page on your iPad or phone, or choose a clear photo of the QR label below.",
  };
  if (name === "NotReadableError") return {
    kind: "error", title: "The camera is busy", detail: "Close other camera apps or calls, then try again. You can also choose a photo of the label.",
  };
  return { kind: "error", title: "The camera could not start", detail: e instanceof Error ? e.message : "Try again, or choose a photo of the QR label." };
}

function readFrame(source: CanvasImageSource, width: number, height: number, canvas: HTMLCanvasElement, decode: Decoder): string | null {
  if (!width || !height) return null;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not read the camera image.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

const loadPhoto = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("That photo could not be opened. Choose a JPEG or PNG of the QR label."));
  image.src = url;
});

export function CameraScanner({ onCode, onClose }: { onCode(code: string): void; onClose(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const found = useRef(onCode);
  const mounted = useRef(true);
  const capture = useRef<(code: string) => void>(() => {});
  const photoVersion = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CameraState>({ kind: "starting" });
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  found.current = onCode;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; photoVersion.current++; };
  }, []);

  useEffect(() => {
    let alive = true;
    let suspended = false;
    let completed = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement("canvas");
    let native = detector();
    let decode: Decoder;

    const release = () => {
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video.current) video.current.srcObject = null;
    };
    const accept = (code: string) => {
      if (!alive || completed || !code) return;
      completed = true;
      release();
      setState({ kind: "captured" });
      found.current(code);
    };
    capture.current = accept;

    const tick = async () => {
      if (!alive || suspended || completed) return;
      const picture = video.current;
      if (picture && picture.readyState >= 2) {
        try {
          let code: string | null = null;
          if (native) {
            try { code = (await native.detect(picture))[0]?.rawValue ?? null; } catch { native = null; }
          }
          if (!code && !native) code = readFrame(picture, picture.videoWidth, picture.videoHeight, canvas, decode);
          if (code && !suspended) accept(code);
        } catch { /* A partial camera frame can be retried. */ }
      }
      if (alive && !suspended && !completed) timer = setTimeout(() => void tick(), 180);
    };

    const start = async () => {
      if (document.visibilityState === "hidden") return setState({ kind: "paused" });
      setState({ kind: "starting" });
      if (!navigator.mediaDevices?.getUserMedia) return setState({
        kind: "error", title: "Open this page over HTTPS",
        detail: "The iPad camera needs a secure HTTPS page in Safari. Open the paired Omega Star link directly, then allow Camera. A photo of the label also works.",
      });
      try {
        decode = (await import("jsqr")).default;
        if (!alive || suspended || completed) return;
        const opened = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (!alive || suspended || completed) return opened.getTracks().forEach((track) => track.stop());
        stream = opened;
        const picture = video.current;
        if (!picture) return release();
        picture.srcObject = opened;
        await picture.play();
        if (!alive || suspended || completed) return release();
        setState({ kind: "scanning" });
        void tick();
      } catch (e) {
        release();
        if (alive && !suspended && !completed) setState(cameraError(e));
      }
    };
    const hide = () => {
      if (document.visibilityState !== "hidden") return;
      suspended = true;
      release();
      photoVersion.current++;
      setPhotoBusy(false);
      setState({ kind: "paused" });
    };
    document.addEventListener("visibilitychange", hide);
    void start();
    return () => {
      alive = false;
      release();
      capture.current = () => {};
      document.removeEventListener("visibilitychange", hide);
    };
  }, [attempt]);

  const photo = async (file: File | undefined) => {
    if (!file) return;
    const version = ++photoVersion.current;
    setPhotoBusy(true);
    setPhotoError(null);
    const url = URL.createObjectURL(file);
    try {
      const [image, decode] = await Promise.all([loadPhoto(url), import("jsqr").then((m) => m.default)]);
      if (!mounted.current || version !== photoVersion.current) return;
      const code = readFrame(image, image.naturalWidth, image.naturalHeight, document.createElement("canvas"), decode);
      if (!code) throw new Error("No QR label was found. Choose a sharper photo with the whole label visible.");
      capture.current(code);
    } catch (e) {
      if (mounted.current && version === photoVersion.current) setPhotoError(e instanceof Error ? e.message : "The photo could not be read.");
    } finally {
      URL.revokeObjectURL(url);
      if (mounted.current && version === photoVersion.current) setPhotoBusy(false);
    }
  };

  const restart = () => { setPhotoError(null); setAttempt((value) => value + 1); };
  return (
    <section className="p3-camera" aria-label="P3 QR camera scanner">
      <div className="p3-camera-heading"><span><Camera size={17} /> Device camera</span><button type="button" onClick={onClose} aria-label="Close camera"><X size={19} /></button></div>
      <div className="p3-camera-view" data-state={state.kind}>
        <video ref={video} muted playsInline autoPlay aria-label="Live device camera" />
        {(state.kind === "starting" || state.kind === "scanning") && <><div className="p3-camera-shade" aria-hidden /><div className="p3-camera-target" aria-hidden><i /><i /><i /><i /></div><span className="p3-camera-hint">{state.kind === "starting" ? "Starting your camera…" : "Hold the P3 QR label inside the frame"}</span></>}
        {state.kind === "error" && <div className="p3-camera-message"><CameraOff size={28} /><strong>{state.title}</strong><p>{state.detail}</p><button type="button" onClick={restart}><RefreshCw size={16} /> Try camera again</button></div>}
        {state.kind === "paused" && <div className="p3-camera-message"><CameraOff size={28} /><strong>Camera paused</strong><p>The camera stops when you leave this page.</p><button type="button" onClick={restart}><Camera size={16} /> Resume camera</button></div>}
        {state.kind === "captured" && <div className="p3-camera-message"><Check size={32} /><strong>QR label captured</strong><p>The shared dashboard will show the scan result.</p><button type="button" onClick={restart}><Camera size={16} /> Scan another label</button></div>}
      </div>
      <div className="p3-camera-footer"><span>Rear camera · QR recognition</span><label className="p3-camera-photo"><ImagePlus size={16} />{photoBusy ? "Reading photo…" : "Choose a label photo"}<input type="file" accept="image/*" disabled={photoBusy} onChange={(event) => { void photo(event.target.files?.[0]); event.target.value = ""; }} /></label></div>
      {photoError && <p className="p3-camera-photo-error" role="alert">{photoError}</p>}
    </section>
  );
}
