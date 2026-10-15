// The galactic chrome's sky (Settings › Appearance › Chrome): each space has its own stars and
// clouds; switching space slides the new sky in from the side you went to with a slight 3D turn,
// while the old one turns away (the blueprint lines stay put, so the sky moves past them).

import { useLayoutEffect, useRef, useState } from "react";
import type { Space } from "../omega";
import { motionOK } from "./appearance";
import { skyFor } from "./galaxy";
import { SWATCH } from "./spaceColors";

/** A little longer than the CSS animations (560 ms). */
const SETTLE_MS = 700;

interface Layer {
  id: string;
  color: string;
  /** "" settled; "in-next"/"in-prev" entering; "out-next"/"out-prev" leaving. */
  phase: string;
  key: number;
}

export function GalaxySky({ space, index }: { space: Space; index: number }) {
  const [layers, setLayers] = useState<Layer[]>(() => [{ id: space.id, color: SWATCH[space.color], phase: "", key: 0 }]);
  const prev = useRef({ id: space.id, index, key: 0 });

  useLayoutEffect(() => {
    const p = prev.current;
    if (p.id === space.id) {
      setLayers((ls) => ls.map((l) => (l.id === space.id ? { ...l, color: SWATCH[space.color] } : l)));
      return;
    }
    const dir = index >= p.index ? "next" : "prev";
    const key = p.key + 1;
    prev.current = { id: space.id, index, key };
    const incoming = { id: space.id, color: SWATCH[space.color], phase: motionOK() ? `in-${dir}` : "", key };
    setLayers((ls) => (motionOK() ? [...ls.filter((l) => !l.phase.startsWith("out")).map((l) => ({ ...l, phase: `out-${dir}` })), incoming] : [incoming]));
    // Settle even when no animationend comes (a hidden window doesn't animate).
    const t = setTimeout(() => setLayers((ls) => ls.filter((l) => !l.phase.startsWith("out")).map((l) => (l.phase ? { ...l, phase: "" } : l))), SETTLE_MS);
    return () => clearTimeout(t);
  }, [space.id, space.color, index]);

  return (
    <div className="gal-sky" aria-hidden>
      {layers.map((l) => {
        const sky = skyFor(l.id);
        return (
          <div
            key={l.key}
            className={`gal-layer${l.phase ? ` ${l.phase}` : ""}`}
            style={{ backgroundImage: `${sky.stars}, ${sky.clouds}, radial-gradient(70% 45% at 0% 35%, color-mix(in srgb, ${l.color} 9%, transparent), transparent 70%)` }}
            onAnimationEnd={(e) => {
              if (e.target !== e.currentTarget) return;
              setLayers((ls) => ls.filter((x) => !(x.key === l.key && l.phase.startsWith("out"))).map((x) => (x.key === l.key ? { ...x, phase: "" } : x)));
            }}
          />
        );
      })}
    </div>
  );
}
