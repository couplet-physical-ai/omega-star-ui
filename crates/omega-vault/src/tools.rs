//! The agent tools (Copper's `browser_sign_in` / `browser_autofill`, docs/agents.md):
//! `omega_vault_status`, `omega_vault_list`, `omega_sign_in`, `omega_autofill`, and
//! `omega_vault_connect_copper` (Settings' "Use Copper's" Bitwarden). A fill happens
//! in-process: the tool picks the account, Rust evaluates the fill script in the target
//! webview, and the result says only what was filled. No tool ever returns a password, a
//! one-time code, a card number or an address, and nothing works unless Settings › Passwords
//! › Agents allows it (`passwords.agentAccess`, which agents can't change).

use std::sync::Arc;

use omega_mcp::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::bitwarden::State as BwState;
use crate::copper::{self, Probe as CopperProbe};
use crate::fill::{parse_result, probe_script, FillReport, Probe};
use crate::model::{CredentialId, Source};
use crate::site;
use crate::vault::{AgentAccess, Vault};

/// The page a fill goes into.
#[derive(Clone, Debug, PartialEq)]
pub struct FillTarget {
    /// The webview's label ("main" for Omega Star's own pages, or a web tab's).
    pub label: String,
    /// The host fills are matched against. For a web tab: its URL's host, never the page's
    /// claim. For the main window: empty (the page is probed for its form's site).
    pub host: String,
}

/// What the app gives the tools: which webview a tab is, and a way to run a script there.
pub trait FillHost: Send + Sync + 'static {
    /// The webview for `tab` (a tab id), or the tab in front.
    fn target<'a>(&'a self, tab: Option<String>) -> BoxFuture<'a, Result<FillTarget, String>>;
    /// Evaluate `script` in the webview `label` and hand back what it returned (a JSON string).
    fn eval<'a>(&'a self, label: &'a str, script: Zeroizing<String>) -> BoxFuture<'a, Result<String, String>>;
}

pub const SETTINGS_HINT: &str = "Settings › Passwords › Agents";

/// Resolve the host for a target: a web tab's own, else what the page's form says.
pub async fn target_host(host: &dyn FillHost, t: &FillTarget) -> Result<String, String> {
    if !t.host.is_empty() {
        return Ok(t.host.clone());
    }
    let raw = host.eval(&t.label, Zeroizing::new(probe_script())).await?;
    let p: Probe = parse_result(&raw);
    let h = site::host_of(&p.site);
    if h.is_empty() {
        return Err("Couldn't tell which site this page signs in to".into());
    }
    Ok(h)
}

/// Fill one saved login into the target (password + username, or the one-time code).
pub async fn fill_login(vault: &Vault, host: &dyn FillHost, t: &FillTarget, id: &CredentialId, what: &str, submit: bool) -> Result<(FillReport, String), String> {
    let site_host = target_host(host, t).await?;
    let (script, c) = vault.login_script(id, &site_host, what, submit).await?;
    let raw = host.eval(&t.label, script).await?;
    let report: FillReport = parse_result(&raw);
    if let Some(e) = report.error.clone() {
        return Err(e);
    }
    if report.filled == 0 {
        return Err("Nothing on the page took the saved login".into());
    }
    Ok((report, c.user))
}

pub struct VaultTools {
    vault: Arc<Vault>,
    host: Arc<dyn FillHost>,
    /// Where Copper is looked for (tests); None: this computer, under `$HOME`.
    copper: Option<CopperProbe>,
}

impl VaultTools {
    pub fn new(vault: Arc<Vault>, host: Arc<dyn FillHost>) -> VaultTools {
        VaultTools { vault, host, copper: None }
    }

    /// Look for Copper as `probe` says (tests run against a temporary folder).
    pub fn with_copper(mut self, probe: CopperProbe) -> VaultTools {
        self.copper = Some(probe);
        self
    }
}

