//! The session ops as pure functions: `(catalog, session, op) → new session`.
//!
//! A line-for-line port of `client/app/src/omega/ops.ts`; the fixtures in `tests/fixtures/ops`
//! run against both.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use std::collections::{BTreeMap, BTreeSet};

use crate::types::{Catalog, ClosedTab, Layout, PageRef, Params, Session, Space, SpaceColor, Split, Tab};

/// How many recently closed tabs the session remembers.
pub const CLOSED_LIMIT: usize = 25;

/// How many record tabs (anything but a space's navigation tabs) a space keeps; opening one more
/// closes the least recently seen (into the reopen list).
pub const RECORD_TAB_LIMIT: usize = 8;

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
    pub parent: Option<String>,
    pub activate: Option<bool>,
    pub title: Option<String>,
    /// A second tab even when the space already has this record open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdArgs {
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabMoveArgs {
    pub id: String,
    pub space: String,
    pub index: i64,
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
    /// Retired (the top-tabs layout is gone): accepted from old callers, ignored.
    pub layout: Option<Layout>,
    pub sidebar_hidden: Option<bool>,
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

/// The catalog is the source of spaces (no args; an old `seed` is ignored).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionReconcileArgs {}

/// One session op. Names match the Tauri commands and the MCP tools minus `omega_`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Op {
    SessionGet,
    TabOpen(TabOpenArgs),
    TabSelect(IdArgs),
    TabClose(IdArgs),
    TabReopen,
    TabMove(TabMoveArgs),
    TabUpdate(TabUpdateArgs),
    SpaceSelect(IdArgs),
    SpaceUpdate(SpaceUpdateArgs),
    /// Kept for the store and tests; not offered in the UI or over MCP (spaces come from the catalog).
    SpaceDelete(SpaceDeleteArgs),
    SplitSet(SplitSetArgs),
    LayoutSet(LayoutSetArgs),
    SessionSweep(SessionSweepArgs),
    SessionReconcile(SessionReconcileArgs),
}

impl Op {
    /// Every op name, in the order of the architecture table.
    pub const NAMES: [&'static str; 14] = [
        "session_get",
        "tab_open",
        "tab_select",
        "tab_close",
        "tab_reopen",
        "tab_move",
        "tab_update",
        "space_select",
        "space_update",
        "space_delete",
        "split_set",
        "layout_set",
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
            Op::TabMove(_) => "tab_move",
            Op::TabUpdate(_) => "tab_update",
            Op::SpaceSelect(_) => "space_select",
            Op::SpaceUpdate(_) => "space_update",
            Op::SpaceDelete(_) => "space_delete",
            Op::SplitSet(_) => "split_set",
            Op::LayoutSet(_) => "layout_set",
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
            "tab_move" => Op::TabMove(de(name, args)?),
            "tab_update" => Op::TabUpdate(de(name, args)?),
            "space_select" => Op::SpaceSelect(de(name, args)?),
            "space_update" => Op::SpaceUpdate(de(name, args)?),
            "space_delete" => Op::SpaceDelete(de(name, args)?),
            "split_set" => Op::SplitSet(de(name, args)?),
            "layout_set" => Op::LayoutSet(de(name, args)?),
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
    }
}

/// A catalog page as a PageRef, with the page's default params.
fn page_for(catalog: &Catalog, kind: &str) -> PageRef {
    PageRef { kind: kind.into(), params: Some(catalog.page(kind).and_then(|d| d.params.clone()).unwrap_or_default()) }
}

/// A catalog space with its Dashboard open.
fn space_from_catalog(catalog: &Catalog, cs: &crate::types::CatalogSpace, tabs_by_id: &mut BTreeMap<String, Tab>) -> Space {
    let home = make_tab(catalog, &page_for(catalog, "space.home"), None, None);
    let id = home.id.clone();
    tabs_by_id.insert(id.clone(), home);
    Space {
        id: cs.id.clone(),
        name: cs.name.clone(),
        icon: cs.icon.clone(),
        color: cs.color,
        lifecycle: cs.lifecycle.clone(),
        pinned: vec![],
        tabs: vec![id.clone()],
        active_tab: Some(id),
        split: None,
        custom: vec![],
    }
}

