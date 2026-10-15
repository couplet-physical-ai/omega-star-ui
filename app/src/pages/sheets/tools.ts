// Page tools for the spreadsheet-style pages: the Manufacturing sheet (mfg.sheet), Inventory
// (inventory.sheet) and Inbound & receiving (procurement.orders). Inventory and Inbound read
// and write Omegastar (the local mirror plus server writes) as their pages do; the
// Manufacturing workbook is stored per tab ("mfg.sheet/<tab id>") and also shows live tabs.
//
// Each page's tools live in its own module (mfgTools, inventoryTools, ordersTools; shared
// helpers in toolKit); this file keeps the combined list and order the MCP pins expect.

import type { PageTool } from "../tools";
import { mfgTools } from "./mfgTools";
import { inventoryTools } from "./inventoryTools";
import { ordersTools } from "./ordersTools";

export { mfgTools, inventoryTools, ordersTools };

export const sheetsTools: PageTool[] = [...mfgTools, ...inventoryTools, ...ordersTools];
