// A small camera panel that reads a QR: getUserMedia for the picture, BarcodeDetector when the
// webview has it (WebKit doesn't), else jsQR on a downscaled frame a few times a second. When
// there's no camera, or access is refused, it says so and the input still takes a USB scanner
// or a paste.

import { useEffect, useRef, useState } from "react";
import { CameraOff, X } from "lucide-react";

type State = { kind: "starting" } | { kind: "scanning" } | { kind: "error"; title: string; detail: string };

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

function describe(e: unknown): { title: string; detail: string } {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return { title: "Camera access was refused", detail: "Allow Omega Star in System Settings › Privacy & Security › Camera, then try again. A USB scanner or a paste works meanwhile." };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return { title: "No camera found", detail: "Plug in a camera, or scan with a USB scanner (it types the code and presses Enter) or paste it." };
  if (name === "NotReadableError") return { title: "The camera is busy", detail: "Another app is using it. Close that app and try again." };
  return { title: "The camera didn't start", detail: e instanceof Error ? e.message : "Use a USB scanner or paste the code." };
}

export function CameraPanel({ onCode, onClose }: { onCode(code: string): void; onClose(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<State>({ kind: "starting" });
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let alive = true;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const native = nativeDetector();
    let jsqr: typeof import("jsqr").default | null = null;
    let last = 0;

    const found = (code: string) => {
      if (done.current || !code) return;
      done.current = true;
      onCode(code);
    };

    const tick = async (t: number) => {
      if (!alive) return;
      const v = video.current;
      if (v && v.readyState >= 2 && t - last > 140) {
        last = t;
        try {
          if (native) {
            const hits = await native.detect(v);
            if (hits[0]?.rawValue) found(hits[0].rawValue);
          } else if (ctx && jsqr) {
            const scale = Math.min(1, 640 / (v.videoWidth || 640));
            canvas.width = Math.round((v.videoWidth || 640) * scale);
            canvas.height = Math.round((v.videoHeight || 480) * scale);
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const hit = jsqr(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
            if (hit?.data) found(hit.data);
          }
        } catch {
          /* a bad frame; try the next */
        }
      }
      if (!done.current) raf = requestAnimationFrame(tick);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState({ kind: "error", title: "No camera here", detail: "This window can't use a camera. Scan with a USB scanner (it types the code and presses Enter) or paste the code." });
        return;
      }
      try {
        if (!native) jsqr = (await import("jsqr")).default;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!alive) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        setState({ kind: "scanning" });
        raf = requestAnimationFrame(tick);
      } catch (e) {
        if (alive) setState({ kind: "error", ...describe(e) });
      }
    })();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="cm-cam" role="region" aria-label="Camera">
      <div className="cm-cam-view" data-state={state.kind}>
        {state.kind === "error" ? (
          <div className="cm-cam-msg">
            <CameraOff size={18} aria-hidden />
            <strong>{state.title}</strong>
            <span>{state.detail}</span>
          </div>
        ) : (
          <>
            <video ref={video} muted playsInline aria-label="Camera picture" />
            <span className="cm-cam-frame" aria-hidden />
          </>
        )}
      </div>
      <div className="cm-cam-foot">
        <span className="muted">
          {state.kind === "starting" ? "Starting the camera…" : state.kind === "scanning" ? "Hold the label inside the frame." : "Camera unavailable"}
        </span>
        <button type="button" className="btn ghost" onClick={onClose} aria-label="Close the camera">
          <X /> Close
        </button>
      </div>
    </div>
  );
}
