// Settings › Appearance: tabs down the side or across the top (the session), and everything in
// Settings › appearance (applied live by ../appearance.ts): theme, accent, macOS glass and how much of the
// space's colour lies over it, the chrome's colour wash, tone and grain, density, text size,
// corners, the sidebar's width and motion. Copper's General › Appearance plus its space Look
// adjustments (intensity, tone, grain), applied to the whole window.

import { DEFAULT_SETTINGS } from "../../omega/settings";
import { isWebDeploy } from "../../omega/platform";
import { glassSupported, previewAppearance, setAppearance, SIDEBAR_MAX, SIDEBAR_MIN, useAppearance } from "../appearance";
import { useSession } from "../session";
import { Card, Line, Seg, Slider, Switch } from "./Card";

const pct = (v: number) => `${v}%`;
const toneLabel = (v: number) => (v === 0 ? "Normal" : `${v < 0 ? "−" : "+"}${Math.abs(v)}`);
const tintLabel = (v: number) => (v === 0 ? "None" : v === 50 ? "Default" : `${v}%`);

export function LookSection() {
  const { session, call } = useSession();
  const look = useAppearance();
  const canGlass = glassSupported();
  const glassOn = canGlass && look.glass;
  const D = DEFAULT_SETTINGS.appearance;
  const changed = (Object.keys(D) as (keyof typeof D)[]).some((k) => k !== "sidebarWidth" && look[k] !== D[k]);
  return (
    <div className="set-page" aria-label="Appearance settings">
      <Card title="Theme">
        <Line title="Appearance" sub="Light, dark, or whatever the system is doing — pages follow it too">
          <Seg label="Theme" value={look.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={(theme) => setAppearance({ theme })} />
        </Line>
        <Line title="Accent" sub="Buttons, focus and highlights: Raycast red, or Exowatt orange as before">
          <Seg label="Accent" value={look.accent} options={[["red", "Raycast red"], ["orange", "Exowatt orange"]]} onChange={(accent) => setAppearance({ accent })} />
        </Line>
        {session && (
          <Line title="Tabs" sub="Down the side in a sidebar, or across the top">
            <Seg label="Tabs" value={session.layout} options={[["column", "Down the side"], ["row", "Across the top"]]} onChange={(layout) => call("layout_set", { layout })} />
          </Line>
        )}
      </Card>

      <Card title="Window">
        <Line title="Chrome" sub="Around the page: galactic (Raycast black and red, blueprint lines) or the space's own colour">
          <Seg label="Chrome" value={look.chrome} options={[["galactic", "Galactic"], ["space", "Space colour"]]} onChange={(chrome) => setAppearance({ chrome })} />
        </Line>
        <Line
          title="Glass"
          sub={canGlass ? "A translucent, blurred window behind the sidebar and toolbar; the page stays solid" : "A translucent, blurred window — on macOS, in the desktop app"}
          off={!canGlass}
          hidden={isWebDeploy}
        >
          <Switch label="Glass" checked={glassOn} disabled={!canGlass} onChange={(glass) => setAppearance({ glass })} />
        </Line>
        <Line title="Glass tint" sub="How much of the space's colour lies over the blur — less is clearer" off={!glassOn} hidden={isWebDeploy}>
          <Slider label="Glass tint" value={look.glassTint} min={0} max={100} format={pct} disabled={!glassOn} onInput={(glassTint) => previewAppearance({ glassTint })} onCommit={(glassTint) => setAppearance({ glassTint })} />
        </Line>
        <Line title="Space colour" sub="How strongly each space's colour washes the sidebar and the gutters">
          <Slider label="Space colour" value={look.tint} min={0} max={100} format={tintLabel} onInput={(tint) => previewAppearance({ tint })} onCommit={(tint) => setAppearance({ tint })} />
        </Line>
        <Line title="Tone" sub="Darker or brighter around the page; the words stay readable">
          <Slider label="Tone" value={look.tone} min={-100} max={100} step={5} format={toneLabel} onInput={(tone) => previewAppearance({ tone })} onCommit={(tone) => setAppearance({ tone })} />
        </Line>
        <Line title="Grain" sub="A film grain over the chrome, as on Arc's themes">
          <Slider label="Grain" value={look.grain} min={0} max={100} format={(v) => (v ? pct(v) : "Off")} onInput={(grain) => previewAppearance({ grain })} onCommit={(grain) => setAppearance({ grain })} />
        </Line>
      </Card>

      <Card title="Layout">
        <Line title="Density" sub="Row and control spacing">
          <Seg label="Density" value={look.density} options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} onChange={(density) => setAppearance({ density })} />
        </Line>
        <Line title="Text size" sub="Across the sidebar, toolbar and pages">
          <Seg label="Text size" value={look.textSize} options={[["small", "Small"], ["default", "Default"], ["large", "Large"]]} onChange={(textSize) => setAppearance({ textSize })} />
        </Line>
        <Line title="Corners" sub="Rows, the page and controls">
          <Seg label="Corners" value={look.corners} options={[["square", "Square"], ["default", "Default"], ["round", "Round"]]} onChange={(corners) => setAppearance({ corners })} />
        </Line>
        <Line title="Sidebar width" sub="Or drag the sidebar's edge; double-click it to reset" labelFor="set-side-w">
          <Slider
            id="set-side-w"
            label="Sidebar width"
            value={look.sidebarWidth}
            min={SIDEBAR_MIN}
            max={SIDEBAR_MAX}
            step={4}
            format={(v) => `${v} px`}
            onInput={(sidebarWidth) => previewAppearance({ sidebarWidth })}
            onCommit={(sidebarWidth) => setAppearance({ sidebarWidth })}
          />
        </Line>
      </Card>

      <Card title="Motion">
        <Line title="Reduce motion" sub="No slides or fades; the system's own setting is always honoured">
          <Switch label="Reduce motion" checked={look.reduceMotion} onChange={(reduceMotion) => setAppearance({ reduceMotion })} />
        </Line>
      </Card>

      {changed && (
        <p className="set-note">
          <button type="button" className="btn ghost" onClick={() => setAppearance({ ...D, sidebarWidth: look.sidebarWidth })}>
            Reset appearance
          </button>
        </p>
      )}
    </div>
  );
}
