// The record's "Now" line (DESIGN §1.7): one badge, one sentence of where it stands, and when. Under the
// lifetime stepper, above the collapsed sections; it replaces the lede, the fact cards and the next-step card.

import type { ReactNode } from "react";
import { Badge, type Tone } from "../../../ui/flow";
import { When } from "../../../ui/human";

export interface NowSpec {
  /** One sentence, no trailing period: "Used in P3 #0088", "At Rack slot B8L". */
  text: ReactNode;
  /** When that became true (the kit's When: "3 h ago", "Fri 03:58", "Oct 16"). */
  at?: string | null;
  /** A word before the time ("since"): the state still holds. */
  atWord?: string;
  /** A state the header's status doesn't already say ("Online", "2 failed"). */
  badge?: { label: ReactNode; tone?: Tone; tip?: string } | null;
  /** The longer explanation (the old lede / next-step detail), on hover. */
  tip?: string | null;
}

export function NowLine({ text, at, atWord, badge, tip, children }: Partial<NowSpec> & { children?: ReactNode }) {
  const body = children ?? text;
  if (!body && !badge) return null;
  return (
    <p className="ent-now" data-present="now">
      <span className="ent-now-k">Now</span>
      {badge && <Badge tone={badge.tone} tip={badge.tip} plain>{badge.label}</Badge>}
      {body && <span className="ent-now-text" title={tip ?? undefined}>{body}</span>}
      {at && <When ts={at} prefix={atWord} className="ent-now-when" />}
    </p>
  );
}
