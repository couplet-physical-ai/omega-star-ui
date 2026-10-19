//! The tools: `omega_session`, `omega_catalog`, and `omega_<op>` for every session op.
//! Results are kept small for agents: a compact summary of the session, not the raw JSON
//! (`omega_session` with `full: true` gives that).

use std::collections::BTreeSet;

use omega_core::{Catalog, Op, Session};
use serde_json::{json, Map, Value};

use crate::SessionHost;

pub const PREFIX: &str = "omega_";

/// Ops that exist for the store and tests but aren't offered to agents: spaces come from the
/// catalog (no creating or deleting them), and reconciling with it happens on load.
pub const HIDDEN: [&str; 2] = ["space_delete", "session_reconcile"];

/// Tools of the browser-like build (pins, bookmarks): still listed and answered so an older
/// agent's call doesn't break, but they change nothing and say why.
pub const RETIRED: [(&str, &str); 5] = [
    ("tab_pin", "Pins are gone: every space's pages are its fixed navigation (its Dashboard first, the same for everyone; omega_catalog › spaces[].nav) and anything else opened is a record under Recent. Nothing changed."),
    ("bookmark_add", "Bookmarks are gone: every space's pages are its fixed navigation (omega_catalog › spaces[].nav); open a page with omega_open_page. Nothing changed."),
    ("bookmark_remove", "Bookmarks are gone (spaces have fixed navigation instead), so there is nothing to remove. Nothing changed."),
    ("bookmark_move", "Bookmarks are gone and a space's navigation is fixed, so nothing can be reordered. Nothing changed."),
    ("bookmark_open", "Bookmarks are gone: open the page with omega_open_page {kind} (or a website with omega_web_open {url}). Nothing changed."),
];

/// What a retired tool says when called, if `bare` (its name without omega_) is one.
pub fn retired(bare: &str) -> Option<&'static str> {
    RETIRED.iter().find(|(n, _)| *n == bare).map(|(_, why)| *why)
}

/// One tool's definition.
pub struct ToolDef {
    pub name: String,
    pub description: &'static str,
    pub properties: Value,
    pub required: &'static [&'static str],
}

impl ToolDef {
    pub fn to_json(&self) -> Value {
        let mut props = self.properties.as_object().cloned().unwrap_or_default();
        props.insert(
            "reason".into(),
            json!({ "type": "string", "description": "One short sentence: what you are doing and why. Logged by Omega Star." }),
        );
        json!({
            "name": self.name,
            "description": self.description,
            "inputSchema": {
                "type": "object",
                "properties": Value::Object(props),
                "required": self.required,
                "additionalProperties": false,
            },
        })
    }
}

const COLORS: [&str; 8] = ["orange", "amber", "green", "blue", "purple", "pink", "slate", "red"];

fn s(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}
fn b(description: &str) -> Value {
    json!({ "type": "boolean", "description": description })
}
fn params(description: &str) -> Value {
    json!({ "type": "object", "additionalProperties": { "type": "string" }, "description": description })
}

