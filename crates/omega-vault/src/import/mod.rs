//! Imports: a file read once, its logins handed to the vault (which puts them in the default
//! store and counts added / updated / unchanged). Nothing here keeps a copy or logs a value.
//!
//! Formats: any passwords CSV (Chrome, Arc, Safari / Apple Passwords, Firefox, Copper's own
//! export, Bitwarden's and 1Password's CSV), Bitwarden's JSON export (plain, or protected with a
//! file password), and 1Password's `.1pux`.

use zeroize::Zeroizing;

pub mod bitwarden;
pub mod csv;
pub mod onepassword;
mod zip;

/// One login a file brings. `host` is never empty and `password` never empty.
pub struct ImportedLogin {
    /// The first URL as the file had it.
    pub url: String,
    /// `site::host_of(url)`.
    pub host: String,
    /// The item's title if the file has one, else the host.
    pub name: String,
    pub username: String,
    pub password: Zeroizing<String>,
    /// A one-time-code seed (otpauth:// URI or base32), when the file has one.
    pub totp: Option<Zeroizing<String>>,
}

/// Never shows the password or the code seed: a login can end up in a log by accident.
impl std::fmt::Debug for ImportedLogin {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ImportedLogin")
            .field("url", &self.url)
            .field("host", &self.host)
            .field("name", &self.name)
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .field("totp", &self.totp.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

/// What the file was taken for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    /// A passwords CSV whose maker isn't told apart (Chrome / Arc / Copper / Safari / Firefox / …).
    Csv,
    BitwardenCsv,
    BitwardenJson,
    OnePasswordCsv,
    OnePassword1pux,
}

/// Which button the person pressed: decides the wording of refusals, and lets a CSV be read
/// as that maker's when its header is ambiguous. `Auto` detects from the content.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Hint {
    #[default]
    Auto,
    Copper,
    Bitwarden,
    OnePassword,
    Browser,
}

/// What a file holds, before anything is kept.
#[derive(Default)]
pub struct Parsed {
    pub format: Option<Format>,
    pub logins: Vec<ImportedLogin>,
    /// Rows / items that aren't usable logins (no site, no password, not a login item).
    pub skipped: usize,
    /// Logins with a one-time-code seed.
    pub with_codes: usize,
    /// Set when nothing could be read at all: why, as one sentence for a person.
    pub refused: Option<String>,
    /// A password-protected export and no (or the wrong) password was given.
    pub needs_password: bool,
}

impl Parsed {
    /// Nothing read: `why`, for a file taken as `format` (if it was recognised at all).
    pub(crate) fn refusal(format: Option<Format>, why: impl Into<String>) -> Parsed {
        Parsed { format, refused: Some(why.into()), ..Parsed::default() }
    }

    /// Keeps one login, counting its code.
    pub(crate) fn keep(&mut self, login: ImportedLogin) {
        if login.totp.is_some() {
            self.with_codes += 1;
        }
        self.logins.push(login);
    }
}

impl std::fmt::Debug for Parsed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Parsed")
            .field("format", &self.format)
            .field("logins", &self.logins)
            .field("skipped", &self.skipped)
            .field("with_codes", &self.with_codes)
            .field("refused", &self.refused)
            .field("needs_password", &self.needs_password)
            .finish()
    }
}

