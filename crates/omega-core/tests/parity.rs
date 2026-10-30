//! Runs tests/fixtures/ops/*.json against the Rust ops. `client/app/src/omega/ops.parity.test.ts`
//! runs the same files against ops.ts, so the two implementations can't drift.
//!
//! Fixture format:
//!
//! ```jsonc
//! {
//!   "catalog": { …catalog },             // optional: an effective catalog in place of the built-in one
//!   "initial": "catalog" | { …session },  // initial_session(the catalog), or a stored session as is
//!   "expectInitial": { … },              // optional, matched against the initial session
//!   "steps": [{ "op": "tab_open", "args": { … }, "expect": { … } } | { …, "error": true }]
//! }
//! ```
//!
//! Ids are random, so strings in args and expectations may be references:
//! `$N` = the id made by step N (the new tab of `tab_open`/`tab_reopen`), `@space.pinned.I` /
//! `@space.tabs.I` = an id in the initial session. Object keys are resolved too.
//!
//! Matching is partial for objects (only the keys given), exact-length for arrays, and an
//! object matched against an array of objects with `id`s is keyed by id (so `spaces` can be
//! `{ "manufacturing": { … } }`). The value `"$absent"` means "this key / id is not there";
//! `"$any"` matches whatever is there.
//! An `error` step must fail and leave the session unchanged. After every step the session
//! must satisfy the invariants in validate.rs.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use omega_core::{apply, initial_session, validate, Catalog, Op, Session};
use serde_json::{Map, Value};

const ABSENT: &str = "$absent";
/// Matches any value (an id made inside an op, e.g. a new space's Dashboard tab).
const ANY: &str = "$any";

struct Refs {
    made: BTreeMap<String, String>,
    initial: Session,
}

impl Refs {
    fn resolve_str(&self, s: &str) -> String {
        if let Some(r) = s.strip_prefix('$') {
            if s == ABSENT || s == ANY {
                return s.into();
            }
            return self.made.get(r).cloned().unwrap_or_else(|| panic!("unknown ref {s}"));
        }
        if let Some(r) = s.strip_prefix('@') {
            let parts: Vec<&str> = r.split('.').collect();
            // the space id may itself contain no dots; the last two parts are list.index
            let (list, index) = (parts[parts.len() - 2], parts[parts.len() - 1].parse::<usize>().unwrap());
            let space = parts[..parts.len() - 2].join(".");
            let sp = self.initial.space(&space).unwrap_or_else(|| panic!("no initial space {space}"));
            let ids = if list == "pinned" { &sp.pinned } else { &sp.tabs };
            return ids.get(index).cloned().unwrap_or_else(|| panic!("no {s}"));
        }
        s.into()
    }

    fn resolve(&self, v: &Value) -> Value {
        match v {
            Value::String(s) => Value::String(self.resolve_str(s)),
            Value::Array(a) => Value::Array(a.iter().map(|x| self.resolve(x)).collect()),
            Value::Object(o) => {
                Value::Object(o.iter().map(|(k, x)| (self.resolve_str(k), self.resolve(x))).collect::<Map<_, _>>())
            }
            other => other.clone(),
        }
    }
}

