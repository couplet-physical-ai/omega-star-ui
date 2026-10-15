//! The local mirror of Omegastar: type → id → row, as of an audit `seq`.
//!
//! Rows stay the server's JSON text (`Arc<str>`): applying a delta, answering `os_mirror` and
//! saving to disk are copies, never re-serialisation. The `os_mirror` payload is cached whole
//! and rebuilt (by concatenation) only after a change.
//!
//! On disk: `mirror.bin.zst`, a zstd stream of length-prefixed rows, written atomically. Loading
//! 50k rows is a decompress plus a pass of slices, with no JSON parsing.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::sync::Arc;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub const MIRROR_FILE: &str = "mirror.bin.zst";
const MAGIC: &[u8; 9] = b"OSMIRROR1";
const ZSTD_LEVEL: i32 = 1;

/// One type's rows by id, in server order (removals swap the last row in).
#[derive(Clone, Default, Debug)]
pub struct Table {
    rows: IndexMap<Arc<str>, Arc<str>>,
    json: Option<Arc<String>>,
}

impl Table {
    pub fn len(&self) -> usize {
        self.rows.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    pub fn get(&self, id: &str) -> Option<&str> {
        self.rows.get(id).map(|r| &**r)
    }

    pub fn rows(&self) -> impl Iterator<Item = (&str, &str)> {
        self.rows.iter().map(|(k, v)| (&**k, &**v))
    }

    fn upsert(&mut self, row: &str) -> bool {
        let Some(id) = row_id(row) else { return false };
        self.rows.insert(Arc::from(id.as_ref()), Arc::from(row));
        self.json = None;
        true
    }

    fn remove(&mut self, id: &str) {
        if self.rows.swap_remove(id).is_some() {
            self.json = None;
        }
    }

    /// `[row,row,…]`, cached until the table changes.
    fn json(&mut self) -> Arc<String> {
        if let Some(j) = &self.json {
            return j.clone();
        }
        let size = self.rows.values().map(|r| r.len() + 1).sum::<usize>() + 2;
        let mut out = String::with_capacity(size);
        out.push('[');
        for (i, row) in self.rows.values().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(row);
        }
        out.push(']');
        let out = Arc::new(out);
        self.json = Some(out.clone());
        out
    }
}

/// `/sync/changes` as it arrives (and, minus `more`, the `os_delta` event).
#[derive(Deserialize, Debug, Default)]
pub struct Delta {
    pub seq: i64,
    #[serde(default)]
    pub more: bool,
    #[serde(default)]
    pub upserts: BTreeMap<String, Vec<Box<RawValue>>>,
    #[serde(default)]
    pub removed: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub touched: BTreeMap<String, Vec<String>>,
}

#[derive(Serialize)]
struct DeltaEvent<'a> {
    seq: i64,
    upserts: &'a BTreeMap<String, Vec<Box<RawValue>>>,
    removed: &'a BTreeMap<String, Vec<String>>,
    touched: &'a BTreeMap<String, Vec<String>>,
}

impl Delta {
    pub fn is_empty(&self) -> bool {
        self.upserts.values().all(Vec::is_empty)
            && self.removed.values().all(Vec::is_empty)
            && self.touched.is_empty()
    }

    /// Every type the delta mentions (for query invalidation).
    pub fn types(&self) -> Vec<&str> {
        let mut out: Vec<&str> = self
            .upserts
            .keys()
            .chain(self.removed.keys())
            .chain(self.touched.keys())
            .map(String::as_str)
            .collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    /// `{seq, upserts, removed, touched}`: rows go out as the server sent them.
    pub fn event_json(&self) -> String {
        let e = DeltaEvent {
            seq: self.seq,
            upserts: &self.upserts,
            removed: &self.removed,
            touched: &self.touched,
        };
        serde_json::to_string(&e).unwrap_or_else(|_| "{}".into())
    }
}

#[derive(Deserialize)]
struct SnapshotWire {
    seq: i64,
    #[serde(default)]
    mirror: BTreeMap<String, String>,
    #[serde(default)]
    entities: BTreeMap<String, Vec<Box<RawValue>>>,
}

/// Everything mirrored, as of `seq`.
#[derive(Clone, Default, Debug)]
pub struct Mirror {
    seq: i64,
    /// type → `full` | `active`, from the snapshot.
    modes: BTreeMap<String, String>,
    tables: BTreeMap<String, Table>,
    payload: Option<Arc<String>>,
}

impl Mirror {
    pub fn seq(&self) -> i64 {
        self.seq
    }

