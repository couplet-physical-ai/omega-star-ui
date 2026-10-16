//! The session tools as a [`ToolProvider`]: `omega_session`, `omega_catalog`, one `omega_<op>`
//! per session op (tools.rs), `omega_open_page` (open a catalog page or app by id),
//! `omega_web_open` (a live site in a web tab), and the easels: `omega_easel_new` (a fresh, named
//! canvas document in a tab) and `omega_easel_rename`.

use std::collections::BTreeMap;

use omega_core::ops::{TabOpenArgs, TabUpdateArgs};
use omega_core::{Op, PageRef};
use serde_json::{json, Value};

use crate::provider::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use crate::tools::{self, CallError};
use crate::SharedHost;

pub struct SessionProvider {
    host: SharedHost,
}

impl SessionProvider {
    pub fn new(host: SharedHost) -> Self {
        SessionProvider { host }
    }
}

/// Read-only session tools; every other one changes the session.
const READS: [&str; 2] = ["omega_session", "omega_catalog"];

fn from_value(v: Value) -> ToolOutput {
    let is_error = v.get("isError").and_then(Value::as_bool).unwrap_or(false);
    let content = v.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
    ToolOutput { content, is_error }
}

fn open_page_tool() -> Tool {
    Tool::new(
        "omega_open_page",
        "Open a page or an internal app by its catalog id in a new tab and show it: {kind: \"inventory.sheet\"} for a page (kinds from omega_catalog: space.home, inventory.sheet, procurement.orders, mfg.sheet, cad.viewer, orb.studio, deploy.timeline, emu.twin, emu.global, ops.board, canvas) or {app: \"gate\"} for an app. For a website use omega_web_open; for a new easel omega_easel_new. If a tab of that page already exists in the space, it is shown instead unless new: true.",
        json!({
            "kind": { "type": "string", "description": "A page kind from omega_catalog (or its title)." },
            "app": { "type": "string", "description": "An internal app id from omega_catalog (or its title)." },
            "space": { "type": "string", "description": "The space to open it in (id from omega_session). Default: the active space." },
            "params": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Page params to add to the catalog defaults (string → string)." },
            "title": { "type": "string", "description": "A tab title. Default: the catalog title." },
            "pinned": { "type": "boolean", "description": "Pin the new tab." },
            "activate": { "type": "boolean", "description": "Show it (default true)." },
            "new": { "type": "boolean", "description": "Open a new tab even if the space already has one of this page." },
        }),
        &[],
        true,
    )
}

fn web_open_tool() -> Tool {
    Tool::new(
        "omega_web_open",
        "Open a website in a web tab (a real browser view, signed in like Safari; one shared profile) and show it. Every page_* tool then reads and drives it like one of our pages, and Jev can work it. If a web tab with the same url is already open in the space it is shown instead, unless new: true. The tab's title, url and favicon follow the page.",
        json!({
            "url": { "type": "string", "description": "An http(s) URL." },
            "space": { "type": "string", "description": "The space to open it in (id from omega_session). Default: the active space." },
            "title": { "type": "string", "description": "A tab title. Default: the site's host, then the page's own title once it loads." },
            "pinned": { "type": "boolean", "description": "Pin the new tab." },
            "activate": { "type": "boolean", "description": "Show it (default true)." },
            "parent": { "type": "string", "description": "The tab it was opened from (a trail)." },
            "new": { "type": "boolean", "description": "Open a new tab even if the space already shows this url." },
        }),
        &["url"],
        true,
    )
}

fn easel_new_tool() -> Tool {
    Tool::new(
        "omega_easel_new",
        "Make a new easel: a fresh, empty canvas document of its own (Copper's canvas) in a new tab under the space's hairline, and show it. Draw on it with canvas_apply / canvas_read (pass the tab). Rename with omega_easel_rename; omega_tab_close closes it (the document stays; easel_list / easel_delete manage documents). Easels in today's tabs are archived with the rest after Settings › tabs.archiveAfter.",
        json!({
            "name": { "type": "string", "description": "Its name (default \"Untitled easel\")." },
            "space": { "type": "string", "description": "The space to open it in. Default: the active space." },
            "activate": { "type": "boolean", "description": "Show it (default true)." },
        }),
        &[],
        true,
    )
}

fn easel_rename_tool() -> Tool {
    Tool::new(
        "omega_easel_rename",
        "Rename an easel (a canvas tab): the tab's title and the document's name.",
        json!({
            "tab": { "type": "string", "description": "The easel's tab id (t-…) from omega_session." },
            "name": { "type": "string", "description": "The new name." },
        }),
        &["tab", "name"],
        true,
    )
}

