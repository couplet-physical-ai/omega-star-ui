//! The catalog: `catalog/spaces.json` and `catalog/pages.json`, compiled in, and the effective
//! catalog the layout makes of it (`CatalogCell`, set by the app's `catalog_set`).

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::{Mutex, OnceLock, RwLock};

use serde::{Deserialize, Serialize};

use crate::store::write_atomic;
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

    /// The page a space lands on: a plugin space's `home` when this catalog has it, else `space.home`.
    pub fn landing(&self, space: &str) -> &str {
        let home = self.spaces.iter().find(|s| s.id == space).and_then(|s| s.home.as_deref());
        home.filter(|k| self.has_kind(k)).unwrap_or("space.home")
    }

    /// What makes a catalog unusable for the ops: no spaces, a space or page listed twice, no
    /// Dashboard page, a nav row of a page it lacks. Empty when sound. (TS: catalogProblems.)
    pub fn problems(&self) -> Vec<String> {
        let mut out = twice(self.spaces.iter().map(|s| s.id.as_str()), "space");
        out.extend(twice(self.pages.iter().map(|p| p.kind.as_str()), "page"));
        if self.spaces.is_empty() {
            out.push("no spaces".into());
        }
        if !self.has_kind("space.home") {
            out.push("no space.home page".into());
        }
        for s in &self.spaces {
            out.extend(twice(s.nav.iter().map(|e| e.kind.as_str()), &format!("space {} nav row", s.id)));
            out.extend(s.nav.iter().filter(|e| !self.has_kind(&e.kind)).map(|e| format!("space {} navigates to unknown kind {}", s.id, e.kind)));
        }
        out.extend(self.global.iter().filter(|e| !self.has_kind(&e.kind)).map(|e| format!("global row {} is not a page", e.kind)));
        out
    }

    /// `c` for the life of the process: the build's own when equal, else one copy per distinct
    /// catalog (the layout changes rarely, and the ops hand out `&Catalog`).
    pub fn intern(c: Catalog) -> &'static Catalog {
        static SEEN: Mutex<Vec<&'static Catalog>> = Mutex::new(Vec::new());
        if c == *Catalog::builtin() {
            return Catalog::builtin();
        }
        let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(found) = seen.iter().find(|x| ***x == c) {
            return found;
        }
        let leaked: &'static Catalog = Box::leak(Box::new(c));
        seen.push(leaked);
        leaked
    }
}

/// Each key seen before, as "<what> <key> appears twice".
fn twice<'a>(keys: impl Iterator<Item = &'a str>, what: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    keys.filter(|k| !seen.insert(*k)).map(|k| format!("{what} {k} appears twice")).collect()
}

