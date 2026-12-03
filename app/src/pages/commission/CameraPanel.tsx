// A small camera panel that reads a QR: getUserMedia for the picture, BarcodeDetector when the
// browser has it (WebKit, so iPad Safari and the macOS webview, doesn't), else jsQR on a downscaled
// frame a few times a second. The camera stops once a code is read, when the page is hidden and
// on close. With no camera, or access refused, it says how to fix that; a photo of the label, a
// USB scanner or a paste still work.

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ImagePlus, RefreshCw, X } from "lucide-react";
import { isDesktop } from "../../omega";
import { isMobileApp, mobileOS } from "../../omega/platform";

type State = { kind: "starting" } | { kind: "scanning" } | { kind: "paused" } | { kind: "error"; title: string; detail: string };
type Decode = typeof import("jsqr").default;

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

function nativeDetector(): Detector | null {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  try {
    return BD ? new BD({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

function refusedHint(os: typeof mobileOS): string {
  if (os === "ios") return "Open Settings › Omega Star and allow Camera access, then return to Omega Star and try again. A photo of the label also works meanwhile.";
  if (os === "android") return "Open Settings › Apps › Omega Star › Permissions › Camera and allow access, then return to Omega Star and try again. A photo of the label also works meanwhile.";
  return isDesktop
    ? "Allow Omega Star in System Settings › Privacy & Security › Camera, then try again. A USB scanner or a paste works meanwhile."
    : "On an iPad: tap aA (or the page menu) › Website Settings › Camera › Allow, then try again. If it stays blocked, check Settings › Apps › Safari › Camera. A photo of the label works meanwhile.";
}

export function describe(e: unknown, os: typeof mobileOS = mobileOS): { title: string; detail: string } {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return { title: "Camera access was refused", detail: refusedHint(os) };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return { title: "No camera found", detail: "Use a device with a camera, choose a photo of the label, or scan with a USB scanner (it types the code and presses Enter)." };
  if (name === "NotReadableError") return { title: "The camera is busy", detail: "Another app or call is using it. Close that, then try again." };
  return { title: "The camera didn't start", detail: e instanceof Error ? e.message : "Try again, choose a photo of the label, or paste the code." };
}

/** Use the rear camera in the mobile app and keep desktop/web constraints unchanged. */
export function cameraVideoConstraints(mobile = isMobileApp): MediaTrackConstraints {
  return mobile ? { facingMode: "environment" } : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } };
}

/** One frame (or photo), downscaled, through jsQR. */
function readFrame(source: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement, decode: Decode, max = 960): string | null {
  if (!w || !h) return null;
  const scale = Math.min(1, max / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return decode(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That photo couldn't be opened. Choose a JPEG or PNG of the label."));
    img.src = url;
  });

const NO_CAMERA = {
  kind: "error" as const,
  title: "No camera here",
  detail: isDesktop && !isMobileApp
    ? "This window can't use a camera. Scan with a USB scanner (it types the code and presses Enter) or paste the code."
    : isMobileApp
      ? `This app can't access a camera. ${refusedHint(mobileOS)}`
      : "The camera needs this page over HTTPS. Open Omega Star's own address, then allow Camera. A photo of the label also works.",
};

export function CameraPanel({ onCode, onClose }: { onCode(code: string): void; onClose(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<State>({ kind: "starting" });
  const [attempt, setAttempt] = useState(0);
  const [photo, setPhoto] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const done = useRef(false);
  const found = useRef(onCode);
  found.current = onCode;

  const accept = (code: string) => {
    if (done.current || !code) return;
    done.current = true;
    found.current(code);
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const canvas = document.createElement("canvas");
    let native = nativeDetector();
    let decode: Decode | null = null;

    const release = () => {
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      if (video.current) video.current.srcObject = null;
    };

    const read = async (v: HTMLVideoElement): Promise<string | null> => {
      if (native) {
        try {
          return (await native.detect(v))[0]?.rawValue ?? null;
        } catch {
          native = null; // a detector that can't read this stream: jsQR from now on
        }
      }
      decode ??= (await import("jsqr")).default;
      return readFrame(v, v.videoWidth, v.videoHeight, canvas, decode);
    };

    const tick = async () => {
      if (!alive || done.current) return;
      const v = video.current;
      if (v && v.readyState >= 2) {
        try {
          const code = await read(v);
          if (code && alive) {
            release();
            accept(code);
            return;
          }
        } catch {
          /* a bad frame; try the next */
        }
      }
      if (alive && !done.current) timer = setTimeout(() => void tick(), 160);
    };

    const start = async () => {
      if (document.visibilityState === "hidden") return setState({ kind: "paused" });
      if (!navigator.mediaDevices?.getUserMedia) return setState(NO_CAMERA);
      setState({ kind: "starting" });
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: cameraVideoConstraints(), audio: false });
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current;
        if (!v) return release();
        v.srcObject = s;
        await v.play().catch(() => {});
        setState({ kind: "scanning" });
        void tick();
      } catch (e) {
        release();
        if (alive) setState({ kind: "error", ...describe(e) });
      }
    };

    // Leaving the page (another app, the lock screen) hands the camera back.
    const onVisibility = () => {
      if (document.visibilityState !== "hidden" || !stream) return;
      release();
      setState({ kind: "paused" });
    };
    document.addEventListener("visibilitychange", onVisibility);
    done.current = false;
    void start();
    return () => {
      alive = false;
      release();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [attempt]);

  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhoto({ busy: true, error: null });
    const url = URL.createObjectURL(file);
    try {
      const [img, decode] = await Promise.all([loadImage(url), import("jsqr").then((m) => m.default)]);
      const code = readFrame(img, img.naturalWidth, img.naturalHeight, document.createElement("canvas"), decode, 1600);
      if (!code) throw new Error("No QR code found in that photo. Take it closer, with the whole label in view.");
      setPhoto({ busy: false, error: null });
      accept(code);
    } catch (e) {
      setPhoto({ busy: false, error: e instanceof Error ? e.message : "The photo couldn't be read." });
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const showVideo = state.kind === "starting" || state.kind === "scanning";
  const photoInput = (label: string, primary = false) => (
    <label className={`btn ${primary ? "primary" : "ghost"} cm-cam-photo`}>
      <ImagePlus /> {photo.busy ? "Reading the photo…" : label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        disabled={photo.busy}
        onChange={(e) => {
          void fromPhoto(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );
  return (
    <div className="cm-cam" role="region" aria-label="Camera">
      <div className="cm-cam-view" data-state={state.kind}>
        <video ref={video} muted playsInline autoPlay aria-label="Camera picture" hidden={!showVideo} />
        {showVideo && <span className="cm-cam-frame" aria-hidden />}
        {(state.kind === "error" || state.kind === "paused") && (
          <div className="cm-cam-msg" role={state.kind === "error" ? "alert" : "status"}>
            <CameraOff size={20} aria-hidden />
            <strong>{state.kind === "paused" ? "Camera paused" : state.title}</strong>
            <span>{state.kind === "paused" ? "The camera stops while this page is in the background." : state.detail}</span>
            <div className="cm-cam-msg-acts">
              {state.kind === "error" && (!isDesktop || isMobileApp) && photoInput("Take a photo instead", true)}
              <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
                {state.kind === "paused" ? <Camera /> : <RefreshCw />} {state.kind === "paused" ? "Resume the camera" : "Try again"}
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="cm-cam-foot">
        <span className="muted" aria-live="polite">
          {state.kind === "starting" ? "Starting the camera…" : state.kind === "scanning" ? "Hold the label inside the frame." : "Camera off"}
        </span>
        {(state.kind !== "error" || (isDesktop && !isMobileApp)) && photoInput(isDesktop && !isMobileApp ? "Photo of the label" : "Take a photo instead")}
        <button type="button" className="btn ghost" onClick={onClose} aria-label="Close the camera">
          <X /> Close
        </button>
      </div>
      {photo.error && (
        <p className="cm-cam-photo-error" role="alert">
          {photo.error}
        </p>
      )}
    </div>
  );
}