fn tab_prop() -> Value {
    json!({ "type": "string", "description": "A tab id (t-…) from omega_session. Default: the tab in front." })
}

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "omega_vault_status",
            "Saved logins at a glance: the sources (Omega Star's keychain store, Bitwarden, 1Password) with locked/unlocked and counts, where saves go, and whether agents may use saved accounts (agentAccess off | shared | all). Never returns a password or any vault value.",
            json!({}),
            &[],
            false,
        ),
        Tool::new(
            "omega_vault_list",
            "The saved accounts an agent may use: site and username only (never a password), for the page in front (or tab), a host, or a query over every shared account. Says how many more are saved but not shared with agents. Refused while Settings › Passwords › Agents is off.",
            json!({
                "tab": tab_prop(),
                "host": { "type": "string", "description": "A site, e.g. github.com (instead of the tab's)." },
                "query": { "type": "string", "description": "Words to look for in every shared account's site or username." },
            }),
            &[],
            false,
        ),
        Tool::new(
            "omega_sign_in",
            "Sign in to the page in front (or tab) with a saved account: Omega Star fills the username and password (or, with what: \"otp\", the current one-time code) in-process and, by default, submits. Never returns the password or code: only filled, account, host, source, submitted. With several shared accounts for the site and no account given, returns their usernames to choose from. Only accounts shared under Settings › Passwords › Agents. With submit: false the password stays in the page, so don't read that page with page_snapshot/page_text afterwards.",
            json!({
                "tab": tab_prop(),
                "account": { "type": "string", "description": "The username to sign in as, when the site has several." },
                "what": { "type": "string", "enum": ["password", "otp"], "description": "password (default): username + password; otp: the one-time code into a code box." },
                "submit": { "type": "boolean", "description": "Submit the form after filling (default true)." },
            }),
            &[],
            true,
        ),
        Tool::new(
            "omega_autofill",
            "Fill a saved card or address (identity) into the checkout, address or sign-up form of the page in front (or tab), in-process. Returns only how many fields were filled, the item's name and whether it submitted — never a card number, security code or address. With several shared items and no name, returns their names to choose from. Only items shared under Settings › Passwords › Agents.",
            json!({
                "tab": tab_prop(),
                "kind": { "type": "string", "enum": ["card", "identity"] },
                "name": { "type": "string", "description": "The item's name, when there are several." },
                "submit": { "type": "boolean", "description": "Submit the form after filling (default false)." },
            }),
            &["kind"],
            true,
        ),
        Tool::new(
            "omega_vault_connect_copper",
            "Settings › Passwords › Bitwarden › Use Copper's, for agents: when Copper is signed in to Bitwarden on this computer, copy its sign-in (and its kept session, when Copper stays unlocked) into Omega Star's own Bitwarden folder, so Omega Star's Bitwarden opens without the master password or a two-step code. Copper's own sign-in is left as it is. Takes nothing secret and returns only the state, account email, server, last sync and counts. Does nothing when Omega Star's Bitwarden is already unlocked; refuses while it is signed in to another account.",
            json!({}),
            &[],
            true,
        ),
    ]
}

fn source_name(s: Source) -> &'static str {
    s.title()
}

impl VaultTools {
    fn gate(&self) -> Result<(), ToolOutput> {
        if self.vault.policy().agent_access == AgentAccess::Off {
            return Err(ToolOutput::error(format!("Agents may not use saved accounts on this computer — the person can allow it in {SETTINGS_HINT}.")));
        }
        Ok(())
    }

    fn status(&self) -> ToolOutput {
        let s = self.vault.status();
        ToolOutput::json(&json!({
            "sources": {
                "keychain": { "state": "open", "store": s.keychain.backend, "logins": s.keychain.count },
                "bitwarden": { "state": s.bitwarden.state, "email": s.bitwarden.email, "server": s.bitwarden.server, "lastSync": s.bitwarden.last_sync, "counts": s.bitwarden.counts },
                "onepassword": { "state": s.onepassword.state, "account": s.onepassword.account.as_ref().map(|a| a.email.clone()), "counts": s.onepassword.counts },
            },
            "saveTo": s.save_target,
            "agentAccess": s.agent_access,
            "sharedWithAgents": s.shared,
            "note": format!("Values are never returned. Use omega_sign_in / omega_autofill to fill; sharing is changed only by the person in {SETTINGS_HINT}."),
        }))
    }

    async fn list(&self, args: &Value) -> ToolOutput {
        if let Err(e) = self.gate() {
            return e;
        }
        let row = |c: &crate::model::Credential| json!({ "site": c.host, "username": c.user, "source": source_name(c.source), "hasOneTimeCode": c.has_totp });
        if let Some(q) = args.get("query").and_then(Value::as_str).filter(|q| !q.trim().is_empty()) {
            let rows: Vec<Value> = self.vault.list(q).into_iter().filter(|l| l.shared).map(|l| row(&l.credential)).collect();
            return ToolOutput::json(&json!({ "query": q, "accounts": rows }));
        }
        let host = match args.get("host").and_then(Value::as_str).filter(|h| !h.trim().is_empty()) {
            Some(h) => site::host_of(h),
            None => {
                let tab = args.get("tab").and_then(Value::as_str).map(str::to_string);
                let t = match self.host.target(tab).await {
                    Ok(t) => t,
                    Err(e) => return ToolOutput::error(e),
                };
                match target_host(self.host.as_ref(), &t).await {
                    Ok(h) => h,
                    Err(e) => return ToolOutput::error(e),
                }
            }
        };
        let (ok, hidden) = self.vault.permitted(&host, "");
        let mut out = json!({ "host": host, "accounts": ok.iter().map(row).collect::<Vec<_>>() });
        if hidden > 0 {
            out["notShared"] = json!(hidden);
            out["note"] = json!(format!("{hidden} more saved for this site aren't shared with agents ({SETTINGS_HINT})."));
        }
        ToolOutput::json(&out)
    }

