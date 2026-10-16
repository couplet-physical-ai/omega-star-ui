//! `cargo bench -p omega-data`: the numbers behind "loads instantly" (release profile, as shipped).
//!
//! Targets: a 50k-row mirror off disk ≤ 50 ms, `os_mirror` ≤ 10 ms, a 1k-row delta ≤ 2 ms.
//! Also the sign-in callback (browser → "Signed in" page) against the mock server.

#[path = "../tests/common/mod.rs"]
mod common;

use std::hint::black_box;
use std::io::Read;
use std::time::{Duration, Instant};

use omega_data::mirror::{self, Delta, Mirror};
use serde_json::{json, Value};

const TYPES: &[(&str, usize)] = &[
    ("parts", 12_000),
    ("part_revisions", 8_000),
    ("bom_lines", 14_000),
    ("stock_levels", 6_000),
    ("lots", 5_000),
    ("locations", 2_500),
    ("people", 1_500),
    ("tools", 1_000),
];

fn id(ty: usize, n: usize) -> String {
    format!(
        "0190{ty:04x}-{:04x}-7{:03x}-8000-{n:012x}",
        n >> 16,
        n & 0xfff
    )
}

/// A typical row: a uuid, a few strings, numbers, timestamps, a nested bit (~400 bytes).
fn row(ty: usize, n: usize, rev: usize) -> Value {
    json!({
        "id": id(ty, n),
        "number": format!("EX-{ty}-{n:06}"),
        "name": format!("Receiver tube assembly, 316L, {n} mm, rev {rev}"),
        "description": "Thermal storage module sub-assembly; see drawing for weld callouts.",
        "status": if n % 7 == 0 { "obsolete" } else { "active" },
        "uom": "ea",
        "qty": (n % 97) as f64 * 1.25,
        "site_id": id(99, n % 40),
        "owner_id": id(98, n % 300),
        "tags": ["thermal", "phase-2"],
        "attrs": {"material": "316L", "mass_kg": 12.5, "rev": rev},
        "created_at": "2026-08-01T12:00:00Z",
        "updated_at": "2026-10-14T09:30:00Z",
    })
}

fn snapshot_json() -> Vec<u8> {
    let mut entities = serde_json::Map::new();
    let mut modes = serde_json::Map::new();
    for (t, (ty, n)) in TYPES.iter().enumerate() {
        entities.insert(
            ty.to_string(),
            Value::Array((0..*n).map(|i| row(t, i, 1)).collect()),
        );
        modes.insert(ty.to_string(), json!("full"));
    }
    serde_json::to_vec(&json!({"seq": 123_456, "generated_at": "2026-10-15T00:00:00Z", "entities": entities, "mirror": modes})).unwrap()
}

fn delta_json(n: usize) -> Vec<u8> {
    let upserts: Vec<Value> = (0..n).map(|i| row(0, i * 7, 2)).collect();
    let removed: Vec<String> = (0..20).map(|i| id(1, i)).collect();
    serde_json::to_vec(&json!({"seq": 123_999, "more": false, "upserts": {"parts": upserts}, "removed": {"part_revisions": removed}, "touched": {"serials": [id(50, 1)]}})).unwrap()
}

