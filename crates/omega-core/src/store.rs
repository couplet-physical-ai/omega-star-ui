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
    /// Read, and brought in line with this build's catalog (a space added, bookmarks seeded).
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
                // lacks; a space written before bookmarks existed (no `bookmarks` key) is seeded.
                let seed = unseeded_spaces(&bytes);
                let before = s.clone();
                crate::ops::reconcile(catalog, &mut s, &seed);
                if s != before {
                    tracing::info!("{} reconciled with the catalog (seeded: {seed:?})", self.path.display());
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

/// The ids of spaces in a stored session whose JSON has no `bookmarks` key (written before
/// bookmarks existed): their bookmarks and pinned sites get seeded from the catalog.
pub fn unseeded_spaces(bytes: &[u8]) -> Vec<String> {
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) else { return vec![] };
    v.get("spaces")
        .and_then(|s| s.as_array())
        .map(|spaces| {
            spaces
                .iter()
                .filter(|sp| sp.get("bookmarks").is_none())
                .filter_map(|sp| sp.get("id").and_then(|i| i.as_str()).map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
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
                            st.pending.take()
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
        let s = apply(c, &s, Op::from_parts("layout_set", serde_json::json!({"layout": "row"})).unwrap()).unwrap();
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
        // A session from before bookmarks and the R&D space: no `bookmarks` keys, no rnd space,
        // and a space the catalog doesn't know (one someone made when that was possible).
        let mut v = serde_json::to_value(crate::initial_session(c)).unwrap();
        let spaces = v["spaces"].as_array_mut().unwrap();
        spaces.retain(|sp| sp["id"] != "rnd");
        for sp in spaces.iter_mut() {
            sp.as_object_mut().unwrap().remove("bookmarks");
            sp["name"] = serde_json::Value::String(format!("My {}", sp["id"].as_str().unwrap()));
        }
        spaces[1]["custom"] = serde_json::json!(["name"]); // …unless the person set it themselves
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
        assert_eq!(s.spaces[0].name, "Procurement & Inventory");
        assert_eq!(s.spaces[1].name, "My manufacturing");
        let rnd = s.space("rnd").unwrap();
        assert_eq!(rnd.name, "R&D");
        assert_eq!(rnd.pinned.len(), 1 + c.pinned_sites.len());
        assert!(rnd.pinned.len() == 1, "no site is pinned any more");
        assert!(!rnd.bookmarks.is_empty());
        assert!(!s.spaces[0].bookmarks.is_empty(), "seeded");
        assert_eq!(s.active_space, "procurement");
        assert!(crate::validate::problems(&s).is_empty());
        // Loading what was saved changes nothing more.
        store.save(&s).unwrap();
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
        saver.schedule(s.clone());
        assert!(!store.path().exists());
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(store.load(c).0, s);
        let s2 = apply(c, &s, Op::from_parts("layout_set", serde_json::json!({"sidebarHidden": true})).unwrap()).unwrap();
        saver.schedule(s2.clone());
        saver.close().unwrap();
        assert_eq!(store.load(c).0, s2);
    }
}
