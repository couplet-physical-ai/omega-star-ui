//! Read-only smoke test against a real Omegastar: sign in with a key, bootstrap the mirror,
//! one long-poll, a cached query, then a restart from the saved mirror (304). Prints timings.
//!
//! ```sh
//! OMEGASTAR_TOKEN_FILE=~/.config/exowatt/<your>.token cargo run --release -p omega-data --example prod_smoke
//! ```
//!
//! `OMEGA_STAR_SERVER_URL` picks the server (default production). Only GETs: `/auth/me`,
//! `/people/{id}`, `/sync/*`, `/parts`. The key is never printed, revoked or written anywhere.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use omega_data::{DataHost, OmegaData, Saved};
use serde_json::Value;
use tokio::sync::Notify;

struct Smoke {
    token: Mutex<Option<String>>,
    saved: Mutex<Saved>,
    events: Mutex<Vec<(Instant, String, Value)>>,
    changed: Notify,
}

impl DataHost for Smoke {
    fn emit(&self, event: &str, json: String) {
        let v = serde_json::from_str(&json).unwrap_or(Value::Null);
        self.events
            .lock()
            .unwrap()
            .push((Instant::now(), event.into(), v));
        self.changed.notify_waiters();
    }
    fn token(&self) -> Option<String> {
        self.token.lock().unwrap().clone()
    }
    fn set_token(&self, token: Option<&str>) -> Result<(), String> {
        *self.token.lock().unwrap() = token.map(str::to_string);
        Ok(())
    }
    fn saved(&self) -> Saved {
        self.saved.lock().unwrap().clone()
    }
    fn save(&self, saved: Saved) {
        *self.saved.lock().unwrap() = saved;
    }
    fn open_url(&self, _url: &str) -> Result<(), String> {
        Err("the smoke test doesn't open a browser".into())
    }
}

impl Smoke {
    fn new(server: &str) -> Arc<Smoke> {
        let saved = Saved {
            url: server.into(),
            ..Saved::default()
        };
        Arc::new(Smoke {
            token: Mutex::new(None),
            saved: Mutex::new(saved),
            events: Mutex::default(),
            changed: Notify::new(),
        })
    }

    /// When the first event matching `f` arrived (waits up to `limit`).
    async fn first(&self, limit: Duration, f: impl Fn(&str, &Value) -> bool) -> Option<Instant> {
        let deadline = Instant::now() + limit;
        loop {
            let wait = self.changed.notified();
            if let Some((at, _, _)) = self.events.lock().unwrap().iter().find(|(_, n, v)| f(n, v)) {
                return Some(*at);
            }
            let left = deadline.checked_duration_since(Instant::now())?;
            let _ = tokio::time::timeout(left, wait).await;
        }
    }
}

fn ms(d: Duration) -> String {
    format!("{:.1} ms", d.as_secs_f64() * 1000.0)
}

