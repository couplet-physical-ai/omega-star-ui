//! The session ops as pure functions: `(catalog, session, op) → new session`.
//!
//! A line-for-line port of `client/app/src/omega/ops.ts`; the fixtures in `tests/fixtures/ops`
//! run against both.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::types::{Bookmark, Catalog, CatalogBookmark, ClosedTab, Layout, PageRef, Params, Session, Space, SpaceColor, Split, Tab};

/// How many recently closed tabs the session remembers.
pub const CLOSED_LIMIT: usize = 25;

/// An op that can't be applied. The message is shown to the user / the agent.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct OpError(pub String);

impl OpError {
    pub fn new(message: impl Into<String>) -> Self {
        OpError(message.into())
    }
}

/// Now, RFC 3339 UTC with milliseconds (the same shape as JS `toISOString`).
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// `t-<uuid v4>` for tabs, `s-<uuid v4>` for spaces.
pub fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", uuid::Uuid::new_v4())
}

// ---------------------------------------------------------------------------------------------
// Args

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoArgs {}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabOpenArgs {
    pub page: PageRef,
    pub space: Option<String>,
    pub pinned: Option<bool>,
    pub parent: Option<String>,
    pub activate: Option<bool>,
    pub title: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdArgs {
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabPinArgs {
    pub id: String,
    pub pinned: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabMoveArgs {
    pub id: String,
    pub space: String,
    pub index: i64,
    pub pinned: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabUpdateArgs {
    pub id: String,
    pub title: Option<String>,
    pub params: Option<Params>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpaceUpdateArgs {
    pub id: String,
    pub name: Option<String>,
    pub icon: Option<String>,
    pub color: Option<SpaceColor>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceDeleteArgs {
    pub id: String,
    pub keep_tabs_in: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitSetArgs {
    pub space: String,
    pub left: Option<String>,
    pub right: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSetArgs {
    pub layout: Option<Layout>,
    pub sidebar_hidden: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookmarkAddArgs {
    pub space: Option<String>,
    pub page: PageRef,
    pub title: Option<String>,
    pub icon: Option<String>,
    pub index: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookmarkRemoveArgs {
    pub space: String,
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookmarkMoveArgs {
    pub space: String,
    pub id: String,
    pub index: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookmarkOpenArgs {
    pub id: String,
    pub space: Option<String>,
    pub activate: Option<bool>,
}

/// Copper's Today archive: close today's tabs nobody has looked at for `max_age_hours`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSweepArgs {
    /// Whole hours (12, 24, 48, 168); 0 does nothing.
    pub max_age_hours: u32,
    /// RFC 3339; now when absent (tests pass one).
    pub now: Option<String>,
}

/// The catalog is the source of spaces: `seed` names catalog spaces whose bookmarks and pinned
/// sites must be (re)seeded (the store passes the spaces whose JSON had no `bookmarks` key).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionReconcileArgs {
    pub seed: Option<Vec<String>>,
}

/// One session op. Names match the Tauri commands and the MCP tools minus `omega_`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Op {
    SessionGet,
    TabOpen(TabOpenArgs),
    TabSelect(IdArgs),
    TabClose(IdArgs),
    TabReopen,
    TabPin(TabPinArgs),
    TabMove(TabMoveArgs),
    TabUpdate(TabUpdateArgs),
    SpaceSelect(IdArgs),
    SpaceUpdate(SpaceUpdateArgs),
    /// Kept for the store and tests; not offered in the UI or over MCP (spaces come from the catalog).
    SpaceDelete(SpaceDeleteArgs),
    SplitSet(SplitSetArgs),
    LayoutSet(LayoutSetArgs),
    BookmarkAdd(BookmarkAddArgs),
    BookmarkRemove(BookmarkRemoveArgs),
    BookmarkMove(BookmarkMoveArgs),
    BookmarkOpen(BookmarkOpenArgs),
    SessionSweep(SessionSweepArgs),
    SessionReconcile(SessionReconcileArgs),
}

impl Op {
    /// Every op name, in the order of the architecture table.
    pub const NAMES: [&'static str; 19] = [
        "session_get",
        "tab_open",
        "tab_select",
        "tab_close",
        "tab_reopen",
        "tab_pin",
        "tab_move",
        "tab_update",
        "space_select",
        "space_update",
        "space_delete",
        "split_set",
        "layout_set",
        "bookmark_add",
        "bookmark_remove",
        "bookmark_move",
        "bookmark_open",
        "session_sweep",
        "session_reconcile",
    ];

    pub fn name(&self) -> &'static str {
        match self {
            Op::SessionGet => "session_get",
            Op::TabOpen(_) => "tab_open",
            Op::TabSelect(_) => "tab_select",
            Op::TabClose(_) => "tab_close",
            Op::TabReopen => "tab_reopen",
            Op::TabPin(_) => "tab_pin",
            Op::TabMove(_) => "tab_move",
            Op::TabUpdate(_) => "tab_update",
            Op::SpaceSelect(_) => "space_select",
            Op::SpaceUpdate(_) => "space_update",
            Op::SpaceDelete(_) => "space_delete",
            Op::SplitSet(_) => "split_set",
            Op::LayoutSet(_) => "layout_set",
            Op::BookmarkAdd(_) => "bookmark_add",
            Op::BookmarkRemove(_) => "bookmark_remove",
            Op::BookmarkMove(_) => "bookmark_move",
            Op::BookmarkOpen(_) => "bookmark_open",
            Op::SessionSweep(_) => "session_sweep",
            Op::SessionReconcile(_) => "session_reconcile",
        }
    }

    /// Whether applying it can change the session (everything but `session_get`).
    pub fn mutates(&self) -> bool {
        !matches!(self, Op::SessionGet)
    }

    /// Build an op from its name and JSON args (`null`/missing args = `{}`).
    /// Unknown fields in args (e.g. an agent's `reason`) are ignored.
    pub fn from_parts(name: &str, args: Value) -> Result<Op, OpError> {
        let args = if args.is_null() { Value::Object(Default::default()) } else { args };
        fn de<T: serde::de::DeserializeOwned>(name: &str, v: Value) -> Result<T, OpError> {
            serde_json::from_value(v).map_err(|e| OpError(format!("bad args for {name}: {e}")))
        }
        Ok(match name {
            "session_get" => Op::SessionGet,
            "tab_open" => Op::TabOpen(de(name, args)?),
            "tab_select" => Op::TabSelect(de(name, args)?),
            "tab_close" => Op::TabClose(de(name, args)?),
            "tab_reopen" => Op::TabReopen,
            "tab_pin" => Op::TabPin(de(name, args)?),
            "tab_move" => Op::TabMove(de(name, args)?),
            "tab_update" => Op::TabUpdate(de(name, args)?),
            "space_select" => Op::SpaceSelect(de(name, args)?),
            "space_update" => Op::SpaceUpdate(de(name, args)?),
            "space_delete" => Op::SpaceDelete(de(name, args)?),
            "split_set" => Op::SplitSet(de(name, args)?),
            "layout_set" => Op::LayoutSet(de(name, args)?),
            "bookmark_add" => Op::BookmarkAdd(de(name, args)?),
            "bookmark_remove" => Op::BookmarkRemove(de(name, args)?),
            "bookmark_move" => Op::BookmarkMove(de(name, args)?),
            "bookmark_open" => Op::BookmarkOpen(de(name, args)?),
            "session_sweep" => Op::SessionSweep(de(name, args)?),
            "session_reconcile" => Op::SessionReconcile(de(name, args)?),
            other => return Err(OpError(format!("unknown op {other}"))),
        })
    }
}

/// `{op, args}`.
impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Op, D::Error> {
        #[derive(Deserialize)]
        struct Parts {
            op: String,
            #[serde(default)]
            args: Value,
        }
        let p = Parts::deserialize(d)?;
        Op::from_parts(&p.op, p.args).map_err(serde::de::Error::custom)
    }
}

// ---------------------------------------------------------------------------------------------
// Helpers

/// Where a tab lives: its space (index into `spaces`), whether it's pinned, and its index.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Loc {
    pub space: usize,
    pub pinned: bool,
    pub index: usize,
}

pub fn locate(s: &Session, tab_id: &str) -> Option<Loc> {
    for (si, sp) in s.spaces.iter().enumerate() {
        if let Some(p) = sp.pinned.iter().position(|t| t == tab_id) {
            return Some(Loc { space: si, pinned: true, index: p });
        }
        if let Some(t) = sp.tabs.iter().position(|t| t == tab_id) {
            return Some(Loc { space: si, pinned: false, index: t });
        }
    }
    None
}

fn space_idx(s: &Session, id: &str) -> Result<usize, OpError> {
    s.spaces
        .iter()
        .position(|x| x.id == id)
        .ok_or_else(|| OpError(format!("no space {id}")))
}

fn no_tab(id: &str) -> OpError {
    OpError(format!("no tab {id}"))
}

/// The host of an http(s) URL without a leading "www." (a web tab's default title), or "".
pub fn host_of(url: &str) -> String {
    let Some(at) = url.find("://") else { return String::new() };
    let rest = &url[at + 3..];
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = rest[..end].to_lowercase();
    host.strip_prefix("www.").map(str::to_string).unwrap_or(host)
}

fn title_for(catalog: &Catalog, kind: &str, params: Option<&Params>) -> String {
    if kind == "app" {
        if let Some(app) = params.and_then(|p| p.get("app")).and_then(|id| catalog.app(id)) {
            return app.title.clone();
        }
    }
    if kind == "web" {
        if let Some(url) = params.and_then(|p| p.get("url")) {
            let host = host_of(url);
            if !host.is_empty() {
                return host;
            }
        }
    }
    catalog.page(kind).map(|p| p.title.clone()).unwrap_or_else(|| kind.to_string())
}

fn make_tab(catalog: &Catalog, page: &PageRef, parent: Option<String>, title: Option<String>) -> Tab {
    let t = now();
    Tab {
        id: new_id("t"),
        page: PageRef { kind: page.kind.clone(), params: Some(page.params.clone().unwrap_or_default()) },
        title: title.unwrap_or_else(|| title_for(catalog, &page.kind, page.params.as_ref())),
        parent,
        created_at: t.clone(),
        last_seen: t,
        bookmark: None,
    }
}

/// A catalog page or site as a PageRef: the page's default params under the entry's own.
fn page_of(catalog: &Catalog, e: &CatalogBookmark) -> PageRef {
    let mut params = catalog.page(&e.kind).and_then(|d| d.params.clone()).unwrap_or_default();
    if let Some(p) = &e.params {
        params.extend(p.iter().map(|(k, v)| (k.clone(), v.clone())));
    }
    if e.kind == "web" {
        if let Some(icon) = &e.icon {
            params.entry("icon".into()).or_insert_with(|| icon.clone());
        }
    }
    PageRef { kind: e.kind.clone(), params: Some(params) }
}

fn bookmark_of(catalog: &Catalog, e: &CatalogBookmark) -> Bookmark {
    let page = page_of(catalog, e);
    Bookmark {
        id: new_id("b"),
        title: e.title.clone().unwrap_or_else(|| title_for(catalog, &e.kind, page.params.as_ref())),
        page,
        icon: e.icon.clone(),
    }
}

/// The tabs pinned in a catalog space: its pinned page kinds, then the sites pinned everywhere.
fn pinned_of(catalog: &Catalog, kinds: &[String], tabs_by_id: &mut std::collections::BTreeMap<String, Tab>) -> Vec<String> {
    let entries = kinds
        .iter()
        .map(|kind| CatalogBookmark { kind: kind.clone(), params: None, title: None, icon: None, note: None })
        .chain(catalog.pinned_sites.iter().cloned());
    entries
        .map(|e| {
            let tab = make_tab(catalog, &page_of(catalog, &e), None, e.title.clone());
            let id = tab.id.clone();
            tabs_by_id.insert(id.clone(), tab);
            id
        })
        .collect()
}

fn space_from_catalog(catalog: &Catalog, cs: &crate::types::CatalogSpace, tabs_by_id: &mut std::collections::BTreeMap<String, Tab>) -> Space {
    let pinned = pinned_of(catalog, &cs.pinned, tabs_by_id);
    Space {
        id: cs.id.clone(),
        name: cs.name.clone(),
        icon: cs.icon.clone(),
        color: cs.color,
        lifecycle: cs.lifecycle.clone(),
        active_tab: pinned.first().cloned(),
        pinned,
        tabs: vec![],
        split: None,
        bookmarks: cs.bookmarks.iter().map(|e| bookmark_of(catalog, e)).collect(),
        custom: vec![],
    }
}

/// A fresh session from the catalog: one space per catalog space, its pinned pages open.
pub fn initial_session(catalog: &Catalog) -> Session {
    let mut tabs_by_id = std::collections::BTreeMap::new();
    let spaces: Vec<Space> = catalog.spaces.iter().map(|cs| space_from_catalog(catalog, cs, &mut tabs_by_id)).collect();
    Session {
        version: 1,
        active_space: spaces.first().map(|s| s.id.clone()).unwrap_or_default(),
        layout: Layout::Column,
        sidebar_hidden: false,
        spaces,
        tabs_by_id,
        closed: vec![],
    }
}

/// A bookmark's page without the icon hint, for "is this site already bookmarked".
fn page_key(p: &PageRef) -> String {
    let mut params = p.params.clone().unwrap_or_default();
    params.remove("icon");
    format!("{}|{}", p.kind, serde_json::to_string(&params).unwrap_or_default())
}

/// Drop the pinned sites the catalog has retired (`retired_pinned_sites`, exact URLs) from every
/// space: a build that once seeded them into every space (Slack, Gmail, Calendar) no longer
/// wants them. Only pinned web tabs on a retired URL go; anything else the person pinned or
/// opened stays. A site the catalog pins again is never dropped.
fn retire_pinned_sites(catalog: &Catalog, s: &mut Session) {
    let live: std::collections::BTreeSet<&String> =
        catalog.pinned_sites.iter().filter_map(|e| e.params.as_ref().and_then(|p| p.get("url"))).collect();
    let retired: std::collections::BTreeSet<&String> = catalog.retired_pinned_sites.iter().filter(|u| !live.contains(u)).collect();
    if retired.is_empty() {
        return;
    }
    let is_retired = |t: &Tab| {
        t.page.kind == "web" && t.page.params.as_ref().and_then(|p| p.get("url")).is_some_and(|u| retired.contains(u))
    };
    for si in 0..s.spaces.len() {
        let ids: Vec<String> = s.spaces[si].pinned.clone();
        for id in ids {
            let Some(tab) = s.tabs_by_id.get(&id).filter(|t| is_retired(t)).cloned() else { continue };
            let index = s.spaces[si].pinned.iter().position(|p| p == &id).unwrap_or(0);
            s.spaces[si].pinned.retain(|p| p != &id);
            s.tabs_by_id.remove(&id);
            for t in s.tabs_by_id.values_mut() {
                if t.parent.as_deref() == Some(id.as_str()) {
                    t.parent = tab.parent.clone();
                }
            }
            let sp = &mut s.spaces[si];
            if sp.active_tab.as_deref() == Some(id.as_str()) {
                sp.active_tab = neighbour(sp, true, index);
            }
            fix_split(sp);
        }
    }
    s.closed.retain(|c| !(c.pinned && is_retired(&c.tab)));
}

/// session_reconcile's work: the catalog is the source of spaces. A catalog space the session
/// lacks is added where the catalog puts it (its pinned pages, the sites pinned everywhere, its
/// bookmarks); spaces no longer in the catalog are folded into the first space (their tabs as
/// today's tabs, their bookmarks after its own) rather than lost; pinned sites the catalog has
/// retired are removed first; `seed` names catalog spaces
/// whose bookmarks and pinned sites must be (re)seeded. Names, colours, tabs and the active tab
/// of a space the person has are kept.
pub fn reconcile(catalog: &Catalog, s: &mut Session, seed: &[String]) {
    retire_pinned_sites(catalog, s);
    let old = std::mem::take(&mut s.spaces);
    let mut spaces: Vec<Space> = Vec::with_capacity(catalog.spaces.len());
    let mut leftovers: Vec<Space> = Vec::new();
    let mut by_id: std::collections::BTreeMap<String, Space> = old.into_iter().map(|sp| (sp.id.clone(), sp)).collect();
    for cs in &catalog.spaces {
        spaces.push(match by_id.remove(&cs.id) {
            Some(mut sp) => {
                // A catalog rename / new icon / colour reaches everyone, unless the person set their own.
                let custom = |k: &str| sp.custom.iter().any(|c| c == k);
                if !custom("name") {
                    sp.name = cs.name.clone();
                }
                if !custom("icon") {
                    sp.icon = cs.icon.clone();
                }
                if !custom("color") {
                    sp.color = cs.color;
                }
                sp.lifecycle = cs.lifecycle.clone();
                sp
            }
            None => space_from_catalog(catalog, cs, &mut s.tabs_by_id),
        });
    }
    leftovers.extend(by_id.into_values());
    if let Some(first) = spaces.first_mut() {
        for sp in leftovers {
            first.tabs.extend(sp.pinned.iter().cloned());
            first.tabs.extend(sp.tabs.iter().cloned());
            first.bookmarks.extend(sp.bookmarks.iter().cloned());
            if s.active_space == sp.id {
                s.active_space = first.id.clone();
            }
        }
    }
    for id in seed {
        let Some(cs) = catalog.spaces.iter().find(|c| &c.id == id) else { continue };
        let Some(sp) = spaces.iter_mut().find(|x| &x.id == id) else { continue };
        let have: std::collections::BTreeSet<String> = sp.bookmarks.iter().map(|b| page_key(&b.page)).collect();
        for e in &cs.bookmarks {
            let b = bookmark_of(catalog, e);
            if !have.contains(&page_key(&b.page)) {
                sp.bookmarks.push(b);
            }
        }
        let pinned_urls: std::collections::BTreeSet<String> = sp
            .pinned
            .iter()
            .filter_map(|t| s.tabs_by_id.get(t).and_then(|t| t.page.params.as_ref()).and_then(|p| p.get("url")).cloned())
            .collect();
        for site in &catalog.pinned_sites {
            if site.params.as_ref().and_then(|p| p.get("url")).is_some_and(|u| pinned_urls.contains(u)) {
                continue;
            }
            let tab = make_tab(catalog, &page_of(catalog, site), None, site.title.clone());
            let id = tab.id.clone();
            s.tabs_by_id.insert(id.clone(), tab);
            sp.pinned.push(id);
        }
    }
    s.spaces = spaces;
    if !s.spaces.iter().any(|x| x.id == s.active_space) {
        if let Some(first) = s.spaces.first() {
            s.active_space = first.id.clone();
        }
    }
}

fn detach(s: &mut Session, tab_id: &str) -> Option<Loc> {
    let loc = locate(s, tab_id)?;
    let sp = &mut s.spaces[loc.space];
    if loc.pinned {
        sp.pinned.remove(loc.index);
    } else {
        sp.tabs.remove(loc.index);
    }
    Some(loc)
}

/// The tab to select after a tab leaves `sp` from (`pinned`, `index`): the next tab in its
/// list, else the previous, else the last of today's tabs, else the first pinned one.
fn neighbour(sp: &Space, pinned: bool, index: usize) -> Option<String> {
    let list = if pinned { &sp.pinned } else { &sp.tabs };
    list.get(index)
        .or_else(|| index.checked_sub(1).and_then(|i| list.get(i)))
        .or_else(|| sp.tabs.last())
        .or_else(|| sp.pinned.first())
        .cloned()
}

/// Make `id` the tab in front of space `si`: the one it replaces was seen until now.
fn show(s: &mut Session, si: usize, id: &str) {
    let prev = s.spaces[si].active_tab.clone();
    if let Some(p) = prev.filter(|p| p != id) {
        if let Some(t) = s.tabs_by_id.get_mut(&p) {
            t.last_seen = now();
        }
    }
    s.spaces[si].active_tab = Some(id.to_string());
    s.active_space = s.spaces[si].id.clone();
    if let Some(t) = s.tabs_by_id.get_mut(id) {
        t.last_seen = now();
    }
}

/// tab_close's work: remember the tab in `closed`, relink its children, select the neighbour.
fn close_tab(s: &mut Session, id: &str) -> bool {
    let tab = s.tabs_by_id.get(id).cloned();
    let loc = detach(s, id);
    let (Some(tab), Some(loc)) = (tab, loc) else { return false };
    s.tabs_by_id.remove(id);
    s.closed.insert(0, ClosedTab { tab: tab.clone(), space: s.spaces[loc.space].id.clone(), pinned: loc.pinned, index: loc.index });
    s.closed.truncate(CLOSED_LIMIT);
    // Children of a closed tab keep their place but lose the link.
    for t in s.tabs_by_id.values_mut() {
        if t.parent.as_deref() == Some(id) {
            t.parent = tab.parent.clone();
        }
    }
    let sp = &mut s.spaces[loc.space];
    if sp.active_tab.as_deref() == Some(id) {
        sp.active_tab = neighbour(sp, loc.pinned, loc.index);
    }
    fix_split(sp);
    true
}

fn bookmark_in(sp: &Space, id: &str) -> Result<usize, OpError> {
    sp.bookmarks
        .iter()
        .position(|b| b.id == id)
        .ok_or_else(|| OpError(format!("no bookmark {id} in space {}", sp.id)))
}

/// RFC 3339 → Unix milliseconds.
fn parse_time(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|t| t.timestamp_millis())
}

fn fix_split(sp: &mut Space) {
    if let Some(split) = &sp.split {
        if !sp.contains(&split.left) || !sp.contains(&split.right) || split.left == split.right {
            sp.split = None;
        }
    }
}

// ---------------------------------------------------------------------------------------------
// apply

/// Apply one op to a session, returning the new one. The input is never modified.
pub fn apply(catalog: &Catalog, input: &Session, op: Op) -> Result<Session, OpError> {
    let mut s = input.clone();
    match op {
        Op::SessionGet => {}

        Op::TabOpen(args) => {
            if !catalog.has_kind(&args.page.kind) {
                return Err(OpError(format!("unknown page kind {}", args.page.kind)));
            }
            let si = space_idx(&s, args.space.as_deref().unwrap_or(&s.active_space))?;
            let tab = make_tab(catalog, &args.page, args.parent.clone(), args.title);
            let id = tab.id.clone();
            s.tabs_by_id.insert(id.clone(), tab);
            let parent_in_tabs = args.parent.as_ref().filter(|p| s.spaces[si].tabs.contains(p));
            if args.pinned.unwrap_or(false) {
                s.spaces[si].pinned.push(id.clone());
            } else if let Some(parent) = parent_in_tabs {
                // A child opens after its parent and any siblings already opened from it.
                let tabs = &s.spaces[si].tabs;
                let mut i = tabs.iter().position(|t| t == parent).unwrap() + 1;
                while i < tabs.len()
                    && s.tabs_by_id.get(&tabs[i]).and_then(|t| t.parent.as_ref()) == Some(parent)
                {
                    i += 1;
                }
                s.spaces[si].tabs.insert(i, id.clone());
            } else {
                s.spaces[si].tabs.push(id.clone());
            }
            if args.activate != Some(false) {
                s.spaces[si].active_tab = Some(id);
                s.active_space = s.spaces[si].id.clone();
            }
        }

        Op::TabSelect(IdArgs { id }) => {
            let loc = locate(&s, &id).ok_or_else(|| no_tab(&id))?;
            show(&mut s, loc.space, &id);
        }

        Op::TabClose(IdArgs { id }) => {
            if !close_tab(&mut s, &id) {
                return Err(no_tab(&id));
            }
        }

        Op::TabReopen => {
            if s.closed.is_empty() {
                return Ok(s);
            }
            let mut c = s.closed.remove(0);
            let si = match s.spaces.iter().position(|x| x.id == c.space) {
                Some(i) => i,
                None => space_idx(&s, &s.active_space.clone())?,
            };
            let id = c.tab.id.clone();
            {
                let sp = &mut s.spaces[si];
                let list = if c.pinned { &mut sp.pinned } else { &mut sp.tabs };
                let at = c.index.min(list.len());
                list.insert(at, id.clone());
            }
            if let Some(p) = &c.tab.parent {
                if !s.tabs_by_id.contains_key(p) {
                    c.tab.parent = None;
                }
            }
            c.tab.last_seen = now();
            s.tabs_by_id.insert(id.clone(), c.tab);
            s.spaces[si].active_tab = Some(id);
            s.active_space = s.spaces[si].id.clone();
        }

        Op::TabPin(TabPinArgs { id, pinned }) => {
            let loc = locate(&s, &id).ok_or_else(|| no_tab(&id))?;
            if loc.pinned == pinned {
                return Ok(s);
            }
            detach(&mut s, &id);
            let sp = &mut s.spaces[loc.space];
            if pinned { sp.pinned.push(id) } else { sp.tabs.push(id) }
        }

        Op::TabMove(args) => {
            let loc = locate(&s, &args.id).ok_or_else(|| no_tab(&args.id))?;
            let to = space_idx(&s, &args.space)?;
            let pinned = args.pinned.unwrap_or(loc.pinned);
            detach(&mut s, &args.id);
            {
                let from = &mut s.spaces[loc.space];
                if from.active_tab.as_deref() == Some(args.id.as_str()) && loc.space != to {
                    from.active_tab = neighbour(from, loc.pinned, loc.index);
                }
            }
            let sp = &mut s.spaces[to];
            let list = if pinned { &mut sp.pinned } else { &mut sp.tabs };
            let at = args.index.clamp(0, list.len() as i64) as usize;
            list.insert(at, args.id);
            fix_split(&mut s.spaces[loc.space]);
        }

        Op::TabUpdate(args) => {
            let tab = s.tabs_by_id.get_mut(&args.id).ok_or_else(|| no_tab(&args.id))?;
            if let Some(title) = args.title {
                tab.title = title;
            }
            if let Some(params) = args.params {
                tab.page.params.get_or_insert_with(Default::default).extend(params);
            }
        }

        Op::SpaceSelect(IdArgs { id }) => {
            space_idx(&s, &id)?;
            s.active_space = id;
        }

        Op::SpaceUpdate(args) => {
            let si = space_idx(&s, &args.id)?;
            let sp = &mut s.spaces[si];
            let mut custom: Vec<&str> = Vec::new();
            if let Some(name) = args.name {
                let name = name.trim();
                if !name.is_empty() && name != sp.name {
                    sp.name = name.into();
                    custom.push("name");
                }
            }
            if let Some(icon) = args.icon {
                if icon != sp.icon {
                    sp.icon = icon;
                    custom.push("icon");
                }
            }
            if let Some(color) = args.color {
                if color != sp.color {
                    sp.color = color;
                    custom.push("color");
                }
            }
            // The person's own choices survive a catalog change (session_reconcile); the rest follow the catalog.
            if !custom.is_empty() {
                let mut all: Vec<String> = sp.custom.clone();
                all.extend(custom.into_iter().map(str::to_string));
                sp.custom = ["name", "icon", "color"].iter().filter(|k| all.iter().any(|a| a == *k)).map(|k| k.to_string()).collect();
            }
        }

        Op::SpaceDelete(args) => {
            if s.spaces.len() <= 1 {
                return Err(OpError::new("can't delete the last space"));
            }
            let si = space_idx(&s, &args.id)?;
            let keep = match &args.keep_tabs_in {
                Some(k) => Some(space_idx(&s, k)?),
                None => None,
            };
            if keep == Some(si) {
                return Err(OpError::new("keepTabsIn is the space being deleted"));
            }
            let gone = s.spaces.remove(si);
            let keep_id = match keep {
                Some(k) => {
                    let k = if k > si { k - 1 } else { k };
                    let ks = &mut s.spaces[k];
                    ks.pinned.extend(gone.pinned.iter().cloned());
                    ks.tabs.extend(gone.tabs.iter().cloned());
                    Some(ks.id.clone())
                }
                None => {
                    for id in gone.pinned.iter().chain(gone.tabs.iter()) {
                        s.tabs_by_id.remove(id);
                    }
                    None
                }
            };
            if s.active_space == gone.id {
                s.active_space = keep_id.unwrap_or_else(|| s.spaces[0].id.clone());
            }
        }

        Op::SplitSet(args) => {
            let si = space_idx(&s, &args.space)?;
            let left = args.left.filter(|x| !x.is_empty());
            let right = args.right.filter(|x| !x.is_empty());
            let (Some(left), Some(right)) = (left, right) else {
                s.spaces[si].split = None;
                return Ok(s);
            };
            for id in [&left, &right] {
                if locate(&s, id).map(|l| l.space) != Some(si) {
                    return Err(OpError(format!("tab {id} is not in space {}", s.spaces[si].id)));
                }
            }
            if left == right {
                return Err(OpError::new("a split needs two different tabs"));
            }
            let sp = &mut s.spaces[si];
            sp.active_tab = Some(left.clone());
            sp.split = Some(Split { left, right });
        }

        Op::LayoutSet(args) => {
            if let Some(layout) = args.layout {
                s.layout = layout;
            }
            if let Some(h) = args.sidebar_hidden {
                s.sidebar_hidden = h;
            }
        }

        Op::BookmarkAdd(args) => {
            if !catalog.has_kind(&args.page.kind) {
                return Err(OpError(format!("unknown page kind {}", args.page.kind)));
            }
            let si = space_idx(&s, args.space.as_deref().unwrap_or(&s.active_space))?;
            let page = PageRef { kind: args.page.kind.clone(), params: Some(args.page.params.clone().unwrap_or_default()) };
            let title = args
                .title
                .as_deref()
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| title_for(catalog, &page.kind, page.params.as_ref()));
            let b = Bookmark { id: new_id("b"), title, page, icon: args.icon };
            let sp = &mut s.spaces[si];
            let at = args.index.map(|i| i.clamp(0, sp.bookmarks.len() as i64) as usize).unwrap_or(sp.bookmarks.len());
            sp.bookmarks.insert(at, b);
        }

        Op::BookmarkRemove(args) => {
            let si = space_idx(&s, &args.space)?;
            let at = bookmark_in(&s.spaces[si], &args.id)?;
            s.spaces[si].bookmarks.remove(at);
            // Its tab, if open, becomes an ordinary tab.
            for t in s.tabs_by_id.values_mut() {
                if t.bookmark.as_deref() == Some(args.id.as_str()) {
                    t.bookmark = None;
                }
            }
        }

        Op::BookmarkMove(args) => {
            let si = space_idx(&s, &args.space)?;
            let at = bookmark_in(&s.spaces[si], &args.id)?;
            let sp = &mut s.spaces[si];
            let b = sp.bookmarks.remove(at);
            let to = args.index.clamp(0, sp.bookmarks.len() as i64) as usize;
            sp.bookmarks.insert(to, b);
        }

        Op::BookmarkOpen(args) => {
            let si = match &args.space {
                Some(sp) => space_idx(&s, sp)?,
                None => s
                    .spaces
                    .iter()
                    .position(|x| x.bookmarks.iter().any(|b| b.id == args.id))
                    .ok_or_else(|| OpError(format!("no bookmark {}", args.id)))?,
            };
            let at = bookmark_in(&s.spaces[si], &args.id)?;
            let b = s.spaces[si].bookmarks[at].clone();
            // One tab per bookmark: the tab opened from it is shown again rather than a second one.
            let existing = {
                let sp = &s.spaces[si];
                sp.pinned
                    .iter()
                    .chain(sp.tabs.iter())
                    .find(|t| s.tabs_by_id.get(*t).is_some_and(|t| t.bookmark.as_deref() == Some(b.id.as_str())))
                    .cloned()
            };
            let id = match existing {
                Some(id) => id,
                None => {
                    let mut tab = make_tab(catalog, &b.page, None, Some(b.title.clone()));
                    tab.bookmark = Some(b.id.clone());
                    let id = tab.id.clone();
                    s.tabs_by_id.insert(id.clone(), tab);
                    s.spaces[si].tabs.push(id.clone());
                    id
                }
            };
            if args.activate != Some(false) {
                show(&mut s, si, &id);
            }
        }

        Op::SessionSweep(args) => {
            let hours = args.max_age_hours;
            if hours == 0 {
                return Ok(s);
            }
            let now_ms = match &args.now {
                Some(t) => parse_time(t).ok_or_else(|| OpError(format!("bad time {t}")))?,
                None => chrono::Utc::now().timestamp_millis(),
            };
            let cutoff = now_ms - i64::from(hours) * 3_600_000;
            // Never what is on screen: the active space's tab in front, or both sides of its split.
            let front = s.space(&s.active_space).ok_or_else(|| OpError(format!("no space {}", s.active_space)))?;
            let mut keep: Vec<String> = front.active_tab.iter().cloned().collect();
            if let Some(split) = &front.split {
                keep.push(split.left.clone());
                keep.push(split.right.clone());
            }
            let mut stale: Vec<(i64, String)> = Vec::new();
            for sp in &s.spaces {
                for id in &sp.tabs {
                    if keep.contains(id) {
                        continue;
                    }
                    let Some(t) = s.tabs_by_id.get(id) else { continue };
                    if let Some(seen) = parse_time(&t.last_seen) {
                        if seen < cutoff {
                            stale.push((seen, id.clone()));
                        }
                    }
                }
            }
            // Oldest first, so the most recently seen ends up first in the reopen list.
            stale.sort();
            for (_, id) in stale {
                close_tab(&mut s, &id);
            }
        }

        Op::SessionReconcile(args) => {
            reconcile(catalog, &mut s, args.seed.as_deref().unwrap_or(&[]));
        }
    }
    Ok(s)
}
