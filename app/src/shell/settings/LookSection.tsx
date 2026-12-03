// Settings › Appearance ("look" is its id), applied live by ../appearance.ts: theme and accent; the
// sidebar (calm tint, or the opt-in galaxy; its width; how long Recent keeps a record); colour
// (space wash, tone, grain, macOS glass); layout (density, text size, corners, motion).

import { DEFAULT_SETTINGS } from "../../omega/settings";
import { isWebDeploy } from "../../omega/platform";
import { glassSupported, previewAppearance, setAppearance, SIDEBAR_MAX, SIDEBAR_MIN, useAppearance } from "../appearance";
import { Card, Line, Seg, Slider, Switch } from "./Card";
import { RecentLine } from "./RecentLine";
import { useNarrow } from "../narrow";

const pct = (v: number) => `${v}%`;
const toneLabel = (v: number) => (v === 0 ? "Normal" : `${v < 0 ? "−" : "+"}${Math.abs(v)}`);
const tintLabel = (v: number) => (v === 0 ? "None" : v === 50 ? "Default" : `${v}%`);

export function LookSection() {
  const narrow = useNarrow(); // the phone drawer has no edge to drag: no sidebar width
  const look = useAppearance();
  const canGlass = glassSupported();
  const glassOn = canGlass && look.glass;
  const D = DEFAULT_SETTINGS.appearance;
  const changed = (Object.keys(D) as (keyof typeof D)[]).some((k) => k !== "sidebarWidth" && look[k] !== D[k]);
  return (
    <div className="set-page" aria-label="Appearance settings">
      <Card title="Theme">
        <Line title="Theme" sub="System follows your computer">
          <Seg label="Theme" value={look.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={(theme) => setAppearance({ theme })} />
        </Line>
        <Line title="Accent" sub="Buttons and highlights">
          <Seg label="Accent" value={look.accent} options={[["red", "Red"], ["orange", "Orange"]]} onChange={(accent) => setAppearance({ accent })} />
        </Line>
      </Card>

      <Card title="Sidebar">
        <Line title="Style" sub={look.chrome === "galaxy" ? "Dark, with a starfield, in the light theme too" : "Calm, in each space's colour"}>
          <Seg label="Sidebar" value={look.chrome} options={[["space", "Tinted"], ["galaxy", "Galaxy"]]} onChange={(chrome) => setAppearance({ chrome })} />
        </Line>
        {!narrow && <Line title="Width" sub="Or drag its edge; double-click to reset" labelFor="set-side-w">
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
        </Line>}
        <RecentLine />
      </Card>

      <Card title="Colour">
        <Line title="Space colour" sub="How much each space's colour shows around the page">
          <Slider label="Space colour" value={look.tint} min={0} max={100} format={tintLabel} onInput={(tint) => previewAppearance({ tint })} onCommit={(tint) => setAppearance({ tint })} />
        </Line>
        <Line title="Tone" sub="Darker or brighter around the page">
          <Slider label="Tone" value={look.tone} min={-100} max={100} step={5} format={toneLabel} onInput={(tone) => previewAppearance({ tone })} onCommit={(tone) => setAppearance({ tone })} />
        </Line>
        <Line title="Grain" sub="A subtle texture on the sidebar">
          <Slider label="Grain" value={look.grain} min={0} max={100} format={(v) => (v ? pct(v) : "Off")} onInput={(grain) => previewAppearance({ grain })} onCommit={(grain) => setAppearance({ grain })} />
        </Line>
        <Line title="Glass" sub={canGlass ? "See-through sidebar; the page stays solid" : "See-through sidebar, in the Mac app"} off={!canGlass} hidden={isWebDeploy}>
          <Switch label="Glass" checked={glassOn} disabled={!canGlass} onChange={(glass) => setAppearance({ glass })} />
        </Line>
        <Line title="Glass tint" sub="Less is clearer" off={!glassOn} hidden={isWebDeploy}>
          <Slider label="Glass tint" value={look.glassTint} min={0} max={100} format={pct} disabled={!glassOn} onInput={(glassTint) => previewAppearance({ glassTint })} onCommit={(glassTint) => setAppearance({ glassTint })} />
        </Line>
      </Card>

      <Card title="Layout">
        <Line title="Density" sub="Row and control spacing">
          <Seg label="Density" value={look.density} options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} onChange={(density) => setAppearance({ density })} />
        </Line>
        <Line title="Text size">
          <Seg label="Text size" value={look.textSize} options={[["small", "Small"], ["default", "Default"], ["large", "Large"]]} onChange={(textSize) => setAppearance({ textSize })} />
        </Line>
        <Line title="Corners">
          <Seg label="Corners" value={look.corners} options={[["square", "Square"], ["default", "Default"], ["round", "Round"]]} onChange={(corners) => setAppearance({ corners })} />
        </Line>
        <Line title="Reduce motion" sub="No slides or fades">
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