    async fn sign_in(&self, args: &Value) -> ToolOutput {
        if let Err(e) = self.gate() {
            return e;
        }
        let what = args.get("what").and_then(Value::as_str).unwrap_or("password");
        if what != "password" && what != "otp" {
            return ToolOutput::error("what is password or otp");
        }
        let submit = args.get("submit").and_then(Value::as_bool).unwrap_or(true);
        let tab = args.get("tab").and_then(Value::as_str).map(str::to_string);
        let t = match self.host.target(tab).await {
            Ok(t) => t,
            Err(e) => return ToolOutput::error(e),
        };
        let host = match target_host(self.host.as_ref(), &t).await {
            Ok(h) => h,
            Err(e) => return ToolOutput::error(e),
        };
        let account = args.get("account").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let (mut ok, hidden) = self.vault.permitted(&host, &account);
        if what == "otp" {
            ok.retain(|c| c.has_totp);
        }
        if !account.is_empty() {
            ok.retain(|c| c.user.eq_ignore_ascii_case(&account));
        }
        let chosen = match ok.len() {
            0 if hidden > 0 => {
                return ToolOutput::error(format!("There is a saved account for {host}, but it isn't shared with agents — the person can share it in {SETTINGS_HINT}."))
            }
            0 => return ToolOutput::error(format!("No saved account for {host}{}", if what == "otp" { " with a one-time code" } else { "" })),
            1 => ok.remove(0),
            _ => {
                let names: Vec<&str> = ok.iter().map(|c| c.user.as_str()).collect();
                return ToolOutput::json(&json!({ "filled": false, "host": host, "candidates": names, "note": "Several shared accounts: call again with account." }));
            }
        };
        match fill_login(&self.vault, self.host.as_ref(), &t, &chosen.id, what, submit).await {
            Ok((report, user)) => {
                let mut out = json!({ "filled": true, "account": user, "host": host, "submitted": report.submitted });
                if what == "otp" {
                    out["what"] = json!("otp");
                } else {
                    out["source"] = json!(source_name(chosen.source));
                }
                ToolOutput::json(&out)
            }
            Err(e) => ToolOutput::error(e),
        }
    }

    fn bitwarden_json(&self) -> Value {
        let b = self.vault.bitwarden.status();
        json!({ "state": b.state, "email": b.email, "server": b.server, "lastSync": b.last_sync, "counts": b.counts, "error": b.error })
    }

