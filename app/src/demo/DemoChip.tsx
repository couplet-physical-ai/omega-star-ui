import { useState } from "react";
import { exitDemo } from "./demo";
import { isDemoMode } from "./mode";
import "./demo.css";

/** A quiet, persistent indicator and the only way to leave the local workspace. */
export function DemoChip({ inline = false }: { inline?: boolean } = {}) {
  const [active] = useState(isDemoMode);
  if (!active) return null;
  return (
    <div className={`demo-chip${inline ? " demo-chip-inline" : ""}`} role="status" aria-label="Demo workspace is active">
      <span className="demo-chip-dot" aria-hidden />
      <span>Demo<span className="demo-chip-full"> workspace</span></span>
      <button type="button" onClick={() => exitDemo()} aria-label="Exit demo workspace">Exit</button>
    </div>
  );
}
