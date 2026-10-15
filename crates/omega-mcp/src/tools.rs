//! The tools: `omega_session`, `omega_catalog`, and `omega_<op>` for every session op.
//! Results are kept small for agents: a compact summary of the session, not the raw JSON
//! (`omega_session` with `full: true` gives that).

use std::collections::BTreeSet;

use omega_core::{Op, Session};
use serde_json::{json, Map, Value};

use crate::SessionHost;

pub const PREFIX: &str = "omega_";

/// Ops that exist for the store and tests but aren't offered to agents: spaces come from the
/// catalog (no creating or deleting them), and reconciling with it happens on load.
pub const HIDDEN: [&str; 2] = ["space_delete", "session_reconcile"];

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
    vec![
        def(
            "session",
            "The Omega Star session: spaces (one per lifecycle part), their pinned and today's tabs with ids, kinds and titles, the active space and tab, splits. Compact by default; full: true returns the raw session JSON.",
            json!({ "full": b("Return the whole session JSON instead of the compact summary.") }),
            &[],
        ),
        def(
            "catalog",
            "The catalog: the default spaces, every page kind a tab can hold (kind, title, description, suggested spaces, default params), and the internal web apps (open one with kind \"app\" and params.app = its id).",
            json!({}),
            &[],
        ),
        def(
            "tab_open",
            "Open a page in a new tab (today's tabs unless pinned) and, by default, show it. page.kind must be a catalog kind. A tab opened from another tab (parent) goes right after it and its siblings.",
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
                "pinned": b("Pin it (kept across days) instead of adding to today's tabs."),
                "parent": s("The tab it was opened from (for trails)."),
                "activate": b("Show it (default true)."),
                "title": s("A title. Defaults to the page's catalog title."),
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
            "tab_pin",
            "Pin a tab (move it to the end of the space's pinned tabs) or unpin it (to the end of today's tabs).",
            json!({ "id": tab_id(), "pinned": b("true to pin, false to unpin.") }),
            &["id", "pinned"],
        ),
        def(
            "tab_move",
            "Move a tab to a position in a space (the same one to reorder, or another).",
            json!({
                "id": tab_id(),
                "space": space_id(),
                "index": { "type": "integer", "description": "Position in the target list (clamped)." },
                "pinned": b("Put it among pinned (true) or today's tabs (false). Defaults to where it is now."),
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
            "Put the tabs in a column down the left or a row across the top, or hide/show the sidebar.",
            json!({
                "layout": { "type": "string", "enum": ["column", "row"] },
                "sidebarHidden": b("Hide the sidebar."),
            }),
            &[],
        ),
        def(
            "bookmark_add",
            "Save a page or a site in a space's Bookmarks section (the rows between the pinned pages and today's tabs; omega_session lists them). A live site is page {kind: \"web\", params: {url}}; the title defaults to the site's host.",
            json!({
                "space": s("The space (default: the active one)."),
                "page": {
                    "type": "object",
                    "properties": {
                        "kind": s("A page kind from omega_catalog, e.g. web, inventory.sheet, canvas."),
                        "params": params("Page params, e.g. {\"url\": \"https://…\"} for kind web."),
                    },
                    "required": ["kind"],
                },
                "title": s("The row's title."),
                "icon": s("A lucide icon name (default: the page kind's)."),
                "index": { "type": "integer", "description": "Where to put it (default: the end)." },
            }),
            &["page"],
        ),
        def(
            "bookmark_remove",
            "Remove a bookmark from a space (its open tab, if any, stays as an ordinary tab).",
            json!({ "space": space_id(), "id": s("A bookmark id (b-…) from omega_session.") }),
            &["space", "id"],
        ),
        def(
            "bookmark_move",
            "Reorder a space's bookmarks: move one to an index (clamped).",
            json!({ "space": space_id(), "id": s("A bookmark id (b-…)."), "index": { "type": "integer" } }),
            &["space", "id", "index"],
        ),
        def(
            "bookmark_open",
            "Open a bookmark: one tab per bookmark, so the tab opened from it earlier is shown again rather than a second one. Returns the session; createdTabs says when a tab was made.",
            json!({ "id": s("A bookmark id (b-…) from omega_session."), "space": s("Its space (default: wherever it is)."), "activate": b("Show it (default true).") }),
            &["id"],
        ),
        def(
            "session_sweep",
            "Copper's Today archive, now: close today's tabs (any space) nobody has looked at for maxAgeHours, into the reopen list. Pinned pages, bookmarks and what is on screen are never touched. The app runs it at launch, every half hour and on space switch with Settings › tabs.archiveAfter (12h/24h/48h/7d/never; omega_settings_set).",
            json!({
                "maxAgeHours": { "type": "integer", "minimum": 0, "description": "Hours a tab may go unseen (0 does nothing)." },
                "now": s("RFC 3339 time to count from (default: now)."),
            }),
            &["maxAgeHours"],
        ),
    ]
}

fn tab_line(s: &Session, id: &str) -> Value {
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
    if let Some(b) = &t.bookmark {
        o.insert("bookmark".into(), b.clone().into());
    }
    Value::Object(o)
}

/// One bookmark row: id, title, kind, and the url for a site.
fn bookmark_line(b: &omega_core::Bookmark) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), b.id.clone().into());
    o.insert("title".into(), b.title.clone().into());
    o.insert("kind".into(), b.page.kind.clone().into());
    if let Some(url) = b.page.params.as_ref().and_then(|p| p.get("url")) {
        o.insert("url".into(), url.clone().into());
    }
    Value::Object(o)
}

