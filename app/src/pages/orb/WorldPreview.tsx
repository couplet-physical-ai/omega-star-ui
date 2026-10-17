// The world graph in 3D, drawn with the CAD viewer's renderer (Z up, metres). Hovering a site,
// zone, fixture or item names it; clicking selects it.

import { Maximize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Viewer } from "../cad/viewer";
import { addressLabel, worldStatsText } from "./human";
import { addressOf, worldToObject, type IrWorld, type WorldStats } from "./world";
import "../cad/CadViewer.css";

export function WorldPreview({ ir, visible }: { ir: IrWorld | null; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const [stats, setStats] = useState<WorldStats | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try {
      const v = new Viewer(host.current!, {
        onSelect: (id) => {
          v.select(id);
          setPicked(id ? addressOf(v.object(id)) : null);
        },
      });
      viewer.current = v;
      return () => {
        viewer.current = null;
        v.dispose();
      };
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => viewer.current?.setActive(visible), [visible]);

  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    if (!ir) {
      v.setModel(null);
      setStats(null);
      return;
    }
    const { object, stats } = worldToObject(ir);
    v.setModel(object, 1000, { upAxis: "z" });
    setStats(stats);
    setPicked(null);
  }, [ir]);

  // Name what's under the pointer (one pick per frame at most).
  const frame = useRef(0);
  const onMove = (e: React.PointerEvent) => {
    if (e.buttons) return setHover(null);
    const { clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const hit = viewer.current?.pick(clientX, clientY);
      const addr = hit ? addressOf(hit.object) : null;
      const r = host.current?.getBoundingClientRect();
      setHover(addr && r ? { x: clientX - r.left, y: clientY - r.top, text: addressLabel(addr) } : null);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return (
    <div className="orb-world cad-stage" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <div ref={host} className="cad-host" />
      {err && <div className="empty cad-overlay">3D isn't available here, so the world can't be drawn.</div>}
      {!ir && !err && <div className="empty cad-overlay">Press Preview to draw the world.</div>}
      {hover && (
        <div className="orb-hover" style={{ left: hover.x + 12, top: hover.y + 12 }} aria-hidden>
          {hover.text}
        </div>
      )}
      <div className="cad-readout">
        {stats && <span className="pill">{worldStatsText(stats)}</span>}
        {picked && <span className="pill accent">{addressLabel(picked)}</span>}
      </div>
      <button className="btn icon orb-world-fit" aria-label="Fit the world in view" title="Fit the world in view" onClick={() => viewer.current?.fit("iso")} disabled={!ir}>
        <Maximize2 aria-hidden />
      </button>
    </div>
  );
}
