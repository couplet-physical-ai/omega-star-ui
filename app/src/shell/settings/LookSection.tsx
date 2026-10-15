// Settings › Look: tabs down the side or across the top (the session), theme, density, motion
// and the sidebar's width (Settings › appearance, applied by ../appearance.ts).

import { setAppearance, SIDEBAR_MAX, SIDEBAR_MIN, useAppearance } from "../appearance";
import { useSession } from "../session";

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange(v: T): void }) {
  return (
    <div className="row">
      <label>{label}</label>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LookSection() {
  const { session, call } = useSession();
  const look = useAppearance();
  return (
    <>
      {session && (
        <Seg
          label="Tabs"
          value={session.layout}
          options={[["column", "Down the side"], ["row", "Across the top"]]}
          onChange={(layout) => call("layout_set", { layout })}
        />
      )}
      <Seg label="Theme" value={look.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={(theme) => setAppearance({ theme })} />
      <Seg label="Density" value={look.density} options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} onChange={(density) => setAppearance({ density })} />
      <Seg
        label="Motion"
        value={look.reduceMotion ? "less" : "full"}
        options={[["full", "Full"], ["less", "Reduced"]]}
        onChange={(v) => setAppearance({ reduceMotion: v === "less" })}
      />
      <div className="row">
        <label htmlFor="set-side-w">Sidebar width</label>
        <input
          id="set-side-w"
          type="range"
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          step={4}
          value={look.sidebarWidth}
          onChange={(e) => setAppearance({ sidebarWidth: Number(e.target.value) })}
        />
        <span className="muted mono">{look.sidebarWidth} px</span>
      </div>
    </>
  );
}
