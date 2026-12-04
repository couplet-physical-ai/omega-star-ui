import { useState } from "react";
import { isMobileApp } from "../omega/platform";
import { enterDemo } from "./demo";
import "./demo.css";

/** Secondary, no-account entry point for App Review and other offline visitors. */
export function DemoEntry() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const open = async () => {
    setBusy(true);
    setError(false);
    try {
      await enterDemo();
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <div className={`demo-entry${isMobileApp ? " is-app" : ""}`}>
      {isMobileApp && <p className="demo-entry-or">No Exowatt account?</p>}
      <button type="button" className="demo-entry-link" disabled={busy} onClick={() => void open()}>
        {busy ? "Opening demo workspace…" : "Explore a demo workspace"}
      </button>
      <p>{isMobileApp ? "Every feature with offline sample data · no account or network needed" : "Offline sample data · no sign-in required"}</p>
      {error && <p className="demo-entry-error" role="alert">The demo workspace could not be opened. Reload and try again.</p>}
    </div>
  );
}