/// Every tool, in a stable order.
pub fn defs() -> Vec<ToolDef> {
    let tab_id = || s("A tab id (t-…), from omega_session.");
    let space_id = || s("A space id (e.g. manufacturing, or s-… for spaces made later), from omega_session.");
    let color = || json!({ "type": "string", "enum": COLORS });
    let def = |name: &str, description: &'static str, properties: Value, required: &'static [&'static str]| ToolDef {
        name: format!("{PREFIX}{name}"),
        description,
        properties,
        required,
    };
    let mut out = vec![
        def(
            "session",
            "The Omega Star session: spaces (one per lifecycle part) and their open tabs with ids, kinds and titles (nav: true marks a space's fixed navigation pages, its Dashboard first; the rest are records), the active space and tab, splits. Compact by default; full: true returns the raw session JSON.",
            json!({ "full": b("Return the whole session JSON instead of the compact summary.") }),
            &[],
        ),
        def(
            "catalog",
            "The catalog: the spaces with their fixed navigation (nav: page kinds, Dashboard first), the global pages (Home, Activity, My Tuesday), every page kind a tab can hold (kind, title, description, suggested spaces, default params), and the internal web apps (open one with kind \"app\" and params.app = its id).",
            json!({}),
            &[],
        ),
        def(
            "tab_open",
            "Open a page and, by default, show it. page.kind must be a catalog kind. A nav page (Dashboard, Inventory…) has one tab, in the space whose nav lists it: that tab is shown, with params showing exactly that view. A record the space already has open (same kind and key params, e.g. os.entity type + id) is shown too, unless new: true; otherwise a new tab opens, after its parent (and siblings) when given. A space keeps at most 8 record tabs: one more closes the least recently seen into the reopen list.",
            json!({
                "page": {
                    "type": "object",
                    "properties": {
                        "kind": s("A page kind from omega_catalog, e.g. cad.viewer, inventory.sheet, canvas, or app."),
                        "params": params("Page params (string → string), e.g. {\"app\": \"gate\"} for kind app."),
                    },
                    "required": ["kind"],
                },
                "space": s("The space to open it in. Defaults to the active space."),
                "parent": s("The tab it was opened from (for trails)."),
                "activate": b("Show it (default true)."),
                "title": s("A title. Defaults to the page's catalog title."),
                "new": b("A second tab even if the space has this record open (default false)."),
            }),
            &["page"],
        ),
        def(
            "tab_select",
            "Show a tab, switching to its space if needed.",
            json!({ "id": tab_id() }),
            &["id"],
        ),
        def(
            "tab_close",
            "Close a tab (it can be brought back with omega_tab_reopen). Its neighbour is shown.",
            json!({ "id": tab_id() }),
            &["id"],
        ),
        def("tab_reopen", "Bring back the most recently closed tab where it was.", json!({}), &[]),
        def(
            "tab_move",
            "Move a tab to a position in a space (another space, usually: a record shows under that space's Recent). A space's own order no longer shows: its nav pages are fixed and Recent lists records newest first.",
            json!({
                "id": tab_id(),
                "space": space_id(),
                "index": { "type": "integer", "description": "Position among the space's tabs (clamped)." },
            }),
            &["id", "space", "index"],
        ),
        def(
            "tab_update",
            "Rename a tab, or merge page params (small page state such as a file path).",
            json!({ "id": tab_id(), "title": s("The new title."), "params": params("Params to merge into the tab's page params.") }),
            &["id"],
        ),
        def("space_select", "Switch to a space.", json!({ "id": space_id() }), &["id"]),
        def(
            "space_update",
            "Rename a space or change its icon or color. Spaces themselves come from the catalog (catalog/spaces.json): they can't be made or deleted.",
            json!({ "id": space_id(), "name": s("The new name."), "icon": s("A lucide icon name."), "color": color() }),
            &["id"],
        ),
        def(
            "split_set",
            "Show two tabs of a space side by side (left becomes the active tab). Give only space to end the split.",
            json!({ "space": space_id(), "left": tab_id(), "right": tab_id() }),
            &["space"],
        ),
        def(
            "layout_set",
            "Hide or show the sidebar.",
            json!({ "sidebarHidden": b("Hide the sidebar.") }),
            &[],
        ),
        def(
            "session_sweep",
            "The archive, now: close record tabs (any space) nobody has looked at for maxAgeHours, into the reopen list. A space's nav pages (its Dashboard, Inventory…) and what is on screen are never touched. The app runs it at launch, every half hour and on space switch with Settings › tabs.archiveAfter (12h/24h/48h/7d/never; omega_settings_set).",
            json!({
                "maxAgeHours": { "type": "integer", "minimum": 0, "description": "Hours a tab may go unseen (0 does nothing)." },
                "now": s("RFC 3339 time to count from (default: now)."),
            }),
            &["maxAgeHours"],
        ),
    ];
    out.extend(retired_defs());
    out
}

