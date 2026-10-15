//! Who is driving (docs/agents.md › Drivers). The crate reports the pane's questions and Jev
//! runs through a [`DriverSink`]; [`Drivers`] is one that keeps the runs and emits the
//! `driver` event `{drivers: [...]}` in the documented shape. The MCP workstream's tracker in
//! omega-mcp can take its place for everything, or sit beside it for outside clients.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use omega_mcp::{Caller, CallerKind};
use serde_json::{json, Value};

use crate::{now_iso, AgentHost, TabInfo};

/// What a stopped driver's next acting call is answered with.
pub const REFUSAL: &str = "Stopped by the user in Omega Star: they took the app back. Do not retry; tell them what you were doing and wait for them to ask again.";
/// How long after Stop acting calls are refused, and how long a run stays live after its last call.
pub const GRACE: Duration = Duration::from_secs(30);

pub trait DriverSink: Send + Sync + 'static {
    /// A run begins (a Jev run, a pane question).
    fn begin(&self, caller: &Caller, goal: Option<&str>, tab: Option<TabInfo>, byline: Option<&str>);
    /// The driver's latest words about what it is doing.
    fn thought(&self, caller: &Caller, text: &str);
    /// A call begins; `Err` carries the refusal when the driver was stopped.
    fn began(&self, caller: &Caller, tool: &str, args: &Value, title: &str, acts: bool) -> Result<u64, String>;
    fn ended(&self, caller: &Caller, ticket: u64, ok: bool, error: Option<&str>, title: Option<&str>);
    /// A Jev outcome, on the latest step (`operation`, `probability`, `pageChanged`, `text`, `candidates`).
    fn outcome(&self, caller: &Caller, outcome: Value);
    /// The run is over: running · done · blocked · budget · error · stopped.
    fn finish(&self, caller: &Caller, status: &str, note: &str);
    /// Stop was pressed on this driver (a Jev run ends before its next action).
    fn stop_requested(&self, caller: &Caller) -> bool;
    /// Stop a driver by id; true when there was one.
    fn stop(&self, id: &str) -> bool;
    fn resume(&self, id: &str);
    /// The `driver` event payload.
    fn list(&self) -> Value;
}

/// A sink that keeps nothing.
pub struct NoDrivers;

impl DriverSink for NoDrivers {
    fn begin(&self, _: &Caller, _: Option<&str>, _: Option<TabInfo>, _: Option<&str>) {}
    fn thought(&self, _: &Caller, _: &str) {}
    fn began(&self, _: &Caller, _: &str, _: &Value, _: &str, _: bool) -> Result<u64, String> {
        Ok(0)
    }
    fn ended(&self, _: &Caller, _: u64, _: bool, _: Option<&str>, _: Option<&str>) {}
    fn outcome(&self, _: &Caller, _: Value) {}
    fn finish(&self, _: &Caller, _: &str, _: &str) {}
    fn stop_requested(&self, _: &Caller) -> bool {
        false
    }
    fn stop(&self, _: &str) -> bool {
        false
    }
    fn resume(&self, _: &str) {}
    fn list(&self) -> Value {
        json!({ "drivers": [] })
    }
}

#[derive(Clone, Debug)]
struct Step {
    tool: String,
    title: String,
    reason: Option<String>,
    element: Option<String>,
    ok: bool,
    error: Option<String>,
    started: Instant,
    at: String,
    ms: u64,
    running: bool,
    extra: Value,
}

#[derive(Clone, Debug)]
struct Run {
    id: String,
    name: String,
    kind: &'static str,
    since: String,
    goal: Option<String>,
    reason: Option<String>,
    byline: Option<String>,
    tab: Option<TabInfo>,
    steps: Vec<Step>,
    status: String,
    note: String,
    ended: Option<String>,
    ended_at: Option<Instant>,
    last_call: Instant,
    stopped_at: Option<Instant>,
    refused: u32,
    next_ticket: u64,
}

impl Run {
    fn live(&self) -> bool {
        self.ended.is_none()
    }

