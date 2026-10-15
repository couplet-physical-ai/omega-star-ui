// Page tools for the spreadsheet-style pages: the Manufacturing sheet (mfg.sheet), Inventory
// (inventory.sheet) and Purchase orders (procurement.orders). They work on each tab's stored
// data ("<kind>/<tab id>"), with the same sample fallback the page shows when nothing is
// stored, and reuse the pages' own model helpers so results match what the person sees.
//
// Each page's tools live in its own module (mfgTools, inventoryTools, ordersTools; shared
// helpers in toolKit); this file keeps the combined list and order the MCP pins expect.

import type { PageTool } from "../tools";
import { mfgTools } from "./mfgTools";
import { inventoryTools } from "./inventoryTools";
import { ordersTools } from "./ordersTools";

export { mfgTools, inventoryTools, ordersTools };

export const sheetsTools: PageTool[] = [...mfgTools, ...inventoryTools, ...ordersTools];
