#!/usr/bin/env node
// owned by T-14
// `npm create @exowatt/omegastar-plugin@latest <dir>`: scaffolds a plugin from ../template.
const dir = process.argv[2];
if (!dir) {
  console.log("Usage: npm create @exowatt/omegastar-plugin@latest <dir>");
  process.exit(0);
}
console.error(`create-omegastar-plugin: not implemented yet (would create ${dir})`);
process.exit(1);
