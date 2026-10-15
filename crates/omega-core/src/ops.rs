//! The session ops as pure functions: `(catalog, session, op) → new session`.
//!
//! A line-for-line port of `client/app/src/omega/ops.ts`; the fixtures in `tests/fixtures/ops`
//! run against both.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::types::{Catalog, ClosedTab, Layout, PageRef, Params, Session, Space, SpaceColor, Split, Tab};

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
pub struct SpaceCreateArgs {
    pub name: String,
    pub icon: Option<String>,
    pub color: Option<SpaceColor>,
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
    SpaceCreate(SpaceCreateArgs),
    SpaceUpdate(SpaceUpdateArgs),
    SpaceDelete(SpaceDeleteArgs),
    SplitSet(SplitSetArgs),
    LayoutSet(LayoutSetArgs),
}

impl Op {
    /// Every op name, in the order of the architecture table.
    pub const NAMES: [&'static str; 14] = [
        "session_get",
        "tab_open",
        "tab_select",
        "tab_close",
        "tab_reopen",
        "tab_pin",
        "tab_move",
        "tab_update",
        "space_select",
        "space_create",
        "space_update",
        "space_delete",
        "split_set",
        "layout_set",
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
            Op::SpaceCreate(_) => "space_create",
            Op::SpaceUpdate(_) => "space_update",
            Op::SpaceDelete(_) => "space_delete",
            Op::SplitSet(_) => "split_set",
            Op::LayoutSet(_) => "layout_set",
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
            "space_create" => Op::SpaceCreate(de(name, args)?),
            "space_update" => Op::SpaceUpdate(de(name, args)?),
            "space_delete" => Op::SpaceDelete(de(name, args)?),
            "split_set" => Op::SplitSet(de(name, args)?),
            "layout_set" => Op::LayoutSet(de(name, args)?),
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

fn title_for(catalog: &Catalog, kind: &str, params: Option<&Params>) -> String {
    if kind == "app" {
        if let Some(app) = params.and_then(|p| p.get("app")).and_then(|id| catalog.app(id)) {
            return app.title.clone();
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

/// A fresh session from the catalog: one space per catalog space, its pinned pages open.
pub fn initial_session(catalog: &Catalog) -> Session {
    let mut tabs_by_id = std::collections::BTreeMap::new();
    let spaces: Vec<Space> = catalog
        .spaces
        .iter()
        .map(|cs| {
            let pinned: Vec<String> = cs
                .pinned
                .iter()
                .map(|kind| {
                    let params = catalog.page(kind).and_then(|d| d.params.clone()).unwrap_or_default();
                    let tab = make_tab(catalog, &PageRef { kind: kind.clone(), params: Some(params) }, None, None);
                    let id = tab.id.clone();
                    tabs_by_id.insert(id.clone(), tab);
                    id
                })
                .collect();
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
            }
        })
        .collect();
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
            s.spaces[loc.space].active_tab = Some(id.clone());
            s.active_space = s.spaces[loc.space].id.clone();
            if let Some(t) = s.tabs_by_id.get_mut(&id) {
                t.last_seen = now();
            }
        }

        Op::TabClose(IdArgs { id }) => {
            let tab = s.tabs_by_id.get(&id).cloned();
            let loc = detach(&mut s, &id);
            let (Some(tab), Some(loc)) = (tab, loc) else { return Err(no_tab(&id)) };
            s.tabs_by_id.remove(&id);
            s.closed.insert(
                0,
                ClosedTab { tab: tab.clone(), space: s.spaces[loc.space].id.clone(), pinned: loc.pinned, index: loc.index },
            );
            s.closed.truncate(CLOSED_LIMIT);
            // Children of a closed tab keep their place but lose the link.
            for t in s.tabs_by_id.values_mut() {
                if t.parent.as_deref() == Some(id.as_str()) {
                    t.parent = tab.parent.clone();
                }
            }
            let sp = &mut s.spaces[loc.space];
            if sp.active_tab.as_deref() == Some(id.as_str()) {
                sp.active_tab = neighbour(sp, loc.pinned, loc.index);
            }
            fix_split(sp);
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

        Op::SpaceCreate(args) => {
            let name = args.name.trim();
            let home = make_tab(catalog, &PageRef::new("space.home"), None, None);
            let sp = Space {
                id: new_id("s"),
                name: if name.is_empty() { "Untitled".into() } else { name.into() },
                icon: args.icon.unwrap_or_else(|| "folder".into()),
                color: args.color.unwrap_or(SpaceColor::Slate),
                lifecycle: None,
                pinned: vec![home.id.clone()],
                tabs: vec![],
                active_tab: Some(home.id.clone()),
                split: None,
            };
            s.tabs_by_id.insert(home.id.clone(), home);
            s.active_space = sp.id.clone();
            s.spaces.push(sp);
        }

        Op::SpaceUpdate(args) => {
            let si = space_idx(&s, &args.id)?;
            let sp = &mut s.spaces[si];
            if let Some(name) = args.name {
                let name = name.trim();
                if !name.is_empty() {
                    sp.name = name.into();
                }
            }
            if let Some(icon) = args.icon {
                sp.icon = icon;
            }
            if let Some(color) = args.color {
                sp.color = color;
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
    }
    Ok(s)
}