/// Median and best of `runs` timings of `f`, in ms.
fn time<T>(runs: usize, mut f: impl FnMut() -> T) -> (f64, f64) {
    let mut ms: Vec<f64> = (0..runs)
        .map(|_| {
            let t = Instant::now();
            black_box(f());
            t.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    ms.sort_by(f64::total_cmp);
    (ms[ms.len() / 2], ms[0])
}

fn report(name: &str, (median, best): (f64, f64), target: Option<f64>) {
    let verdict = match target {
        Some(t) if median <= t => format!("  ✓ ≤ {t} ms"),
        Some(t) => format!("  ✗ over {t} ms"),
        None => String::new(),
    };
    println!("{name:<48} median {median:>8.3} ms   best {best:>8.3} ms{verdict}");
}

fn main() {
    let snap = snapshot_json();
    let rows: usize = TYPES.iter().map(|(_, n)| n).sum();
    println!(
        "mirror: {rows} rows, snapshot JSON {:.1} MB\n",
        snap.len() as f64 / 1e6
    );

    report(
        "snapshot body → Mirror (from_snapshot)",
        time(5, || Mirror::from_snapshot(&snap).unwrap()),
        None,
    );
    let mut m = Mirror::from_snapshot(&snap).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(mirror::MIRROR_FILE);
    report(
        "save mirror.bin.zst (zstd 1, atomic)",
        time(5, || mirror::save(&path, &m).unwrap()),
        None,
    );
    let size = std::fs::metadata(&path).unwrap().len();
    println!("{:<48} {:.2} MB on disk", "", size as f64 / 1e6);
    report(
        "load 50k rows from disk",
        time(15, || mirror::load(&path).unwrap()),
        Some(50.0),
    );
    report(
        "load 50k rows + build the os_mirror payload",
        time(15, || {
            let mut m = mirror::load(&path).unwrap();
            m.payload()
        }),
        Some(50.0),
    );
    json_alternative(&mut m, dir.path());

    m.payload();
    report(
        "os_mirror (cached payload → owned String)",
        time(50, || (*m.payload()).clone()),
        Some(10.0),
    );
    println!(
        "{:<48} {:.1} MB payload",
        "",
        m.payload().len() as f64 / 1e6
    );

    let delta = delta_json(1000);
    report(
        "1k-row delta: parse",
        time(50, || serde_json::from_slice::<Delta>(&delta).unwrap()),
        None,
    );
    let d: Delta = serde_json::from_slice(&delta).unwrap();
    let mut work = m.clone();
    report(
        "1k-row delta: apply",
        time(50, || work.apply(&d)),
        Some(2.0),
    );
    report(
        "1k-row delta: parse + apply + os_delta JSON",
        time(50, || {
            let d: Delta = serde_json::from_slice(&delta).unwrap();
            work.apply(&d);
            d.event_json()
        }),
        Some(2.0),
    );
    report(
        "os_mirror right after a delta (rebuild)",
        time(20, || {
            work.apply(&d);
            work.payload()
        }),
        Some(10.0),
    );

    sign_in_latency();
}

/// The format the brief named (`mirror.json.zst`: the payload as JSON), for comparison.
fn json_alternative(m: &mut Mirror, dir: &std::path::Path) {
    let payload = m.payload();
    for level in [1, 3] {
        let path = dir.join(format!("mirror-{level}.json.zst"));
        std::fs::write(&path, zstd::encode_all(payload.as_bytes(), level).unwrap()).unwrap();
        let size = std::fs::metadata(&path).unwrap().len() as f64 / 1e6;
        let t = time(10, || {
            let mut raw = Vec::new();
            zstd::Decoder::new(std::fs::File::open(&path).unwrap())
                .unwrap()
                .read_to_end(&mut raw)
                .unwrap();
            Mirror::from_snapshot(&raw).unwrap()
        });
        report(
            &format!("  (alt) load mirror.json.zst, zstd {level} ({size:.2} MB)"),
            t,
            None,
        );
    }
    let bin3 = dir.join("bin3.zst");
    let mut raw = Vec::new();
    m.write_to(&mut raw).unwrap();
    std::fs::write(&bin3, zstd::encode_all(&raw[..], 3).unwrap()).unwrap();
    let size = std::fs::metadata(&bin3).unwrap().len() as f64 / 1e6;
    report(
        &format!("  (alt) load mirror.bin.zst, zstd 3 ({size:.2} MB)"),
        time(10, || mirror::load(&bin3).unwrap()),
        None,
    );
}

fn sign_in_latency() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        let mock = common::Mock::start().await;
        let dir = tempfile::tempdir().unwrap();
        let host = common::Host::new(&mock.url);
        let d = common::data(&host, dir.path(), &mock.url);
        d.start();
        let mut whole = Vec::new();
        for _ in 0..20 {
            let t = Instant::now();
            d.sign_in().await.unwrap();
            whole.push(t.elapsed().as_secs_f64() * 1000.0);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        let mut cb = host.callback_ms.lock().unwrap().clone();
        cb.sort_by(f64::total_cmp);
        whole.sort_by(f64::total_cmp);
        println!();
        report(
            "sign-in callback → \"Signed in\" page (mock)",
            (cb[cb.len() / 2], cb[0]),
            None,
        );
        report(
            "whole sign-in, discovery → signed in (mock)",
            (whole[whole.len() / 2], whole[0]),
            None,
        );
        d.shutdown();
    });
}
