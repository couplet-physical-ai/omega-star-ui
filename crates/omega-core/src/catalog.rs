//! The catalog: `catalog/spaces.json` and `catalog/pages.json`, compiled in.

use std::sync::OnceLock;

use serde::Deserialize;

use crate::types::{Catalog, CatalogApp, CatalogBookmark, CatalogPage, CatalogSpace};

pub const SPACES_JSON: &str = include_str!("../../../catalog/spaces.json");
pub const PAGES_JSON: &str = include_str!("../../../catalog/pages.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpacesFile {
    spaces: Vec<CatalogSpace>,
    #[serde(default)]
    pinned_sites: Vec<CatalogBookmark>,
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
        Ok(Catalog { spaces: s.spaces, pages: p.pages, apps: p.apps, pinned_sites: s.pinned_sites, retired_pinned_sites: s.retired_pinned_sites })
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
            assert!(s.bookmarks.len() >= 5, "space {} has {} bookmarks", s.id, s.bookmarks.len());
            let sites = s.bookmarks.iter().filter(|b| b.kind == "web").count();
            assert!(sites >= 5, "space {} has only {sites} live sites bookmarked", s.id);
            for b in &s.bookmarks {
                assert!(c.has_kind(&b.kind), "space {} bookmarks unknown kind {}", s.id, b.kind);
                if b.kind == "web" {
                    let url = b.params.as_ref().and_then(|p| p.get("url")).cloned().unwrap_or_default();
                    assert!(url.starts_with("http"), "space {} bookmark {:?} has no url", s.id, b.title);
                    assert!(b.title.is_some(), "a site bookmark needs a title: {url}");
                }
            }
            // Embeds (our pages) come before the live sites.
            let first_site = s.bookmarks.iter().position(|b| b.kind == "web").unwrap_or(s.bookmarks.len());
            assert!(s.bookmarks[first_site..].iter().all(|b| b.kind == "web"), "space {}: pages after sites", s.id);
        }
        assert!(c.pinned_sites.iter().all(|b| b.kind == "web" && b.title.is_some()));
        assert!(c.retired_pinned_sites.iter().all(|u| u.starts_with("http")));
        // A site can't be pinned and retired at once.
        assert!(c.pinned_sites.iter().all(|b| !c.retired_pinned_sites.iter().any(|u| Some(u) == b.params.as_ref().and_then(|p| p.get("url")))));
        assert!(c.spaces.iter().any(|s| s.id == "rnd") && c.spaces.iter().any(|s| s.id == "manufacturing"));
    }
}
