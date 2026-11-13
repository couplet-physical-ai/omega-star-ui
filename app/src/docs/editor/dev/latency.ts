// Dev-only input latency probe: keydown → end of input handling ("work") and → next frame ("paint").
// Read with `window.__osLatency.report()`; reset with `.reset()`. Never shipped.
interface Sample {
  work: number;
  paint: number;
}

const samples: Sample[] = [];

function pct(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] * 10) / 10;
}

export function installLatencyProbe(): void {
  document.addEventListener(
    "keydown",
    (e) => {
      if (!(e.target instanceof HTMLElement) || !e.target.closest(".ProseMirror")) return;
      const t0 = performance.now();
      let work = 0;
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        work = performance.now() - t0;
      };
      ch.port2.postMessage(0);
      requestAnimationFrame(() => setTimeout(() => samples.push({ work: work || performance.now() - t0, paint: performance.now() - t0 })));
    },
    true,
  );
  const w = window as unknown as Record<string, unknown>;
  w.__osLatency = {
    reset: () => void (samples.length = 0),
    report: () => {
      const work = samples.map((s) => s.work);
      const paint = samples.map((s) => s.paint);
      return { n: samples.length, work: { p50: pct(work, 50), p95: pct(work, 95), max: pct(work, 100) }, paint: { p50: pct(paint, 50), p95: pct(paint, 95), max: pct(paint, 100) } };
    },
  };
}
