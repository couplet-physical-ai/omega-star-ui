//! Omega Star's account: who is signed in, through Bingo (Exowatt's people directory,
//! https://bingo.docs.exowatt.com).
//!
//! - [`bingo`]: the few Bingo calls the account makes (`/api/v1/me`, key revoke, the picture).
//! - [`account`]: the signed-in profile (account.json), the key (the `bingoKey` secret, through
//!   [`KeyStore`]), sign-in hand-off, refresh, sign-out.
//! - [`tools`]: `omega_account_status`, `omega_account_sign_in`, `omega_account_sign_out`.
//!
//! The windows (the "Sign in to Bingo" webview and the hand-off from it) are the desktop app's:
//! client/app/src-tauri/src/account.rs. See docs/architecture.md › Account.

pub mod account;
pub mod bingo;
pub mod tools;

pub use account::{Account, AccountConfig, AccountStatus, KeyStore, Profile, SignInWindow, SignedIn};
pub use bingo::{BingoClient, BingoError, Me, BINGO_URL};
pub use tools::AccountProvider;

#[cfg(test)]
mod tests;
