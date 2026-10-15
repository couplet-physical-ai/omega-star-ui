//! The Bingo link over MCP: `omega_account_status`, `omega_account_sign_in` (only opens the window:
//! signing in to Google is the person's) and `omega_account_sign_out`. Who is signed in to Omega
//! Star is Omegastar's sign-in (omega-data); Bingo only lends the profile picture. No tool returns
//! the key.

use std::sync::Arc;

use omega_mcp::{BoxFuture, Caller, Tool, ToolOutput, ToolProvider};
use serde_json::{json, Value};

use crate::account::{Account, AccountStatus};

pub struct AccountProvider {
    account: Arc<Account>,
}

impl AccountProvider {
    pub fn new(account: Arc<Account>) -> Self {
        AccountProvider { account }
    }
}

/// What agents see: who, not how (no key, no picture bytes).
pub fn status_json(s: &AccountStatus) -> Value {
    json!({
        "signedIn": s.signed_in,
        "name": s.name,
        "email": s.email,
        "signingIn": s.signing_in,
        "note": s.note,
        "error": s.error,
        "checkedAt": s.checked_at,
        "bingo": s.bingo_url,
    })
}

impl ToolProvider for AccountProvider {
    fn tools(&self) -> Vec<Tool> {
        vec![
            Tool::new(
                "omega_account_status",
                "Whether Bingo (Exowatt's people directory) is connected on this computer. Omega Star's account is the Omegastar sign-in; Bingo is optional and only supplies that person's profile picture (used when its email matches). Returns signedIn (Bingo connected), name and email from Bingo, signingIn (the Bingo window is open), note (e.g. why it disconnected), error (the last check failed, e.g. offline) and checkedAt. Never returns the key.",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_account_sign_in",
                "Connect Bingo for the profile picture (Settings › Account › Profile picture from Bingo): opens the \"Sign in to Bingo\" window so the person can sign in with Google SSO. It only opens the window: the person signs in there themselves, and Omega Star then keeps a read-only Bingo key for this computer in the keychain. Not the Omega Star sign-in (that is Omegastar's). Poll omega_account_status for signedIn. Desktop app only.",
                json!({}),
                &[],
                true,
            ),
            Tool::new(
                "omega_account_sign_out",
                "Disconnect Bingo on this computer (the avatar goes back to initials; the Omegastar sign-in is untouched): forgets the Bingo profile and the key in the keychain at once, and revokes the key on Bingo in the background (best effort). Connecting again needs the person.",
                json!({}),
                &[],
                true,
            ),
        ]
    }

    fn call<'a>(&'a self, name: &'a str, _args: Value, _caller: &'a Caller) -> Option<BoxFuture<'a, ToolOutput>> {
        let a = self.account.clone();
        match name {
            "omega_account_status" => Some(Box::pin(async move { ToolOutput::json(&status_json(&a.status())) })),
            "omega_account_sign_in" => Some(Box::pin(async move {
                let s = a.status();
                if s.signed_in {
                    return ToolOutput::json(&json!({ "note": "Already signed in; sign out first to switch accounts.", "status": status_json(&s) }));
                }
                match a.begin_sign_in() {
                    Ok(s) => ToolOutput::json(&json!({
                        "note": "The sign-in window is open. The person signs in with Google there; poll omega_account_status for signedIn.",
                        "status": status_json(&s),
                    })),
                    Err(e) => ToolOutput::error(e),
                }
            })),
            "omega_account_sign_out" => Some(Box::pin(async move { ToolOutput::json(&status_json(&a.sign_out().await)) })),
            _ => None,
        }
    }
}
