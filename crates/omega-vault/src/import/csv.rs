//! Passwords CSV, ported from Copper's `PasswordCSV.swift`: the header spellings every export
//! uses, the record reader (quoted fields, doubled quotes, newlines inside quotes, CR / LF /
//! CRLF, a byte-order mark, blank lines dropped) and the sentences a refusal says.
//!
//! Bitwarden's CSV (`folder,favorite,type,name,notes,fields,reprompt,login_uri,…`) and
//! 1Password's (`Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes`) are told
//! apart by their header, so their non-login rows and archived items are skipped. Every other
//! maker — Chrome, Arc, Copper (`name,url,username,password,note`), Safari / Apple Passwords
//! (`Title,URL,Username,Password,Notes,OTPAuth`), Firefox (`url,username,password,httpRealm,…`)
//! — reads through the same columns.

use zeroize::Zeroizing;

use super::{sentences, Format, Hint, ImportedLogin, Parsed};

/// The header spellings, lowercased, of every export Copper knows.
pub const URL_NAMES: &[&str] =
    &["url", "website", "web site", "login_uri", "site", "address", "login url", "web address"];
pub const USER_NAMES: &[&str] =
    &["username", "user name", "login_username", "user", "email", "email address", "login", "account"];
pub const PASSWORD_NAMES: &[&str] = &["password", "login_password"];
pub const OTP_NAMES: &[&str] =
    &["otpauth", "otp", "totp", "login_totp", "otpsecret", "one-time code", "verification code"];
pub const NOTES_NAMES: &[&str] = &["notes", "note", "comments", "extra"];
/// An item's title: Chrome's and Bitwarden's `name`, Safari's and 1Password's `Title`.
pub const NAME_NAMES: &[&str] = &["name", "title"];

/// Where a header's columns are. `url`, `user` and `password` are always there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Columns {
    pub url: usize,
    pub user: usize,
    pub password: usize,
    pub otp: Option<usize>,
    pub notes: Option<usize>,
    pub name: Option<usize>,
    /// Bitwarden's `type` (only `login` rows are logins).
    pub kind: Option<usize>,
    /// 1Password's `Archived` (`true` rows are left out).
    pub archived: Option<usize>,
}

/// Whose CSV a header is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Maker {
    /// Chrome, Arc, Copper, Safari / Apple Passwords, Firefox, and anything else.
    Any,
    Bitwarden,
    OnePassword,
}

fn normal(name: &str) -> String {
    name.trim().to_lowercase()
}

/// Where a header's site, username and password are — `None` when one of the three is missing.
pub fn columns(header: &[String]) -> Option<Columns> {
    let names: Vec<String> = header.iter().map(|h| normal(h)).collect();
    let find = |set: &[&str]| names.iter().position(|n| set.contains(&n.as_str()));
    Some(Columns {
        url: find(URL_NAMES)?,
        user: find(USER_NAMES)?,
        password: find(PASSWORD_NAMES)?,
        otp: find(OTP_NAMES),
        notes: find(NOTES_NAMES),
        name: find(NAME_NAMES),
        kind: find(&["type"]),
        archived: find(&["archived"]),
    })
}

/// Whose export a header is: Bitwarden's has `type` beside `login_uri`; 1Password's has a
/// `Title` and its `Archived` / `Favorite` / `Tags` (Safari's shares the rest of its columns, so
/// a person who pressed 1Password's button settles a bare `Title,Url,Username,Password`).
pub fn maker(header: &[String], hint: Hint) -> Maker {
    let names: Vec<String> = header.iter().map(|h| normal(h)).collect();
    let has = |n: &str| names.iter().any(|x| x == n);
    if has("login_uri") && has("type") {
        return Maker::Bitwarden;
    }
    if has("title") && (has("archived") || has("favorite") || has("tags") || hint == Hint::OnePassword) {
        return Maker::OnePassword;
    }
    Maker::Any
}

/// Why a text can't be a passwords export, before anything is kept; `None` when its first
/// line names a site, a username and a password column.
pub fn problem(text: &str) -> Option<String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Some(sentences::EMPTY.into());
    }
    let Some(header) = first_record(trimmed) else {
        return Some(sentences::NOT_PASSWORDS.into());
    };
    let names: Vec<String> = header.iter().map(|h| normal(h)).collect();
    let any = |set: &[&str]| names.iter().any(|n| set.contains(&n.as_str()));
    let mut missing = Vec::new();
    if !any(URL_NAMES) {
        missing.push("website");
    }
    if !any(USER_NAMES) {
        missing.push("username");
    }
    if !any(PASSWORD_NAMES) {
        missing.push("password");
    }
    if missing.is_empty() {
        return None;
    }
    let list = match missing.as_slice() {
        [one] => one.to_string(),
        [rest @ .., last] => format!("{} or {last}", rest.join(", ")),
        [] => unreachable!(),
    };
    Some(format!("That CSV has no {list} column — export it again as a passwords CSV"))
}

