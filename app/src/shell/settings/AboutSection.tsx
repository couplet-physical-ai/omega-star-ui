// Settings › About: the version and where it runs, a line about updates that leads to Settings ›
// Updates (Copper's AboutUpdatesLine), where to look for help, and — in a browser only — starting
// over with the default spaces (it used to sit under Look). The design system's lockup heads it.

import { omega } from "../../omega";
import { asset, isWebDeploy } from "../../omega/platform";
import { useUpdates } from "../updates/state";
import { modKey } from "../session";
import { Card, Line } from "./Card";
import { buildLabel } from "./UpdatesSection";

const openSection = (section: string) => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section }, cancelable: true }));

export function AboutSection() {
  const { status } = useUpdates();
  const version = status && status.platform !== "web" ? status.current : null;
  const where = omega.isDesktop ? `the desktop app${status?.platform && status.platform !== "web" ? ` on ${status.platform === "macos" ? "macOS" : status.platform === "windows" ? "Windows" : "Linux"}` : ""}` : "a browser";
  const dev = status?.channel === "dev" && !status.overridden;
  const upd = dev
    ? "Updates are off in development builds"
    : status?.available && status.latest
      ? `Omega Star ${status.latest} is out`
      : status?.phase === "ready"
        ? "An update is ready — relaunch to use it"
        : "Updates";
  // What this copy was built from (src-tauri/build.rs): "Development build (9d3e7b1, Oct 14, 2026) from mvp, CI run 42."
  const b = version ? status?.build : null;
  const built = b && (b.sha || b.committedAt) ? ` ${buildLabel(b)}${b.branch ? ` from ${b.branch}` : ""}${b.run ? `, CI run ${b.run}` : ""}.` : "";
  return (
    <div className="set-page" aria-label="About Omega Star">
      <div className="about-brand">
        <img className="about-lockup on-dark" src={asset("/brand/logo-lockup.svg")} alt="Omega Star" draggable={false} />
        <img className="about-lockup on-light" src={asset("/brand/logo-lockup-light.svg")} alt="Omega Star" draggable={false} />
      </div>
      <Card title="Omega Star">
        <Line title={version ? `Omega Star ${version}` : "Omega Star"} sub={`The ExoDyne workspace, running in ${where}.${built}`} />
        {!isWebDeploy && (
          <Line
            title={upd}
            sub={
              dev
                ? "A CI or local build is never replaced on its own — Settings › Updates says how it compares with the newest release"
                : status?.supported
                  ? `${status.feed ? "Omegastar's signed feed" : "Homebrew"} keeps it current — see Settings › Updates`
                  : "Settings › Updates says where updates come from"
            }
          >
            <button type="button" className={`btn${status?.available ? " primary" : ""}`} onClick={() => openSection("updates")}>
              {status?.available ? "Show" : "Updates…"}
            </button>
          </Line>
        )}
        <Line title="Keyboard shortcuts" sub={`Every shortcut, and ${modKey}K to find any command`}>
          <button type="button" className="btn ghost" onClick={() => openSection("keyboard")}>
            Show
          </button>
        </Line>
        <Line title="Source and issues" sub="github.com/Exowatt-ExoDyne/omega-star">
          <a className="btn ghost" href="https://github.com/Exowatt-ExoDyne/omega-star" target="_blank" rel="noreferrer">
            Open
          </a>
        </Line>
      </Card>
      {!omega.isDesktop && (
        <Card title="This browser">
          <Line title="Start over" sub="Forget every tab and space in this browser and begin with the default spaces">
            <button className="btn" onClick={() => confirm("Forget every tab and space in this browser?") && omega.resetLocal()}>
              Start over with the default spaces
            </button>
          </Line>
        </Card>
      )}
    </div>
  );
}