fn key() -> String {
    if let Ok(k) = std::env::var("OMEGASTAR_API_KEY") {
        return k.trim().to_string();
    }
    let path = std::env::var("OMEGASTAR_TOKEN_FILE")
        .expect("set OMEGASTAR_TOKEN_FILE (or OMEGASTAR_API_KEY)");
    let path = path
        .strip_prefix("~/")
        .map(|p| format!("{}/{p}", std::env::var("HOME").unwrap_or_default()))
        .unwrap_or(path);
    std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("reading {path}: {e}"))
        .trim()
        .to_string()
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let server = omega_data::server_url(&Saved::default());
    let key = key();
    let dir = tempfile::tempdir().unwrap();
    println!("server {server}\n");
    wire(&server, &key).await;

    // 1. Sign in with the key and bootstrap the mirror.
    let host = Smoke::new(&server);
    let d = OmegaData::new(
        host.clone() as Arc<dyn DataHost>,
        dir.path(),
        &server,
        "smoke",
    );
    d.start();
    let t0 = Instant::now();
    let st = d.sign_in_key(&key).await.expect("the key signs in");
    let account = st.account.clone().unwrap();
    println!(
        "sign in (/auth/me + /people/{{id}})        {}  as {} ({})",
        ms(t0.elapsed()),
        account.name,
        st.via.unwrap_or_default()
    );
    let ready = host
        .first(Duration::from_secs(60), |n, v| {
            n == "os_status" && v["seq"].as_i64().unwrap_or(0) > 0
        })
        .await;
    let ready = ready.expect("a snapshot within 60 s");
    let st = d.status();
    let rows: usize = st.counts.values().sum();
    println!(
        "sign in → mirror ready (snapshot)         {}  seq {} · {rows} rows in {} types",
        ms(ready - t0),
        st.seq,
        st.counts.len()
    );
    let t = Instant::now();
    let payload = d.mirror_json();
    println!(
        "os_mirror payload                         {}  {:.1} KB",
        ms(t.elapsed()),
        payload.len() as f64 / 1024.0
    );

    // 2. A cached query.
    let q: Value = serde_json::json!({"limit": 5});
    let t = Instant::now();
    d.query("/parts", Some(&q), None).await.expect("GET /parts");
    let cold = t.elapsed();
    let t = Instant::now();
    d.query("/parts", Some(&q), None).await.unwrap();
    println!(
        "os_query /parts?limit=5                   {} cold · {} cached",
        ms(cold),
        ms(t.elapsed())
    );

    // 3. One long-poll: returns on the next write, or empty after 25 s.
    let before = d.last_sync_at();
    let t = Instant::now();
    while d.last_sync_at() == before && t.elapsed() < Duration::from_secs(40) {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let deltas = host
        .events
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, n, _)| n == "os_delta")
        .count();
    println!(
        "one long-poll (/sync/changes?wait=25)     {}  {deltas} delta(s); seq {}",
        ms(t.elapsed()),
        d.status().seq
    );

    // 4. Restart from the saved mirror: os_reset off disk, then a 304.
    d.shutdown();
    let host2 = Smoke::new(&server);
    *host2.saved.lock().unwrap() = host.saved();
    *host2.token.lock().unwrap() = Some(key.clone());
    let d2 = OmegaData::new(
        host2.clone() as Arc<dyn DataHost>,
        dir.path(),
        &server,
        "smoke",
    );
    let t = Instant::now();
    d2.start();
    let reset = host2
        .first(Duration::from_secs(5), |n, _| n == "os_reset")
        .await
        .expect("os_reset from disk");
    println!(
        "restart → mirror from disk (os_reset)     {}  {} rows",
        ms(reset - t),
        d2.status().counts.values().sum::<usize>()
    );
    let synced = host2
        .first(Duration::from_secs(30), |n, v| {
            n == "os_status" && v["lastSyncAt"].is_number()
        })
        .await;
    println!(
        "restart → server confirms (304)           {}",
        synced
            .map(|s| ms(s - t))
            .unwrap_or_else(|| "no answer in 30 s".into())
    );
    d2.shutdown();
    let errors: Vec<String> = host2
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|(_, n, v)| {
            (n == "os_status")
                .then(|| v["error"].as_str().map(str::to_string))
                .flatten()
        })
        .collect();
    if !errors.is_empty() {
        println!("\nerrors seen: {errors:?}");
    }
}

/// The raw wire: snapshot bytes as sent (zstd) and the 304, with the app's client settings.
async fn wire(server: &str, key: &str) {
    let raw = reqwest::Client::builder()
        .no_zstd()
        .no_brotli()
        .no_gzip()
        .http2_adaptive_window(true)
        .build()
        .unwrap();
    let url = format!("{server}/api/v1/sync/snapshot");
    let t = Instant::now();
    let res = raw
        .get(&url)
        .bearer_auth(key)
        .header("Accept-Encoding", "zstd")
        .send()
        .await
        .expect("snapshot");
    let status = res.status();
    let etag = res
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let encoding = res
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("identity")
        .to_string();
    let body = res.bytes().await.unwrap();
    let took = t.elapsed();
    let json_len = if encoding == "zstd" {
        zstd::decode_all(&body[..]).map(|b| b.len()).unwrap_or(0)
    } else {
        body.len()
    };
    println!("snapshot (cold connection)                {}  {status} · {:.1} KB {encoding} → {:.1} KB JSON", ms(took), body.len() as f64 / 1024.0, json_len as f64 / 1024.0);
    let t = Instant::now();
    let res = raw
        .get(&url)
        .bearer_auth(key)
        .header("If-None-Match", &etag)
        .send()
        .await
        .expect("snapshot 304");
    println!(
        "snapshot If-None-Match (warm connection)  {}  {}\n",
        ms(t.elapsed()),
        res.status()
    );
}
