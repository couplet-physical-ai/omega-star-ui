//! Who is driving (docs/agents.md › Drivers). [`DriverTracker`] wraps the [`ToolRegistry`]:
//! every call from the MCP server and the agent pane goes through [`DriverTracker::call`], which
//!
//! * refuses an acting call from a driver the person stopped, for 30 s, with the refusal text;
//! * makes a caller a live driver from its first acting call until 30 s after its last one
//!   (a driver that comes back within 3 minutes continues: same `since`, same steps);
//! * records each call of a live driver as a step `{tool, reason, element, ok, error, ms, at}`;
//! * reports every change through the sink (the app emits it as the `driver` Tauri event).
//!
//! Jev runs and pane questions are live while they run: [`DriverTracker::begin`] /
//! [`DriverTracker::step`] / [`DriverTracker::end`].
//!
//! Times on the wire (`since`, `at`, `until`) are Unix milliseconds.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::provider::{Caller, CallerKind, Tool, ToolOutput, ToolRegistry};

/// A driver with no acting call for this long is released.
pub const IDLE: Duration = Duration::from_secs(30);
/// A released driver that acts again within this long continues where it was.
pub const CONTINUE: Duration = Duration::from_secs(180);
/// How long a stopped driver's acting calls are refused.
pub const REFUSAL: Duration = Duration::from_secs(30);
/// Steps kept per driver.
pub const MAX_STEPS: usize = 100;

/// What a refused call answers.
pub const REFUSAL_TEXT: &str = "Stopped by the user in Omega Star: they took the app back. Do not retry; tell them what you were doing and wait until they ask you to continue.";

pub const STATUS_TOOL: &str = "omega_driver_status";

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// One call, as the driver card shows it.
#[derive(Debug, Clone, PartialEq)]
pub struct Step {
    pub tool: String,
    pub reason: Option<String>,
    pub element: Option<String>,
    pub ok: bool,
    pub error: Option<String>,
    pub ms: u64,
    /// Unix ms when it started.
    pub at: u64,
}

impl Step {
    pub fn to_json(&self) -> Value {
        let mut v = json!({ "tool": self.tool, "ok": self.ok, "ms": self.ms, "at": self.at });
        if let Some(r) = &self.reason {
            v["reason"] = r.clone().into();
        }
        if let Some(e) = &self.element {
            v["element"] = e.clone().into();
        }
        if let Some(e) = &self.error {
            v["error"] = e.clone().into();
        }
        v
    }
}

#[derive(Debug, Clone)]
struct Driver {
    caller: Caller,
    since: u64,
    last_act: Instant,
    goal: Option<String>,
    reason: Option<String>,
    steps: VecDeque<Step>,
    /// Acting calls in flight.
    acting: u32,
    /// Held live by begin/end (a Jev run, a pane question).
    held: bool,
}

impl Driver {
    fn new(caller: &Caller) -> Driver {
        Driver {
            caller: caller.clone(),
            since: now_ms(),
            last_act: Instant::now(),
            goal: None,
            reason: None,
            steps: VecDeque::new(),
            acting: 0,
            held: false,
        }
    }

    fn push(&mut self, step: Step) {
        if step.reason.is_some() {
            self.reason = step.reason.clone();
        }
        self.steps.push_back(step);
        while self.steps.len() > MAX_STEPS {
            self.steps.pop_front();
        }
    }
}

#[derive(Default)]
struct State {
    live: Vec<Driver>,
    /// Released drivers, kept for CONTINUE.
    recent: HashMap<String, (Driver, Instant)>,
    /// Stopped driver id → refuse acting calls until.
    stopped: HashMap<String, (Instant, u64)>,
}

impl State {
    fn live_mut(&mut self, id: &str) -> Option<&mut Driver> {
        self.live.iter_mut().find(|d| d.caller.id == id)
    }

    /// The live driver for `caller`, made live (or brought back) if needed.
    fn ensure_live(&mut self, caller: &Caller) -> &mut Driver {
        if let Some(i) = self.live.iter().position(|d| d.caller.id == caller.id) {
            return &mut self.live[i];
        }
        let d = match self.recent.remove(&caller.id) {
            Some((d, at)) if at.elapsed() <= CONTINUE => d,
            _ => Driver::new(caller),
        };
        let mut d = d;
        d.caller.name = caller.name.clone();
        d.last_act = Instant::now();
        self.live.push(d);
        self.live.last_mut().unwrap()
    }

