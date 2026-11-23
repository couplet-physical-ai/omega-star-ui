//! `session.json` on disk: atomic writes (temp file + rename), a fresh session when the file is
//! missing, and a `.bak` of a corrupt one before starting fresh.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::ops::initial_session;
use crate::types::{Catalog, Session};
use crate::validate;

pub const SESSION_FILE: &str = "session.json";

/// How a load went.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Loaded {
    /// Read as stored.
    Ok,
    /// Read, but invariants had to be repaired.
    Repaired,
    /// Read, and brought in line with this build's catalog (a space added, old pins folded away).
    Reconciled,
    /// No file: a fresh session.
    Fresh,
    /// Unreadable: a fresh session; the old file was kept at this path.
    Corrupt(PathBuf),
}

#[derive(Clone, Debug)]
pub struct Store {
    path: PathBuf,
}

impl Store {
    /// `session.json` in `dir` (created if needed when saving).
    pub fn in_dir(dir: impl AsRef<Path>) -> Store {
        Store { path: dir.as_ref().join(SESSION_FILE) }
    }

    pub fn at(path: impl Into<PathBuf>) -> Store {
        Store { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The stored session, or a fresh one from the catalog.
    pub fn load(&self, catalog: &Catalog) -> (Session, Loaded) {
        let bytes = match fs::read(&self.path) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return (initial_session(catalog), Loaded::Fresh),
            Err(e) => {
                tracing::warn!("reading {}: {e}; starting fresh", self.path.display());
                return (initial_session(catalog), Loaded::Fresh);
            }
        };
        match serde_json::from_slice::<Session>(&bytes) {
            Ok(mut s) if !s.spaces.is_empty() => {
                let repaired = validate::repair(&mut s);
                if repaired {
                    tracing::warn!("{} broke the session rules; repaired", self.path.display());
                }
                // The catalog is the source of spaces: add what this build has that the file
                // lacks, and fold an old session's pins and seeded sites away.
                let before = s.clone();
                crate::ops::reconcile(catalog, &mut s);
                if s != before {
                    tracing::info!("{} reconciled with the catalog", self.path.display());
                    (s, Loaded::Reconciled)
                } else if repaired {
                    (s, Loaded::Repaired)
                } else {
                    (s, Loaded::Ok)
                }
            }
            parsed => {
                let why = match parsed {
                    Err(e) => e.to_string(),
                    Ok(_) => "no spaces".into(),
                };
                let bak = self.path.with_extension("json.bak");
                if let Err(e) = fs::rename(&self.path, &bak) {
                    tracing::warn!("keeping {} as {}: {e}", self.path.display(), bak.display());
                }
                tracing::warn!("{} is corrupt ({why}); kept as {}, starting fresh", self.path.display(), bak.display());
                (initial_session(catalog), Loaded::Corrupt(bak))
            }
        }
    }

    /// Write the session atomically.
    pub fn save(&self, session: &Session) -> io::Result<()> {
        let bytes = serde_json::to_vec_pretty(session).map_err(io::Error::other)?;
        write_atomic(&self.path, &bytes)
    }
}

/// Write `bytes` to `path` via a temp file in the same directory and a rename.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

/// Saves the latest session at most once per `delay`, on its own thread. [`Saver::flush`]
/// writes whatever is pending right away (call it on exit).
#[derive(Clone)]
pub struct Saver {
    inner: Arc<SaverInner>,
}

struct SaverInner {
    store: Store,
    delay: Duration,
    state: Mutex<SaverState>,
    wake: Condvar,
    /// Held while taking a pending session and writing it, so writes land in order.
    writing: Mutex<()>,
}

#[derive(Default)]
struct SaverState {
    pending: Option<Session>,
    due: Option<Instant>,
    stop: bool,
}

impl Saver {
    pub fn spawn(store: Store, delay: Duration) -> Saver {
        let inner = Arc::new(SaverInner { store, delay, state: Mutex::default(), wake: Condvar::new(), writing: Mutex::new(()) });
        let worker = inner.clone();
        thread::Builder::new()
            .name("omega-saver".into())
            .spawn(move || worker.run())
            .expect("spawn the session saver");
        Saver { inner }
    }