    fn to_json(&self) -> Value {
        let state = if self.ended.is_some() {
            "ended"
        } else if self.steps.iter().any(|s| s.running) {
            "acting"
        } else {
            "thinking"
        };
        json!({
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "state": state,
            "since": self.since,
            "ended": self.ended,
            "status": self.status,
            "note": self.note,
            "goal": self.goal,
            "reason": self.reason,
            "byline": self.byline,
            "tab": self.tab.as_ref().map(|t| json!({ "id": t.id, "title": t.title })),
            "refused": self.refused,
            "steps": self.steps.iter().map(|s| {
                let mut v = json!({
                    "tool": s.tool,
                    "title": s.title,
                    "reason": s.reason,
                    "element": s.element,
                    "ok": s.ok,
                    "error": s.error,
                    "ms": if s.running { s.started.elapsed().as_millis() as u64 } else { s.ms },
                    "at": s.at,
                    "running": s.running,
                });
                if let Some(extra) = s.extra.as_object() {
                    for (k, val) in extra {
                        v[k] = val.clone();
                    }
                }
                v
            }).collect::<Vec<_>>(),
        })
    }
}

/// The runs, and the `driver` event.
pub struct Drivers {
    host: Arc<dyn AgentHost>,
    runs: Mutex<BTreeMap<String, Run>>,
}

impl Drivers {
    pub fn new(host: Arc<dyn AgentHost>) -> Arc<Drivers> {
        Arc::new(Drivers { host, runs: Mutex::new(BTreeMap::new()) })
    }

    fn kind_name(kind: CallerKind) -> &'static str {
        match kind {
            CallerKind::Mcp => "mcp",
            CallerKind::Pane => "pane",
            CallerKind::Jev => "jev",
        }
    }

    fn emit(&self) {
        self.host.emit("driver", self.list());
    }

    fn with<R>(&self, f: impl FnOnce(&mut BTreeMap<String, Run>) -> R) -> R {
        let out = f(&mut self.runs.lock().unwrap());
        self.emit();
        out
    }

    /// Drop ended runs older than a minute and runs with no call for 30 s (an MCP client that let go).
    fn prune(runs: &mut BTreeMap<String, Run>) {
        let now = Instant::now();
        let mut gone = vec![];
        for (id, r) in runs.iter_mut() {
            if r.ended.is_none() && r.kind == "mcp" && now.duration_since(r.last_call) > GRACE && !r.steps.iter().any(|s| s.running) {
                r.ended = Some(now_iso());
                r.ended_at = Some(now);
                r.status = "ended".into();
                r.note = format!("Let go · {} call{}", r.steps.len(), if r.steps.len() == 1 { "" } else { "s" });
            }
            if let Some(at) = r.ended_at {
                if now.duration_since(at) > Duration::from_secs(60) {
                    gone.push(id.clone());
                }
            }
        }
        for id in gone {
            runs.remove(&id);
        }
    }

    fn ensure<'a>(runs: &'a mut BTreeMap<String, Run>, caller: &Caller) -> &'a mut Run {
        let now = Instant::now();
        let entry = runs.entry(caller.id.clone()).or_insert_with(|| Run {
            id: caller.id.clone(),
            name: caller.name.clone(),
            kind: Self::kind_name(caller.kind),
            since: now_iso(),
            goal: None,
            reason: None,
            byline: None,
            tab: None,
            steps: vec![],
            status: "running".into(),
            note: String::new(),
            ended: None,
            ended_at: None,
            last_call: now,
            stopped_at: None,
            refused: 0,
            next_ticket: 1,
        });
        // The same driver back after its run ended starts a new card.
        if entry.ended.is_some() {
            *entry = Run {
                id: caller.id.clone(),
                name: caller.name.clone(),
                kind: Self::kind_name(caller.kind),
                since: now_iso(),
                goal: None,
                reason: None,
                byline: None,
                tab: None,
                steps: vec![],
                status: "running".into(),
                note: String::new(),
                ended: None,
                ended_at: None,
                last_call: now,
                stopped_at: entry.stopped_at,
                refused: 0,
                next_ticket: 1,
            };
        }
        entry
    }

    /// Ends a run with how it ended and schedules the card's removal.
    fn end(run: &mut Run, status: &str, note: &str) {
        if run.ended.is_some() {
            return;
        }
        let now = Instant::now();
        for s in run.steps.iter_mut().filter(|s| s.running) {
            s.running = false;
            s.ok = false;
            s.ms = s.started.elapsed().as_millis() as u64;
            s.error = Some(if status == "stopped" { "Stopped".into() } else { "Ended".into() });
        }
        run.ended = Some(now_iso());
        run.ended_at = Some(now);
        run.status = status.into();
        run.note = note.into();
    }
}

