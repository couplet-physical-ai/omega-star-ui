// The stable hook replay / present mode keys on (omega/replay/dom.ts): one card per idea, named,
// around a kit section without touching its markup. Empty (its section rendered nothing): hidden.

import type { ReactNode } from "react";

/** Card names a recorder can focus (`?focus=`) and crop. */
export type PresentCardName = "rail" | "builtfrom" | "commissioning" | "installed" | "quality" | "workorders" | "people" | "timeline" | "lots";

export function PresentCard({ name, children }: { name: PresentCardName; children: ReactNode }) {
  return <div className="es-card" data-present-card={name}>{children}</div>;
}
