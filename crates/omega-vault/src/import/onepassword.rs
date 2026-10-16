//! 1Password's `.1pux`: a zip whose `export.data` is JSON — accounts, their vaults, and each
//! vault's items. Logins are category "001" (username and password in `details.loginFields`,
//! by `designation`) and passwords "005" (`details.password`); the site is `overview.url` or the
//! first of `overview.urls`, and a one-time-code seed is any section field whose value is
//! `{"totp": …}`. Archived items and every other category are counted as skipped.
//!
//! 1Password's CSV export reads through `csv.rs`.

use serde::Deserialize;
use zeroize::{Zeroize, Zeroizing};

use super::zip::{Zip, ZipError};
use super::{sentences, Format, ImportedLogin, Parsed};

/// Reads a `.1pux` file.
pub fn parse_1pux(bytes: &[u8]) -> Parsed {
    let refuse = |why: &str| Parsed::refusal(None, why);
    let zip = match Zip::open(bytes) {
        Ok(z) => z,
        Err(ZipError::Unsupported) => return refuse(sentences::NOT_1PUX),
        Err(_) => return refuse(sentences::ZIP_DAMAGED),
    };
    match zip.read("export.data") {
        Ok(data) => {
            let data = Zeroizing::new(data);
            parse_export_data(&data)
        }
        Err(ZipError::Missing) => refuse(sentences::NOT_1PUX),
        Err(ZipError::Encrypted) => refuse(sentences::ZIP_ENCRYPTED),
        Err(ZipError::TooBig) => refuse(sentences::ZIP_TOO_BIG),
        Err(_) => refuse(sentences::ZIP_DAMAGED),
    }
}

#[derive(Deserialize)]
struct Export {
    #[serde(default)]
    accounts: Vec<Account>,
}

#[derive(Deserialize)]
struct Account {
    #[serde(default)]
    vaults: Vec<Vault>,
}