/// The first record of a CSV, when it has more than one column (one column is a list of
/// words, not a table).
pub fn first_record(text: &str) -> Option<Vec<String>> {
    let first = records(text, 1).into_iter().next()?;
    (first.len() > 1).then_some(first)
}

/// Every record: quoted fields, doubled quotes, newlines inside quotes, CR, LF or CRLF between
/// records, a leading byte-order mark; blank lines (and lines of empty fields) dropped. The
/// rows hold the file's passwords, so they are wiped when dropped.
pub fn parse_records(text: &str) -> Zeroizing<Vec<Vec<String>>> {
    Zeroizing::new(records(text, usize::MAX))
}

fn records(text: &str, limit: usize) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut chars = text.chars().peekable();

    fn end_row(rows: &mut Vec<Vec<String>>, row: &mut Vec<String>, field: &mut String) {
        row.push(std::mem::take(field));
        let done = std::mem::take(row);
        if done.iter().any(|f| !f.is_empty()) {
            rows.push(done);
        }
    }

    while let Some(c) = chars.next() {
        if rows.len() >= limit {
            break;
        }
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' {
            quoted = true;
        } else if c == ',' {
            row.push(std::mem::take(&mut field));
        } else if c == '\r' || c == '\n' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            end_row(&mut rows, &mut row, &mut field);
        } else {
            field.push(c);
        }
    }
    if rows.len() < limit && !(row.is_empty() && field.is_empty()) {
        end_row(&mut rows, &mut row, &mut field);
    }
    rows.truncate(limit);
    rows
}

/// Reads a passwords CSV already decoded to text.
pub fn parse_text(text: &str, hint: Hint) -> Parsed {
    if let Some(why) = problem(text) {
        return Parsed::refusal(None, why);
    }
    let rows = parse_records(text);
    let Some((header, body)) = rows.split_first() else {
        return Parsed::refusal(None, sentences::NOT_PASSWORDS);
    };
    let Some(cols) = columns(header) else {
        return Parsed::refusal(None, sentences::NOT_PASSWORDS);
    };
    let maker = maker(header, hint);
    let mut out = Parsed {
        format: Some(match maker {
            Maker::Bitwarden => Format::BitwardenCsv,
            Maker::OnePassword => Format::OnePasswordCsv,
            Maker::Any => Format::Csv,
        }),
        ..Parsed::default()
    };
    for row in body {
        match login(row, &cols, maker) {
            Some(login) => out.keep(login),
            None => out.skipped += 1,
        }
    }
    out
}

/// One row as a login, or `None` when it has no site or no password (or isn't a login).
fn login(row: &[String], cols: &Columns, maker: Maker) -> Option<ImportedLogin> {
    let cell = |at: Option<usize>| at.and_then(|i| row.get(i)).map(String::as_str).unwrap_or("");
    if maker == Maker::Bitwarden && cols.kind.is_some() && !cell(cols.kind).trim().eq_ignore_ascii_case("login") {
        return None;
    }
    if maker == Maker::OnePassword && cell(cols.archived).trim().eq_ignore_ascii_case("true") {
        return None;
    }
    let raw_url = cell(Some(cols.url));
    // Bitwarden puts every URI of an item in one cell, separated by commas or newlines.
    let (url, host) = if maker == Maker::Bitwarden {
        raw_url
            .split([',', '\n', '\r'])
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .map(|u| (u.to_string(), super::web_host(u)))
            .find(|(_, h)| !h.is_empty())?
    } else {
        (raw_url.trim().to_string(), super::web_host(raw_url))
    };
    let password = cell(Some(cols.password));
    if host.is_empty() || password.is_empty() {
        return None;
    }
    let name = cell(cols.name).trim();
    let otp = cell(cols.otp).trim();
    Some(ImportedLogin {
        name: if name.is_empty() { host.clone() } else { name.to_string() },
        url,
        host,
        username: cell(Some(cols.user)).trim().to_string(),
        password: Zeroizing::new(password.to_string()),
        totp: (!otp.is_empty()).then(|| Zeroizing::new(otp.to_string())),
    })
}

