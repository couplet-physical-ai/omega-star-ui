//! On-demand reads (`os_query`): a GET cache keyed by path + query.
//!
//! * Fresh (younger than `max_age`, not invalidated): answered from memory.
//! * `max_age` zero: always fetched (the cached body only stands in when offline).
//! * Older: answered from memory at once and refreshed in the background (stale-while-revalidate).
//! * Invalidated by a delta that names one of its types: fetched before answering.
//! * Identical requests in flight share one fetch; offline, the last body is better than nothing.
//! * Bounded: least recently used entries go first past 512 entries or 64 MB.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;

use crate::api::{Api, ApiError};

#[cfg(test)]
mod network_tests;

pub const DEFAULT_MAX_AGE: Duration = Duration::from_secs(30);
pub const MAX_ENTRIES: usize = 512;
pub const MAX_BYTES: usize = 64 << 20;
/// Invalidated by any delta (a path that names no known type, e.g. `/search`).
const ANY: &str = "*";

/// Types the sync feed names: mirrored (in `upserts`/`removed`) and touched-only (docs/guides/sync.md).
pub const KNOWN_TYPES: &[&str] = &[
    "people",
    "agents",
    "parts",
    "part_revisions",
    "bom_lines",
    "locations",
    "stations",
    "tools",
    "qualifications",
    "sites",
    "functional_locations",
    "stock_levels",
    "lots",
    "work_orders",
    "commissionings",
    "installed_assets",
    "faults",
    "ncrs",
    "ems_links",
    "documents",
    "serials",
    "genealogy_events",
    "stock_moves",
    "scans",
    "measurements",
    "step_executions",
    "tool_calibrations",
];

type Flight = Arc<OnceCell<Result<Arc<String>, ApiError>>>;

struct Entry {
    body: Arc<String>,
    at: Instant,
    deps: Vec<String>,
    valid: bool,
    used: u64,
}

#[derive(Default)]
struct Inner {
    entries: HashMap<String, Entry>,
    bytes: usize,
    tick: u64,
    epoch: u64,
    /// type → epoch of its last invalidation.
    marks: HashMap<String, u64>,
    /// key → the shared fetch and the epoch it started in.
    flights: HashMap<String, (Flight, u64)>,
}

enum Lookup {
    Fresh(Arc<String>),
    Aged(Arc<String>),
    /// Nothing usable; the old body, if any, is the offline fallback.
    Miss(Option<Arc<String>>),
}

/// The cache plus the client it fills from.
pub struct Queries {
    api: Arc<Api>,
    inner: Mutex<Inner>,
    max_entries: usize,
    max_bytes: usize,
}

/// `path?k=v&…` with the pairs sorted, so equal queries share an entry.
pub fn cache_key(path: &str, query: &[(String, String)]) -> String {
    let mut pairs: Vec<&(String, String)> = query.iter().collect();
    pairs.sort();
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        ser.append_pair(k, v);
    }
    let q = ser.finish();
    if q.is_empty() {
        path.to_string()
    } else {
        format!("{path}?{q}")
    }
}

/// The types whose changes can alter what `path` returns (its segments, snake_cased).
pub fn deps(path: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for seg in path.split('/').filter(|s| !s.is_empty()) {
        let snake = seg.replace('-', "_");
        let extra: &[&str] = match snake.as_str() {
            "genealogy" => &["genealogy_events", "serials"],
            "traveler" => &["step_executions", "measurements"],
            "stock" => &["stock_levels", "stock_moves"],
            s if KNOWN_TYPES.contains(&s) => &[],
            _ => continue,
        };
        if KNOWN_TYPES.contains(&snake.as_str()) {
            out.push(snake.clone());
        }
        out.extend(extra.iter().map(|s| s.to_string()));
    }
    if out.is_empty() {
        out.push(ANY.into());
    }
    out.sort();
    out.dedup();
    out
}

impl Queries {
    pub fn new(api: Arc<Api>) -> Queries {
        Queries::with_limits(api, MAX_ENTRIES, MAX_BYTES)
    }

    pub fn with_limits(api: Arc<Api>, max_entries: usize, max_bytes: usize) -> Queries {
        Queries {
            api,
            inner: Mutex::new(Inner::default()),
            max_entries,
            max_bytes,
        }
    }

    /// `GET /api/v1{path}?{query}` through the cache; the body is the server's JSON text.
    pub async fn get(
        self: &Arc<Self>,
        path: &str,
        query: &[(String, String)],
        max_age: Option<Duration>,
    ) -> Result<Arc<String>, ApiError> {
        let key = cache_key(path, query);
        match self.lookup(&key, max_age.unwrap_or(DEFAULT_MAX_AGE)) {
            Lookup::Fresh(body) => Ok(body),
            Lookup::Aged(body) => {
                let me = self.clone();
                let (path, query) = (path.to_string(), query.to_vec());
                tokio::spawn(async move { me.fetch(&key, &path, &query).await });
                Ok(body)
            }
            Lookup::Miss(old) => match self.fetch(&key, path, query).await {
                Err(e) if e.is_transient() => old.ok_or(e),
                other => other,
            },
        }
    }

    /// A successful fetch is required; cached bodies never stand in after a failed GET.
    pub async fn get_network(&self, path: &str, query: &[(String, String)]) -> Result<Arc<String>, ApiError> {
        self.fetch(&cache_key(path, query), path, query).await
    }