    fn release(&mut self, id: &str) -> bool {
        let Some(i) = self.live.iter().position(|d| d.caller.id == id) else { return false };
        let mut d = self.live.remove(i);
        d.acting = 0;
        d.held = false;
        self.recent.insert(id.to_string(), (d, Instant::now()));
        true
    }

    fn stopped_until(&self, id: &str) -> Option<u64> {
        self.stopped.get(id).filter(|(until, _)| Instant::now() < *until).map(|(_, ms)| *ms)
    }
}

type Sink = Arc<dyn Fn(Value) + Send + Sync>;
type StopHook = Arc<dyn Fn(&Caller) + Send + Sync>;

pub struct DriverTracker {
    registry: ToolRegistry,
    state: Mutex<State>,
    sink: RwLock<Option<Sink>>,
    stop_hooks: RwLock<Vec<StopHook>>,
    announce: AtomicBool,
}

fn args_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(300).collect())
}

impl DriverTracker {
    pub fn new(registry: ToolRegistry) -> Arc<DriverTracker> {
        Arc::new(DriverTracker {
            registry,
            state: Mutex::new(State::default()),
            sink: RwLock::new(None),
            stop_hooks: RwLock::new(Vec::new()),
            announce: AtomicBool::new(true),
        })
    }

    pub fn registry(&self) -> &ToolRegistry {
        &self.registry
    }

    /// Where changes go (the app emits them as the `driver` event). Called with the payload of
    /// [`DriverTracker::snapshot`] after each change.
    pub fn set_sink(&self, f: impl Fn(Value) + Send + Sync + 'static) {
        *self.sink.write().unwrap() = Some(Arc::new(f));
    }

    /// Called when the person stops a driver (the agent crate cancels a Jev run or a pane
    /// question with it).
    pub fn on_stop(&self, f: impl Fn(&Caller) + Send + Sync + 'static) {
        self.stop_hooks.write().unwrap().push(Arc::new(f));
    }

    /// Settings › mcp.announce: outside agents are still tracked, but the payload says not to show them.
    pub fn set_announce(&self, on: bool) {
        if self.announce.swap(on, Ordering::SeqCst) != on {
            self.emit();
        }
    }

    /// Every tool, plus `omega_driver_status`.
    pub fn tools(&self) -> Vec<Tool> {
        let mut t = self.registry.tools();
        t.push(Tool::new(
            STATUS_TOOL,
            "Who is driving Omega Star right now (outside agents, the agent pane, Jev runs): each driver's name, state (acting/thinking), goal, last reason and recent steps, and who the person has stopped.",
            json!({}),
            &[],
            false,
        ));
        t
    }

    /// The `driver` event payload: `{drivers: [...], stopped: [{id, until}], announce}`.
    pub fn snapshot(&self) -> Value {
        let st = self.state.lock().unwrap();
        self.payload(&st)
    }

    fn payload(&self, st: &State) -> Value {
        let announce = self.announce.load(Ordering::SeqCst);
        let drivers: Vec<Value> = st
            .live
            .iter()
            .map(|d| {
                let mut v = json!({
                    "id": d.caller.id,
                    "name": d.caller.name,
                    "kind": d.caller.kind.as_str(),
                    "state": if d.acting > 0 { "acting" } else { "thinking" },
                    "since": d.since,
                    "announce": d.caller.kind != CallerKind::Mcp || announce,
                    "steps": d.steps.iter().map(Step::to_json).collect::<Vec<_>>(),
                });
                if let Some(g) = &d.goal {
                    v["goal"] = g.clone().into();
                }
                if let Some(r) = &d.reason {
                    v["reason"] = r.clone().into();
                }
                v
            })
            .collect();
        let stopped: Vec<Value> = st
            .stopped
            .iter()
            .filter(|(_, (until, _))| Instant::now() < *until)
            .map(|(id, (_, ms))| json!({ "id": id, "until": ms }))
            .collect();
        json!({ "drivers": drivers, "stopped": stopped, "announce": announce })
    }

