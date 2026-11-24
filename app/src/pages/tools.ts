// Page tools: what agents can do to each page's own data (sheet cells, inventory rows, POs,
// milestones, O&M cards, goals, CAD files, Orb, canvases and Omegastar's shared canvases,
// records, Tuesday, web tabs and embeds), whether or not its tab is open. Every page kind has at
// least one (docs/mcp-coverage.json › pageKinds; src/mcpCoverage.test.ts checks it).
// Each page kind exports its tools from ./<kind>/tools.ts; this file collects them. The
// window reports the list to Rust (page_tools_set) and Rust serves each one as an MCP tool,
// forwarding calls back here as page_request {op: "tool"} (see omega/bridge/index.ts and
// docs/agents.md).
//
// Data is per tab: a page's store key is "<kind>/<tab id>". A tool takes an optional `tab`
// (a tab id from omega_session); without it, it works on the tab of that kind the person is
// looking at, or the one they saw last. Writes go through store.set(key, value, {origin:
// "tool"}) so the open page reloads, after store.sync() so nothing the person typed is lost.

export * from "./toolTypes";
import type { PageTool } from "./toolTypes";
import { isHiddenKind } from "../omega/platform";
import { cadTools } from "./cad/tools";
import { canvasTools } from "./canvas/tools";
import { canvasServerTools } from "./canvas/serverTools";
import { embedTools } from "./embed/tools";
import { recordTools } from "./entity/tools";
import { tuesdayTools } from "./tuesday/tools";
import { zipTools } from "./zip/tools";
import { webTools } from "./web/tools";
import { glanceTools } from "./glance/tools";
import { changewatchTools } from "./changewatch/tools";
import { docsTools } from "../docs/pages/tools";
import { journeyTools } from "./entity/journeyTools";
import { unitTools } from "./unit/tools";
import { transitTools } from "./transit/tools";
import { scenesTools } from "./scenes/tools";
import { timelineTools } from "./deploy/tools";
import { commissionTools, sitesTools } from "./commission/tools";
import { homeTools } from "./home/tools";
import { opsTools } from "./ops/tools";
import { emsTools } from "./ems/tools";
import { orbTools } from "./orb/tools";
import { sheetsTools } from "./sheets/tools";
import { wiringTools } from "./wiring/tools";
import { platformTools } from "../platform/tools";

export const pageTools: PageTool[] = [
  ...sheetsTools,
  ...timelineTools,
  ...commissionTools,
  ...sitesTools,
  ...wiringTools,
  ...opsTools,
  ...emsTools,
  ...homeTools,
  ...cadTools,
  ...orbTools,
  ...canvasTools,
  ...canvasServerTools,
  ...recordTools,
  ...tuesdayTools,
  ...zipTools,
  ...webTools,
  ...embedTools,
  ...glanceTools,
  ...changewatchTools,
  ...docsTools,
  ...journeyTools,
  ...unitTools,
  ...transitTools,
  ...scenesTools,
  ...platformTools,
].filter((t) => !t.kinds.some(isHiddenKind)); // the web build's hidden pages offer no tools

export const toolByName = (name: string) => pageTools.find((t) => t.name === name);

/** What Rust gets (page_tools_set). */
export const toolList = () =>
  pageTools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, acts: t.acts, kinds: t.kinds }));
