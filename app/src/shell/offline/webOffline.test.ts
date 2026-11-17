// The web build's install manifest and offline worker (webBuild.ts): only `--mode web` gets them; the desktop
// build (Tauri) and the dev server stay as they were.
import { describe, expect, it } from "vitest";
import { offlineHead, shellFiles, webBuild, webManifest } from "../../../webBuild";

const pluginsFor = (mode: string, command = "build") => webBuild(mode, command, { OMEGA_RELEASE_ID: "r1" }, "/tmp/out").plugins.map((p) => p.name);

describe("the web build's install manifest and offline worker", () => {
  it("are added to the web build only", () => {
    expect(pluginsFor("web")).toEqual(["omega-web-release", "omega-web-offline"]);
    expect(webBuild("web", "build", { OMEGA_RELEASE_ID: "r1" }, "/tmp/out").release?.id).toBe("r1");
    expect(pluginsFor("production")).toEqual([]);
    expect(pluginsFor("development", "serve")).toEqual([]);
    expect(pluginsFor("web", "serve")).toEqual([]);
  });

  it("installs as a standalone Omega Star window scoped to /app/, with the app's icons", () => {
    const m = webManifest();
    expect(m).toMatchObject({ name: "Omega Star", short_name: "Omega Star", start_url: "/app/", scope: "/app/", display: "standalone", background_color: "#07080a", theme_color: "#07080a" });
    expect(m.icons.map((i) => [i.src, i.sizes])).toEqual([
      ["/app/brand/mark-192.png", "192x192"],
      ["/app/brand/mark-512.png", "512x512"],
    ]);
  });

  it("is linked with the SSO cookie (everything under /app/ is behind it)", () => {
    const link = offlineHead().find((t) => t.attrs.rel === "manifest");
    expect(link?.attrs).toEqual({ rel: "manifest", href: "/app/manifest.webmanifest", crossorigin: "use-credentials" });
  });

  it("precaches the page and the files the built index.html names", () => {
    const html = `<link rel="icon" href="/app/favicon-64.png"><script type="module" src="/app/assets/index-A1.js"></script>
      <link rel="modulepreload" href="/app/assets/Page-B2.js"><link rel="stylesheet" href="/app/assets/index-C3.css">
      <style>@font-face { src: url(/app/fonts/inter-latin.woff2) format("woff2"); }</style><a href="https://exowatt.com/x">x</a>`;
    expect(shellFiles(html)).toEqual(["/app/", "/app/favicon-64.png", "/app/assets/index-A1.js", "/app/assets/Page-B2.js", "/app/assets/index-C3.css", "/app/fonts/inter-latin.woff2"]);
  });
});
