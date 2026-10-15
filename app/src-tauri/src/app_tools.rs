//! MCP tools for what the app's own panels do that no other provider offers: the Omegastar
//! sign-in (Settings › Account), the newest release and its installer (Settings › Updates),
//! re-reading the Bingo picture, Omegastar's keys (Settings › Intelligence), the agent pane's
//! servers and chat. Each calls the same state the Tauri command behind the button uses
//! (looked up when called, so registering early is fine). See docs/agents.md › Coverage.
//!
//! Signing in only starts the browser sign-in: the person finishes it there. No tool returns a
//! key, token or password.

use std::sync::Arc;

use omega_account::Account;
use omega_data::OmegaData;
use omega_mcp::{BoxFuture, Caller, CallerKind, Tool, ToolOutput, ToolProvider};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::agent::AgentCore;
use crate::Core;

pub struct AppTools {
    app: AppHandle,
}

impl AppTools {
    pub fn new(app: AppHandle) -> Self {
        AppTools { app }
    }

    fn state<T: Send + Sync + 'static + Clone>(&self, what: &str) -> Result<T, ToolOutput> {
        self.app
            .try_state::<T>()
            .map(|s| s.inner().clone())
            .ok_or_else(|| ToolOutput::error(format!("{what} isn't running yet; try again in a moment")))
    }
}

fn out<T: Serialize>(v: &T) -> ToolOutput {
    ToolOutput::json(&serde_json::to_value(v).unwrap_or_default())
}

/// `(name, description, properties, required, acts)`, in the order they're listed.
type Def = (&'static str, &'static str, Value, &'static [&'static str], bool);

/// Every tool this provider offers (also what the coverage test reads).
pub fn defs() -> Vec<Def> {
    vec![
        (
            "omegastar_sign_in",
            "Start the Omegastar sign-in (Settings › Account › Sign in, or the sign-in gate): Omega Star opens the person's browser at Omegastar's single sign-on and the person finishes it there. Returns at once with the status; poll omegastar_status (signedIn) to see it land. Already signed in: says so and does nothing. A pasted os_… key instead: omega_secret_set {name: omegastarKey}.",
            json!({}),
            &[],
            true,
        ),
        (
            "omegastar_sign_in_cancel",
            "Give up a browser sign-in that is still waiting (the sign-in gate's Cancel).",
            json!({}),
            &[],
            true,
        ),
        (
            "omegastar_sign_out",
            "Sign out of Omegastar (Settings › Account › Sign out): forgets the sign-in's token and this account's local copy; the sign-in gate comes back. Only when the person asked for it.",
            json!({}),
            &[],
            true,
        ),
        (
            "omegastar_sync",
            "Sync now (Settings › Account): fetch Omegastar's latest changes into the local mirror at once instead of waiting for the next poll. Returns the status after starting it.",
            json!({}),
            &[],
            false,
        ),
        (
            "omegastar_clear_cache",
            "Drop the query cache and this account's local mirror (memory and disk), then download everything again (Settings › Account › Clear local copy). Slow on a big account; only when asked or when the mirror is clearly wrong.",
            json!({}),
            &[],
            true,
        ),
        (
            "omega_update_latest",
            "The newest published Omega Star release as Settings › Updates shows it (GET /api/v1/client/updates/latest as the signed-in person): version, date, notes, and this computer's installer (file, size, sha256). signedOut when nobody is signed in to Omegastar.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_update_download_installer",
            "Settings › Updates › Download: save this computer's installer for the newest release to the Downloads folder (checked against its SHA-256 and size; a free file name). Returns {path, file, version, sha256, size}. It doesn't run the installer.",
            json!({}),
            &[],
            true,
        ),
        (
            "omega_account_refresh",
            "Re-read the Bingo profile behind the account's picture (Settings › Account › Refresh). Returns the account status (never the key).",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_intelligence_status",
            "What Omegastar provides for models (Settings › Intelligence): whether the router (gateway) and Jev keys are provided, when they were fetched, the last outcome and its reason. Never a key.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_intelligence_refresh",
            "Ask Omegastar for the model keys again now (Settings › Intelligence › Check now). Returns the same status as omega_intelligence_status.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_agent_test",
            "Settings › Intelligence › Test: one tiny question to the agent pane's model on its current lane, to see that it answers. Returns what it said, or the error.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_agent_servers",
            "The agent pane's own MCP servers from mcp.json (Settings › Agents): name, url or command, whether it connected, its tools or the error.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_agent_servers_reload",
            "Read mcp.json again and reconnect the agent pane's MCP servers (Settings › Agents › Reload). Returns the servers.",
            json!({}),
            &[],
            true,
        ),
        (
            "omega_agent_chat",
            "The agent pane's conversation as the window shows it: messages, tool activity rows, whether it is running, the model and lane.",
            json!({}),
            &[],
            false,
        ),
        (
            "omega_agent_ask",
            "Ask the agent pane (⌘E) a question, as the person typing in it would: it answers in the pane with its own model and the same tools. Returns at once; read the answer with omega_agent_chat. Not for the pane itself or Jev.",
            json!({
                "text": { "type": "string", "description": "The question." },
                "withPage": { "type": "boolean", "description": "Put the page in front into the question (default: Settings › agent.pageContext)." },
            }),
            &["text"],
            true,
        ),
        (
            "omega_agent_stop",
            "Stop the agent pane's current answer (its Stop button).",
            json!({}),
            &[],
            true,
        ),
        (
            "omega_agent_new_chat",
            "Clear the agent pane's conversation and start a new chat.",
            json!({}),
            &[],
            true,
        ),
    ]
}

