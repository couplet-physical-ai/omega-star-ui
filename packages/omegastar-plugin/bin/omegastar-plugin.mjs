#!/usr/bin/env node
// owned by T-14
const USAGE = `omegastar-plugin <command>

  dev        serve the plugin and print its "Load from URL" link
  build      build dist/ (remoteEntry.js, mf-manifest.json, omegastar-plugin.json)
  validate   check omegastar-plugin.json and the build
  pack       write dist/<id>-<version>.zip and print the digest Omegastar will compute
  publish    upload to Omegastar (--server, --current, --flight a@exowatt.com,b@exowatt.com)
  types      write src/generated/<slug>.ts from /platform/apis/<slug>/types.ts
  status     show what Omegastar has for this plugin

Not implemented yet.`;
console.log(USAGE);
process.exit(process.argv.length > 2 ? 1 : 0);