/// A fresh session from the catalog: one space per catalog space, each showing its Dashboard.
pub fn initial_session(catalog: &Catalog) -> Session {
    let mut tabs_by_id = BTreeMap::new();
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

/// A space's navigation tabs: the first non-document tab of each of its nav (and global) kinds.
/// Its row in the sidebar shows that tab; every other tab is a record.
pub fn nav_tabs(catalog: &Catalog, s: &Session, sp: &Space) -> BTreeSet<String> {
    let kinds = catalog.nav_kinds(&sp.id);
    let mut seen = BTreeSet::new();
    let nav = |t: &Tab| kinds.contains(&t.page.kind.as_str()) && !catalog.is_doc(&t.page);
    sp.tabs
        .iter()
        .filter(|id| s.tabs_by_id.get(*id).is_some_and(|t| nav(t) && seen.insert(t.page.kind.clone())))
        .cloned()
        .collect()
}

/// Keep space `si` to [`RECORD_TAB_LIMIT`] record tabs: close the least recently seen (ties: the
/// earlier one), never what is on screen or `keep`.
fn cap_records(catalog: &Catalog, s: &mut Session, si: usize, keep: &str) {
    let sp = &s.spaces[si];
    let nav = nav_tabs(catalog, s, sp);
    let records: Vec<&String> = sp.tabs.iter().filter(|id| !nav.contains(*id)).collect();
    let Some(extra) = records.len().checked_sub(RECORD_TAB_LIMIT).filter(|n| *n > 0) else { return };
    let split = sp.split.iter().flat_map(|x| [x.left.as_str(), x.right.as_str()]);
    let protected: BTreeSet<&str> = sp.active_tab.as_deref().into_iter().chain(split).chain([keep]).collect();
    let mut old: Vec<(i64, usize, String)> = records
        .iter()
        .enumerate()
        .filter(|(_, id)| !protected.contains(id.as_str()))
        .map(|(i, id)| (s.tabs_by_id.get(*id).and_then(|t| parse_time(&t.last_seen)).unwrap_or(0), i, (*id).clone()))
        .collect();
    old.sort();
    for (_, _, id) in old.into_iter().take(extra) {
        close_tab(s, &id);
    }
}

/// Drop the pinned sites earlier builds seeded into every space (`retired_pinned_sites`, exact
/// URLs: Slack, Gmail, Calendar). Only pinned web tabs on a retired URL go; anything else stays.
fn retire_pinned_sites(catalog: &Catalog, s: &mut Session) {
    let retired: BTreeSet<&String> = catalog.retired_pinned_sites.iter().collect();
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

/// Pinned tabs are gone: an old session's pins (the Dashboard, a page someone pinned) become
/// the first of the space's tabs, so its nav rows and records find them.
fn unpin_all(s: &mut Session) {
    for sp in &mut s.spaces {
        if !sp.pinned.is_empty() {
            let mut tabs = std::mem::take(&mut sp.pinned);
            tabs.append(&mut sp.tabs);
            sp.tabs = tabs;
        }
    }
    for c in &mut s.closed {
        c.pinned = false;
    }
    s.layout = Layout::Column;
}

/// session_reconcile's work: the catalog is the source of spaces. A catalog space the session
/// lacks is added where the catalog puts it (showing its Dashboard); spaces no longer in the
/// catalog are folded into the first space rather than lost. Seeded pinned sites are removed and
/// every other pin becomes an ordinary tab (bookmarks are gone: serde drops them on load). Names,
/// colours, tabs and the active tab of a space the person has are kept.
pub fn reconcile(catalog: &Catalog, s: &mut Session) {
    retire_pinned_sites(catalog, s);
    unpin_all(s);
    let old = std::mem::take(&mut s.spaces);
    let order: Vec<String> = old.iter().map(|sp| sp.id.clone()).collect();
    let mut spaces: Vec<Space> = Vec::with_capacity(catalog.spaces.len());
    let mut by_id: BTreeMap<String, Space> = old.into_iter().map(|sp| (sp.id.clone(), sp)).collect();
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
    if let Some(first) = spaces.first_mut() {
        // In the session's order (the TypeScript copy walks it the same way).
        for sp in order.iter().filter_map(|id| by_id.remove(id)) {
            first.tabs.extend(sp.tabs.iter().cloned());
            if s.active_space == sp.id {
                s.active_space = first.id.clone();
            }
        }
    }
    s.spaces = spaces;
    if !s.spaces.iter().any(|x| x.id == s.active_space) {
        if let Some(first) = s.spaces.first() {
            s.active_space = first.id.clone();
        }
    }
    fold_nav_tabs(catalog, s);
}

/// A nav page asked for with params shows exactly that view: its setup (the catalog default
/// params' keys, e.g. a twin's url) stays, earlier view state goes. (TS: landView.)
fn land_view(catalog: &Catalog, tab: &mut Tab, params: Params) {
    let setup = catalog.page(&tab.page.kind).and_then(|p| p.params.as_ref());
    let cur = tab.page.params.take().unwrap_or_default();
    let mut next: Params = cur.into_iter().filter(|(k, _)| setup.is_some_and(|d| d.contains_key(k))).collect();
    next.extend(params);
    tab.page.params = Some(next);
}

/// Which record a page shows: its kind plus the catalog's `key` params given (os.entity: type, id),
/// or every param when none of those is. Empty values don't count. (TS: recordKey.)
pub fn record_key(catalog: &Catalog, page: &PageRef) -> String {
    let empty = Params::new();
    let ps = page.params.as_ref().unwrap_or(&empty);
    let key = catalog.page(&page.kind).map(|p| p.key.as_slice()).unwrap_or_default();
    let given = |ks: &mut dyn Iterator<Item = &String>| -> BTreeSet<String> {
        ks.filter(|k| ps.get(*k).is_some_and(|v| !v.is_empty())).cloned().collect()
    };
    let mut names = given(&mut key.iter());
    if names.is_empty() {
        names = given(&mut ps.keys());
    }
    let pairs: Vec<Value> = names.iter().map(|k| json!([k, ps[k]])).collect();
    json!([page.kind, pairs]).to_string()
}

/// tab_open of a record space `si` already has open: show that tab, as it was left, or with
/// exactly the view asked for (a param beyond the record's `key`). False when it isn't open.
fn reshow_record(catalog: &Catalog, s: &mut Session, si: usize, page: &PageRef, parent: Option<&str>, activate: Option<bool>) -> bool {
    let want = record_key(catalog, page);
    let same = s.spaces[si].tabs.iter().find(|id| s.tabs_by_id.get(*id).is_some_and(|t| record_key(catalog, &t.page) == want)).cloned();
    let Some(id) = same else { return false };
    let key = catalog.page(&page.kind).map(|p| p.key.clone()).unwrap_or_default();
    let view = page.params.iter().flatten().any(|(k, v)| !key.contains(k) && !v.is_empty());
    let parent = parent.filter(|p| *p != id && s.spaces[si].tabs.iter().any(|t| t == p)).map(str::to_string);
    if let Some(t) = s.tabs_by_id.get_mut(&id) {
        if view {
            t.page.params = page.params.clone();
        }
        if parent.is_some() {
            t.parent = parent;
        }
    }
    if activate != Some(false) {
        show(s, si, &id);
    }
    true
}

/// The nav tab of `kind` in space `si`, if it has one: the first of that kind that isn't a document.
fn tab_of_kind(catalog: &Catalog, s: &Session, si: usize, kind: &str) -> Option<String> {
    let nav = |t: &Tab| t.page.kind == kind && !catalog.is_doc(&t.page);
    s.spaces[si].tabs.iter().find(|id| s.tabs_by_id.get(*id).is_some_and(nav)).cloned()
}

/// A page lives in one place: each nav page (a space's row, or a global one) has at most one tab in
/// a space whose nav lists it, and none elsewhere. What older builds left (a pinned Overview next to
/// its bookmark's tab, Timeline opened in Procurement) folds in: a duplicate is dropped (the first
/// tab of the kind stays), a nav page in a space that doesn't list it moves to the first space whose
/// nav does, or is dropped when that space already has it.
fn fold_nav_tabs(catalog: &Catalog, s: &mut Session) {
    for si in 0..s.spaces.len() {
        let here = s.spaces[si].id.clone();
        let mut seen: BTreeSet<String> = BTreeSet::new();
        for id in s.spaces[si].tabs.clone() {
            let Some(kind) = s.tabs_by_id.get(&id).map(|t| t.page.kind.clone()) else { continue };
            let Some(page) = s.tabs_by_id.get(&id).map(|t| t.page.clone()) else { continue };
            let Some(home) = catalog.nav_home(&here, &page) else { continue }; // a record
            let drop = if home == here {
                !seen.insert(kind)
            } else {
                let Some(hi) = s.spaces.iter().position(|x| x.id == home) else { continue };
                if tab_of_kind(catalog, s, hi, &kind).is_some() {
                    true
                } else {
                    let loc = detach(s, &id);
                    if let Some(loc) = loc {
                        let from = &mut s.spaces[loc.space];
                        if from.active_tab.as_deref() == Some(id.as_str()) {
                            from.active_tab = neighbour(from, false, loc.index);
                        }
                        fix_split(from);
                    }
                    s.spaces[hi].tabs.push(id.clone());
                    if let Some(t) = s.tabs_by_id.get_mut(&id) {
                        t.parent = None;
                    }
                    false
                }
            };
            if drop {
                remove_tab(s, &id); // a copy of a page that is still there: nothing to bring back
            }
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
    let Some((tab, loc)) = remove_tab(s, id) else { return false };
    s.closed.insert(0, ClosedTab { tab, space: s.spaces[loc.space].id.clone(), pinned: loc.pinned, index: loc.index });
    s.closed.truncate(CLOSED_LIMIT);
    true
}

/// Take a tab out of the session (not into `closed`): relink its children, select the neighbour.
fn remove_tab(s: &mut Session, id: &str) -> Option<(Tab, Loc)> {
    let tab = s.tabs_by_id.get(id).cloned();
    let loc = detach(s, id);
    let (Some(tab), Some(loc)) = (tab, loc) else { return None };
    s.tabs_by_id.remove(id);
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
    Some((tab, loc))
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

fn id_part(s: &str, max: usize, first: impl Fn(u8) -> bool, rest: impl Fn(u8) -> bool) -> bool {
    let b = s.as_bytes();
    (1..=max).contains(&b.len()) && first(b[0]) && b[1..].iter().all(|&c| rest(c))
}

/// `cfg:<slug>` or `plugin:<id>/<page>` (TS: isLayoutPageKind): opens even before the layout lists it
/// (a restored tab, a link); the page host shows a placeholder when it doesn't.
pub fn is_layout_page_kind(kind: &str) -> bool {
    let slug = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-');
    let alnum = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    match kind.strip_prefix("cfg:") {
        Some(rest) => id_part(rest, 124, alnum, slug),
        None => is_plugin_page_kind(kind),
    }
}

fn is_plugin_page_kind(kind: &str) -> bool {
    let alnum = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let Some((id, page)) = kind.strip_prefix("plugin:").and_then(|r| r.split_once('/')) else { return false };
    let parts: Vec<&str> = id.split('.').collect();
    let id_ok = (2..=4).contains(&parts.len())
        && id_part(parts[0], 128, alnum, alnum)
        && parts[1..].iter().all(|p| id_part(p, 41, alnum, |c| alnum(c) || c == b'-'));
    let page_ok = id_part(page, 64, alnum, |c| alnum(c) || matches!(c, b'.' | b'_' | b'-'));
    kind.len() <= 128 && id_ok && page_ok
}

/// Apply one op to a session, returning the new one. The input is never modified.
pub fn apply(catalog: &Catalog, input: &Session, op: Op) -> Result<Session, OpError> {
    let mut s = input.clone();
    match op {
        Op::SessionGet => {}

        Op::TabOpen(args) => {
            if !catalog.has_kind(&args.page.kind) && !is_layout_page_kind(&args.page.kind) {
                return Err(OpError(format!("unknown page kind {}", args.page.kind)));
            }
            let want = args.space.clone().unwrap_or_else(|| s.active_space.clone());
            let mut si = space_idx(&s, &want)?;
            let mut parent = args.parent.clone();
            if let Some(home) = catalog.nav_home(&want, &args.page) {
                // A nav page has one tab, where its nav lists it: opening it again shows that tab
                // (with params, exactly that view: land_view), never a second one in Recent.
                si = space_idx(&s, &home)?;
                parent = None;
                if let Some(id) = tab_of_kind(catalog, &s, si, &args.page.kind) {
                    if let Some(params) = args.page.params.filter(|p| !p.is_empty()) {
                        if let Some(t) = s.tabs_by_id.get_mut(&id) {
                            land_view(catalog, t, params);
                        }
                    }
                    if args.activate != Some(false) {
                        show(&mut s, si, &id);
                    }
                    return Ok(s);
                }
            }
            // A record has one tab per space too: opened again (another page, ⌘K, a link) it's shown.
            if args.new != Some(true) && reshow_record(catalog, &mut s, si, &args.page, parent.as_deref(), args.activate) {
                return Ok(s);
            }
            let tab = make_tab(catalog, &args.page, parent.clone(), args.title);
            let id = tab.id.clone();
            s.tabs_by_id.insert(id.clone(), tab);
            let parent_in_tabs = parent.as_ref().filter(|p| s.spaces[si].tabs.contains(p));
            if let Some(parent) = parent_in_tabs {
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
                s.spaces[si].active_tab = Some(id.clone());
                s.active_space = s.spaces[si].id.clone();
            }
            cap_records(catalog, &mut s, si, &id);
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
            let mut si = match s.spaces.iter().position(|x| x.id == c.space) {
                Some(i) => i,
                None => space_idx(&s, &s.active_space.clone())?,
            };
            if let Some(home) = catalog.nav_home(&s.spaces[si].id.clone(), &c.tab.page) {
                // A nav page comes back where it lives; if it's already there, that tab is shown.
                si = space_idx(&s, &home)?;
                c.tab.parent = None;
                if let Some(open) = tab_of_kind(catalog, &s, si, &c.tab.page.kind) {
                    show(&mut s, si, &open);
                    return Ok(s);
                }
            }
            let id = c.tab.id.clone();
            {
                // Back among the tabs (a legacy pinned tab too: pins are gone).
                let tabs = &mut s.spaces[si].tabs;
                let at = c.index.min(tabs.len());
                tabs.insert(at, id.clone());
            }
            if let Some(p) = &c.tab.parent {
                if !s.tabs_by_id.contains_key(p) {
                    c.tab.parent = None;
                }
            }
            c.tab.last_seen = now();
            s.tabs_by_id.insert(id.clone(), c.tab);
            s.spaces[si].active_tab = Some(id.clone());
            s.active_space = s.spaces[si].id.clone();
            cap_records(catalog, &mut s, si, &id);
        }

        Op::TabMove(args) => {
            let loc = locate(&s, &args.id).ok_or_else(|| no_tab(&args.id))?;
            let to = space_idx(&s, &args.space)?;
            detach(&mut s, &args.id);
            {
                let from = &mut s.spaces[loc.space];
                if from.active_tab.as_deref() == Some(args.id.as_str()) && loc.space != to {
                    from.active_tab = neighbour(from, loc.pinned, loc.index);
                }
            }
            let tabs = &mut s.spaces[to].tabs;
            let at = args.index.clamp(0, tabs.len() as i64) as usize;
            tabs.insert(at, args.id);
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
            if let Some(h) = args.sidebar_hidden {
                s.sidebar_hidden = h;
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
                // Nor a space's navigation tabs (its Dashboard, Inventory…): only records age out.
                let nav = nav_tabs(catalog, &s, sp);
                for id in &sp.tabs {
                    if keep.contains(id) || nav.contains(id) {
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

        Op::SessionReconcile(_) => {
            reconcile(catalog, &mut s);
        }
    }
    Ok(s)
}
