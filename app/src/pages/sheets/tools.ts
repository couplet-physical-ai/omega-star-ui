// The sheet pages' tools (mfgTools, inventoryTools, ordersTools, inboundTools; shared helpers in
// toolKit), in the order the MCP pins expect.

import type { PageTool } from "../tools";
import { mfgTools } from "./mfgTools";
import { inventoryTools } from "./inventoryTools";
import { ordersTools } from "./ordersTools";
import { inboundTools } from "./inboundTools";

export { mfgTools, inventoryTools, ordersTools, inboundTools };

export const sheetsTools: PageTool[] = [...mfgTools, ...inventoryTools, ...ordersTools, ...inboundTools];
