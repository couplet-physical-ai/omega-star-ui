// owned by T-08
// Settings › Layout (CONTRACT §6.6): my changes (count, Reset), overlays that apply to me, Customize.
import { Card, Line } from "../../shell/settings/Card";

export function LayoutSection() {
  return (
    <div className="set-page" aria-label="Layout">
      <Card>
        <Line title="Your layout" sub="You're using the standard Omega Star layout." />
      </Card>
    </div>
  );
}
