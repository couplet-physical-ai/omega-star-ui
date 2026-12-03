// Settings › About: Omega Star and its version, an update line only when there is one, where to
// look for help, and, in a browser only, where its links open and starting over.

import { omega } from "../../omega";
import { asset, isMobileApp, isWebDeploy } from "../../omega/platform";
import { useUpdates } from "../updates/state";
import { useState } from "react";
import { ConfirmDialog, keys as shortcut } from "../../ui/human";
import { Card, Line } from "./Card";
import { LinksLine } from "./LinksLine";
import { buildLabel, buildTip } from "./UpdatesSection";

const openSection = (section: string) => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section }, cancelable: true }));

export function AboutSection() {
  const { status } = useUpdates();
  const version = status ? status.current : null;
  const web = status?.platform === "web";
  const [reset, setReset] = useState(false);
  const dev = status?.channel === "dev" && !status.overridden;
  // Only when there is something to do: a new version, or one waiting for the relaunch.
  const upd = !dev && status?.available && status.latest ? `Omega Star ${status.latest} is out` : !dev && status?.phase === "ready" ? "An update is ready — relaunch to use it" : null;
  // What this build is (src-tauri/build.rs): "Test build from Oct 14, 2026", the commit and CI run in the tooltip.
  const b = version ? status?.build : null;
  const built = b && (b.sha || b.committedAt) ? buildLabel(b, web) : null;
  return (
    <div className="set-page" aria-label="About Omega Star">
      <div className="about-brand">
        <img className="about-lockup on-dark" src={asset("/brand/logo-lockup.svg")} alt="Omega Star" draggable={false} />
        <img className="about-lockup on-light" src={asset("/brand/logo-lockup-light.svg")} alt="Omega Star" draggable={false} />
      </div>
      <Card>
        <Line
          title={version ? `Omega Star ${version}` : "Omega Star"}
          sub={
            <>
              The ExoDyne workspace
              {built && (
                <>
                  {" · "}
                  <span title={buildTip(b!) || undefined}>{built}</span>
                </>
              )}
              {dev && " · updates off"}
            </>
          }
        />
        {!isWebDeploy && upd && (
          <Line title={upd}>
            <button type="button" className="btn primary" onClick={() => openSection("updates")}>
              Show
            </button>
          </Line>
        )}
        {!isMobileApp && (
          <Line title="Keyboard shortcuts" sub={`Every shortcut, and ${shortcut("mod+k")} to find any command`}>
            <button type="button" className="btn ghost" onClick={() => openSection("keyboard")}>
              Show
            </button>
          </Line>
        )}
        <Line title="Source and issues" sub="github.com/Exowatt-PhysicalAI/omega-star">
          <a className="btn ghost" href="https://github.com/Exowatt-PhysicalAI/omega-star" target="_blank" rel="noreferrer">
            Open
          </a>
        </Line>
      </Card>
      {!omega.isDesktop && (
        <Card title="This browser">
          <LinksLine />
          <Line title="Start over" sub="Forget what's open here; your data is safe">
            <button className="btn" onClick={() => setReset(true)}>
              Start over with the default spaces
            </button>
            <ConfirmDialog open={reset} title="Start over?" verb="Start over" danger onCancel={() => setReset(false)} onConfirm={() => omega.resetLocal()}>
              Everything open in this browser is forgotten. Your Exowatt data isn't touched.
            </ConfirmDialog>
          </Line>
        </Card>
      )}
    </div>
  );
}
