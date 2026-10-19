//! The catalog: `catalog/spaces.json` and `catalog/pages.json`, compiled in.

use std::sync::OnceLock;

use serde::Deserialize;

use crate::types::{Catalog, CatalogApp, CatalogPage, CatalogSpace, NavEntry};

pub const SPACES_JSON: &str = include_str!("../../../catalog/spaces.json");
pub const PAGES_JSON: &str = include_str!("../../../catalog/pages.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpacesFile {
    spaces: Vec<CatalogSpace>,
    #[serde(default)]
    global: Vec<NavEntry>,
    #[serde(default)]
    retired_pinned_sites: Vec<String>,
}

#[derive(Deserialize)]
struct PagesFile {
    pages: Vec<CatalogPage>,
    #[serde(default)]
    apps: Vec<CatalogApp>,
}

impl Catalog {
    /// Parse the two catalog files.
    pub fn from_json(spaces: &str, pages: &str) -> Result<Catalog, serde_json::Error> {
        let s: SpacesFile = serde_json::from_str(spaces)?;
        let p: PagesFile = serde_json::from_str(pages)?;
        Ok(Catalog { spaces: s.spaces, pages: p.pages, apps: p.apps, global: s.global, retired_pinned_sites: s.retired_pinned_sites })
    }

    /// The catalog this build ships with.
    pub fn builtin() -> &'static Catalog {
        static CATALOG: OnceLock<Catalog> = OnceLock::new();
        CATALOG.get_or_init(|| {
            Catalog::from_json(SPACES_JSON, PAGES_JSON).expect("catalog/*.json is valid")
        })
    }

    pub fn page(&self, kind: &str) -> Option<&CatalogPage> {
        self.pages.iter().find(|p| p.kind == kind)
    }

    pub fn app(&self, id: &str) -> Option<&CatalogApp> {
        self.apps.iter().find(|a| a.id == id)
    }

    pub fn has_kind(&self, kind: &str) -> bool {
        self.page(kind).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_parses_and_every_space_has_its_fixed_nav() {
        let c = Catalog::builtin();
        assert!(!c.spaces.is_empty());
        assert!(c.has_kind("space.home"));
        for s in &c.spaces {
            assert!(!s.nav.is_empty() && s.nav.len() <= 6, "space {} has {} nav rows", s.id, s.nav.len());
            assert_eq!(s.nav[0].kind, "space.home", "space {}: the Dashboard comes first", s.id);
            assert_eq!(s.nav[0].label.as_deref(), Some("Dashboard"));
            let mut kinds = std::collections::BTreeSet::new();
            for e in &s.nav {
                assert!(c.has_kind(&e.kind), "space {} navigates to unknown kind {}", s.id, e.kind);
                assert!(!["web", "app", "os.entity"].contains(&e.kind.as_str()), "space {}: {} isn't a page of ours", s.id, e.kind);
                assert!(kinds.insert(e.kind.as_str()), "space {} lists {} twice", s.id, e.kind);
                // A label never repeats the space's name ("Manufacturing › Manufacturing").
                let label = e.label.clone().unwrap_or_else(|| c.page(&e.kind).unwrap().title.clone());
                assert_ne!(label, s.name, "space {}: {} is labelled with the space's name", s.id, e.kind);
            }
        }
        let global: Vec<&str> = c.global.iter().map(|e| e.kind.as_str()).collect();
        assert_eq!(global, ["exodyne.glance", "changewatch", "tuesday.mine"]);
        assert!(c.retired_pinned_sites.iter().all(|u| u.starts_with("http")));
        let order: Vec<&str> = c.spaces.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(order, ["procurement", "manufacturing", "deployment", "operations", "rnd", "dodo"], "lifecycle order");
        assert_eq!(c.nav_kinds("procurement")[..2], ["space.home", "inventory.sheet"]);
        assert!(c.nav_kinds("procurement").contains(&"changewatch"));
    }
}
