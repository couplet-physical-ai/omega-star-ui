//! The session model. Mirrors `client/app/src/omega/types.ts` exactly (camelCase JSON).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Small page state: string → string.
pub type Params = BTreeMap<String, String>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpaceColor {
    Orange,
    Amber,
    Green,
    Blue,
    Purple,
    Pink,
    Slate,
    Red,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    /// The sidebar down the left (the only layout the app draws).
    #[default]
    Column,
    /// Retired top-tabs layout: old sessions still load; session_reconcile resets it to Column.
    Row,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageRef {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Params>,
}

impl PageRef {
    pub fn new(kind: impl Into<String>) -> Self {
        PageRef { kind: kind.into(), params: None }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tab {
    pub id: String,
    pub page: PageRef,
    pub title: String,
    #[serde(default)]
    pub parent: Option<String>,
    pub created_at: String,
    pub last_seen: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Split {
    pub left: String,
    pub right: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: SpaceColor,
    #[serde(default)]
    pub lifecycle: Option<String>,
    /// Legacy: pinned tabs are gone (the catalog's `nav` is fixed). Always empty once
    /// session_reconcile has folded an old session's pins into `tabs`; kept so pages that read it work.
    #[serde(default)]
    pub pinned: Vec<String>,
    #[serde(default)]
    pub tabs: Vec<String>,
    #[serde(default)]
    pub active_tab: Option<String>,
    #[serde(default)]
    pub split: Option<Split>,
    /// Which of name / icon / color the person set themselves (`space_update`): "name", "icon",
    /// "color". The others follow the catalog on `session_reconcile`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom: Vec<String>,
}

impl Space {
    pub fn contains(&self, id: &str) -> bool {
        self.pinned.iter().any(|t| t == id) || self.tabs.iter().any(|t| t == id)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClosedTab {
    pub tab: Tab,
    pub space: String,
    /// Legacy (pinned tabs are gone): false once reconciled.
    #[serde(default)]
    pub pinned: bool,
    pub index: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// Always 1.
    pub version: u32,
    pub active_space: String,
    #[serde(default)]
    pub layout: Layout,
    #[serde(default)]
    pub sidebar_hidden: bool,
    pub spaces: Vec<Space>,
    #[serde(default)]
    pub tabs_by_id: BTreeMap<String, Tab>,
    #[serde(default)]
    pub closed: Vec<ClosedTab>,
}

impl Session {
    pub fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|s| s.id == id)
    }
}

// catalog/*.json

/// One row of fixed navigation in catalog/spaces.json (a space's `nav`, the `global` rows).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct NavEntry {
    pub kind: String,
    /// The sidebar's word for it; the page's catalog title when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogSpace {
    pub id: String,
    pub name: String,
    pub short: String,
    pub lifecycle: Option<String>,
    pub icon: String,
    pub color: SpaceColor,
    /// A plugin space's landing page kind; base spaces land on their Dashboard (`space.home`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub home: Option<String>,
    /// The space's fixed pages, its landing (`space.home`, or `home`) first; the same for everyone.
    #[serde(default)]
    pub nav: Vec<NavEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogPage {
    pub kind: String,
    pub title: String,
    pub icon: String,
    pub description: String,
    #[serde(default)]
    pub spaces: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Params>,
    /// Params that make a nav page a document of its own (a canvas `doc`, a CAD `path`): opened
    /// with one, it is a record tab, not the page's one nav tab.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub record: Vec<String>,
    /// Params that name a record of this kind (os.entity: type, id): opened again, its tab is shown.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub key: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogApp {
    pub id: String,
    pub title: String,
    /// Built into Omega Star: open this page kind instead of embedding `url`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    pub url: String,
    pub icon: String,
    pub description: String,
    #[serde(default)]
    pub spaces: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub spaces: Vec<CatalogSpace>,
    pub pages: Vec<CatalogPage>,
    pub apps: Vec<CatalogApp>,
    /// Rows outside any space (Home, Activity, My Tuesday): they open in the active space.
    #[serde(default)]
    pub global: Vec<NavEntry>,
    /// URLs of web tabs earlier builds pinned in every space (Slack, Gmail, Calendar);
    /// `session_reconcile` removes them.
    #[serde(default)]
    pub retired_pinned_sites: Vec<String>,
}

impl Catalog {
    /// The space's fixed page kinds plus the global ones: a space's first tab of each is a
    /// navigation tab (reused by its row), every other tab is a record.
    pub fn nav_kinds(&self, space: &str) -> Vec<&str> {
        let own = self.spaces.iter().filter(|s| s.id == space).flat_map(|s| s.nav.iter());
        own.chain(self.global.iter()).map(|e| e.kind.as_str()).collect()
    }

    /// Where `page` opens as a nav page, seen from space `here` ([`Catalog::nav_space`]); None when
    /// it opens as a record: a kind no nav lists, or a document param of its own (`record`).
    pub fn nav_home(&self, here: &str, page: &PageRef) -> Option<String> {
        if self.is_doc(page) {
            return None;
        }
        self.nav_space(here, &page.kind)
    }

    /// Whether `page` is a document of its own (a `record` param set: an easel, a CAD file).
    pub fn is_doc(&self, page: &PageRef) -> bool {
        let given = |k: &String| page.params.as_ref().and_then(|ps| ps.get(k)).is_some_and(|v| !v.is_empty());
        self.page(&page.kind).is_some_and(|p| p.record.iter().any(given))
    }

    /// Where a nav page lives, seen from space `here`: `here` when its nav (or the global rows)
    /// lists `kind`, else the first space whose nav does. None for a record kind (os.entity, web, …).
    pub fn nav_space(&self, here: &str, kind: &str) -> Option<String> {
        if self.global.iter().any(|e| e.kind == kind) || self.spaces.iter().any(|s| s.id == here && s.nav.iter().any(|e| e.kind == kind)) {
            return Some(here.to_string());
        }
        self.spaces.iter().find(|s| s.nav.iter().any(|e| e.kind == kind)).map(|s| s.id.clone())
    }
}