fn matches(expected: &Value, actual: &Value, path: &str) -> Result<(), String> {
    match (expected, actual) {
        (Value::Object(e), Value::Object(a)) => {
            for (k, ev) in e {
                let p = format!("{path}.{k}");
                match (ev.as_str() == Some(ABSENT), a.get(k)) {
                    (true, None) => {}
                    (true, Some(_)) => return Err(format!("{p}: expected absent")),
                    (false, None) => return Err(format!("{p}: missing")),
                    (false, Some(av)) => matches(ev, av, &p)?,
                }
            }
            Ok(())
        }
        (Value::Object(e), Value::Array(a)) => {
            for (k, ev) in e {
                let p = format!("{path}[id={k}]");
                let found = a.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(k));
                match (ev.as_str() == Some(ABSENT), found) {
                    (true, None) => {}
                    (true, Some(_)) => return Err(format!("{p}: expected absent")),
                    (false, None) => return Err(format!("{p}: missing")),
                    (false, Some(av)) => matches(ev, av, &p)?,
                }
            }
            Ok(())
        }
        (Value::Array(e), Value::Array(a)) => {
            if e.len() != a.len() {
                return Err(format!("{path}: expected {} items, got {} ({actual})", e.len(), a.len()));
            }
            for (i, (ev, av)) in e.iter().zip(a).enumerate() {
                matches(ev, av, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        (Value::String(e), _) if e == ANY => Ok(()),
        (e, a) if e == a => Ok(()),
        (e, a) => Err(format!("{path}: expected {e}, got {a}")),
    }
}

/// What a step made (`$N`): a new tab.
fn made_by(before: &Session, after: &Session) -> Option<String> {
    let old_tabs: BTreeSet<&String> = before.tabs_by_id.keys().collect();
    after.tabs_by_id.keys().find(|k| !old_tabs.contains(k)).cloned()
}

fn run(path: &PathBuf) -> Result<usize, String> {
    let fx: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let own: Option<Catalog> = fx.get("catalog").map(|c| serde_json::from_value(c.clone())).transpose().map_err(|e| format!("catalog: {e}"))?;
    let catalog: &Catalog = match &own {
        Some(c) => c,
        None => Catalog::builtin(),
    };
    let mut session = match &fx["initial"] {
        Value::String(s) if s == "catalog" => initial_session(catalog),
        Value::Object(_) => serde_json::from_value(fx["initial"].clone()).map_err(|e| format!("initial: {e}"))?,
        other => return Err(format!("initial must be \"catalog\" or a session, not {other}")),
    };
    let mut refs = Refs { made: BTreeMap::new(), initial: session.clone() };
    if let Some(e) = fx.get("expectInitial") {
        matches(&refs.resolve(e), &serde_json::to_value(&session).unwrap(), "initial")?;
    }
    let steps = fx["steps"].as_array().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let name = step["op"].as_str().unwrap();
        let args = refs.resolve(step.get("args").unwrap_or(&Value::Null));
        let at = format!("step {i} ({name})");
        let result = Op::from_parts(name, args).and_then(|op| apply(catalog, &session, op));
        if step.get("error").and_then(Value::as_bool) == Some(true) {
            match result {
                Ok(_) => return Err(format!("{at}: expected an error")),
                Err(_) => continue,
            }
        }
        let next = result.map_err(|e| format!("{at}: {e}"))?;
        if let Some(m) = made_by(&session, &next) {
            refs.made.insert(i.to_string(), m);
        }
        let problems = validate::problems(&next);
        if !problems.is_empty() {
            return Err(format!("{at}: invariants broken: {problems:?}"));
        }
        if let Some(e) = step.get("expect") {
            matches(&refs.resolve(e), &serde_json::to_value(&next).unwrap(), &at)?;
        }
        session = next;
    }
    Ok(steps.len())
}

#[test]
fn fixtures() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/ops");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    assert!(files.len() >= 8, "expected at least 8 fixtures in {}", dir.display());
    let mut failures = Vec::new();
    let mut steps = 0;
    for f in &files {
        match run(f) {
            Ok(n) => steps += n,
            Err(e) => failures.push(format!("{}: {e}", f.file_name().unwrap().to_string_lossy())),
        }
    }
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
    eprintln!("{} fixtures, {steps} steps", files.len());
}

#[test]
fn closed_keeps_at_most_25() {
    let c = Catalog::builtin();
    let mut s = initial_session(c);
    for i in 0..30 {
        let page = serde_json::json!({"kind": "deploy.unit", "params": {"serial": format!("P3-{i}")}});
        s = apply(c, &s, Op::from_parts("tab_open", serde_json::json!({ "page": page })).unwrap()).unwrap();
        let id = s.spaces[0].active_tab.clone().unwrap();
        s = apply(c, &s, Op::from_parts("tab_close", serde_json::json!({ "id": id })).unwrap()).unwrap();
    }
    assert_eq!(s.closed.len(), omega_core::CLOSED_LIMIT);
}

#[test]
fn op_json_shape() {
    let op: Op = serde_json::from_str(r#"{"op":"tab_open","args":{"page":{"kind":"cad.viewer"},"reason":"x"}}"#).unwrap();
    assert_eq!(op.name(), "tab_open");
    let op: Op = serde_json::from_str(r#"{"op":"tab_reopen"}"#).unwrap();
    assert_eq!(op, Op::TabReopen);
    assert!(serde_json::from_str::<Op>(r#"{"op":"nope","args":{}}"#).is_err());
    let s = initial_session(Catalog::builtin());
    let v = serde_json::to_value(&s).unwrap();
    for k in ["version", "activeSpace", "layout", "sidebarHidden", "spaces", "tabsById", "closed"] {
        assert!(v.get(k).is_some(), "{k}");
    }
    let sp = &v["spaces"][0];
    for k in ["id", "name", "icon", "color", "lifecycle", "pinned", "tabs", "activeTab", "split"] {
        assert!(sp.get(k).is_some(), "space.{k}");
    }
    assert!(sp.get("bookmarks").is_none(), "bookmarks are gone");
    let tab = v["tabsById"].as_object().unwrap().values().next().unwrap();
    for k in ["id", "page", "title", "parent", "createdAt", "lastSeen"] {
        assert!(tab.get(k).is_some(), "tab.{k}");
    }
    assert!(tab["createdAt"].as_str().unwrap().ends_with('Z'));
    // a stored session with unknown page kinds still loads
    let mut raw = v.clone();
    let first = raw["tabsById"].as_object().unwrap().keys().next().unwrap().clone();
    raw["tabsById"][&first]["page"]["kind"] = "from.the.future".into();
    let back: Session = serde_json::from_value(raw).unwrap();
    assert!(validate::problems(&back).is_empty());
}
