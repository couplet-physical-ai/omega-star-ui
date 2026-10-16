//! What a saved login is, source-neutral (Copper's `Credential` / `CredentialID`). Nothing in
//! these types holds a secret: they are what lists, pickers, the UI and agents see. Secrets
//! live in each backend's own in-memory cache ([`Secret`]) and are read only to fill a field.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

/// Where a saved login lives.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Omega Star's own store: the OS keychain (macOS Keychain, Windows Credential Manager,
    /// Secret Service on Linux), or memory when there is none.
    Keychain,
    Bitwarden,
    #[serde(rename = "onepassword")]
    OnePassword,
}

impl Source {
    /// How a person reads it: "Keychain", "Bitwarden", "1Password".
    pub fn title(self) -> &'static str {
        match self {
            Source::Keychain => "Keychain",
            Source::Bitwarden => "Bitwarden",
            Source::OnePassword => "1Password",
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Source::Keychain => "keychain",
            Source::Bitwarden => "bitwarden",
            Source::OnePassword => "onepassword",
        }
    }

    pub fn parse(s: &str) -> Option<Source> {
        match s {
            "keychain" => Some(Source::Keychain),
            "bitwarden" => Some(Source::Bitwarden),
            "onepassword" | "1password" => Some(Source::OnePassword),
            _ => None,
        }
    }
}

/// A stable id for a saved item, independent of where its secret is: `kc:<host>\u{1}<user>`,
/// `bw:<item id>`, `op:<item id>` (Copper's strings, so allow-lists read the same).
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum CredentialId {
    Keychain { host: String, user: String },
    Bitwarden(String),
    OnePassword(String),
}

impl CredentialId {
    pub fn source(&self) -> Source {
        match self {
            CredentialId::Keychain { .. } => Source::Keychain,
            CredentialId::Bitwarden(_) => Source::Bitwarden,
            CredentialId::OnePassword(_) => Source::OnePassword,
        }
    }

    pub fn parse(s: &str) -> Option<CredentialId> {
        if let Some(body) = s.strip_prefix("kc:") {
            let (host, user) = body.split_once('\u{1}')?;
            if host.is_empty() {
                return None;
            }
            return Some(CredentialId::Keychain { host: host.into(), user: user.into() });
        }
        if let Some(id) = s.strip_prefix("bw:").filter(|x| !x.is_empty()) {
            return Some(CredentialId::Bitwarden(id.into()));
        }
        if let Some(id) = s.strip_prefix("op:").filter(|x| !x.is_empty()) {
            return Some(CredentialId::OnePassword(id.into()));
        }
        None
    }
}

impl fmt::Display for CredentialId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CredentialId::Keychain { host, user } => write!(f, "kc:{host}\u{1}{user}"),
            CredentialId::Bitwarden(id) => write!(f, "bw:{id}"),
            CredentialId::OnePassword(id) => write!(f, "op:{id}"),
        }
    }
}

impl Serialize for CredentialId {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

impl<'de> Deserialize<'de> for CredentialId {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        CredentialId::parse(&s).ok_or_else(|| serde::de::Error::custom(format!("not a credential id: {s:?}")))
    }
}

/// What a vault item says about agents: a Bitwarden folder / 1Password vault named `Agents`
/// (or the `omega-agent` / `copper-agent` tag) allows; a custom field `omega-agent: deny`
/// (or `copper-agent: deny`) always denies.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum AgentHint {
    #[default]
    None,
    Allow,
    Deny,
}

/// A saved login as lists, pickers and agents see it. Never a secret.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Credential {
    pub id: CredentialId,
    pub source: Source,
    /// The site it is for (normalised host of its first URL).
    pub host: String,
    pub user: String,
    /// The item's name (Bitwarden / 1Password title; the host for the keychain).
    pub name: String,
    /// Every URL the item carries.
    pub sites: Vec<String>,
    pub has_totp: bool,
    /// When it last signed in (keychain only), RFC 3339.
    pub used: Option<String>,
    /// Bitwarden folder / 1Password vault.
    pub folder: Option<String>,
    pub agent_hint: AgentHint,
}

/// A login's secrets, in memory only, wiped on drop.
#[derive(Clone, Default)]
pub struct Secret {
    pub password: Option<String>,
    /// An `otpauth://` URI or a bare base32 seed.
    pub totp: Option<String>,
    /// Hidden custom fields by name.
    pub hidden: BTreeMap<String, String>,
}

impl Drop for Secret {
    fn drop(&mut self) {
        self.password.zeroize();
        self.totp.zeroize();
        for v in self.hidden.values_mut() {
            v.zeroize();
        }
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(…)")
    }
}

/// A saved card, as the picker shows it: no number, no code.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardItem {
    pub id: CredentialId,
    pub source: Source,
    pub name: String,
    pub brand: Option<String>,
    /// The last four digits only.
    pub last4: Option<String>,
    pub expires: Option<String>,
    pub agent_hint: AgentHint,
}

/// A saved identity (address), as the picker shows it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityItem {
    pub id: CredentialId,
    pub source: Source,
    pub name: String,
    /// "City, Country" — never the street, phone or email.
    pub summary: String,
    pub agent_hint: AgentHint,
}

/// A card's values, for a fill only.
#[derive(Serialize, Clone, Default, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct CardValues {
    pub holder: String,
    pub number: String,
    pub brand: String,
    pub exp_month: String,
    pub exp_year: String,
    pub code: String,
}

/// An identity's values, for a fill only.
#[derive(Serialize, Clone, Default, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct IdentityValues {
    pub title: String,
    pub first_name: String,
    pub middle_name: String,
    pub last_name: String,
    pub email: String,
    pub phone: String,
    pub company: String,
    pub address1: String,
    pub address2: String,
    pub address3: String,
    pub city: String,
    pub state: String,
    pub postal_code: String,
    pub country: String,
    pub username: String,
}

/// A password string that is wiped when dropped.
pub type SecretString = Zeroizing<String>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_round_trip_as_copper_writes_them() {
        for s in ["kc:example.com\u{1}me@x.com", "bw:1234-abcd", "op:abc123"] {
            let id = CredentialId::parse(s).unwrap();
            assert_eq!(id.to_string(), s);
            let j = serde_json::to_string(&id).unwrap();
            assert_eq!(serde_json::from_str::<CredentialId>(&j).unwrap(), id);
        }
        for bad in ["", "kc:", "kc:\u{1}x", "bw:", "zz:1", "kc:nohost"] {
            assert!(CredentialId::parse(bad).is_none(), "{bad:?}");
        }
        assert_eq!(CredentialId::parse("kc:a.com\u{1}").unwrap(), CredentialId::Keychain { host: "a.com".into(), user: "".into() });
    }

    #[test]
    fn secrets_never_print() {
        let mut s = Secret::default();
        s.password = Some("hunter2".into());
        assert!(!format!("{s:?}").contains("hunter2"));
    }
}