    /// Copper's Bitwarden sign-in, reused (what Settings' "Use Copper's" does).
    async fn connect_copper(&self) -> ToolOutput {
        let probe = self.copper.clone().unwrap_or_else(|| CopperProbe::system(&std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default())));
        let info = match tokio::task::spawn_blocking(move || copper::discover_with(&probe, &copper::SystemRunner)).await {
            Ok(i) => i.bitwarden,
            Err(e) => return ToolOutput::error(e.to_string()),
        };
        let here = self.vault.bitwarden.status();
        match here.state {
            BwState::Missing => return ToolOutput::error("The Bitwarden CLI isn't installed here — brew install bitwarden-cli"),
            BwState::Unlocked => return ToolOutput::json(&json!({ "connected": true, "already": true, "bitwarden": self.bitwarden_json() })),
            _ => {}
        }
        let Some(dir) = info.app_data.clone().filter(|_| info.signed_in) else {
            return ToolOutput::error("Copper isn't signed in to Bitwarden on this computer — sign in under Settings › Passwords › Bitwarden instead");
        };
        let same = |a: &Option<String>, b: &Option<String>| matches!((a, b), (Some(a), Some(b)) if a.eq_ignore_ascii_case(b));
        if here.state == BwState::Locked && !same(&here.email, &info.email) {
            return ToolOutput::error("Omega Star's Bitwarden is signed in to another account — unlock or sign out of it in Settings › Passwords first");
        }
        if let Err(e) = self.vault.bitwarden.adopt_from(std::path::Path::new(&dir), info.has_session).await {
            return ToolOutput::error(e);
        }
        let unlocked = self.vault.bitwarden.status().state == BwState::Unlocked;
        let note = if unlocked {
            "Copper's Bitwarden is open in Omega Star; it syncs with the server within a minute."
        } else {
            "Copper's sign-in is copied but locked (Copper keeps no session) — the person unlocks it with the master password in Settings › Passwords."
        };
        ToolOutput::json(&json!({ "connected": true, "unlocked": unlocked, "bitwarden": self.bitwarden_json(), "note": note }))
    }

    async fn autofill(&self, args: &Value) -> ToolOutput {
        if let Err(e) = self.gate() {
            return e;
        }
        let kind = args.get("kind").and_then(Value::as_str).unwrap_or("");
        let submit = args.get("submit").and_then(Value::as_bool).unwrap_or(false);
        let name = args.get("name").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
        let items: Vec<(CredentialId, String, bool)> = match kind {
            "card" => self.vault.cards().into_iter().map(|c| (c.id.clone(), c.name.clone(), self.vault.card_allowed(&c))).collect(),
            "identity" => self.vault.identities().into_iter().map(|i| (i.id.clone(), i.name.clone(), self.vault.identity_allowed(&i))).collect(),
            _ => return ToolOutput::error("kind is card or identity"),
        };
        let hidden = items.iter().filter(|i| !i.2).count();
        let mut ok: Vec<(CredentialId, String)> = items.into_iter().filter(|i| i.2).map(|i| (i.0, i.1)).collect();
        if !name.is_empty() {
            ok.retain(|(_, n)| n.to_lowercase() == name);
        }
        let (id, item_name) = match ok.len() {
            0 if hidden > 0 => return ToolOutput::error(format!("There is a saved {kind}, but it isn't shared with agents ({SETTINGS_HINT}).")),
            0 => return ToolOutput::error(format!("No saved {kind} (unlock Bitwarden or 1Password, where cards and addresses live)")),
            1 => ok.remove(0),
            _ => return ToolOutput::json(&json!({ "filled": 0, "candidates": ok.iter().map(|(_, n)| n).collect::<Vec<_>>(), "note": "Several shared items: call again with name." })),
        };
        let tab = args.get("tab").and_then(Value::as_str).map(str::to_string);
        let t = match self.host.target(tab).await {
            Ok(t) => t,
            Err(e) => return ToolOutput::error(e),
        };
        let script = match self.vault.autofill_script(&id, kind, submit) {
            Ok(s) => s,
            Err(e) => return ToolOutput::error(e),
        };
        match self.host.eval(&t.label, script).await {
            Ok(raw) => {
                let r: FillReport = parse_result(&raw);
                match r.error {
                    Some(e) => ToolOutput::error(e),
                    None => ToolOutput::json(&json!({ "filled": r.filled, "fields": r.fields, "item": item_name, "submitted": r.submitted })),
                }
            }
            Err(e) => ToolOutput::error(e),
        }
    }
}

impl ToolProvider for VaultTools {
    fn tools(&self) -> Vec<Tool> {
        tools()
    }

    fn call<'a>(&'a self, name: &'a str, args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        match name {
            "omega_vault_status" => Some(Box::pin(async move { self.status() })),
            "omega_vault_list" => Some(Box::pin(async move { self.list(&args).await })),
            "omega_sign_in" => Some(Box::pin(async move { self.sign_in(&args).await })),
            "omega_autofill" => Some(Box::pin(async move { self.autofill(&args).await })),
            "omega_vault_connect_copper" => Some(Box::pin(async move { self.connect_copper().await })),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::MemoryBox;
    use crate::vault::{Policy, VaultConfig};
    use omega_mcp::CallerKind;
    use std::sync::Mutex;

    /// A web tab on example.com that records the scripts it is given.
    struct FakeTab {
        host: String,
        scripts: Mutex<Vec<String>>,
    }