    pub fn is_empty(&self) -> bool {
        self.seq == 0 && self.tables.is_empty()
    }

    pub fn table(&self, ty: &str) -> Option<&Table> {
        self.tables.get(ty)
    }

    pub fn counts(&self) -> BTreeMap<String, usize> {
        self.tables
            .iter()
            .map(|(k, t)| (k.clone(), t.len()))
            .collect()
    }

    pub fn rows(&self) -> usize {
        self.tables.values().map(Table::len).sum()
    }

    /// A `GET /sync/snapshot` body.
    pub fn from_snapshot(body: &[u8]) -> Result<Mirror, serde_json::Error> {
        let wire: SnapshotWire = serde_json::from_slice(body)?;
        let mut m = Mirror {
            seq: wire.seq,
            modes: wire.mirror,
            ..Mirror::default()
        };
        for (ty, rows) in wire.entities {
            let t = m.tables.entry(ty).or_default();
            t.rows.reserve(rows.len());
            for r in &rows {
                t.upsert(r.get());
            }
        }
        Ok(m)
    }

    /// Apply a delta (rows replaced whole, removed ids dropped); returns whether anything moved.
    pub fn apply(&mut self, d: &Delta) -> bool {
        let mut changed = d.seq != self.seq;
        for (ty, rows) in &d.upserts {
            let t = self.tables.entry(ty.clone()).or_default();
            for r in rows {
                changed |= t.upsert(r.get());
            }
        }
        for (ty, ids) in &d.removed {
            if let Some(t) = self.tables.get_mut(ty) {
                ids.iter().for_each(|id| t.remove(id));
                changed = true;
            }
        }
        self.seq = self.seq.max(d.seq);
        if changed {
            self.payload = None;
        }
        changed
    }

    /// The `os_mirror` payload `{seq, mirror, entities: {type: [rows]}}`, cached until a change.
    pub fn payload(&mut self) -> Arc<String> {
        if let Some(p) = &self.payload {
            return p.clone();
        }
        let modes = serde_json::to_string(&self.modes).unwrap_or_else(|_| "{}".into());
        let parts: Vec<(String, Arc<String>)> = self
            .tables
            .iter_mut()
            .map(|(k, t)| (serde_json::to_string(k).unwrap_or_default(), t.json()))
            .collect();
        let size = parts
            .iter()
            .map(|(k, j)| k.len() + j.len() + 2)
            .sum::<usize>()
            + modes.len()
            + 64;
        let mut out = String::with_capacity(size);
        out.push_str(&format!(
            "{{\"seq\":{},\"mirror\":{modes},\"entities\":{{",
            self.seq
        ));
        for (i, (k, j)) in parts.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(k);
            out.push(':');
            out.push_str(j);
        }
        out.push_str("}}");
        let out = Arc::new(out);
        self.payload = Some(out.clone());
        out
    }

    /// The disk format (see the module docs), uncompressed.
    pub fn write_to(&self, w: &mut impl Write) -> io::Result<()> {
        w.write_all(MAGIC)?;
        w.write_all(&self.seq.to_le_bytes())?;
        let modes = serde_json::to_vec(&self.modes).map_err(io::Error::other)?;
        write_bytes32(w, &modes)?;
        w.write_all(&(self.tables.len() as u32).to_le_bytes())?;
        for (ty, t) in &self.tables {
            write_bytes16(w, ty.as_bytes())?;
            w.write_all(&(t.rows.len() as u32).to_le_bytes())?;
            for (id, row) in &t.rows {
                write_bytes16(w, id.as_bytes())?;
                write_bytes32(w, row.as_bytes())?;
            }
        }
        Ok(())
    }

    /// Read what [`Mirror::write_to`] wrote; any damage is an error (start over from a snapshot).
    pub fn read_from(bytes: &[u8]) -> io::Result<Mirror> {
        let mut r = Reader { buf: bytes, at: 0 };
        if r.take(MAGIC.len())? != MAGIC {
            return Err(damaged("not a mirror file"));
        }
        let seq = i64::from_le_bytes(r.take(8)?.try_into().map_err(|_| damaged("seq"))?);
        let modes = serde_json::from_slice(r.bytes32()?).map_err(|_| damaged("modes"))?;
        let mut m = Mirror {
            seq,
            modes,
            ..Mirror::default()
        };
        for _ in 0..r.u32()? {
            let ty = r.str16()?.to_string();
            let n = r.u32()? as usize;
            let mut rows = IndexMap::with_capacity(n.min(1 << 20));
            for _ in 0..n {
                let id: Arc<str> = Arc::from(r.str16()?);
                rows.insert(id, Arc::from(r.str32()?));
            }
            m.tables.insert(ty, Table { rows, json: None });
        }
        Ok(m)
    }
}