/// The sentences a refusal says (Copper's, plus the ones for formats Copper doesn't read).
pub mod sentences {
    pub const EMPTY: &str = "That file is empty";
    pub const NOT_PASSWORDS: &str =
        "That isn't a passwords CSV — export one again from your browser or password manager";
    pub const NOT_TEXT: &str = "Couldn't read that file as text — choose the .csv the export made";
    pub const NOT_TEXT_BITWARDEN: &str = "Couldn't read that file — choose the .json or .csv Bitwarden exported";
    pub const NOT_TEXT_ONEPASSWORD: &str = "Couldn't read that file — choose the .1pux or .csv 1Password exported";
    pub const NOT_EXPORT_JSON: &str =
        "That JSON isn't a Bitwarden export — export it again from Bitwarden as JSON or CSV";
    pub const NEEDS_PASSWORD: &str = "That export is protected with a file password — enter it to import";
    pub const WRONG_PASSWORD: &str = "That file password isn't right";
    pub const ACCOUNT_LOCKED: &str =
        "That export is locked to a Bitwarden account — export again as unencrypted JSON, or with a file password";
    pub const BAD_PROTECTION: &str =
        "That export's file password settings can't be read — export it again from Bitwarden";
    pub const DAMAGED_EXPORT: &str = "That export is damaged — export it again from Bitwarden";
    pub const NOT_1PUX: &str = "That zip isn't a 1Password export — choose the .1pux file 1Password made";
    pub const ZIP_ENCRYPTED: &str = "That zip is password-protected — export again from 1Password as a .1pux";
    pub const ZIP_TOO_BIG: &str = "That export is too large to read in one go";
    pub const ZIP_DAMAGED: &str = "That zip is damaged — export it again from 1Password";
}

/// Reads an export: the format comes from the content (and the file's extension); `hint` only
/// picks the wording of a refusal and settles a CSV header two makers share. `password` is the
/// file password of a protected Bitwarden export, when the person has given one.
pub fn parse(bytes: &[u8], file_name: &str, hint: Hint, password: Option<&str>) -> Parsed {
    let extension = file_name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Parsed::refusal(None, sentences::EMPTY);
    }
    // A zip: 1Password's .1pux (its export.data inside).
    if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06") || extension == "1pux" {
        return onepassword::parse_1pux(bytes);
    }
    let Some(text) = text_of(bytes).map(Zeroizing::new) else {
        return Parsed::refusal(None, not_text(hint));
    };
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Parsed::refusal(None, sentences::EMPTY);
    }
    if trimmed.starts_with('{') || extension == "json" || extension == "data" {
        return json(trimmed, password);
    }
    csv::parse_text(&text, hint)
}

/// A JSON file: Bitwarden's export, or 1Password's `export.data` taken out of its .1pux.
fn json(text: &str, password: Option<&str>) -> Parsed {
    /// Which top-level keys there are, without copying any value out (`IgnoredAny` skips them).
    #[derive(serde::Deserialize)]
    struct Peek {
        accounts: Option<serde::de::IgnoredAny>,
        items: Option<serde::de::IgnoredAny>,
        encrypted: Option<serde::de::IgnoredAny>,
        folders: Option<serde::de::IgnoredAny>,
    }
    let Ok(peek) = serde_json::from_str::<Peek>(text) else {
        return Parsed::refusal(None, sentences::NOT_EXPORT_JSON);
    };
    if peek.accounts.is_some() && peek.items.is_none() {
        return onepassword::parse_export_data(text.as_bytes());
    }
    if peek.encrypted.is_some() || peek.items.is_some() || peek.folders.is_some() {
        return bitwarden::parse_json(text, password);
    }
    Parsed::refusal(None, sentences::NOT_EXPORT_JSON)
}

/// The website host of a URL from a file, or "" when it isn't a website's: `site::host_of`, but
/// only for http(s) URLs and bare hosts — an app's (`android://…`, `androidapp://…`,
/// `iosapp://…`) or the browser's own (`chrome://…`) would otherwise read as a made-up host.
pub fn web_host(url: &str) -> String {
    let url = url.trim();
    if let Some((scheme, _)) = url.split_once("://") {
        if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
            return String::new();
        }
    }
    crate::site::host_of(url)
}

fn not_text(hint: Hint) -> &'static str {
    match hint {
        Hint::Bitwarden => sentences::NOT_TEXT_BITWARDEN,
        Hint::OnePassword => sentences::NOT_TEXT_ONEPASSWORD,
        _ => sentences::NOT_TEXT,
    }
}

