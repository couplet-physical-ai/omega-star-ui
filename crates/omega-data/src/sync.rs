//! The sync loop: `GET /sync/snapshot` (`If-None-Match: "<seq>"`, 304 keeps the mirror), then
//! `GET /sync/changes?after=<seq>&wait=25` forever. Every delta is applied, sent to the window
//! as `os_delta` and saved (debounced). Errors back off 0.5 s → 30 s with jitter; a 401 signs
//! out; `os_sync_now` cuts the long-poll or the wait short. And the debounced mirror writer.

use std::sync::atomic::Ordering;
use std::sync::{Arc, Weak};
use std::time::Duration;

use rand::Rng;
use reqwest::header::IF_NONE_MATCH;
use reqwest::Method;
use tokio::sync::{watch, Notify};

use crate::api::{ApiError, LONG_POLL_TIMEOUT};
use crate::data::OmegaData;
use crate::mirror::{Delta, Mirror};

/// Seconds the server may hold `/sync/changes` open.
pub const WAIT_SECS: u64 = 25;
/// Audit rows per `/sync/changes`.
pub const LIMIT: u32 = 5000;
/// A snapshot can be large; give it longer than a normal request.
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(120);
/// At most one mirror write per this.
pub const PERSIST_EVERY: Duration = Duration::from_secs(2);

enum Phase {
    Snapshot,
    Changes { wait: u64 },
}

impl Phase {
    fn retry(self) -> Phase {
        match self {
            Phase::Snapshot => Phase::Snapshot,
            Phase::Changes { .. } => Phase::Changes { wait: 0 },
        }
    }
}

/// 0.5 s doubling to 30 s, each wait jittered ±25 %.
#[derive(Default)]
struct Backoff {
    tries: u32,
}

impl Backoff {
    fn next(&mut self) -> Duration {
        let base = (0.5 * 2f64.powi(self.tries.min(16) as i32)).min(30.0);
        self.tries += 1;
        Duration::from_secs_f64(base * rand::rng().random_range(0.75..1.25))
    }
}

impl OmegaData {
    /// Start (or restart) the loop for the current key.
    pub(crate) fn start_sync(self: &Arc<Self>) {
        let id = self.sync_ids.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = watch::channel(false);
        if let Some((_, old)) = self.sync.lock().unwrap().replace((id, tx)) {
            let _ = old.send(true);
        }
        self.state.lock().unwrap().syncing = true;
        tokio::spawn(self.clone().run_sync(id, rx));
    }

    pub(crate) fn stop_sync(&self) {
        if let Some((_, tx)) = self.sync.lock().unwrap().take() {
            let _ = tx.send(true);
        }
    }

    async fn run_sync(self: Arc<Self>, id: u64, mut stop: watch::Receiver<bool>) {
        let mut backoff = Backoff::default();
        let mut phase = Phase::Snapshot;
        while !*stop.borrow() {
            let step = tokio::select! {
                r = self.step(&phase) => r,
                _ = stop.changed() => break,
            };
            let go_on = match step {
                Ok(next) => {
                    backoff = Backoff::default();
                    phase = next;
                    true
                }
                Err(e) => {
                    // Retry without waiting, so `online` comes back the moment the server does.
                    phase = phase.retry();
                    self.failed(&e, &mut backoff, &mut stop).await
                }
            };
            if !go_on {
                break;
            }
        }
        let mut slot = self.sync.lock().unwrap();
        if slot.as_ref().is_some_and(|(cur, _)| *cur == id) {
            slot.take();
        }
    }

    /// A 401 signs out (stop); anything else waits out the backoff. False when the loop should stop.
    async fn failed(
        &self,
        e: &ApiError,
        backoff: &mut Backoff,
        stop: &mut watch::Receiver<bool>,
    ) -> bool {
        if e.is_unauthorized() {
            self.refused();
            return false;
        }
        self.offline(e);
        self.pause(backoff.next(), stop).await
    }

    async fn step(&self, phase: &Phase) -> Result<Phase, ApiError> {
        match phase {
            Phase::Snapshot => self.snapshot().await.map(|_| Phase::Changes { wait: 0 }),
            Phase::Changes { wait } => {
                let more = self.changes(*wait).await?;
                Ok(Phase::Changes {
                    wait: if more { 0 } else { WAIT_SECS },
                })
            }
        }
    }