/// A row's `id`: the fast path is a leading `{"id":"…"` (every Omegastar row), else parse.
pub fn row_id(row: &str) -> Option<Cow<'_, str>> {
    if let Some(rest) = row.strip_prefix("{\"id\":\"") {
        if let Some(end) = rest.find(['"', '\\']) {
            if rest.as_bytes()[end] == b'"' {
                return Some(Cow::Borrowed(&rest[..end]));
            }
        }
    }
    #[derive(Deserialize)]
    struct IdOnly {
        id: serde_json::Value,
    }
    match serde_json::from_str::<IdOnly>(row).ok()?.id {
        serde_json::Value::String(s) => Some(Cow::Owned(s)),
        serde_json::Value::Number(n) => Some(Cow::Owned(n.to_string())),
        _ => None,
    }
}

fn write_bytes16(w: &mut impl Write, b: &[u8]) -> io::Result<()> {
    let n = u16::try_from(b.len()).map_err(|_| io::Error::other("an id or type over 64 KiB"))?;
    w.write_all(&n.to_le_bytes())?;
    w.write_all(b)
}

fn write_bytes32(w: &mut impl Write, b: &[u8]) -> io::Result<()> {
    let n = u32::try_from(b.len()).map_err(|_| io::Error::other("a row over 4 GiB"))?;
    w.write_all(&n.to_le_bytes())?;
    w.write_all(b)
}

fn damaged(what: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("damaged mirror file ({what})"),
    )
}

struct Reader<'a> {
    buf: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> io::Result<&'a [u8]> {
        let end = self
            .at
            .checked_add(n)
            .filter(|e| *e <= self.buf.len())
            .ok_or_else(|| damaged("truncated"))?;
        let out = &self.buf[self.at..end];
        self.at = end;
        Ok(out)
    }

    fn u32(&mut self) -> io::Result<u32> {
        Ok(u32::from_le_bytes(
            self.take(4)?.try_into().map_err(|_| damaged("u32"))?,
        ))
    }

    fn bytes32(&mut self) -> io::Result<&'a [u8]> {
        let n = self.u32()? as usize;
        self.take(n)
    }

    fn str16(&mut self) -> io::Result<&'a str> {
        let n = u16::from_le_bytes(self.take(2)?.try_into().map_err(|_| damaged("u16"))?) as usize;
        std::str::from_utf8(self.take(n)?).map_err(|_| damaged("utf-8"))
    }

    fn str32(&mut self) -> io::Result<&'a str> {
        std::str::from_utf8(self.bytes32()?).map_err(|_| damaged("utf-8"))
    }
}

/// Write `m` to `path` (zstd) through a temp file and a rename.
pub fn save(path: &Path, m: &Mirror) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{MIRROR_FILE}.{}.tmp", std::process::id()));
    let written = (|| {
        let mut enc = zstd::Encoder::new(
            BufWriter::with_capacity(1 << 20, File::create(&tmp)?),
            ZSTD_LEVEL,
        )?;
        enc.include_checksum(true)?;
        m.write_to(&mut enc)?;
        let file = enc.finish()?.into_inner().map_err(|e| e.into_error())?;
        file.sync_all()
    })();
    if let Err(e) = written.and_then(|_| fs::rename(&tmp, path)) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/// Read a mirror saved by [`save`].
