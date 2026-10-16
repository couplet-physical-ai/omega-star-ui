//! Sites: the host behind a URL, the registrable domain (`accounts.example.com` → `example.com`),
//! Bitwarden's URI match types, and the order a picker lists accounts in (Copper's
//! `Vault.registrable`, `Credentials.matches`, `candidates(for:hint:)`).

use std::collections::HashMap;

use url::Url;

use crate::model::{Credential, Source};

/// The host of a URL or a bare host, lowercased, without `www.` and trailing dots; "" when there
/// is none. `example.com/login` and `https://www.Example.com/` both give `example.com`.
pub fn host_of(text: &str) -> String {
    let raw = text.trim();
    if raw.is_empty() {
        return String::new();
    }
    let candidate = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let host = match Url::parse(&candidate) {
        Ok(u) => match u.host_str() {
            Some(h) => {
                let mut h = h.to_ascii_lowercase();
                if let Some(p) = u.port() {
                    h = format!("{h}:{p}");
                }
                h
            }
            None => return String::new(),
        },
        Err(_) => return String::new(),
    };
    let host = host.trim_end_matches('.').to_string();
    host.strip_prefix("www.").map(str::to_string).unwrap_or(host)
}

/// A host as stored: lowercased, trimmed, no trailing dot (keeps `www.`).
pub fn normalized(host: &str) -> String {
    host.trim().to_ascii_lowercase().trim_end_matches('.').to_string()
}

fn without_www(host: &str) -> String {
    let h = normalized(host);
    h.strip_prefix("www.").map(str::to_string).unwrap_or(h)
}

/// `localhost`, `*.localhost`, an IP address, or anything with a port.
pub fn is_local_or_address(host: &str) -> bool {
    if host == "localhost" || host.ends_with(".localhost") || host.contains(':') {
        return true;
    }
    let parts: Vec<&str> = host.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok())
}

/// example.com for www.example.com and accounts.example.com; bbc.co.uk stays bbc.co.uk. The
/// handful of two-part endings that matter are listed (Copper's list); a full public suffix
/// list would be a library for a corner.
pub fn registrable(host: &str) -> String {
    let h = normalized(host);
    if is_local_or_address(&h) {
        return h;
    }
    let labels: Vec<&str> = h.split('.').filter(|l| !l.is_empty()).collect();
    if labels.len() <= 2 {
        return labels.join(".");
    }
    const SECONDS: [&str; 11] = ["co", "com", "org", "net", "gov", "gouv", "ac", "edu", "asso", "or", "ne"];
    let n = labels.len();
    if SECONDS.contains(&labels[n - 2]) && labels[n - 1].len() == 2 {
        return labels[n - 3..].join(".");
    }
    labels[n - 2..].join(".")
}

fn uri_host(value: &str) -> Option<String> {
    let raw = value.trim();
    if raw.is_empty() {
        return None;
    }
    let candidate = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    if let Ok(u) = Url::parse(&candidate) {
        if let Some(h) = u.host_str().filter(|h| !h.is_empty()) {
            let mut h = normalized(h);
            if let Some(p) = u.port() {
                h = format!("{h}:{p}");
            }
            return Some(h);
        }
    }
    Some(normalized(raw.split('/').next().unwrap_or(raw)))
}

/// The host to file an item under: its first URL's host, else its name.
pub fn primary_host(urls: &[String], name: &str) -> String {
    urls.iter().find_map(|u| uri_host(u)).unwrap_or_else(|| normalized(name))
}

fn scheme_of(uri: &str) -> String {
    uri.split_once("://").map(|(s, _)| s.to_ascii_lowercase()).unwrap_or_else(|| "https".into())
}

/// Whether a saved URI is for `host` under Bitwarden's match type: `None`/0 base domain
/// (registrable), 1 host, 2 starts with, 3 exact, 4 regular expression (unsupported here: no
/// match, rather than a guess), 5 never.
pub fn uri_matches(uri: &str, match_type: Option<u8>, host: &str) -> bool {
    let target = normalized(host);
    let m = match_type.unwrap_or(0);
    if m == 5 || m == 4 {
        return false;
    }
    let Some(stored) = uri_host(uri) else { return false };
    let canonical = format!("{}://{}", scheme_of(uri), target);
    match m {
        1 => stored == target,
        2 => canonical.to_ascii_lowercase().starts_with(&uri.trim().to_ascii_lowercase()),
        3 => canonical.eq_ignore_ascii_case(uri.trim().trim_end_matches('/')) || (is_local_or_address(&target) && stored == target),
        _ => {
            if is_local_or_address(&target) || is_local_or_address(&stored) {
                stored == target
            } else {
                registrable(&stored) == registrable(&target)
            }
        }
    }
}

/// Whether a keychain login saved for `saved` is for `host` (the same site).
pub fn same_site(saved: &str, host: &str) -> bool {
    let a = without_www(saved);
    let b = without_www(host);
    if is_local_or_address(&a) || is_local_or_address(&b) {
        return a == b;
    }
    a == b || registrable(&a) == registrable(&b)
}