    /// Mark every entry that depends on one of `types` (a delta's) as needing a fetch.
    pub fn invalidate<'a>(&self, types: impl IntoIterator<Item = &'a str>) {
        let mut g = self.inner.lock().unwrap();
        g.epoch += 1;
        let epoch = g.epoch;
        let mut types: Vec<&str> = types.into_iter().collect();
        if types.is_empty() {
            return;
        }
        types.push(ANY);
        for t in &types {
            g.marks.insert(t.to_string(), epoch);
        }
        for e in g.entries.values_mut() {
            if e.deps.iter().any(|d| types.contains(&d.as_str())) {
                e.valid = false;
            }
        }
    }

    /// Forget everything (sign-out, a new snapshot).
    pub fn clear(&self) {
        let mut g = self.inner.lock().unwrap();
        g.epoch += 1;
        let epoch = g.epoch;
        g.entries.clear();
        g.bytes = 0;
        g.marks.insert(ANY.into(), epoch);
        for t in KNOWN_TYPES {
            g.marks.insert(t.to_string(), epoch);
        }
    }

    pub fn len(&self) -> usize {
        self.inner.lock().unwrap().entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn bytes(&self) -> usize {
        self.inner.lock().unwrap().bytes
    }

    fn lookup(&self, key: &str, max_age: Duration) -> Lookup {
        let mut g = self.inner.lock().unwrap();
        g.tick += 1;
        let tick = g.tick;
        let Some(e) = g.entries.get_mut(key) else {
            return Lookup::Miss(None);
        };
        e.used = tick;
        if max_age.is_zero() {
            return Lookup::Miss(Some(e.body.clone()));
        }
        match (e.valid, e.at.elapsed() <= max_age) {
            (true, true) => Lookup::Fresh(e.body.clone()),
            (true, false) => Lookup::Aged(e.body.clone()),
            (false, _) => Lookup::Miss(Some(e.body.clone())),
        }
    }

    /// One fetch per key at a time: later callers wait for the first one's answer.
    async fn fetch(
        &self,
        key: &str,
        path: &str,
        query: &[(String, String)],
    ) -> Result<Arc<String>, ApiError> {
        let (flight, epoch) = self.flight(key);
        let api = &self.api;
        let res = flight
            .get_or_init(|| async move {
                let reply = api.get(path, query).await?;
                serde_json::from_slice::<serde::de::IgnoredAny>(&reply.body)?;
                Ok(Arc::new(String::from_utf8_lossy(&reply.body).into_owned()))
            })
            .await
            .clone();
        self.land(key, path, &flight, epoch, &res);
        res
    }

    fn flight(&self, key: &str) -> (Flight, u64) {
        let mut g = self.inner.lock().unwrap();
        let epoch = g.epoch;
        g.flights
            .entry(key.to_string())
            .or_insert_with(|| (Arc::new(OnceCell::new()), epoch))
            .clone()
    }

    /// The first caller back stores the answer (stale if a delta arrived meanwhile).
    fn land(
        &self,
        key: &str,
        path: &str,
        flight: &Flight,
        epoch: u64,
        res: &Result<Arc<String>, ApiError>,
    ) {
        let mut g = self.inner.lock().unwrap();
        match g.flights.get(key) {
            Some((f, _)) if Arc::ptr_eq(f, flight) => g.flights.remove(key),
            _ => return,
        };
        let Ok(body) = res else { return };
        let deps = deps(path);
        let valid = !deps
            .iter()
            .any(|d| g.marks.get(d).is_some_and(|m| *m > epoch));
        g.tick += 1;
        let entry = Entry {
            body: body.clone(),
            at: Instant::now(),
            deps,
            valid,
            used: g.tick,
        };
        g.store(key, entry, self.max_entries, self.max_bytes);
    }
}

impl Inner {
    fn store(&mut self, key: &str, entry: Entry, max_entries: usize, max_bytes: usize) {
        let size = entry.body.len();
        if size > max_bytes / 4 {
            return;
        }
        if let Some(old) = self.entries.insert(key.to_string(), entry) {
            self.bytes -= old.body.len();
        }
        self.bytes += size;
        while self.entries.len() > max_entries || self.bytes > max_bytes {
            let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, e)| e.used)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            if let Some(e) = self.entries.remove(&oldest) {
                self.bytes -= e.body.len();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_sort_their_pairs() {
        let a = cache_key(
            "/parts",
            &[("q".into(), "x y".into()), ("limit".into(), "5".into())],
        );
        let b = cache_key(
            "/parts",
            &[("limit".into(), "5".into()), ("q".into(), "x y".into())],
        );
        assert_eq!(a, b);
        assert_eq!(a, "/parts?limit=5&q=x+y");
        assert_eq!(cache_key("/parts", &[]), "/parts");
    }

    #[test]
    fn deps_follow_the_path() {
        assert_eq!(deps("/parts"), vec!["parts"]);
        assert_eq!(deps("/lots/0190/serials"), vec!["lots", "serials"]);
        assert_eq!(
            deps("/serials/abc/genealogy"),
            vec!["genealogy_events", "serials"]
        );
        assert_eq!(deps("/stock-moves"), vec!["stock_moves"]);
        assert_eq!(deps("/search"), vec!["*"]);
    }
}