/// The retired tools' definitions: their old arguments, all optional, so old calls still validate.
fn retired_defs() -> Vec<ToolDef> {
    let page = || json!({ "type": "object", "description": "Ignored.", "additionalProperties": true });
    let int = || json!({ "type": "integer", "description": "Ignored." });
    let props = |name: &str| match name {
        "tab_pin" => json!({ "id": s("Ignored."), "pinned": b("Ignored.") }),
        "bookmark_add" => json!({ "space": s("Ignored."), "page": page(), "title": s("Ignored."), "icon": s("Ignored."), "index": int() }),
        "bookmark_move" => json!({ "space": s("Ignored."), "id": s("Ignored."), "index": int() }),
        "bookmark_open" => json!({ "id": s("Ignored."), "space": s("Ignored."), "activate": b("Ignored.") }),
        _ => json!({ "space": s("Ignored."), "id": s("Ignored.") }),
    };
    RETIRED
        .iter()
        .map(|(name, why)| ToolDef { name: format!("{PREFIX}{name}"), description: why, properties: props(name), required: &[] })
        .collect()
}

fn tab_line(s: &Session, id: &str, nav: &BTreeSet<String>) -> Value {
    let Some(t) = s.tabs_by_id.get(id) else { return json!({ "id": id }) };
    let mut o = Map::new();
    o.insert("id".into(), id.into());
    o.insert("kind".into(), t.page.kind.clone().into());
    o.insert("title".into(), t.title.clone().into());
    if let Some(p) = t.page.params.as_ref().filter(|p| !p.is_empty()) {
        let raw = serde_json::to_value(p).unwrap_or_default();
        if raw.to_string().len() <= 160 {
            o.insert("params".into(), raw);
        } else {
            o.insert("params".into(), format!("({} keys; omega_session full:true for them)", p.len()).into());
        }
    }
    if let Some(parent) = &t.parent {
        o.insert("parent".into(), parent.clone().into());
    }
    if nav.contains(id) {
        o.insert("nav".into(), true.into());
    }
    Value::Object(o)
}

/// The compact view of a session agents get back.
pub fn summary(catalog: &Catalog, s: &Session) -> Value {
    let spaces: Vec<Value> = s
        .spaces
        .iter()
        .map(|sp| {
            let nav = omega_core::nav_tabs(catalog, s, sp);
            json!({
                "id": sp.id,
                "name": sp.name,
                "activeTab": sp.active_tab,
                "split": sp.split,
                "tabs": sp.pinned.iter().chain(sp.tabs.iter()).map(|id| tab_line(s, id, &nav)).collect::<Vec<_>>(),
            })
        })
        .collect();
    let active_tab = s.space(&s.active_space).and_then(|sp| sp.active_tab.clone());
    json!({
        "activeSpace": s.active_space,
        "activeTab": active_tab,
        "sidebarHidden": s.sidebar_hidden,
        "spaces": spaces,
        "closed": s.closed.len(),
    })
}

fn text(v: &Value) -> Value {
    json!({ "content": [{ "type": "text", "text": v.to_string() }] })
}

fn tool_error(message: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": message }], "isError": true })
}

/// Why a call couldn't be made at all (as opposed to an op that failed, which is a tool
/// result with `isError`).
#[derive(Debug, PartialEq, Eq)]
pub enum CallError {
    UnknownTool(String),
}

