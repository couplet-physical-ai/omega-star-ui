// Tests: POST /spaces as the server does it (key rules, taken keys, your personal space made once, with its home
// page) and GET /me naming your personal space once you have one.

import { SCHEMA_VERSION } from "../../schema/spec";
import { ConnectError } from "../../../omega/connect";
import type { FakeDocsServer } from "../../data/fake";
import type * as T from "../../data/types";

const KEY = /^[A-Z][A-Z0-9]{1,15}$/;
export const TAKEN_HINT = "Keys of deleted spaces stay reserved for 30 days.";

const personalKey = (s: FakeDocsServer) => `~${s.me.email.split("@")[0].toLowerCase()}`;

function made(s: FakeDocsServer, key: string, name: string, description = ""): T.DocSpace {
  const sp = s.addSpace(key, name);
  sp.description = description;
  if (sp.kind === "personal") sp.owner = s.me;
  sp.home_page_id = s.addPage(key, "Overview").id;
  s.emit("space", { space_id: sp.id, space_key: key, op: "created" });
  return sp;
}

function createSpace(s: FakeDocsServer, b: Record<string, unknown>): T.DocSpace {
  if (b.kind === "personal") return s.spaces.get(personalKey(s)) ?? made(s, personalKey(s), String(b.name ?? s.me.name));
  const key = String(b.key ?? "");
  if (!KEY.test(key)) throw new ConnectError({ status: 400, code: "docs_space_key_invalid", message: "That key isn't valid", hint: "" });
  if (s.spaces.has(key)) throw new ConnectError({ status: 409, code: "docs_space_key_taken", message: "That key is taken", hint: TAKEN_HINT });
  return made(s, key, String(b.name ?? key), String(b.description ?? ""));
}

function me(s: FakeDocsServer): T.Me {
  const own = s.spaces.get(personalKey(s));
  return {
    person: { ...s.me, department: "Software", team: null, title: null }, agent: null, principals: ["everyone", `person:${s.me.email}`], super_admin: false, schema_version: SCHEMA_VERSION,
    personal_space: own ? { id: own.id, key: own.key, name: own.name, icon: own.icon } : null,
    default_space_key: [...s.spaces.keys()][0] ?? null,
    counts: { unread_notifications: s.notifications.filter((x) => !x.read_at).length, starred: s.stars.size, spaces: s.spaces.size },
    ...s.meLimits(),
  };
}

export function installSpacesRoutes(s: FakeDocsServer) {
  s.on("POST", /^\/spaces$/, (_m, b) => createSpace(s, b));
  s.on("GET", /^\/me$/, () => me(s));
}