    impl FillHost for FakeTab {
        fn target<'a>(&'a self, _tab: Option<String>) -> BoxFuture<'a, Result<FillTarget, String>> {
            Box::pin(async move { Ok(FillTarget { label: "web-t-1".into(), host: self.host.clone() }) })
        }
        fn eval<'a>(&'a self, _label: &'a str, script: Zeroizing<String>) -> BoxFuture<'a, Result<String, String>> {
            self.scripts.lock().unwrap().push(script.to_string());
            Box::pin(async { Ok("\"{\\\"filled\\\":2,\\\"fields\\\":[\\\"username\\\",\\\"password\\\"],\\\"submitted\\\":true,\\\"site\\\":\\\"example.com\\\"}\"".to_string()) })
        }
    }

    fn setup(access: AgentAccess) -> (tempfile::TempDir, Arc<Vault>, Arc<FakeTab>, VaultTools) {
        let dir = tempfile::tempdir().unwrap();
        let none = dir.path().join("none");
        let vault = Vault::open(VaultConfig {
            dir: dir.path().join("p"),
            secrets: Arc::new(MemoryBox::default()),
            bw_exe: Some(none.clone()),
            op_exe: Some(none),
            op_app: Some(None),
            policy: Policy { agent_access: access, ..Policy::default() },
        });
        vault.store.save("example.com", "a@x.com", "pw-secret-1").unwrap();
        vault.store.save("example.com", "b@x.com", "pw-secret-2").unwrap();
        let tab = Arc::new(FakeTab { host: "accounts.example.com".into(), scripts: Mutex::new(vec![]) });
        let tools = VaultTools::new(vault.clone(), tab.clone());
        (dir, vault, tab, tools)
    }

    fn caller() -> Caller {
        Caller::new("c", "test", CallerKind::Mcp)
    }

    async fn call(t: &VaultTools, name: &str, args: Value) -> ToolOutput {
        let c = caller();
        t.call(name, args, &c).unwrap().await
    }

    #[test]
    fn schemas_never_take_or_name_a_secret() {
        for t in tools() {
            let props = t.input_schema["properties"].as_object().unwrap();
            for k in props.keys() {
                assert!(!["password", "secret", "code", "otp", "number", "cvv", "token", "value"].contains(&k.as_str()), "{} takes {k}", t.name);
            }
        }
        let names: Vec<String> = tools().into_iter().map(|t| t.name).collect();
        assert_eq!(names, ["omega_vault_status", "omega_vault_list", "omega_sign_in", "omega_autofill", "omega_vault_connect_copper"]);
        assert!(!tools()[0].acts && !tools()[1].acts && tools()[2].acts && tools()[3].acts && tools()[4].acts);
    }

    #[tokio::test]
    async fn refused_while_off_and_never_returning_a_password() {
        let (_d, vault, tab, t) = setup(AgentAccess::Off);
        let out = call(&t, "omega_sign_in", json!({})).await;
        assert!(out.is_error && out.first_text().unwrap().contains(SETTINGS_HINT));
        assert!(call(&t, "omega_vault_list", json!({})).await.is_error);
        assert!(!call(&t, "omega_vault_status", json!({})).await.is_error, "status is always there");

        // Shared, but nothing shared yet: says so without naming the accounts.
        vault.set_policy(Policy { agent_access: AgentAccess::Shared, ..Policy::default() });
        let out = call(&t, "omega_sign_in", json!({})).await;
        assert!(out.is_error && out.first_text().unwrap().contains("isn't shared"));
        let list = call(&t, "omega_vault_list", json!({})).await;
        assert!(list.first_text().unwrap().contains("\"notShared\":2"));

        // Everything: two accounts → usernames to choose from; then a fill.
        vault.set_policy(Policy { agent_access: AgentAccess::All, ..Policy::default() });
        let out = call(&t, "omega_sign_in", json!({})).await;
        let text = out.first_text().unwrap().to_string();
        assert!(text.contains("candidates") && text.contains("a@x.com") && text.contains("b@x.com"));
        let out = call(&t, "omega_sign_in", json!({ "account": "b@x.com" })).await;
        let text = out.first_text().unwrap().to_string();
        assert!(!out.is_error, "{text}");
        assert!(text.contains("\"filled\":true") && text.contains("\"account\":\"b@x.com\"") && text.contains("\"submitted\":true"));
        for out in [text.clone(), call(&t, "omega_vault_status", json!({})).await.first_text().unwrap().to_string(), call(&t, "omega_vault_list", json!({ "query": "x.com" })).await.first_text().unwrap().to_string()] {
            assert!(!out.contains("pw-secret"), "a password crossed MCP: {out}");
        }
        // …while the script that went into the page did carry it (and only the chosen one).
        let last = tab.scripts.lock().unwrap().last().cloned().unwrap();
        assert!(last.contains("pw-secret-2") && !last.contains("pw-secret-1"));
        // A deny hint wins even with "all" (keychain items carry none; checked in vault tests).
        assert!(call(&t, "omega_autofill", json!({ "kind": "card" })).await.is_error, "no cards here");
    }
}
