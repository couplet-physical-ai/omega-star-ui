//! The Bingo link over MCP: `omega_account_status`, `omega_account_sign_in` (connects from the
//! Omegastar sign-in; the window only as a fallback) and `omega_account_sign_out`. Who is signed
//! in to Omega Star is Omegastar's sign-in (omega-data); Bingo follows it and lends the profile
//! picture and page. No tool returns the key.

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
        "connecting": s.connecting,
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
                "Whether Bingo (Exowatt's people directory) is connected on this computer. Omega Star's account is the Omegastar sign-in; Bingo connects from it on its own (no second sign-in) and supplies that person's profile picture and Bingo page. Returns signedIn (Bingo connected), name and email from Bingo, connecting (connecting from the Omegastar sign-in now), signingIn (the fallback Bingo window is open), note (e.g. why it disconnected), error (the last check failed, e.g. offline) and checkedAt. Never returns the key.",
                json!({}),
                &[],
                false,
            ),
            Tool::new(
                "omega_account_sign_in",
                "Connect Bingo again after a disconnect (Settings › Account › Bingo). Bingo normally connects on its own from the Omegastar sign-in: Omega Star gets a read-only Bingo key for this computer (kept in the keychain) and reads the signed-in person's Bingo profile. Only if Bingo won't hand out a key that way does it open the \"Sign in to Bingo\" window for the person. Not the Omega Star sign-in (that is Omegastar's). Desktop app only.",
                json!({}),
                &[],
                true,
            ),
            Tool::new(
                "omega_account_sign_out",
                "Disconnect Bingo on this computer and keep it disconnected (the avatar goes back to initials; the Omegastar sign-in is untouched): forgets the Bingo profile and the key in the keychain at once (a personal key is also revoked on Bingo, best effort). omega_account_sign_in connects it again.",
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
                    return ToolOutput::json(&json!({ "note": "Already connected.", "status": status_json(&s) }));
                }
                match a.sign_in().await {
                    Ok(s) if s.signed_in => ToolOutput::json(&json!({ "note": "Connected from the Omegastar sign-in.", "status": status_json(&s) })),
                    Ok(s) if s.signing_in => ToolOutput::json(&json!({
                        "note": "The Bingo window is open. The person signs in with Google there; poll omega_account_status for signedIn.",
                        "status": status_json(&s),
                    })),
                    Ok(s) => ToolOutput::json(&json!({ "note": "Not connected; see error.", "status": status_json(&s) })),
                    Err(e) => ToolOutput::error(e),
                }
            })),
            "omega_account_sign_out" => Some(Box::pin(async move { ToolOutput::json(&status_json(&a.sign_out().await)) })),
            _ => None,
        }
    }
}
