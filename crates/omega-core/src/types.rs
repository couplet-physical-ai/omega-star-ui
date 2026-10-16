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
    /// Tabs down the left.
    #[default]
    Column,
    /// Tabs across the top.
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
    /// The bookmark this tab was opened from (`bookmark_open`), so the bookmark row reuses it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bookmark: Option<String>,
}

/// A saved page of a space (the Bookmarks section): our own pages first, then live sites (kind `web`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bookmark {
    pub id: String,
    pub title: String,
    pub page: PageRef,
    /// A lucide icon name; the page kind's icon when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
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
    #[serde(default)]
    pub pinned: Vec<String>,
    #[serde(default)]
    pub tabs: Vec<String>,
    #[serde(default)]
    pub active_tab: Option<String>,
    #[serde(default)]
    pub split: Option<Split>,
    #[serde(default)]
    pub bookmarks: Vec<Bookmark>,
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

/// A page or site in catalog/spaces.json (a space's `bookmarks`, the `pinnedSites`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogBookmark {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Params>,
    /// Defaults to the page's catalog title (a site needs one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// A hint shown in the tooltip (e.g. "Needs the tunnel").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogSpace {
    pub id: String,
    pub name: String,
    pub short: String,
    pub lifecycle: Option<String>,
    pub icon: String,
    pub color: SpaceColor,
    pub summary: String,
    #[serde(default)]
    pub goals: Vec<String>,
    /// Page kinds pinned at the top of the space.
    #[serde(default)]
    pub pinned: Vec<String>,
    /// Seeded into the space's Bookmarks section: embeds (our pages) first, then live sites.
    #[serde(default)]
    pub bookmarks: Vec<CatalogBookmark>,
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
    /// Live sites pinned in every catalog space after its pinned pages (none today).
    #[serde(default)]
    pub pinned_sites: Vec<CatalogBookmark>,
    /// URLs of web tabs an earlier build pinned from `pinned_sites` (Slack, Gmail, Calendar);
    /// `session_reconcile` unpins them.
    #[serde(default)]
    pub retired_pinned_sites: Vec<String>,
}