/// FNV-1a over the build's catalog files: which build a saved effective catalog was made from.
pub fn builtin_fingerprint() -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in SPACES_JSON.bytes().chain(PAGES_JSON.bytes()) {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// `catalog.json`: the effective catalog and the build it was made from.
#[derive(Serialize, Deserialize)]
struct Saved {
    base: String,
    catalog: Catalog,
}

/// The catalog the ops use now: the build's own until the layout sets its effective one.
pub struct CatalogCell(RwLock<&'static Catalog>);

impl Default for CatalogCell {
    fn default() -> Self {
        CatalogCell(RwLock::new(Catalog::builtin()))
    }
}

impl CatalogCell {
    /// The effective catalog this build saved at `path`, so spaces the layout added survive a
    /// restart; the build's own when there is none, or it is unreadable, older or unsound.
    pub fn load(path: &Path) -> CatalogCell {
        let cell = CatalogCell::default();
        match Self::read(path) {
            Ok(Some(c)) => *cell.0.write().unwrap_or_else(|e| e.into_inner()) = Catalog::intern(c),
            Ok(None) => {}
            Err(why) => tracing::warn!("{}: {why}; using the built-in catalog", path.display()),
        }
        cell
    }

    fn read(path: &Path) -> Result<Option<Catalog>, String> {
        let bytes = match fs::read(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            other => other.map_err(|e| e.to_string())?,
        };
        let saved: Saved = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if saved.base != builtin_fingerprint() {
            return Err("made by another build".into());
        }
        let problems = saved.catalog.problems();
        if !problems.is_empty() {
            return Err(problems.join("; "));
        }
        Ok(Some(saved.catalog))
    }

    pub fn get(&self) -> &'static Catalog {
        *self.0.read().unwrap_or_else(|e| e.into_inner())
    }

    /// Makes `c` the catalog, refused when `Catalog::problems` finds any. Ok(true) when it changed.
    pub fn set(&self, c: Catalog) -> Result<bool, String> {
        let problems = c.problems();
        if !problems.is_empty() {
            return Err(format!("That catalog can't be used: {}", problems.join("; ")));
        }
        let mut cur = self.0.write().unwrap_or_else(|e| e.into_inner());
        if **cur == c {
            return Ok(false);
        }
        *cur = Catalog::intern(c);
        Ok(true)
    }

    /// Saves the catalog at `path` for the next start; the build's own leaves no file.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let c = self.get();
        if std::ptr::eq(c, Catalog::builtin()) {
            return match fs::remove_file(path) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            };
        }
        let saved = Saved { base: builtin_fingerprint(), catalog: c.clone() };
        write_atomic(path, &serde_json::to_vec_pretty(&saved).map_err(io::Error::other)?)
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
        assert_eq!(global[..3], ["exodyne.glance", "changewatch", "tuesday.mine"]);
        // Docs' views are nav kinds in every space; only docs.home is a row (the sidebar's Apps | Docs switch).
        assert_eq!(global[3..], ["docs.home", "docs.space", "docs.page", "docs.search", "docs.trash", "docs.templates"]);
        assert!(c.retired_pinned_sites.iter().all(|u| u.starts_with("http")));
        let order: Vec<&str> = c.spaces.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(order, ["procurement", "manufacturing", "deployment", "operations", "rnd", "dodo"], "lifecycle order");
        assert_eq!(c.nav_kinds("procurement")[..2], ["space.home", "inventory.sheet"]);
        assert!(c.nav_kinds("procurement").contains(&"changewatch"));
    }

    fn with_space(id: &str) -> Catalog {
        let mut c = Catalog::builtin().clone();
        let mut s = c.spaces[0].clone();
        s.id = id.into();
        c.spaces.push(s);
        c
    }

    #[test]
    fn problems_name_what_the_ops_cannot_use() {
        assert!(Catalog::builtin().problems().is_empty());
        let mut c = Catalog::builtin().clone();
        c.spaces.push(c.spaces[0].clone());
        c.spaces[1].nav.push(NavEntry { kind: "nope".into(), label: None });
        c.global.push(NavEntry { kind: "gone".into(), label: None });
        let p = c.problems();
        assert!(p.contains(&"space procurement appears twice".to_string()), "{p:?}");
        assert!(p.iter().any(|x| x.contains("unknown kind nope")), "{p:?}");
        assert!(p.iter().any(|x| x.contains("global row gone")), "{p:?}");
        c.spaces.clear();
        c.pages.retain(|p| p.kind != "space.home");
        let p = c.problems();
        assert!(p.contains(&"no spaces".to_string()) && p.contains(&"no space.home page".to_string()), "{p:?}");
    }

    #[test]
    fn the_cell_swaps_interns_and_refuses_unsound_catalogs() {
        let cell = CatalogCell::default();
        assert!(std::ptr::eq(cell.get(), Catalog::builtin()));
        assert_eq!(cell.set(Catalog::builtin().clone()), Ok(false));
        assert_eq!(cell.set(with_space("labs")), Ok(true));
        let first = cell.get();
        assert_eq!(cell.set(Catalog::builtin().clone()), Ok(true));
        assert!(std::ptr::eq(cell.get(), Catalog::builtin()));
        assert_eq!(cell.set(with_space("labs")), Ok(true));
        assert!(std::ptr::eq(cell.get(), first), "one copy per distinct catalog");
        let mut bad = with_space("labs");
        bad.spaces.clear();
        assert!(cell.set(bad).unwrap_err().contains("no spaces"));
        assert!(std::ptr::eq(cell.get(), first), "a refused catalog changes nothing");
    }

    #[test]
    fn a_saved_catalog_survives_a_restart_of_the_same_build_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.json");
        let cell = CatalogCell::load(&path);
        assert!(std::ptr::eq(cell.get(), Catalog::builtin()), "no file: the build's own");
        cell.set(with_space("labs")).unwrap();
        cell.save(&path).unwrap();
        assert_eq!(CatalogCell::load(&path).get().spaces.last().unwrap().id, "labs");
        let mut saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        saved["base"] = "another-build".into();
        fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
        assert!(std::ptr::eq(CatalogCell::load(&path).get(), Catalog::builtin()), "another build's file is ignored");
        fs::write(&path, b"{ not json").unwrap();
        assert!(std::ptr::eq(CatalogCell::load(&path).get(), Catalog::builtin()), "a broken file is ignored");
        cell.set(Catalog::builtin().clone()).unwrap();
        cell.save(&path).unwrap();
        assert!(!path.exists(), "the build's own leaves no file");
    }
}