    /// False when the loop should stop.
    async fn pause(&self, d: Duration, stop: &mut watch::Receiver<bool>) -> bool {
        tokio::select! {
            _ = tokio::time::sleep(d) => true,
            _ = self.wake.notified() => true,
            _ = stop.changed() => false,
        }
    }

    fn offline(&self, e: &ApiError) {
        tracing::debug!("omegastar sync: {e}");
        {
            let mut st = self.state.lock().unwrap();
            st.online = !e.is_transient();
            st.syncing = false;
            st.error = Some(e.to_string());
        }
        self.emit_status();
    }

    /// The whole mirror, unless the server says ours is current (304).
    async fn snapshot(&self) -> Result<(), ApiError> {
        let (seq, have) = {
            let m = self.mirror.lock().unwrap();
            (m.seq(), !m.is_empty())
        };
        let gen = self.mirror_gen.load(Ordering::SeqCst);
        let mut rb = self
            .api
            .authed(Method::GET, "/api/v1/sync/snapshot", None)?
            .timeout(SNAPSHOT_TIMEOUT);
        if have {
            rb = rb.header(IF_NONE_MATCH, format!("\"{seq}\""));
        }
        let reply = self.api.send(rb).await?;
        if !reply.not_modified() {
            let body = reply.body;
            let m = tokio::task::spawn_blocking(move || {
                let mut m = Mirror::from_snapshot(&body)?;
                m.payload();
                Ok::<_, serde_json::Error>(m)
            })
            .await
            .map_err(|e| ApiError::new(0, "internal", e.to_string()))??;
            if self.mirror_gen.load(Ordering::SeqCst) != gen {
                return Ok(());
            }
            self.replace_mirror(m);
            self.emit_reset();
        }
        self.synced(false);
        self.emit_status();
        Ok(())
    }

    /// One `/sync/changes` call; true when more is waiting (poll again without waiting).
    async fn changes(&self, wait: u64) -> Result<bool, ApiError> {
        let after = self.mirror.lock().unwrap().seq();
        let gen = self.mirror_gen.load(Ordering::SeqCst);
        let query = [
            ("after", after.to_string()),
            ("wait", wait.to_string()),
            ("limit", LIMIT.to_string()),
        ];
        let rb = self
            .api
            .authed(Method::GET, "/api/v1/sync/changes", None)?
            .query(&query);
        let reply = tokio::select! {
            r = self.api.send(rb.timeout(LONG_POLL_TIMEOUT)) => r?,
            _ = self.wake.notified() => return Ok(true),
        };
        let delta: Delta = reply.json()?;
        self.land(&delta, after, gen);
        Ok(delta.more)
    }

    /// Apply a delta to the mirror it was asked for (a snapshot may have replaced it since).
    fn land(&self, d: &Delta, after: i64, gen: u64) {
        let applied = {
            let mut m = self.mirror.lock().unwrap();
            let current = self.mirror_gen.load(Ordering::SeqCst) == gen && m.seq() == after;
            current && m.apply(d)
        };
        let flags_changed = self.synced(d.more);
        if applied && !d.is_empty() {
            self.queries.invalidate(d.types());
            self.host.emit("os_delta", d.event_json());
        }
        if applied {
            self.mark_dirty();
        }
        if flags_changed || (applied && !d.is_empty()) {
            self.emit_status();
        }
    }
}

/// Writes the mirror at most every [`PERSIST_EVERY`], off the async threads.
pub(crate) async fn persist_loop(me: Weak<OmegaData>, notify: Arc<Notify>) {
    loop {
        notify.notified().await;
        let Some(data) = me.upgrade() else { return };
        if let Some(job) = data.save_job() {
            let d = data.clone();
            let _ = tokio::task::spawn_blocking(move || d.write_job(job)).await;
        }
        drop(data);
        tokio::time::sleep(PERSIST_EVERY).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_to_thirty_seconds() {
        let mut b = Backoff::default();
        let first = b.next();
        assert!(
            first >= Duration::from_millis(375) && first <= Duration::from_millis(625),
            "{first:?}"
        );
        let mut last = first;
        for _ in 0..20 {
            last = b.next();
        }
        assert!(
            last <= Duration::from_secs_f64(37.5) && last >= Duration::from_secs_f64(22.5),
            "{last:?}"
        );
    }
}
