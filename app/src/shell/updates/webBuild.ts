// The web build's own facts (vite.config.ts › webBuild): its commit and the app version, for Settings › About
// and › Updates. Null outside a built web app (the desktop app reads its build from Rust).
import { version } from "../../../package.json";

declare const __OMEGA_BUILD__: { id: string; sha: string | null; committedAt: string | null; version: string } | undefined;

export const WEB_BUILD = typeof __OMEGA_BUILD__ === "object" && __OMEGA_BUILD__ ? __OMEGA_BUILD__ : null;

/** The app version this bundle was built at (package.json). */
export const WEB_VERSION: string = WEB_BUILD?.version ?? version;

const seconds = (iso: string | null | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? Math.floor(Date.parse(iso) / 1000) : null);

/** The commit time in Unix seconds, as BuildInfo has it. */
export const webCommitTime = () => seconds(WEB_BUILD?.committedAt);
