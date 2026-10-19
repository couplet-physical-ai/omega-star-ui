//! The session tools as a [`ToolProvider`]: `omega_session`, `omega_catalog`, one `omega_<op>`
//! per session op (tools.rs), `omega_open_page` (open a catalog page or app by id),
//! `omega_web_open` (a live site in a web tab), and the easels: `omega_easel_new` (a fresh, named
//! canvas document in a tab) and `omega_easel_rename`.

use std::collections::BTreeMap;

use omega_core::ops::{IdArgs, TabOpenArgs, TabUpdateArgs};
use omega_core::{Catalog, Op, PageRef, Params, Session, Space, Tab};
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
        "Open a page or an internal app by its catalog id and show it: {kind: \"inventory.sheet\"} for a page (kinds from omega_catalog: space.home (a space's Dashboard), inventory.sheet, procurement.orders, mfg.sheet, cad.viewer, orb.studio, deploy.timeline, emu.twin, emu.global, ops.board, canvas) or {app: \"gate\"} for an app. Without space it opens in the active space when that space's nav (or the global Home / Activity / My Tuesday) lists the page, else in the first space whose nav does. For a website use omega_web_open; for a new easel omega_easel_new. A page in a space's nav has one tab: opening it again shows that tab (shownTab); with params it shows exactly that view (e.g. {stage: \"install\"} or {site: \"…\"}: earlier filters on it are cleared, its own setup such as a twin's url stays). A document of a nav page (a canvas doc, a CAD path) and anything else (an app, a record) is a record: an open tab with the same params is reused unless new: true.",
        json!({
            "kind": { "type": "string", "description": "A page kind from omega_catalog (or its title)." },
            "app": { "type": "string", "description": "An internal app id from omega_catalog (or its title)." },
            "space": { "type": "string", "description": "The space to open it in (id from omega_session). Default: the active space." },
            "params": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Page params (string → string), over the catalog defaults; for a nav page, the view to show." },
            "title": { "type": "string", "description": "A tab title. Default: the catalog title." },
            "activate": { "type": "boolean", "description": "Show it (default true)." },
            "new": { "type": "boolean", "description": "Open a new tab even if the space already has one of this app or record (a nav page always has one tab)." },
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
        "Make a new easel: a fresh, empty canvas document of its own in a new record tab (listed under the space's Recent), and show it. Draw on it with canvas_apply / canvas_read (pass the tab). Rename with omega_easel_rename; omega_tab_close closes it (the document stays; easel_list / easel_delete manage documents). Easel tabs age out with other record tabs after Settings › tabs.archiveAfter.",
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
                return self.show_existing(&s, id, activate);
            }
        }
        let mut params: BTreeMap<String, String> = BTreeMap::new();
        params.insert("url".into(), url.to_string());
        let open = TabOpenArgs {
            page: PageRef { kind: "web".into(), params: Some(params) },
            space: Some(space),
            parent: args.get("parent").and_then(Value::as_str).map(str::to_string),
            activate: Some(activate),
            title: args.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string),
            new: args.get("new").and_then(Value::as_bool).filter(|n| *n),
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
            parent: None,
            activate: Some(args.get("activate").and_then(Value::as_bool).unwrap_or(true)),
            title: Some(name),
            new: None,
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
            Ok(next) => ToolOutput::json(&tools::summary(self.host.catalog(), &next)),
            Err(e) => ToolOutput::error(e.0),
        }
    }

    /// tab_open, answering the summary with `createdTabs`, or `shownTab` when a nav page's one
    /// tab was shown instead.
    fn apply_open(&self, open: TabOpenArgs) -> ToolOutput {
        let prev = self.host.session();
        let before: std::collections::BTreeSet<String> = prev.tabs_by_id.keys().cloned().collect();
        let home = self.host.catalog().nav_home(open.space.as_deref().unwrap_or(&prev.active_space), &open.page);
        let kind = open.page.kind.clone();
        match self.host.apply(Op::TabOpen(open)) {
            Ok(next) => {
                let mut v = tools::summary(self.host.catalog(), &next);
                if let Some(id) = next.tabs_by_id.keys().find(|k| !before.contains(*k)) {
                    v["createdTabs"] = json!([id]);
                } else if let Some(id) = home.as_deref().and_then(|h| next.space(h)).and_then(|sp| nav_tab_of(self.host.catalog(), &next, sp, &kind)) {
                    v["shownTab"] = id.into();
                }
                ToolOutput::json(&v)
            }
            Err(e) => ToolOutput::error(e.0),
        }
    }

    /// A tab already open: shown (unless activate is false), answered with `shownTab`.
    fn show_existing(&self, s: &Session, id: String, activate: bool) -> ToolOutput {
        let out = if activate { self.host.apply(Op::TabSelect(IdArgs { id: id.clone() })) } else { Ok(s.clone()) };
        match out {
            Ok(next) => {
                let mut v = tools::summary(self.host.catalog(), &next);
                v["shownTab"] = id.into();
                ToolOutput::json(&v)
            }
            Err(e) => ToolOutput::error(e.0),
        }
    }

    fn open_page(&self, args: &Value) -> ToolOutput {
        let catalog = self.host.catalog();
        let s = self.host.session();
        let (target, explicit) = match (target(catalog, args), explicit_params(args)) {
            (Ok(t), Ok(e)) => (t, e),
            (Err(e), _) | (_, Err(e)) => return e,
        };
        let kind = target.kind;
        let mut params = target.params;
        params.extend(explicit.clone());
        let space = args.get("space").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| default_space(catalog, &s, &kind));
        let Some(sp) = s.space(&space) else {
            return ToolOutput::error(format!("no space {space}; see omega_session"));
        };
        let activate = args.get("activate").and_then(Value::as_bool).unwrap_or(true);
        let title = args.get("title").and_then(Value::as_str).map(str::to_string).or(Some(target.title));
        let page = |p: &Params| PageRef { kind: kind.clone(), params: (!p.is_empty()).then(|| p.clone()) };
        // A nav page has one tab: tab_open shows it with exactly the params given (land_view), not
        // the catalog defaults again (they would undo the page's own setup, e.g. a twin's url).
        if let Some(home) = catalog.nav_home(&space, &page(&params)) {
            let open = s.space(&home).is_some_and(|h| nav_tab_of(catalog, &s, h, &kind).is_some());
            let page = page(if open { &explicit } else { &params });
            return self.apply_open(TabOpenArgs { page, space: Some(space), parent: None, activate: Some(activate), title, new: None });
        }
        // A record: an open tab of the same page (same kind and params) is shown, unless new: true.
        if args.get("new").and_then(Value::as_bool) != Some(true) {
            if let Some(id) = same_page(&s, sp, &kind, &params) {
                return self.show_existing(&s, id, activate);
            }
        }
        let new = args.get("new").and_then(Value::as_bool).filter(|n| *n);
        self.apply_open(TabOpenArgs { page: page(&params), space: Some(space), parent: None, activate: Some(activate), title, new })
    }
}