    fn emit(&self) {
        let payload = self.snapshot();
        let sink = self.sink.read().unwrap().clone();
        if let Some(s) = sink {
            s(payload);
        }
    }

    /// Whether `id` was stopped less than 30 s ago (a Jev run checks this before each action).
    pub fn is_stopped(&self, id: &str) -> bool {
        self.state.lock().unwrap().stopped_until(id).is_some()
    }

    /// The person's Stop: release the driver, refuse its acting calls for 30 s, tell the hooks.
    pub fn stop(&self, id: &str) -> bool {
        let caller = {
            let mut st = self.state.lock().unwrap();
            let caller = st
                .live
                .iter()
                .find(|d| d.caller.id == id)
                .map(|d| d.caller.clone())
                .or_else(|| st.recent.get(id).map(|(d, _)| d.caller.clone()));
            st.release(id);
            st.stopped.insert(id.to_string(), (Instant::now() + REFUSAL, now_ms() + REFUSAL.as_millis() as u64));
            caller
        };
        tracing::info!(target: "omega_mcp", driver = id, "stopped by the user");
        if let Some(c) = &caller {
            for h in self.stop_hooks.read().unwrap().clone() {
                h(c);
            }
        }
        self.emit();
        caller.is_some()
    }

    /// Let a stopped driver back in before the 30 s are up.
    pub fn resume(&self, id: &str) -> bool {
        let was = self.state.lock().unwrap().stopped.remove(id).is_some();
        self.emit();
        was
    }

    /// A Jev run or a pane question starts: `caller` is live (thinking) until [`DriverTracker::end`].
    pub fn begin(&self, caller: &Caller, goal: Option<&str>) {
        {
            let mut st = self.state.lock().unwrap();
            st.stopped.remove(&caller.id);
            let d = st.ensure_live(caller);
            d.held = true;
            d.goal = goal.map(str::to_string);
        }
        self.emit();
    }

    /// Record a step taken outside the registry (a Jev action), or change the state shown:
    /// `acting: true` while it acts.
    pub fn step(&self, caller: &Caller, step: Step) {
        {
            let mut st = self.state.lock().unwrap();
            let d = st.ensure_live(caller);
            d.last_act = Instant::now();
            d.push(step);
        }
        self.emit();
    }

    /// Mark a held driver acting / thinking (Jev between phases).
    pub fn set_acting(&self, caller: &Caller, acting: bool) {
        {
            let mut st = self.state.lock().unwrap();
            let d = st.ensure_live(caller);
            d.acting = u32::from(acting);
            d.last_act = Instant::now();
        }
        self.emit();
    }

    /// The run or question ended: released now.
    pub fn end(&self, caller: &Caller) {
        let changed = self.state.lock().unwrap().release(&caller.id);
        if changed {
            self.emit();
        }
    }

    /// Call a tool for `caller`. `None` when there is no such tool (a protocol error for MCP).
    pub async fn call(&self, name: &str, args: Value, caller: &Caller) -> Option<ToolOutput> {
        if name == STATUS_TOOL {
            return Some(ToolOutput::json(&self.snapshot()));
        }
        let acts = match self.registry.tool(name) {
            Some(t) => t.acts,
            None => {
                // Not listed (e.g. an alias); let a provider claim it, untracked.
                return self.registry.try_call(name, args, caller).await;
            }
        };
        let reason = args_str(&args, "reason");
        let element = args_str(&args, "element");
        tracing::info!(target: "omega_mcp", tool = name, caller = %caller.name, reason = reason.as_deref().unwrap_or(""), "tool call");

        let tracked = {
            let mut st = self.state.lock().unwrap();
            if acts && st.stopped_until(&caller.id).is_some() {
                drop(st);
                tracing::info!(target: "omega_mcp", tool = name, caller = %caller.id, "refused: stopped by the user");
                return Some(ToolOutput::error(REFUSAL_TEXT));
            }
            if acts {
                let d = st.ensure_live(caller);
                d.acting += 1;
                d.last_act = Instant::now();
                if reason.is_some() {
                    d.reason = reason.clone();
                }
                true
            } else {
                st.live_mut(&caller.id).is_some()
            }
        };
        if acts {
            self.emit();
        }

        let at = now_ms();
        let t0 = Instant::now();
        let out = self.registry.try_call(name, args, caller).await;
        let ms = t0.elapsed().as_millis() as u64;

        if tracked {
            let step = Step {
                tool: name.to_string(),
                reason,
                element,
                ok: out.as_ref().is_some_and(|o| !o.is_error),
                error: out.as_ref().filter(|o| o.is_error).and_then(|o| o.first_text()).map(|t| t.chars().take(300).collect()),
                ms,
                at,
            };
            let mut st = self.state.lock().unwrap();
            if st.stopped_until(&caller.id).is_none() {
                let d = st.ensure_live(caller);
                if acts {
                    d.acting = d.acting.saturating_sub(1);
                    d.last_act = Instant::now();
                }
                d.push(step);
            }
            drop(st);
            self.emit();
        }
        out
    }

