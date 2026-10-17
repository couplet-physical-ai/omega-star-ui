// One module per entity type, each in its own file so the Record page's types can be worked on apart.
import type { EntityType } from "../kinds";
import { module as commissioning } from "./commissioning";
import { module as connection } from "./connection";
import { module as document } from "./document";
import { module as fault } from "./fault";
import { module as installed_asset } from "./installed_asset";
import { module as location } from "./location";
import { module as lot } from "./lot";
import { module as ncr } from "./ncr";
import { module as part } from "./part";
import { module as part_revision } from "./part_revision";
import { module as person } from "./person";
import { module as serial } from "./serial";
import { module as site } from "./site";
import type { TypeModule } from "./types";
import { module as work_order } from "./work_order";

export type { TypeModule } from "./types";

// Each module is typed by its own row; the page hands it the row of the matching type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TYPE_MODULES: Record<EntityType, TypeModule<any>> = {
  part, part_revision, serial, lot, site, installed_asset, ncr, fault, work_order, commissioning, location, person, connection, document,
};