/// Call a tool. `args` is the `arguments` object (may be null).
pub fn call(host: &dyn SessionHost, name: &str, args: Value) -> Result<Value, CallError> {
    let reason = args.get("reason").and_then(Value::as_str).unwrap_or("").to_string();
    tracing::info!(target: "omega_mcp", tool = name, reason = %reason, "tool call");
    let bare = name.strip_prefix(PREFIX).ok_or_else(|| CallError::UnknownTool(name.into()))?;
    match bare {
        "session" | "session_get" => {
            let s = host.session();
            if args.get("full").and_then(Value::as_bool) == Some(true) {
                Ok(text(&serde_json::to_value(&s).unwrap_or_default()))
            } else {
                Ok(text(&summary(host.catalog(), &s)))
            }
        }
        "catalog" | "catalog_get" => Ok(text(&serde_json::to_value(host.catalog()).unwrap_or_default())),
        gone if retired(gone).is_some() => Ok(text(&json!({ "changed": false, "note": retired(gone) }))),
        op if Op::NAMES.contains(&op) && !HIDDEN.contains(&op) => Ok(call_op(host, name, op, args)),
        _ => Err(CallError::UnknownTool(name.into())),
    }
}

/// One session op as a tool: applied, answered with the summary and what it created.
fn call_op(host: &dyn SessionHost, name: &str, op: &str, args: Value) -> Value {
    let mut args = match args {
        Value::Object(o) => o,
        _ => Map::new(),
    };
    args.remove("reason");
    let op = match Op::from_parts(op, Value::Object(args)) {
        Ok(op) => op,
        Err(e) => return tool_error(&e.0),
    };
    let before: BTreeSet<String> = host.session().tabs_by_id.keys().cloned().collect();
    let spaces_before: BTreeSet<String> = host.session().spaces.iter().map(|s| s.id.clone()).collect();
    match host.apply(op) {
        Ok(s) => {
            let mut out = summary(host.catalog(), &s);
            let created: Vec<&String> = s.tabs_by_id.keys().filter(|k| !before.contains(*k)).collect();
            if !created.is_empty() {
                out["createdTabs"] = json!(created);
            }
            let new_spaces: Vec<&String> = s.spaces.iter().map(|x| &x.id).filter(|k| !spaces_before.contains(*k)).collect();
            if !new_spaces.is_empty() {
                out["createdSpaces"] = json!(new_spaces);
            }
            text(&out)
        }
        Err(e) => {
            tracing::info!(target: "omega_mcp", tool = name, "refused: {e}");
            tool_error(&e.0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use omega_core::Catalog;

    #[test]
    fn one_tool_per_op() {
        let names: Vec<String> = defs().into_iter().map(|d| d.name).collect();
        for op in Op::NAMES {
            if op == "session_get" || HIDDEN.contains(&op) {
                assert!(!names.contains(&format!("omega_{op}")), "{op} is not a tool");
                continue;
            }
            assert!(names.contains(&format!("omega_{op}")), "{op}");
        }
        assert!(names.contains(&"omega_session".to_string()));
        assert!(names.contains(&"omega_catalog".to_string()));
        assert_eq!(names.len(), Op::NAMES.len() - 1 - HIDDEN.len() + 2 + RETIRED.len());
        let host = crate::MemoryHost::new(Catalog::builtin().clone());
        assert!(matches!(call(&host, "omega_space_delete", json!({"id": "dodo"})), Err(CallError::UnknownTool(_))));
        assert!(matches!(call(&host, "omega_session_reconcile", json!({})), Err(CallError::UnknownTool(_))));
        // A retired tool answers (not an error), says why, and leaves the session alone.
        let before = host.session();
        for (name, _) in RETIRED {
            let out = call(&host, &format!("omega_{name}"), json!({"id": "t-x", "pinned": true})).unwrap();
            assert!(out.get("isError").is_none(), "{name}");
            assert!(out["content"][0]["text"].as_str().unwrap().contains("Nothing changed"), "{name}");
        }
        assert_eq!(host.session(), before);
        for d in defs() {
            let j = d.to_json();
            assert!(j["inputSchema"]["properties"]["reason"].is_object());
            for r in d.required {
                assert!(j["inputSchema"]["properties"][r].is_object(), "{} requires unknown {r}", d.name);
            }
        }
    }
}