impl ToolProvider for AppTools {
    fn tools(&self) -> Vec<Tool> {
        defs()
            .into_iter()
            .map(|(name, description, props, required, acts)| Tool::new(name, description, props, required, acts))
            .collect()
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        if !defs().iter().any(|d| d.0 == name) {
            return None;
        }
        Some(Box::pin(async move {
            match self.run(name, args, caller).await {
                Ok(o) | Err(o) => o,
            }
        }))
    }
}

impl AppTools {
    async fn run(&self, name: &str, args: Value, caller: &Caller) -> Result<ToolOutput, ToolOutput> {
        Ok(match name {
            "omegastar_sign_in" => {
                let os: Arc<OmegaData> = self.state("Omegastar")?;
                let st = os.status();
                if st.signed_in {
                    return Ok(ToolOutput::json(&json!({ "note": "Already signed in to Omegastar.", "status": st })));
                }
                let bg = os.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = bg.sign_in().await {
                        tracing::info!("omegastar: sign-in from a tool ended: {e}");
                    }
                });
                ToolOutput::json(&json!({
                    "note": "The browser sign-in has started: the person finishes it in their browser. Poll omegastar_status until signedIn.",
                    "status": os.status(),
                }))
            }
            "omegastar_sign_in_cancel" => {
                let os: Arc<OmegaData> = self.state("Omegastar")?;
                os.cancel_sign_in();
                out(&os.status())
            }
            "omegastar_sign_out" => {
                let os: Arc<OmegaData> = self.state("Omegastar")?;
                out(&os.sign_out().await)
            }
            "omegastar_sync" => {
                let os: Arc<OmegaData> = self.state("Omegastar")?;
                os.sync_now();
                out(&os.status())
            }
            "omegastar_clear_cache" => {
                let os: Arc<OmegaData> = self.state("Omegastar")?;
                out(&os.clear_cache())
            }
            "omega_update_latest" => {
                let core: Arc<Core> = self.state("Omega Star")?;
                out(&crate::updates::latest(&self.app, &core).await.0)
            }
            "omega_update_download_installer" => {
                let core: Arc<Core> = self.state("Omega Star")?;
                match crate::updates::download_installer(&self.app, &core).await {
                    Ok(saved) => out(&saved),
                    Err(e) => ToolOutput::error(e),
                }
            }
            "omega_account_refresh" => {
                let a: Arc<Account> = self.state("The account")?;
                out(&a.refresh().await)
            }
            "omega_intelligence_status" => out(&self.state::<Arc<AgentCore>>("The agent")?.keys.status()),
            "omega_intelligence_refresh" => {
                let ac: Arc<AgentCore> = self.state("The agent")?;
                ac.keys.refresh().await;
                ac.agent.announce();
                out(&ac.keys.status())
            }
            "omega_agent_test" => match self.state::<Arc<AgentCore>>("The agent")?.agent.test().await {
                Ok(said) => ToolOutput::json(&json!({ "ok": true, "answer": said })),
                Err(e) => ToolOutput::error(e),
            },
            "omega_agent_servers" => ToolOutput::json(&json!({ "servers": self.state::<Arc<AgentCore>>("The agent")?.servers.infos() })),
            "omega_agent_servers_reload" => {
                let ac: Arc<AgentCore> = self.state("The agent")?;
                ac.servers.reload().await;
                ac.agent.announce();
                ToolOutput::json(&json!({ "servers": ac.servers.infos() }))
            }
            "omega_agent_chat" => out(&self.state::<Arc<AgentCore>>("The agent")?.agent.state()),
            "omega_agent_ask" => {
                if caller.kind != CallerKind::Mcp {
                    return Err(ToolOutput::error("omega_agent_ask is for outside agents; the pane and Jev can't ask the pane"));
                }
                let text = args.get("text").and_then(Value::as_str).map(str::trim).unwrap_or("");
                if text.is_empty() {
                    return Err(ToolOutput::error("give text: the question"));
                }
                let ac: Arc<AgentCore> = self.state("The agent")?;
                let with_page = args
                    .get("withPage")
                    .and_then(Value::as_bool)
                    .unwrap_or_else(|| self.state::<Arc<Core>>("Omega Star").map(|c| c.settings().agent.page_context).unwrap_or(false));
                ac.agent.ask(text, with_page);
                ToolOutput::json(&json!({ "asked": text, "withPage": with_page, "note": "The pane is answering; read it with omega_agent_chat." }))
            }
            "omega_agent_stop" => {
                self.state::<Arc<AgentCore>>("The agent")?.agent.stop();
                ToolOutput::text("stopped")
            }
            "omega_agent_new_chat" => {
                self.state::<Arc<AgentCore>>("The agent")?.agent.clear();
                ToolOutput::text("a new chat")
            }
            _ => return Err(ToolOutput::error(format!("no tool named {name}"))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_unique_and_follow_the_conventions() {
        let names: Vec<&str> = defs().iter().map(|d| d.0).collect();
        let mut sorted = names.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(sorted.len(), names.len());
        for (name, description, props, required, _) in defs() {
            assert!(name.starts_with("omega_") || name.starts_with("omegastar_"), "{name}");
            assert!(description.len() > 40, "{name}");
            for r in required {
                assert!(props[r].is_object(), "{name} requires unknown {r}");
            }
        }
        // Reads and acts stay apart: the ones that change something say so.
        let acts: Vec<&str> = defs().iter().filter(|d| d.4).map(|d| d.0).collect();
        assert_eq!(
            acts,
            [
                "omegastar_sign_in", "omegastar_sign_in_cancel", "omegastar_sign_out", "omegastar_clear_cache",
                "omega_update_download_installer", "omega_agent_servers_reload", "omega_agent_ask", "omega_agent_stop",
                "omega_agent_new_chat",
            ]
        );
    }
}