    pub fn store(&self) -> &Store {
        &self.inner.store
    }

    /// Save this session soon (replacing anything not yet written).
    pub fn schedule(&self, session: Session) {
        let mut st = self.inner.state.lock().unwrap();
        st.pending = Some(session);
        if st.due.is_none() {
            st.due = Some(Instant::now() + self.inner.delay);
        }
        self.inner.wake.notify_all();
    }

    /// Write anything pending now.
    pub fn flush(&self) -> io::Result<()> {
        let _writing = self.inner.writing.lock().unwrap();
        let pending = {
            let mut st = self.inner.state.lock().unwrap();
            st.due = None;
            st.pending.take()
        };
        match pending {
            Some(s) => self.inner.store.save(&s),
            None => Ok(()),
        }
    }

    /// Block until nothing is pending and a write the worker already took has landed.
    #[cfg(test)]
    fn settled(&self) {
        let st = self.inner.state.lock().unwrap();
        drop(self.inner.wake.wait_while(st, |st| st.pending.is_some()).unwrap());
        drop(self.inner.writing.lock().unwrap());
    }

    /// Flush and stop the worker.
    pub fn close(&self) -> io::Result<()> {
        let r = self.flush();
        self.inner.state.lock().unwrap().stop = true;
        self.inner.wake.notify_all();
        r
    }
}

impl SaverInner {
    fn run(&self) {
        let mut st = self.state.lock().unwrap();
        loop {
            if st.stop {
                return;
            }
            match st.due {
                None => st = self.wake.wait(st).unwrap(),
                Some(due) => {
                    let now = Instant::now();
                    if now < due {
                        st = self.wake.wait_timeout(st, due - now).unwrap().0;
                        continue;
                    }
                    drop(st);
                    {
                        let _writing = self.writing.lock().unwrap();
                        let pending = {
                            let mut st = self.state.lock().unwrap();
                            st.due = None;
                            let taken = st.pending.take();
                            self.wake.notify_all();
                            taken
                        };
                        if let Some(s) = pending {
                            if let Err(e) = self.store.save(&s) {
                                tracing::error!("saving {}: {e}", self.store.path.display());
                            }
                        }
                    }
                    st = self.state.lock().unwrap();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{apply, Op};

    #[test]
    fn missing_then_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_dir(dir.path());
        let c = Catalog::builtin();
        let (s, how) = store.load(c);
        assert_eq!(how, Loaded::Fresh);
        let s = apply(c, &s, Op::from_parts("layout_set", serde_json::json!({"sidebarHidden": true})).unwrap()).unwrap();
        store.save(&s).unwrap();
        let (back, how) = store.load(c);
        assert_eq!(how, Loaded::Ok);
        assert_eq!(back, s);
    }

    #[test]
    fn old_session_is_reconciled_with_the_catalog() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_dir(dir.path());
        let c = Catalog::builtin();
        // A session from the browser-like build: no rnd space, a space the catalog doesn't know,
        // pinned Dashboards and seeded sites, bookmarks, a tab opened from one, the top-tabs layout.
        let mut v = serde_json::to_value(crate::initial_session(c)).unwrap();
        let tab = |id: &str, kind: &str, url: Option<&str>| {
            let params = url.map(|u| serde_json::json!({ "url": u })).unwrap_or(serde_json::json!({}));
            serde_json::json!({ "id": id, "page": { "kind": kind, "params": params }, "title": id, "parent": null,
                "createdAt": "2026-10-01T00:00:00.000Z", "lastSeen": "2026-10-01T00:00:00.000Z", "bookmark": "b-1" })
        };
        let slack = c.retired_pinned_sites[0].clone();
        v["tabsById"]["t-slack"] = tab("t-slack", "web", Some(&slack));
        v["tabsById"]["t-mine"] = tab("t-mine", "inventory.sheet", None);
        v["layout"] = "row".into();
        let spaces = v["spaces"].as_array_mut().unwrap();
        spaces.retain(|sp| sp["id"] != "rnd");
        for sp in spaces.iter_mut() {
            sp["name"] = serde_json::Value::String(format!("My {}", sp["id"].as_str().unwrap()));
            sp["bookmarks"] = serde_json::json!([{ "id": "b-1", "title": "Gate", "page": { "kind": "web", "params": { "url": "https://gate.apps.exowatt.com/" } } }]);
            sp["pinned"] = sp["tabs"].clone();
            sp["tabs"] = serde_json::json!([]);
        }
        spaces[1]["custom"] = serde_json::json!(["name"]); // …unless the person set it themselves
        spaces[0]["pinned"].as_array_mut().unwrap().extend([serde_json::json!("t-slack"), serde_json::json!("t-mine")]);
        let mut lab = spaces[0].clone();
        lab["id"] = "s-lab".into();
        lab["pinned"] = serde_json::json!([]);
        lab["tabs"] = serde_json::json!([]);
        lab["activeTab"] = serde_json::Value::Null;
        spaces.push(lab);
        v["activeSpace"] = "s-lab".into();
        fs::write(store.path(), serde_json::to_vec(&v).unwrap()).unwrap();
        let (s, how) = store.load(c);
        assert_eq!(how, Loaded::Reconciled);
        assert_eq!(s.spaces.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), c.spaces.iter().map(|x| x.id.as_str()).collect::<Vec<_>>());
        // A rename made before the flag existed counts as the catalog's: the catalog name wins…
        assert_eq!(s.spaces[0].name, "Procurement");
        assert_eq!(s.spaces[1].name, "My manufacturing");
        let rnd = s.space("rnd").unwrap();
        assert_eq!(rnd.name, "R&D");
        assert_eq!(rnd.tabs.len(), 1, "a new space shows its Dashboard");
        assert!(s.spaces.iter().all(|sp| sp.pinned.is_empty()), "no pins any more");
        // The seeded site is gone; the Dashboard and the person's own pin are tabs now, in order.
        let first = &s.spaces[0];
        assert!(!s.tabs_by_id.contains_key("t-slack"));
        let kinds: Vec<&str> = first.tabs.iter().map(|id| s.tabs_by_id[id].page.kind.as_str()).collect();
        assert_eq!(kinds, ["space.home", "inventory.sheet"]);
        assert_eq!(s.layout, crate::Layout::Column);
        assert_eq!(s.active_space, "procurement");
        assert!(crate::validate::problems(&s).is_empty());
        store.save(&s).unwrap();
        let saved = fs::read_to_string(store.path()).unwrap();
        assert!(!saved.contains("bookmark"), "bookmarks are gone from the file");
        // Loading what was saved changes nothing more.
        assert_eq!(store.load(c), (s, Loaded::Ok));
    }

    #[test]
    fn corrupt_is_kept_as_bak() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_dir(dir.path());
        fs::write(store.path(), b"{ not json").unwrap();
        let (s, how) = store.load(Catalog::builtin());
        assert!(matches!(how, Loaded::Corrupt(_)));
        assert!(!s.spaces.is_empty());
        assert_eq!(fs::read(dir.path().join("session.json.bak")).unwrap(), b"{ not json");
        assert!(!store.path().exists());
    }

    #[test]
    fn saver_debounces_and_flushes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_dir(dir.path());
        let saver = Saver::spawn(store.clone(), Duration::from_millis(50));
        let c = Catalog::builtin();
        let s = crate::initial_session(c);
        let writing = saver.inner.writing.lock().unwrap();
        saver.schedule(s.clone());
        assert!(!store.path().exists(), "schedule leaves the write to the worker");
        drop(writing);
        saver.settled();
        assert_eq!(store.load(c).0, s);
        let s2 = apply(c, &s, Op::from_parts("layout_set", serde_json::json!({"sidebarHidden": true})).unwrap()).unwrap();
        saver.schedule(s2.clone());
        saver.close().unwrap();
        assert_eq!(store.load(c).0, s2);
    }
}