impl DriverSink for Drivers {
    fn begin(&self, caller: &Caller, goal: Option<&str>, tab: Option<TabInfo>, byline: Option<&str>) {
        self.with(|runs| {
            Self::prune(runs);
            let run = Self::ensure(runs, caller);
            run.goal = goal.map(str::to_string).filter(|g| !g.is_empty());
            run.byline = byline.map(str::to_string);
            if tab.is_some() {
                run.tab = tab;
            }
            run.last_call = Instant::now();
        });
    }

    fn thought(&self, caller: &Caller, text: &str) {
        self.with(|runs| {
            let run = Self::ensure(runs, caller);
            let t = text.trim();
            if !t.is_empty() {
                run.reason = Some(t.chars().take(300).collect());
            }
        });
    }

    fn began(&self, caller: &Caller, tool: &str, args: &Value, title: &str, acts: bool) -> Result<u64, String> {
        self.with(|runs| {
            Self::prune(runs);
            let run = Self::ensure(runs, caller);
            let reason = args.get("reason").and_then(Value::as_str).map(str::to_string).filter(|s| !s.trim().is_empty());
            let element = args.get("element").and_then(Value::as_str).map(str::to_string).filter(|s| !s.trim().is_empty());
            if let Some(r) = &reason {
                run.reason = Some(r.clone());
            }
            if acts {
                if let Some(at) = run.stopped_at {
                    if at.elapsed() < GRACE {
                        run.refused += 1;
                        run.steps.push(Step { tool: tool.into(), title: title.into(), reason, element, ok: false, error: Some("Refused: stopped by the user".into()), started: Instant::now(), at: now_iso(), ms: 0, running: false, extra: json!({}) });
                        return Err(REFUSAL.to_string());
                    }
                    run.stopped_at = None;
                }
            }
            let ticket = run.next_ticket;
            run.next_ticket += 1;
            run.last_call = Instant::now();
            run.steps.push(Step { tool: tool.into(), title: title.into(), reason, element, ok: true, error: None, started: Instant::now(), at: now_iso(), ms: 0, running: true, extra: json!({ "ticket": ticket }) });
            if run.steps.len() > 200 {
                run.steps.remove(0);
            }
            Ok(ticket)
        })
    }

    fn ended(&self, caller: &Caller, ticket: u64, ok: bool, error: Option<&str>, title: Option<&str>) {
        self.with(|runs| {
            let Some(run) = runs.get_mut(&caller.id) else { return };
            run.last_call = Instant::now();
            if let Some(s) = run.steps.iter_mut().find(|s| s.extra.get("ticket").and_then(Value::as_u64) == Some(ticket)) {
                s.running = false;
                s.ok = ok;
                s.ms = s.started.elapsed().as_millis() as u64;
                s.error = error.map(|e| e.lines().next().unwrap_or(e).chars().take(200).collect());
                if let Some(t) = title.filter(|t| !t.is_empty()) {
                    s.title = t.into();
                }
            }
        });
    }

    fn outcome(&self, caller: &Caller, outcome: Value) {
        self.with(|runs| {
            let Some(run) = runs.get_mut(&caller.id) else { return };
            if let Some(s) = run.steps.last_mut() {
                if let Some(o) = outcome.as_object() {
                    for (k, v) in o {
                        s.extra[k] = v.clone();
                    }
                }
            }
        });
    }

    fn finish(&self, caller: &Caller, status: &str, note: &str) {
        self.with(|runs| {
            if let Some(run) = runs.get_mut(&caller.id) {
                Self::end(run, status, note);
            }
        });
    }

