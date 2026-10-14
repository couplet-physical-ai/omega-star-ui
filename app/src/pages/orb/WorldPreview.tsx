// The world graph in 3D, drawn with the CAD viewer's renderer (Z up, metres).

import { Maximize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Viewer } from "../cad/viewer";
import { addressOf, worldToObject, type IrWorld, type WorldStats } from "./world";
import "../cad/CadViewer.css";

export function WorldPreview({ ir, visible, label }: { ir: IrWorld | null; visible: boolean; label?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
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

  return (
    <div className="orb-world cad-stage">
      <div ref={host} className="cad-host" />
      {err && <div className="empty cad-overlay">3D is unavailable here: {err}</div>}
      {!ir && !err && <div className="empty cad-overlay">Run Plan to see the world graph.</div>}
      <div className="cad-readout">
        {label && <span className="pill">{label}</span>}
        {stats && (
          <span className="pill">
            {stats.sites} site · {stats.zones} zones · {stats.fixtures} fixtures · {stats.items} items
            {stats.placeholders ? ` · ${stats.placeholders} meshes as markers` : ""}
          </span>
        )}
        {picked && <span className="pill accent mono">{picked}</span>}
      </div>
      <button className="btn icon orb-world-fit" title="Fit" onClick={() => viewer.current?.fit("iso")} disabled={!ir}>
        <Maximize2 />
      </button>
    </div>
  );
}