pub fn load(path: &Path) -> io::Result<Mirror> {
    let file = File::open(path)?;
    let hint = file.metadata().map(|m| m.len() as usize * 8).unwrap_or(0);
    let mut raw = Vec::with_capacity(hint);
    zstd::Decoder::with_buffer(BufReader::with_capacity(1 << 20, file))?.read_to_end(&mut raw)?;
    Mirror::read_from(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn snapshot() -> Vec<u8> {
        json!({
            "seq": 7, "generated_at": "2026-10-15T00:00:00Z", "mirror": {"parts": "full", "faults": "active"},
            "counts": {"parts": 2, "faults": 1},
            "entities": {
                "parts": [{"id": "p1", "number": "A-1"}, {"id": "p2", "number": "A-2"}],
                "faults": [{"code": 3, "id": "f1"}],
            }
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn snapshot_delta_payload() {
        let mut m = Mirror::from_snapshot(&snapshot()).unwrap();
        assert_eq!(m.seq(), 7);
        assert_eq!(
            m.counts(),
            BTreeMap::from([("faults".into(), 1), ("parts".into(), 2)])
        );
        assert_eq!(
            m.table("faults").unwrap().get("f1"),
            Some(r#"{"code":3,"id":"f1"}"#)
        );
        let first = m.payload();
        assert!(Arc::ptr_eq(&first, &m.payload()), "cached until a change");
    }

    #[test]
    fn deltas_replace_rows_whole() {
        let mut m = Mirror::from_snapshot(&snapshot()).unwrap();
        let d: Delta = serde_json::from_value(json!({
            "seq": 9, "more": false,
            "upserts": {"parts": [{"id": "p2", "number": "A-2b"}, {"id": "p3", "number": "A-3"}], "sites": [{"id": "s1"}]},
            "removed": {"parts": ["p1"]}, "touched": {"serials": ["x"]}
        }))
        .unwrap();
        assert!(!d.is_empty());
        assert_eq!(d.types(), vec!["parts", "serials", "sites"]);
        assert!(m.apply(&d));
        assert_eq!(m.seq(), 9);
        payload_after_delta(&mut m);
        delta_event_is_the_wire(&d);
        let empty: Delta = serde_json::from_value(json!({"seq": 9, "more": false})).unwrap();
        assert!(empty.is_empty() && !m.apply(&empty));
    }

    fn payload_after_delta(m: &mut Mirror) {
        let p: Value = serde_json::from_str(&m.payload()).unwrap();
        assert_eq!(p["seq"], 9);
        assert_eq!(p["mirror"]["faults"], "active");
        let ids: Vec<&str> = p["entities"]["parts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(
            ids,
            vec!["p3", "p2"],
            "p1 gone (the last row swapped in), p2 replaced in place"
        );
        assert_eq!(p["entities"]["parts"][1]["number"], "A-2b");
        assert_eq!(p["entities"]["sites"][0]["id"], "s1");
    }

    fn delta_event_is_the_wire(d: &Delta) {
        let ev: Value = serde_json::from_str(&d.event_json()).unwrap();
        assert_eq!(
            ev,
            json!({"seq": 9, "upserts": d_upserts(), "removed": {"parts": ["p1"]}, "touched": {"serials": ["x"]}})
        );
    }

    fn d_upserts() -> Value {
        json!({"parts": [{"id": "p2", "number": "A-2b"}, {"id": "p3", "number": "A-3"}], "sites": [{"id": "s1"}]})
    }

    #[test]
    fn ids_fast_and_slow() {
        assert_eq!(row_id(r#"{"id":"abc","x":1}"#).as_deref(), Some("abc"));
        assert_eq!(row_id(r#"{"x":1,"id":"abc"}"#).as_deref(), Some("abc"));
        assert_eq!(row_id(r#"{"id":"a\"b"}"#).as_deref(), Some("a\"b"));
        assert_eq!(row_id(r#"{"id":12}"#).as_deref(), Some("12"));
        assert_eq!(row_id(r#"{"x":1}"#), None);
    }

    #[test]
    fn disk_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a").join(MIRROR_FILE);
        let mut m = Mirror::from_snapshot(&snapshot()).unwrap();
        save(&path, &m).unwrap();
        let mut back = load(&path).unwrap();
        assert_eq!(back.seq(), 7);
        assert_eq!(back.counts(), m.counts());
        assert_eq!(*back.payload(), *m.payload());
        let raw = fs::read(&path).unwrap();
        assert!(
            load_bytes(&raw[..raw.len() / 2]).is_err(),
            "a cut file is refused"
        );
        assert!(Mirror::read_from(b"OSMIRROR1\x01").is_err());
        assert!(Mirror::read_from(b"nonsense!").is_err());
        assert_eq!(
            load(&dir.path().join("none")).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
    }

    fn load_bytes(b: &[u8]) -> io::Result<Mirror> {
        let mut raw = Vec::new();
        zstd::Decoder::new(b)?.read_to_end(&mut raw)?;
        Mirror::read_from(&raw)
    }
}
