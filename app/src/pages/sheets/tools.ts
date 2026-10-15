// The sheet pages' tools (mfgTools, inventoryTools, ordersTools; shared helpers in toolKit), in
// the order the MCP pins expect.

import type { PageTool } from "../tools";
import { mfgTools } from "./mfgTools";
import { inventoryTools } from "./inventoryTools";
import { ordersTools } from "./ordersTools";

export { mfgTools, inventoryTools, ordersTools };

export const sheetsTools: PageTool[] = [...mfgTools, ...inventoryTools, ...ordersTools];
