// The platform's page tools, for pages/tools.ts. `kinds` is "settings": they belong to Settings sections, not a page.
import type { PageTool } from "../pages/toolTypes";
import { layoutTools } from "./layout/tools";
import { pluginTools } from "./plugins/tools";

export const platformTools: PageTool[] = [...layoutTools, ...pluginTools];