/// One field, quoted when it has to be (Copper's `cell`, for writing a CSV back out).
pub fn cell(value: &str) -> String {
    if !value.contains([',', '"', '\n', '\r']) {
        return value.to_string();
    }
    format!("\"{}\"", value.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(row: &[&str]) -> Vec<String> {
        row.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn records_handle_quotes_newlines_and_line_endings() {
        let text = "\u{feff}a,b,c\r\n\"x, y\",\"say \"\"hi\"\"\",\"two\nlines\"\r,,\n\nlast,row,here";
        let rows = parse_records(text);
        assert_eq!(rows.len(), 3, "the blank line and the line of empty fields are dropped");
        assert_eq!(rows[0], strings(&["a", "b", "c"]));
        assert_eq!(rows[1], strings(&["x, y", "say \"hi\"", "two\nlines"]));
        assert_eq!(rows[2], strings(&["last", "row", "here"]));
    }

    #[test]
    fn a_quoted_field_keeps_a_crlf_inside_it() {
        let rows = parse_records("a,b\r\n\"1\r\n2\",3\r\n");
        assert_eq!(rows[1], strings(&["1\r\n2", "3"]));
    }

    #[test]
    fn columns_find_every_spelling() {
        let c = columns(&strings(&["Title", "URL", "Username", "Password", "Notes", "OTPAuth"])).unwrap();
        assert_eq!((c.url, c.user, c.password, c.otp, c.notes, c.name), (1, 2, 3, Some(5), Some(4), Some(0)));
        let c = columns(&strings(&[" Web Address ", "Email Address", "login_password"])).unwrap();
        assert_eq!((c.url, c.user, c.password), (0, 1, 2));
        assert!(columns(&strings(&["url", "username"])).is_none());
    }

    #[test]
    fn problems_name_what_is_missing() {
        assert_eq!(problem("").as_deref(), Some(sentences::EMPTY));
        assert_eq!(problem("just words\nmore words").as_deref(), Some(sentences::NOT_PASSWORDS));
        assert_eq!(
            problem("url,username\nexample.com,ada").as_deref(),
            Some("That CSV has no password column — export it again as a passwords CSV")
        );
        assert_eq!(
            problem("a,b\n1,2").as_deref(),
            Some("That CSV has no website, username or password column — export it again as a passwords CSV")
        );
        assert_eq!(
            problem("name,notes,password").as_deref(),
            Some("That CSV has no website or username column — export it again as a passwords CSV")
        );
        assert_eq!(problem("url,username,password"), None);
    }

    #[test]
    fn rows_without_a_site_or_password_are_skipped() {
        let text = "name,url,username,password,note\n\
                    Example,https://example.com/login,ada,correct-horse-1,\n\
                    No site,,bob,correct-horse-2,\n\
                    No password,https://example.org,carol,,\n\
                    Bare host,example.net,dan,correct-horse-3,\n";
        let p = parse_text(text, Hint::Auto);
        assert_eq!(p.format, Some(Format::Csv));
        assert_eq!(p.logins.len(), 2);
        assert_eq!(p.skipped, 2);
        assert_eq!(p.logins[0].host, "example.com");
        assert_eq!(p.logins[0].url, "https://example.com/login");
        assert_eq!(p.logins[0].name, "Example");
        assert_eq!(p.logins[1].host, "example.net");
    }

    #[test]
    fn a_row_shorter_than_the_header_is_skipped() {
        let p = parse_text("url,username,password\nhttps://example.com,ada\n", Hint::Auto);
        assert_eq!((p.logins.len(), p.skipped), (0, 1));
    }

    #[test]
    fn bitwarden_rows_that_arent_logins_are_skipped_and_the_first_uri_wins() {
        let text = "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
                    ,,login,Example,,,0,\"https://example.com,https://example.org\",ada,correct-horse-1,JBSWY3DPEHPK3PXP\n\
                    ,,note,A note,hello,,0,,,,\n";
        let p = parse_text(text, Hint::Auto);
        assert_eq!(p.format, Some(Format::BitwardenCsv));
        assert_eq!((p.logins.len(), p.skipped, p.with_codes), (1, 1, 1));
        assert_eq!(p.logins[0].url, "https://example.com");
    }

    #[test]
    fn a_bare_title_header_is_1passwords_only_when_its_button_was_pressed() {
        let text = "Title,Url,Username,Password\nExample,https://example.com,ada,correct-horse-1\n";
        assert_eq!(parse_text(text, Hint::Auto).format, Some(Format::Csv));
        assert_eq!(parse_text(text, Hint::OnePassword).format, Some(Format::OnePasswordCsv));
    }

    #[test]
    fn cells_are_quoted_when_they_must_be() {
        assert_eq!(cell("plain"), "plain");
        assert_eq!(cell("a,b"), "\"a,b\"");
        assert_eq!(cell("say \"hi\""), "\"say \"\"hi\"\"\"");
    }
}
