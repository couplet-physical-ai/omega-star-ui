// `omegastar-plugin <command>`: the CLI entry the bin calls.
import { parseArgs, flag, type Args } from "./args";
import { build, dev, pack, types, validate } from "./commands";
import { client, describeError, readKey, serverUrl, type Client } from "./http";
import { publish, status } from "./publish";

export const USAGE = `omegastar-plugin <command> [--root <dir>]

  dev        serve the plugin (--port, else OMEGASTAR_PLUGIN_PORT, else 5173) and print its "Load from URL" link
  build      vite build into dist/ (remoteEntry.js, mf-manifest.json, omegastar-plugin.json), then validate
  validate   check omegastar-plugin.json, apis/*.json and dist/ (--host-shared react=19.3.1,…; --remote: the server
             checks the apis/*.json specs and space icons too, saving nothing)
  pack       write dist/<id>-<version>.zip and print the digest Omegastar will compute (--json)
  publish    upsert the plugin and its apis/*.json, upload dist/ (--current, --flight a@exowatt.com,b@exowatt.com,
             --no-apis, --note <text>)
  types      write src/generated/<slug>.ts from /platform/apis/<slug>/types.ts ([slug…], default the manifest's apis)
  status     what Omegastar has for this plugin

Server: --server <url>, else OMEGASTAR_URL, else https://omegastar.exowatt.com.
Key: OMEGASTAR_KEY, else ~/.config/omegastar/key (an SSO-minted key).`;

const LOCAL: Record<string, (a: Args) => number | Promise<number>> = { dev, build, validate, pack };
const REMOTE: Record<string, (a: Args, c: Client) => Promise<number>> = { publish, types, status };

/** Runs one command; returns the process exit code. */
export async function runCli(argv: readonly string[]): Promise<number> {
  const a = parseArgs(argv);
  if (a.cmd === "help" || a.flags.help) return console.log(USAGE), 0;
  try {
    if (LOCAL[a.cmd]) return await LOCAL[a.cmd](a);
    if (REMOTE[a.cmd]) return await REMOTE[a.cmd](a, client(serverUrl(flag(a, "server")), readKey()));
    console.error(`unknown command ${a.cmd}\n\n${USAGE}`);
    return 2;
  } catch (e) {
    console.error(`omegastar-plugin ${a.cmd}: ${describeError(e)}`);
    return 1;
  }
}