/// Text from a file the way exports come: UTF-8 (with or without a byte-order mark), UTF-16 LE
/// or BE with its byte-order mark, else Latin-1 — or `None` for something that isn't text (a
/// NUL byte outside UTF-16, or UTF-16 that doesn't decode).
pub fn text_of(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return Some(String::new());
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, u16::from_be_bytes);
    }
    let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if body.contains(&0) {
        return None;
    }
    match std::str::from_utf8(body) {
        Ok(s) => Some(s.to_string()),
        // Latin-1: every byte is the code point of the same number.
        Err(_) => Some(body.iter().map(|&b| b as char).collect()),
    }
}

fn utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> Option<String> {
    if bytes.len() % 2 != 0 {
        return None;
    }
    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| unit([c[0], c[1]])).collect();
    String::from_utf16(&units).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_of_reads_every_encoding_exports_use() {
        assert_eq!(text_of(b"url,username").as_deref(), Some("url,username"));
        assert_eq!(text_of(b"\xEF\xBB\xBFurl").as_deref(), Some("url"));
        assert_eq!(text_of(b"\xFF\xFEu\0r\0l\0").as_deref(), Some("url"));
        assert_eq!(text_of(b"\xFE\xFF\0u\0r\0l").as_deref(), Some("url"));
        assert_eq!(text_of(b"caf\xE9").as_deref(), Some("café"));
        assert_eq!(text_of(b"").as_deref(), Some(""));
        assert_eq!(text_of(b"\x89PNG\r\n\x1a\n\0\0\0"), None);
        assert_eq!(text_of(b"\xFF\xFEu\0r"), None);
    }

    #[test]
    fn empty_and_binary_files_are_refused_in_a_sentence() {
        assert_eq!(parse(b"", "x.csv", Hint::Auto, None).refused.as_deref(), Some(sentences::EMPTY));
        assert_eq!(parse(b" \r\n ", "x.csv", Hint::Auto, None).refused.as_deref(), Some(sentences::EMPTY));
        let binary = parse(b"\x00\x01\x02garbage", "x.csv", Hint::Auto, None);
        assert_eq!(binary.refused.as_deref(), Some(sentences::NOT_TEXT));
        let bw = parse(b"\x00\x01\x02garbage", "x.json", Hint::Bitwarden, None);
        assert_eq!(bw.refused.as_deref(), Some(sentences::NOT_TEXT_BITWARDEN));
    }

    #[test]
    fn json_that_isnt_an_export_is_refused() {
        let p = parse(br#"{"hello": "world"}"#, "x.json", Hint::Auto, None);
        assert_eq!(p.refused.as_deref(), Some(sentences::NOT_EXPORT_JSON));
        let p = parse(b"{not json", "x.json", Hint::Auto, None);
        assert_eq!(p.refused.as_deref(), Some(sentences::NOT_EXPORT_JSON));
    }

    #[test]
    fn only_websites_have_hosts() {
        assert_eq!(web_host("https://www.example.com/login"), "example.com");
        assert_eq!(web_host("example.com"), "example.com");
        assert_eq!(web_host("android://abc@com.example.app/"), "");
        assert_eq!(web_host("androidapp://com.example.app"), "");
        assert_eq!(web_host("chrome://FirefoxAccounts"), "");
    }

    #[test]
    fn debug_never_shows_a_password() {
        let login = ImportedLogin {
            url: "https://example.com".into(),
            host: "example.com".into(),
            name: "Example".into(),
            username: "ada".into(),
            password: Zeroizing::new("correct-horse-1".into()),
            totp: Some(Zeroizing::new("JBSWY3DPEHPK3PXP".into())),
        };
        let shown = format!("{login:?}");
        assert!(!shown.contains("correct-horse-1") && !shown.contains("JBSWY3DP"), "a secret was shown");
    }
}