    /// Release drivers idle for 30 s and forget old ones. Returns whether anything changed.
    pub fn sweep(&self) -> bool {
        let changed = {
            let mut st = self.state.lock().unwrap();
            let idle: Vec<String> = st
                .live
                .iter()
                .filter(|d| !d.held && d.acting == 0 && d.last_act.elapsed() >= IDLE)
                .map(|d| d.caller.id.clone())
                .collect();
            for id in &idle {
                st.release(id);
            }
            st.recent.retain(|_, (_, at)| at.elapsed() <= CONTINUE);
            let before = st.stopped.len();
            st.stopped.retain(|_, (until, _)| Instant::now() < *until);
            !idle.is_empty() || st.stopped.len() != before
        };
        if changed {
            self.emit();
        }
        changed
    }

    /// Sweep once a second for as long as the tracker lives (spawn on the app's runtime).
    pub async fn run_sweeper(this: Weak<DriverTracker>) {
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        loop {
            tick.tick().await;
            let Some(t) = this.upgrade() else { return };
            t.sweep();
        }
    }

    #[cfg(test)]
    fn age(&self, id: &str, by: Duration) {
        let mut st = self.state.lock().unwrap();
        if let Some(d) = st.live_mut(id) {
            d.last_act -= by;
        }
        if let Some((_, at)) = st.recent.get_mut(id) {
            *at -= by;
        }
        if let Some((until, _)) = st.stopped.get_mut(id) {
            *until -= by;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::{BoxFuture, ToolProvider};

    struct Fake;
    impl ToolProvider for Fake {
        fn tools(&self) -> Vec<Tool> {
            vec![Tool::new("look", "reads", json!({}), &[], false), Tool::new("poke", "acts", json!({}), &[], true)]
        }
        fn call<'a>(&'a self, name: &'a str, _args: Value, _c: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
            match name {
                "look" | "poke" => Some(Box::pin(async { ToolOutput::text("done") })),
                _ => None,
            }
        }
    }

    fn tracker() -> (Arc<DriverTracker>, Arc<Mutex<Vec<Value>>>) {
        let r = ToolRegistry::new();
        r.add(Arc::new(Fake));
        let t = DriverTracker::new(r);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s = seen.clone();
        t.set_sink(move |v| s.lock().unwrap().push(v));
        (t, seen)
    }

    #[tokio::test]
    async fn live_from_first_act_released_after_idle_and_continued() {
        let (t, seen) = tracker();
        let c = Caller::new("sid-1", "claude-code", CallerKind::Mcp);
        t.call("look", json!({}), &c).await.unwrap();
        assert!(t.snapshot()["drivers"].as_array().unwrap().is_empty(), "reads alone don't make a driver");
        assert!(seen.lock().unwrap().is_empty());

        let out = t.call("poke", json!({"reason": "testing", "element": "the button"}), &c).await.unwrap();
        assert!(!out.is_error);
        let snap = t.snapshot();
        let d = &snap["drivers"][0];
        assert_eq!(d["name"], "claude-code");
        assert_eq!(d["state"], "thinking");
        assert_eq!(d["reason"], "testing");
        assert_eq!(d["steps"][0]["tool"], "poke");
        assert_eq!(d["steps"][0]["element"], "the button");
        assert!(!seen.lock().unwrap().is_empty());
        let since = d["since"].as_u64().unwrap();

        t.call("look", json!({}), &c).await.unwrap();
        assert_eq!(t.snapshot()["drivers"][0]["steps"].as_array().unwrap().len(), 2, "reads by a live driver are steps");

        assert!(!t.sweep());
        t.age("sid-1", IDLE);
        assert!(t.sweep());
        assert!(t.snapshot()["drivers"].as_array().unwrap().is_empty());

        // Back within 3 minutes: same driver, same steps.
        t.call("poke", json!({}), &c).await.unwrap();
        let d = t.snapshot()["drivers"][0].clone();
        assert_eq!(d["since"].as_u64().unwrap(), since);
        assert_eq!(d["steps"].as_array().unwrap().len(), 3);

        // Gone for longer: a new one.
        t.age("sid-1", IDLE);
        t.sweep();
        t.age("sid-1", CONTINUE);
        t.sweep();
        t.call("poke", json!({}), &c).await.unwrap();
        assert_eq!(t.snapshot()["drivers"][0]["steps"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn stop_refuses_acting_calls_for_30s() {
        let (t, _) = tracker();
        let c = Caller::new("sid-2", "claude-code", CallerKind::Mcp);
        t.call("poke", json!({}), &c).await.unwrap();
        let stopped = Arc::new(Mutex::new(None));
        let s = stopped.clone();
        t.on_stop(move |c| *s.lock().unwrap() = Some(c.id.clone()));
        assert!(t.stop("sid-2"));
        assert_eq!(stopped.lock().unwrap().as_deref(), Some("sid-2"));
        assert!(t.is_stopped("sid-2"));
        let refused = t.call("poke", json!({}), &c).await.unwrap();
        assert!(refused.is_error);
        assert_eq!(refused.first_text(), Some(REFUSAL_TEXT));
        assert!(!t.call("look", json!({}), &c).await.unwrap().is_error, "reads still work");
        assert_eq!(t.snapshot()["stopped"][0]["id"], "sid-2");
        // Another client isn't affected.
        let other = Caller::new("sid-3", "codex", CallerKind::Mcp);
        assert!(!t.call("poke", json!({}), &other).await.unwrap().is_error);
        // After 30 s, or on resume, it's back.
        t.age("sid-2", REFUSAL);
        assert!(!t.call("poke", json!({}), &c).await.unwrap().is_error);
        t.stop("sid-2");
        assert!(t.resume("sid-2"));
        assert!(!t.call("poke", json!({}), &c).await.unwrap().is_error);
    }

    #[tokio::test]
    async fn held_runs_and_announce() {
        let (t, _) = tracker();
        let jev = Caller::new("jev:1", "Jev", CallerKind::Jev);
        t.begin(&jev, Some("fill the form"));
        let snap = t.snapshot();
        assert_eq!(snap["drivers"][0]["goal"], "fill the form");
        t.step(&jev, Step { tool: "CLICK".into(), reason: None, element: Some("Save".into()), ok: true, error: None, ms: 12, at: now_ms() });
        t.age("jev:1", IDLE * 2);
        t.sweep();
        assert_eq!(t.snapshot()["drivers"].as_array().unwrap().len(), 1, "held while it runs");
        t.end(&jev);
        assert!(t.snapshot()["drivers"].as_array().unwrap().is_empty());

        let c = Caller::new("sid-4", "claude-code", CallerKind::Mcp);
        t.set_announce(false);
        t.call("poke", json!({}), &c).await.unwrap();
        t.begin(&jev, None);
        let snap = t.snapshot();
        assert_eq!(snap["announce"], false);
        let by_id = |id: &str| snap["drivers"].as_array().unwrap().iter().find(|d| d["id"] == id).unwrap().clone();
        assert_eq!(by_id("sid-4")["announce"], false, "outside agents are tracked but not announced");
        assert_eq!(by_id("jev:1")["announce"], true);
        assert!(t.tools().iter().any(|x| x.name == STATUS_TOOL));
        let status = t.call(STATUS_TOOL, json!({}), &c).await.unwrap();
        assert!(status.first_text().unwrap().contains("sid-4"));
        assert!(t.call("nope", json!({}), &c).await.is_none());
    }
}
