//! Bingo (Exowatt's people directory, https://bingo.docs.exowatt.com) for the Omegastar account:
//! the person's picture and Bingo page, connected from the one Omegastar sign-in.
//!
//! - [`bingo`]: the few Bingo calls the account makes (the agent key, the person by email,
//!   `/api/v1/me`, key revoke, the picture).
//! - [`account`]: following the Omegastar sign-in, the profile (account.json), the key (the
//!   `bingoKey` secret, through [`KeyStore`]), the fallback window's hand-off, refresh, disconnect.
//! - [`tools`]: `omega_account_status`, `omega_account_sign_in`, `omega_account_sign_out`.
//!
//! The windows (the "Sign in to Bingo" webview and the hand-off from it) are the desktop app's:
//! client/app/src-tauri/src/account.rs. See docs/architecture.md › Account.

pub mod account;
pub mod bingo;
pub mod tools;

pub use account::{Account, AccountConfig, AccountStatus, KeyStore, Omegastar, Profile, SignInWindow, SignedIn};
pub use bingo::{BingoClient, BingoError, Me, NewKey, Person, BINGO_URL};
pub use tools::AccountProvider;

#[cfg(test)]
mod tests;