/// One host+user is listed once: a vault's copy wins over the keychain's (it carries a TOTP
/// key, custom fields, the agent policy); the first vault's over the second.
pub fn deduplicated(values: Vec<Credential>) -> Vec<Credential> {
    let mut out: Vec<Credential> = Vec::with_capacity(values.len());
    let mut at: HashMap<String, usize> = HashMap::new();
    for v in values {
        let key = format!("{}\u{1}{}", without_www(&v.host), v.user.to_lowercase());
        match at.get(&key) {
            None => {
                at.insert(key, out.len());
                out.push(v);
            }
            Some(&i) => {
                if v.source != Source::Keychain && out[i].source == Source::Keychain {
                    out[i] = v;
                }
            }
        }
    }
    out
}

/// Most recently used first, then by name, then by user.
pub fn sorted(mut values: Vec<Credential>) -> Vec<Credential> {
    values.sort_by(|a, b| {
        b.used
            .as_deref()
            .unwrap_or("")
            .cmp(a.used.as_deref().unwrap_or(""))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.user.to_lowercase().cmp(&b.user.to_lowercase()))
    });
    values
}

/// The accounts for a site, best first: the one the page already names (`hint`), then those
/// kept for this exact host over the site's other subdomains, then the existing order.
pub fn ranked(values: Vec<Credential>, host: &str, hint: &str) -> Vec<Credential> {
    let wanted = hint.trim().to_lowercase();
    let exact = without_www(host);
    let mut scored: Vec<(i32, usize, Credential)> = values
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            let mut score = 0;
            if !wanted.is_empty() && c.user.to_lowercase() == wanted {
                score -= 100;
            }
            if without_www(&c.host) == exact {
                score -= 10;
            }
            (score, i, c)
        })
        .collect();
    scored.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    scored.into_iter().map(|(_, _, c)| c).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AgentHint, CredentialId};

    #[test]
    fn hosts_and_sites() {
        assert_eq!(host_of("https://www.Example.com/login?x=1"), "example.com");
        assert_eq!(host_of("example.com/login"), "example.com");
        assert_eq!(host_of("http://localhost:5288/"), "localhost:5288");
        assert_eq!(host_of("  "), "");
        assert_eq!(host_of("not a url at all"), "");
        assert_eq!(registrable("accounts.example.com"), "example.com");
        assert_eq!(registrable("www.bbc.co.uk"), "bbc.co.uk");
        assert_eq!(registrable("192.168.1.10"), "192.168.1.10");
        assert!(same_site("example.com", "accounts.example.com"));
        assert!(!same_site("example.com", "example.org"));
        assert!(!same_site("localhost:3000", "localhost:4000"));
    }

    #[test]
    fn bitwarden_match_types() {
        assert!(uri_matches("https://example.com/login", None, "accounts.example.com"));
        assert!(!uri_matches("https://example.com", None, "example.org"));
        assert!(uri_matches("https://accounts.example.com", Some(1), "accounts.example.com"));
        assert!(!uri_matches("https://accounts.example.com", Some(1), "example.com"));
        assert!(uri_matches("https://example.com", Some(2), "example.com"));
        assert!(uri_matches("https://example.com/", Some(3), "example.com"));
        assert!(!uri_matches("https://example.com", Some(5), "example.com"));
        assert!(!uri_matches("^https://.*", Some(4), "example.com"));
        assert!(uri_matches("http://localhost:8765", None, "localhost:8765"));
        assert!(!uri_matches("http://localhost:8765", None, "localhost:9000"));
    }

    fn cred(source: Source, host: &str, user: &str, used: Option<&str>) -> Credential {
        let id = match source {
            Source::Keychain => CredentialId::Keychain { host: host.into(), user: user.into() },
            Source::Bitwarden => CredentialId::Bitwarden(format!("{host}-{user}")),
            Source::OnePassword => CredentialId::OnePassword(format!("{host}-{user}")),
        };
        Credential {
            id,
            source,
            host: host.into(),
            user: user.into(),
            name: host.into(),
            sites: vec![],
            has_totp: false,
            used: used.map(str::to_string),
            folder: None,
            agent_hint: AgentHint::None,
        }
    }

    #[test]
    fn a_vault_copy_beats_the_keychain_and_the_hint_comes_first() {
        let list = deduplicated(vec![
            cred(Source::Keychain, "example.com", "a@x.com", None),
            cred(Source::Bitwarden, "www.example.com", "A@x.com", None),
            cred(Source::OnePassword, "example.com", "a@x.com", None),
            cred(Source::Keychain, "accounts.example.com", "b@x.com", Some("2026-10-01T00:00:00Z")),
        ]);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].source, Source::Bitwarden);
        let s = sorted(list.clone());
        assert_eq!(s[0].user, "b@x.com", "recently used first");
        let r = ranked(s, "example.com", "a@x.com");
        assert_eq!(r[0].user, "A@x.com");
    }
}