#[derive(Deserialize)]
struct Vault {
    #[serde(default)]
    items: Vec<Item>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Item {
    /// Some early exports wrap each item as `{"item": {…}}`.
    item: Option<Box<Item>>,
    state: Option<String>,
    category_uuid: Option<String>,
    overview: Overview,
    details: Details,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Overview {
    title: Option<String>,
    url: Option<String>,
    urls: Vec<Link>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Link {
    url: Option<String>,
}

// Field-by-field defaults: a container-wide `default` would move fields out of a value with
// a `Drop`, which Rust refuses.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Details {
    #[serde(default)]
    login_fields: Vec<LoginField>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    sections: Vec<Section>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct LoginField {
    value: Option<String>,
    designation: Option<String>,
    name: Option<String>,
    #[serde(rename = "fieldType")]
    field_type: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Section {
    fields: Vec<SectionField>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SectionField {
    value: FieldValue,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct FieldValue {
    totp: Option<String>,
}

/// Every secret the file held is wiped when the parsed items go, not just freed.
impl Drop for Details {
    fn drop(&mut self) {
        self.password.zeroize();
        for f in &mut self.login_fields {
            f.value.zeroize();
        }
        for s in &mut self.sections {
            for f in &mut s.fields {
                f.value.totp.zeroize();
            }
        }
    }
}

/// Reads `export.data` (the JSON inside a .1pux).
pub fn parse_export_data(bytes: &[u8]) -> Parsed {
    let Ok(export) = serde_json::from_slice::<Export>(bytes) else {
        return Parsed::refusal(None, sentences::NOT_1PUX);
    };
    let mut out = Parsed { format: Some(Format::OnePassword1pux), ..Parsed::default() };
    for mut item in export.accounts.into_iter().flat_map(|a| a.vaults).flat_map(|v| v.items) {
        if let Some(inner) = item.item.take() {
            item = *inner;
        }
        match login(&mut item) {
            Some(login) => out.keep(login),
            None => out.skipped += 1,
        }
    }
    out
}

fn login(item: &mut Item) -> Option<ImportedLogin> {
    if item.state.as_deref().is_some_and(|s| s != "active") {
        return None;
    }
    let category = item.category_uuid.as_deref().unwrap_or("");
    let fields = &mut item.details.login_fields;
    let designated = |fields: &mut Vec<LoginField>, which: &str, kind: &str| -> Option<String> {
        let at = fields.iter().position(|f| f.designation.as_deref() == Some(which)).or_else(|| {
            fields.iter().position(|f| f.field_type.as_deref() == Some(kind) || f.name.as_deref() == Some(which))
        })?;
        fields[at].value.take()
    };
    let (username, password) = match category {
        "001" => (designated(fields, "username", "T").unwrap_or_default(), designated(fields, "password", "P")),
        "005" => (String::new(), item.details.password.take()),
        _ => return None,
    };
    let password = Zeroizing::new(password.unwrap_or_default());
    let totp = item
        .details
        .sections
        .iter_mut()
        .flat_map(|s| s.fields.iter_mut())
        .find_map(|f| f.value.totp.take().filter(|t| !t.trim().is_empty()))
        .map(Zeroizing::new);
    let overview = &item.overview;
    let (url, host) = overview
        .url
        .iter()
        .chain(overview.urls.iter().filter_map(|l| l.url.as_ref()))
        .map(|u| (u.trim().to_string(), super::web_host(u)))
        .find(|(_, h)| !h.is_empty())?;
    if password.is_empty() {
        return None;
    }
    let title = overview.title.as_deref().map(str::trim).filter(|t| !t.is_empty());
    Some(ImportedLogin {
        name: title.map(str::to_string).unwrap_or_else(|| host.clone()),
        url,
        host,
        username: username.trim().to_string(),
        password,
        totp: totp.map(|t| Zeroizing::new(t.trim().to_string())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATA: &str = r#"{"accounts":[{"attrs":{"accountName":"Example"},"vaults":[{"attrs":{"name":"Private"},"items":[
        {"uuid":"a","state":"active","categoryUuid":"001",
         "overview":{"title":"Example","url":"https://example.com/login","urls":[{"label":"","url":"https://example.com/login"}]},
         "details":{"loginFields":[{"value":"ada@example.com","name":"email","fieldType":"E","designation":"username"},
                                   {"value":"correct-horse-1","name":"password","fieldType":"P","designation":"password"}],
                    "sections":[{"title":"","fields":[{"title":"one-time password","value":{"totp":"otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP"}}]}]}},
        {"uuid":"b","state":"archived","categoryUuid":"001",
         "overview":{"title":"Old","url":"https://example.org"},
         "details":{"loginFields":[{"value":"bob","designation":"username"},{"value":"correct-horse-2","designation":"password"}]}},
        {"item":{"uuid":"c","state":"active","categoryUuid":"005",
         "overview":{"title":"Router","url":"","urls":[{"url":"http://192.168.1.1"}]},
         "details":{"password":"correct-horse-3"}}},
        {"uuid":"d","state":"active","categoryUuid":"003","overview":{"title":"A note"},"details":{"notesPlain":"hello"}}
    ]}]}]}"#;

    #[test]
    fn reads_logins_and_passwords_and_skips_the_rest() {
        let p = parse_export_data(DATA.as_bytes());
        assert_eq!(p.format, Some(Format::OnePassword1pux));
        assert_eq!((p.logins.len(), p.skipped, p.with_codes), (2, 2, 1));
        assert_eq!(p.logins[0].username, "ada@example.com");
        assert_eq!(p.logins[0].host, "example.com");
        assert_eq!(p.logins[1].host, "192.168.1.1");
        assert_eq!(p.logins[1].name, "Router");
        assert_eq!(p.logins[1].username, "");
    }

    #[test]
    fn a_1pux_zip_is_opened() {
        let zip = super::super::zip::build(
            &[("export.attributes", b"{\"version\":3}", false), ("export.data", DATA.as_bytes(), true)],
            false,
        );
        let p = parse_1pux(&zip);
        assert_eq!(p.refused, None);
        assert_eq!(p.logins.len(), 2);
    }

    #[test]
    fn other_zips_are_refused() {
        let zip = super::super::zip::build(&[("readme.txt", b"hi", false)], false);
        assert_eq!(parse_1pux(&zip).refused.as_deref(), Some(sentences::NOT_1PUX));
        let locked = super::super::zip::build(&[("export.data", DATA.as_bytes(), false)], true);
        assert_eq!(parse_1pux(&locked).refused.as_deref(), Some(sentences::ZIP_ENCRYPTED));
        assert_eq!(parse_1pux(b"PK\x03\x04 truncated").refused.as_deref(), Some(sentences::ZIP_DAMAGED));
    }
}