/// What omega_open_page opens: a page kind, its title and its params (catalog defaults).
struct Target {
    kind: String,
    title: String,
    params: Params,
}

fn named(v: &str, id: &str, title: &str) -> bool {
    v.eq_ignore_ascii_case(id) || v.eq_ignore_ascii_case(title)
}

fn target(catalog: &Catalog, args: &Value) -> Result<Target, ToolOutput> {
    if let Some(app) = args.get("app").and_then(Value::as_str) {
        return app_target(catalog, app);
    }
    let Some(kind) = args.get("kind").and_then(Value::as_str) else {
        return Err(ToolOutput::error("give kind (a page kind) or app (an app id); see omega_catalog"));
    };
    let Some(p) = catalog.pages.iter().find(|p| named(kind, &p.kind, &p.title)) else {
        let kinds: Vec<&str> = catalog.pages.iter().map(|p| p.kind.as_str()).collect();
        return Err(ToolOutput::error(format!("no page kind {kind:?}; kinds: {}", kinds.join(", "))));
    };
    Ok(Target { kind: p.kind.clone(), title: p.title.clone(), params: p.params.clone().unwrap_or_default() })
}

fn app_target(catalog: &Catalog, app: &str) -> Result<Target, ToolOutput> {
    let Some(a) = catalog.apps.iter().find(|a| named(app, &a.id, &a.title)) else {
        let ids: Vec<&str> = catalog.apps.iter().map(|a| a.id.as_str()).collect();
        return Err(ToolOutput::error(format!("no app {app:?}; apps: {}", ids.join(", "))));
    };
    // An app built into Omega Star is its own page, not an embedded site.
    if let Some(kind) = &a.page {
        return Ok(Target { kind: kind.clone(), title: a.title.clone(), params: Params::new() });
    }
    let params = Params::from([("app".to_string(), a.id.clone()), ("url".to_string(), a.url.clone())]);
    Ok(Target { kind: "app".into(), title: a.title.clone(), params })
}

/// The `params` argument as string params (anything else is refused).
fn explicit_params(args: &Value) -> Result<Params, ToolOutput> {
    let mut out = Params::new();
    for (k, v) in args.get("params").and_then(Value::as_object).into_iter().flatten() {
        let Some(v) = v.as_str() else {
            return Err(ToolOutput::error(format!("params.{k} must be a string")));
        };
        out.insert(k.clone(), v.to_string());
    }
    Ok(out)
}

/// Where a page opens without `space`: the active space if its nav (or the global rows) lists
/// it, else the first space whose nav does (orb.studio from Procurement: R&D); an app opens here.
fn default_space(catalog: &Catalog, s: &Session, kind: &str) -> String {
    let here = s.active_space.clone();
    if kind == "app" {
        return here;
    }
    catalog.nav_space(&here, kind).unwrap_or(here)
}

/// The space's nav tab of `kind` (omega_core::nav_tabs), if it has one.
fn nav_tab_of(catalog: &Catalog, s: &Session, sp: &Space, kind: &str) -> Option<String> {
    omega_core::nav_tabs(catalog, s, sp).into_iter().find(|id| s.tabs_by_id.get(id).is_some_and(|t| t.page.kind == kind))
}

/// An open tab in `sp` of `kind` whose params include all of `params`.
fn same_page(s: &Session, sp: &Space, kind: &str, params: &Params) -> Option<String> {
    let same = |t: &Tab| t.page.kind == kind && params.iter().all(|(k, v)| t.page.params.as_ref().and_then(|p| p.get(k)) == Some(v));
    sp.pinned.iter().chain(sp.tabs.iter()).find(|id| s.tabs_by_id.get(*id).is_some_and(same)).cloned()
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
                    acts: !READS.contains(&d.name.as_str()) && tools::retired(&d.name[tools::PREFIX.len()..]).is_none(),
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
