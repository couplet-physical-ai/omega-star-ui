//! The session's invariants (docs/architecture.md, "Rules omega-core enforces"):
//!
//! * a tab id lives in exactly one space's `pinned` or `tabs`, and in `tabsById`;
//! * `activeTab` is a tab of that space or null;
//! * `split` names two different tabs of that space;
//! * `activeSpace` is one of the spaces.
//!
//! Page kinds are checked when a tab is opened; unknown kinds in a stored session load fine
//! (a newer build wrote them) and render as a "can't open" page.

use std::collections::BTreeSet;

use crate::ops::CLOSED_LIMIT;
use crate::types::Session;

/// Every broken invariant, as text. Empty when the session is sound.
pub fn problems(s: &Session) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    let mut space_ids = BTreeSet::new();
    if s.spaces.is_empty() {
        out.push("no spaces".into());
    }
    for sp in &s.spaces {
        if !space_ids.insert(sp.id.as_str()) {
            out.push(format!("space {} appears twice", sp.id));
        }
        for id in sp.pinned.iter().chain(sp.tabs.iter()) {
            if !seen.insert(id.as_str()) {
                out.push(format!("tab {id} is listed twice"));
            }
            if !s.tabs_by_id.contains_key(id) {
                out.push(format!("tab {id} in space {} is not in tabsById", sp.id));
            }
        }
        if let Some(a) = &sp.active_tab {
            if !sp.contains(a) {
                out.push(format!("space {} activeTab {a} is not one of its tabs", sp.id));
            }
        }
        if let Some(split) = &sp.split {
            if split.left == split.right || !sp.contains(&split.left) || !sp.contains(&split.right) {
                out.push(format!("space {} has an invalid split", sp.id));
            }
        }
    }
    let bookmarks: BTreeSet<&str> = s.spaces.iter().flat_map(|sp| sp.bookmarks.iter().map(|b| b.id.as_str())).collect();
    for (key, tab) in &s.tabs_by_id {
        if !seen.contains(key.as_str()) {
            out.push(format!("tab {key} is in no space"));
        }
        if &tab.id != key {
            out.push(format!("tabsById key {key} holds tab {}", tab.id));
        }
        if let Some(b) = &tab.bookmark {
            if !bookmarks.contains(b.as_str()) {
                out.push(format!("tab {key} is from a bookmark {b} that is gone"));
            }
        }
    }
    let mut bm_ids = BTreeSet::new();
    for sp in &s.spaces {
        for b in &sp.bookmarks {
            if !bm_ids.insert(b.id.as_str()) {
                out.push(format!("bookmark {} appears twice", b.id));
            }
        }
    }
    if !space_ids.contains(s.active_space.as_str()) {
        out.push(format!("activeSpace {} is not a space", s.active_space));
    }
    if s.closed.len() > CLOSED_LIMIT {
        out.push("too many closed tabs".into());
    }
    out
}

/// Fix whatever [`problems`] would report, keeping as much as possible. Returns whether
/// anything changed. A session with no spaces can't be repaired (the caller starts fresh).
pub fn repair(s: &mut Session) -> bool {
    let before = s.clone();
    s.version = 1;
    let mut space_ids = BTreeSet::new();
    s.spaces.retain(|sp| space_ids.insert(sp.id.clone()));
    let mut seen = BTreeSet::new();
    for (key, tab) in s.tabs_by_id.iter_mut() {
        if &tab.id != key {
            tab.id = key.clone();
        }
    }
    for sp in &mut s.spaces {
        let tabs_by_id = &s.tabs_by_id;
        sp.pinned.retain(|id| tabs_by_id.contains_key(id) && seen.insert(id.clone()));
        sp.tabs.retain(|id| tabs_by_id.contains_key(id) && seen.insert(id.clone()));
        if let Some(a) = &sp.active_tab {
            if !sp.contains(a) {
                sp.active_tab = sp.pinned.first().or(sp.tabs.first()).cloned();
            }
        }
        if let Some(split) = &sp.split {
            if split.left == split.right || !sp.contains(&split.left) || !sp.contains(&split.right) {
                sp.split = None;
            }
        }
    }
    s.tabs_by_id.retain(|id, _| seen.contains(id));
    let mut bm_ids = BTreeSet::new();
    for sp in &mut s.spaces {
        sp.bookmarks.retain(|b| bm_ids.insert(b.id.clone()));
    }
    for t in s.tabs_by_id.values_mut() {
        if t.bookmark.as_ref().is_some_and(|b| !bm_ids.contains(b)) {
            t.bookmark = None;
        }
    }
    if !s.spaces.iter().any(|sp| sp.id == s.active_space) {
        if let Some(first) = s.spaces.first() {
            s.active_space = first.id.clone();
        }
    }
    s.closed.truncate(CLOSED_LIMIT);
    *s != before
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{initial_session, Catalog};

    #[test]
    fn initial_is_sound_and_repair_fixes_breakage() {
        let c = Catalog::builtin();
        let mut s = initial_session(c);
        assert!(problems(&s).is_empty(), "{:?}", problems(&s));
        assert!(!repair(&mut s));
        let a = s.spaces[0].pinned[0].clone();
        s.spaces[1].tabs.push(a.clone()); // listed twice
        s.spaces[1].tabs.push("t-ghost".into()); // not in tabsById
        s.spaces[1].active_tab = Some("t-nope".into());
        s.spaces[0].split = Some(crate::Split { left: a.clone(), right: a.clone() });
        s.active_space = "gone".into();
        assert!(!problems(&s).is_empty());
        assert!(repair(&mut s));
        assert!(problems(&s).is_empty(), "{:?}", problems(&s));
        assert_eq!(s.active_space, s.spaces[0].id);
    }
}
