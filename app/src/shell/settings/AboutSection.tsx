// Settings › About: the version and where it runs, a line about updates that leads to Settings ›
// Updates (Copper's AboutUpdatesLine), where to look for help, and — in a browser only — starting
// over with the default spaces (it used to sit under Look). The design system's lockup heads it.

import { omega } from "../../omega";
import { asset, isWebDeploy } from "../../omega/platform";
import { useUpdates } from "../updates/state";
import { modKey } from "../session";
import { Card, Line } from "./Card";

const openSection = (section: string) => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section }, cancelable: true }));

export function AboutSection() {
  const { status } = useUpdates();
  const version = status && status.platform !== "web" ? status.current : null;
  const where = omega.isDesktop ? `the desktop app${status?.platform && status.platform !== "web" ? ` on ${status.platform === "macos" ? "macOS" : status.platform === "windows" ? "Windows" : "Linux"}` : ""}` : "a browser";
  const upd = status?.available && status.latest ? `Omega Star ${status.latest} is out` : status?.phase === "ready" ? "An update is ready — relaunch to use it" : "Updates";
  return (
    <div className="set-page" aria-label="About Omega Star">
      <div className="about-brand">
        <img className="about-lockup on-dark" src={asset("/brand/logo-lockup.svg")} alt="Omega Star" draggable={false} />
        <img className="about-lockup on-light" src={asset("/brand/logo-lockup-light.svg")} alt="Omega Star" draggable={false} />
      </div>
      <Card title="Omega Star">
        <Line title={version ? `Omega Star ${version}` : "Omega Star"} sub={`The ExoDyne workspace, running in ${where}.`} />
        {!isWebDeploy && (
          <Line title={upd} sub={status?.supported ? `${status.feed ? "Omegastar's signed feed" : "Homebrew"} keeps it current — see Settings › Updates` : "Settings › Updates says where updates come from"}>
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
