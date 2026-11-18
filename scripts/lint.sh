#!/bin/sh
# lint.sh: the test flake guard (landmines rules in app/.oxlintrc.json) over the client's TypeScript.
# Fails on inline disables of a landmines rule too: lower a file's allow count instead of hiding it.
set -eu
cd "$(dirname "$0")/.."
app/node_modules/.bin/oxlint -c app/.oxlintrc.json app/src packages plugins
if grep -rnE '(oxlint|eslint)-disable.*landmines' app/src packages plugins --exclude-dir=node_modules --exclude-dir=dist; then
  echo "lint.sh: inline disables of landmines rules are not allowed; fix the test instead." >&2
  exit 1
fi