impl SessionProvider {
    fn web_open(&self, args: &Value) -> ToolOutput {
        let Some(url) = args.get("url").and_then(Value::as_str).map(str::trim).filter(|u| !u.is_empty()) else {
            return ToolOutput::error("give url: an http(s) URL");
        };
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return ToolOutput::error(format!("only http(s) urls open in a web tab, not {url:?}"));
        }
        let s = self.host.session();
        let space = args.get("space").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| s.active_space.clone());
        let Some(sp) = s.space(&space) else {
            return ToolOutput::error(format!("no space {space}; see omega_session"));
        };
        let activate = args.get("activate").and_then(Value::as_bool).unwrap_or(true);
        if args.get("new").and_then(Value::as_bool) != Some(true) {
            let existing = sp.pinned.iter().chain(sp.tabs.iter()).find(|id| {
                s.tabs_by_id.get(*id).is_some_and(|t| {
                    t.page.kind == "web" && t.page.params.as_ref().and_then(|p| p.get("url")).map(String::as_str) == Some(url)
                })
            });
            if let Some(id) = existing.cloned() {
                let out = if activate { self.host.apply(Op::TabSelect(omega_core::ops::IdArgs { id: id.clone() })) } else { Ok(s.clone()) };
                return match out {
                    Ok(next) => {
                        let mut v = tools::summary(&next);
                        v["shownTab"] = id.into();
                        ToolOutput::json(&v)
                    }
                    Err(e) => ToolOutput::error(e.0),
                };
            }
        }
        let mut params: BTreeMap<String, String> = BTreeMap::new();
        params.insert("url".into(), url.to_string());
        let open = TabOpenArgs {
            page: PageRef { kind: "web".into(), params: Some(params) },
            space: Some(space),
            pinned: args.get("pinned").and_then(Value::as_bool),
            parent: args.get("parent").and_then(Value::as_str).map(str::to_string),
            activate: Some(activate),
            title: args.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string),
        };
        self.apply_open(open)
    }

    fn easel_new(&self, args: &Value) -> ToolOutput {
        let s = self.host.session();
        let space = args.get("space").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| s.active_space.clone());
        if s.space(&space).is_none() {
            return ToolOutput::error(format!("no space {space}; see omega_session"));
        }
        let name = args
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or("Untitled easel")
            .to_string();
        let mut params: BTreeMap<String, String> = BTreeMap::new();
        // Each easel is its own canvas document; the tab carries the document id.
        params.insert("doc".into(), omega_core::new_id("c"));
        let open = TabOpenArgs {
            page: PageRef { kind: "canvas".into(), params: Some(params) },
            space: Some(space),
            pinned: None,
            parent: None,
            activate: Some(args.get("activate").and_then(Value::as_bool).unwrap_or(true)),
            title: Some(name),
        };
        self.apply_open(open)
    }

    fn easel_rename(&self, args: &Value) -> ToolOutput {
        let (Some(tab), Some(name)) = (
            args.get("tab").and_then(Value::as_str),
            args.get("name").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty()),
        ) else {
            return ToolOutput::error("give tab (the easel's tab id) and name");
        };
        let s = self.host.session();
        match s.tabs_by_id.get(tab) {
            None => return ToolOutput::error(format!("no tab {tab}; see omega_session")),
            Some(t) if t.page.kind != "canvas" => return ToolOutput::error(format!("tab {tab} is a {} page, not an easel", t.page.kind)),
            Some(_) => {}
        }
        match self.host.apply(Op::TabUpdate(TabUpdateArgs { id: tab.into(), title: Some(name.into()), params: None })) {
            Ok(next) => ToolOutput::json(&tools::summary(&next)),
            Err(e) => ToolOutput::error(e.0),
        }
    }

    /// tab_open, answering the summary with `createdTabs`.
    fn apply_open(&self, open: TabOpenArgs) -> ToolOutput {
        let before: std::collections::BTreeSet<String> = self.host.session().tabs_by_id.keys().cloned().collect();
        match self.host.apply(Op::TabOpen(open)) {
            Ok(next) => {
                let mut v = tools::summary(&next);
                if let Some(id) = next.tabs_by_id.keys().find(|k| !before.contains(*k)) {
                    v["createdTabs"] = json!([id]);
                }
                ToolOutput::json(&v)
            }
            Err(e) => ToolOutput::error(e.0),
        }
    }

    fn open_page(&self, args: &Value) -> ToolOutput {
        let catalog = self.host.catalog();
        let s = self.host.session();
        let want = |v: &str, id: &str, title: &str| v.eq_ignore_ascii_case(id) || v.eq_ignore_ascii_case(title);
        let mut params: BTreeMap<String, String> = BTreeMap::new();
        let (kind, default_title) = if let Some(app) = args.get("app").and_then(Value::as_str) {
            let Some(a) = catalog.apps.iter().find(|a| want(app, &a.id, &a.title)) else {
                let ids: Vec<&str> = catalog.apps.iter().map(|a| a.id.as_str()).collect();
                return ToolOutput::error(format!("no app {app:?}; apps: {}", ids.join(", ")));
            };
            match &a.page {
                // An app built into Omega Star is its own page, not an embedded site.
                Some(kind) => (kind.clone(), a.title.clone()),
                None => {
                    params.insert("app".into(), a.id.clone());
                    params.insert("url".into(), a.url.clone());
                    ("app".to_string(), a.title.clone())
                }
            }
        } else if let Some(kind) = args.get("kind").and_then(Value::as_str) {
            let Some(p) = catalog.pages.iter().find(|p| want(kind, &p.kind, &p.title)) else {
                let kinds: Vec<&str> = catalog.pages.iter().map(|p| p.kind.as_str()).collect();
                return ToolOutput::error(format!("no page kind {kind:?}; kinds: {}", kinds.join(", ")));
            };
            if let Some(d) = &p.params {
                params.extend(d.iter().map(|(k, v)| (k.clone(), v.clone())));
            }
            (p.kind.clone(), p.title.clone())
        } else {
            return ToolOutput::error("give kind (a page kind) or app (an app id); see omega_catalog");
        };
        if let Some(extra) = args.get("params").and_then(Value::as_object) {
            for (k, v) in extra {
                match v.as_str() {
                    Some(v) => {
                        params.insert(k.clone(), v.to_string());
                    }
                    None => return ToolOutput::error(format!("params.{k} must be a string")),
                }
            }
        }
        let space = args.get("space").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| s.active_space.clone());
        let Some(sp) = s.space(&space) else {
            return ToolOutput::error(format!("no space {space}; see omega_session"));
        };
        let activate = args.get("activate").and_then(Value::as_bool).unwrap_or(true);
        // An existing tab of the same page (same kind and, for apps, same app) is shown instead.
        if args.get("new").and_then(Value::as_bool) != Some(true) {
            let existing = sp.pinned.iter().chain(sp.tabs.iter()).find(|id| {
                s.tabs_by_id.get(*id).is_some_and(|t| {
                    t.page.kind == kind
                        && (kind != "app"
                            || t.page.params.as_ref().and_then(|p| p.get("app")) == params.get("app"))
                })
            });
            if let Some(id) = existing.cloned() {
                let out = if activate { self.host.apply(Op::TabSelect(omega_core::ops::IdArgs { id: id.clone() })) } else { Ok(s.clone()) };
                return match out {
                    Ok(next) => {
                        let mut v = tools::summary(&next);
                        v["shownTab"] = id.into();
                        ToolOutput::json(&v)
                    }
                    Err(e) => ToolOutput::error(e.0),
                };
            }
        }
        let title = args.get("title").and_then(Value::as_str).map(str::to_string).or(Some(default_title));
        let page = PageRef { kind, params: if params.is_empty() { None } else { Some(params.into_iter().collect()) } };
        let open = TabOpenArgs {
            page,
            space: Some(space),
            pinned: args.get("pinned").and_then(Value::as_bool),
            parent: None,
            activate: Some(activate),
            title,
        };
        self.apply_open(open)
    }
}

