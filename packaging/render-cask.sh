#!/usr/bin/env bash
# Renders Casks/omega-star.rb for the private tap Exowatt-PhysicalAI/homebrew-omega-star.
# Usage: packaging/render-cask.sh <version> <dmg-sha256> <tap-checkout>
# scripts/release.sh runs this for every v* tag; run it by hand only to repair a bump.
set -euo pipefail

version="${1:?version, e.g. 0.1.0}"
sha256="${2:?sha256 of omega-star-<version>-macos-arm64.dmg}"
tap="${3:?path to a homebrew-omega-star checkout}"

[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "bad version: $version" >&2; exit 2; }
[[ "$sha256" =~ ^[0-9a-f]{64}$ ]] || { echo "bad sha256: $sha256" >&2; exit 2; }

mkdir -p "$tap/Casks"
cat > "$tap/Casks/omega-star.rb" <<CASK
# Rendered by packaging/render-cask.sh in Exowatt-PhysicalAI/omega-star-ui — do not hand-edit
# Why: the tap is private and so is the release repo, so the download needs a
# vendored GitHub API strategy instead of Homebrew's plain curl fetch.
require_relative "../lib/private_strategy"

cask "omega-star" do
  version "$version"
  sha256 "$sha256"

  url "https://github.com/Exowatt-PhysicalAI/omega-star-ui/releases/download/v#{version}/omega-star-#{version}-macos-arm64.dmg",
      using: GitHubPrivateRepositoryReleaseDownloadStrategy
  name "Omega Star"
  desc "ExoDyne workspace: lifecycle spaces, internal pages in tabs, MCP for agents"
  homepage "https://github.com/Exowatt-PhysicalAI/omega-star-ui"

  # Why: the app updates itself from Omegastar's signed feed (in place, after a click),
  # so a plain brew upgrade leaves it alone; brew upgrade --cask omega-star still works.
  # No livecheck: a private repo has no feed brew could poll; the workflow re-renders this.
  auto_updates true
  depends_on arch: :arm64
  depends_on macos: :monterey

  app "Omega Star.app"

  # Why: the bundle is ad-hoc signed (no Apple Developer ID, not notarized), so
  # Gatekeeper refuses to launch it until the download quarantine flag is cleared.
  postflight_steps do
    run "/usr/bin/xattr", args: ["-cr", "{{appdir}}/Omega Star.app"]
  end

  zap trash: [
    "~/Library/Application Support/com.exowatt.omegastar",
    "~/Library/Caches/com.exowatt.omegastar",
    "~/Library/Saved Application State/com.exowatt.omegastar.savedState",
    "~/Library/WebKit/com.exowatt.omegastar",
  ]
end
CASK
echo "rendered $tap/Casks/omega-star.rb ($version)"