/// The compact view of a session agents get back.
pub fn summary(s: &Session) -> Value {
    let spaces: Vec<Value> = s
        .spaces
        .iter()
        .map(|sp| {
            json!({
                "id": sp.id,
                "name": sp.name,
                "activeTab": sp.active_tab,
                "split": sp.split,
                "pinned": sp.pinned.iter().map(|id| tab_line(s, id)).collect::<Vec<_>>(),
                "bookmarks": sp.bookmarks.iter().map(bookmark_line).collect::<Vec<_>>(),
                "tabs": sp.tabs.iter().map(|id| tab_line(s, id)).collect::<Vec<_>>(),
            })
        })
        .collect();
    let active_tab = s.space(&s.active_space).and_then(|sp| sp.active_tab.clone());
    json!({
        "activeSpace": s.active_space,
        "activeTab": active_tab,
        "layout": s.layout,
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
                Ok(text(&summary(&s)))
            }
        }
        "catalog" | "catalog_get" => Ok(text(&serde_json::to_value(host.catalog()).unwrap_or_default())),
        op if Op::NAMES.contains(&op) && !HIDDEN.contains(&op) => {
            let mut args = match args {
                Value::Object(o) => o,
                _ => Map::new(),
            };
            args.remove("reason");
            let op = match Op::from_parts(op, Value::Object(args)) {
                Ok(op) => op,
                Err(e) => return Ok(tool_error(&e.0)),
            };
            let before: BTreeSet<String> = host.session().tabs_by_id.keys().cloned().collect();
            let spaces_before: BTreeSet<String> = host.session().spaces.iter().map(|s| s.id.clone()).collect();
            match host.apply(op) {
                Ok(s) => {
                    let mut out = summary(&s);
                    let created: Vec<&String> = s.tabs_by_id.keys().filter(|k| !before.contains(*k)).collect();
                    if !created.is_empty() {
                        out["createdTabs"] = json!(created);
                    }
                    let new_spaces: Vec<&String> =
                        s.spaces.iter().map(|x| &x.id).filter(|k| !spaces_before.contains(*k)).collect();
                    if !new_spaces.is_empty() {
                        out["createdSpaces"] = json!(new_spaces);
                    }
                    Ok(text(&out))
                }
                Err(e) => {
                    tracing::info!(target: "omega_mcp", tool = name, "refused: {e}");
                    Ok(tool_error(&e.0))
                }
            }
        }
        _ => Err(CallError::UnknownTool(name.into())),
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
        assert_eq!(names.len(), Op::NAMES.len() - 1 - HIDDEN.len() + 2);
        let host = crate::MemoryHost::new(Catalog::builtin().clone());
        assert!(matches!(call(&host, "omega_space_delete", json!({"id": "dodo"})), Err(CallError::UnknownTool(_))));
        assert!(matches!(call(&host, "omega_session_reconcile", json!({})), Err(CallError::UnknownTool(_))));
        for d in defs() {
            let j = d.to_json();
            assert!(j["inputSchema"]["properties"]["reason"].is_object());
            for r in d.required {
                assert!(j["inputSchema"]["properties"][r].is_object(), "{} requires unknown {r}", d.name);
            }
        }
    }
}