impl ToolProvider for SessionProvider {
    fn tools(&self) -> Vec<Tool> {
        let mut out: Vec<Tool> = tools::defs()
            .iter()
            .map(|d| {
                let j = d.to_json();
                Tool {
                    name: d.name.clone(),
                    description: d.description.to_string(),
                    input_schema: j["inputSchema"].clone(),
                    acts: !READS.contains(&d.name.as_str()),
                }
            })
            .collect();
        out.push(open_page_tool());
        out.push(web_open_tool());
        out.push(easel_new_tool());
        out.push(easel_rename_tool());
        out
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        match name {
            "omega_open_page" => return Some(Box::pin(async move { self.open_page(&args) })),
            "omega_web_open" => return Some(Box::pin(async move { self.web_open(&args) })),
            "omega_easel_new" => return Some(Box::pin(async move { self.easel_new(&args) })),
            "omega_easel_rename" => return Some(Box::pin(async move { self.easel_rename(&args) })),
            _ => {}
        }
        if !name.starts_with(tools::PREFIX) {
            return None;
        }
        // Answer synchronously (ops are quick) but only claim names tools.rs knows.
        match tools::call(self.host.as_ref(), name, args) {
            Ok(v) => Some(Box::pin(async move { from_value(v) })),
            Err(CallError::UnknownTool(_)) => None,
        }
    }
}
