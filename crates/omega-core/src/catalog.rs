//! The catalog: `catalog/spaces.json` and `catalog/pages.json`, compiled in.

use std::sync::OnceLock;

use serde::Deserialize;

use crate::types::{Catalog, CatalogApp, CatalogPage, CatalogSpace};

pub const SPACES_JSON: &str = include_str!("../../../catalog/spaces.json");
pub const PAGES_JSON: &str = include_str!("../../../catalog/pages.json");

#[derive(Deserialize)]
struct SpacesFile {
    spaces: Vec<CatalogSpace>,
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
        Ok(Catalog { spaces: s.spaces, pages: p.pages, apps: p.apps })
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
    fn builtin_parses_and_pinned_kinds_exist() {
        let c = Catalog::builtin();
        assert!(!c.spaces.is_empty());
        assert!(c.has_kind("space.home"));
        for s in &c.spaces {
            for k in &s.pinned {
                assert!(c.has_kind(k), "space {} pins unknown kind {k}", s.id);
            }
        }
    }
}
