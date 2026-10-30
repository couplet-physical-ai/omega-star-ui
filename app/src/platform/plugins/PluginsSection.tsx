// owned by T-09
// Settings › Plugins (CONTRACT §6.6): Available (Install · Not now), Installed, Developer (Load from URL).
import { Card, Line } from "../../shell/settings/Card";

export function PluginsSection() {
  return (
    <div className="set-page" aria-label="Plugins">
      <Card>
        <Line title="Plugins" sub="No plugins are available to you yet." />
      </Card>
    </div>
  );
}