    fn stop_requested(&self, caller: &Caller) -> bool {
        self.runs.lock().unwrap().get(&caller.id).and_then(|r| r.stopped_at).is_some_and(|at| at.elapsed() < GRACE)
    }

    fn stop(&self, id: &str) -> bool {
        self.with(|runs| {
            let Some(run) = runs.get_mut(id) else { return false };
            run.stopped_at = Some(Instant::now());
            match run.kind {
                // A Jev run ends before its next action (the loop reads stop_requested); the
                // pane's own run is ended by Agent::stop. An outside client stays on its card,
                // refused for the grace period.
                "mcp" => {}
                "pane" => Self::end(run, "stopped", "Stopped by you"),
                _ => {}
            }
            true
        })
    }

    fn resume(&self, id: &str) {
        self.with(|runs| {
            if let Some(run) = runs.get_mut(id) {
                run.stopped_at = None;
            }
        });
    }

    fn list(&self) -> Value {
        let mut runs = self.runs.lock().unwrap();
        Self::prune(&mut runs);
        json!({ "drivers": runs.values().map(Run::to_json).collect::<Vec<_>>() })
    }
}

/// The caller a Jev run reports as: `jev:<run id>`, named Jev, with whoever started it in the byline.
pub fn jev_caller() -> Caller {
    Caller { id: format!("jev:{}", uuid::Uuid::new_v4()), name: "Jev".into(), kind: CallerKind::Jev }
}

pub fn pane_caller() -> Caller {
    Caller { id: "agent-pane".into(), name: "Agent".into(), kind: CallerKind::Pane }
}

#[allow(dead_code)]
fn _live(r: &Run) -> bool {
    r.live()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MemoryHost;

    #[test]
    fn a_run_is_begun_stepped_stopped_and_refused() {
        let host = Arc::new(MemoryHost::default());
        let d = Drivers::new(host.clone());
        let jev = jev_caller();
        d.begin(&jev, Some("make a PO"), Some(TabInfo { id: "t-1".into(), title: "Purchase orders".into(), kind: "procurement.orders".into() }), Some("for Claude Code"));
        let t = d.began(&jev, "jev_act", &json!({ "reason": "typing the vendor" }), "Typing into Vendor", true).unwrap();
        let ev = host.last("driver").unwrap();
        assert_eq!(ev["drivers"][0]["state"], "acting");
        assert_eq!(ev["drivers"][0]["name"], "Jev");
        assert_eq!(ev["drivers"][0]["byline"], "for Claude Code");
        assert_eq!(ev["drivers"][0]["reason"], "typing the vendor");
        d.ended(&jev, t, true, None, None);
        d.outcome(&jev, json!({ "operation": "TYPE_TEXT", "pageChanged": true }));
        let ev = host.last("driver").unwrap();
        assert_eq!(ev["drivers"][0]["state"], "thinking");
        assert_eq!(ev["drivers"][0]["steps"][0]["operation"], "TYPE_TEXT");
        assert!(!d.stop_requested(&jev));
        assert!(d.stop(&jev.id));
        assert!(d.stop_requested(&jev));
        d.finish(&jev, "stopped", "Stopped by the user");
        let ev = host.last("driver").unwrap();
        assert_eq!(ev["drivers"][0]["state"], "ended");
        assert_eq!(ev["drivers"][0]["status"], "stopped");

        // The pane: a stopped driver's acting calls are refused for the grace period.
        let pane = pane_caller();
        d.begin(&pane, Some("q"), None, None);
        assert!(d.stop(&pane.id));
        let err = d.began(&pane, "orders_create", &json!({}), "Making a request", true).unwrap_err();
        assert_eq!(err, REFUSAL);
        assert!(d.began(&pane, "page_text", &json!({}), "Reading", false).is_ok(), "reading is not refused");
        d.resume(&pane.id);
        assert!(d.began(&pane, "orders_create", &json!({}), "Making a request", true).is_ok());
        let list = d.list();
        let pane_run = list["drivers"].as_array().unwrap().iter().find(|r| r["id"] == "agent-pane").unwrap();
        assert_eq!(pane_run["refused"], 1);
    }
}
