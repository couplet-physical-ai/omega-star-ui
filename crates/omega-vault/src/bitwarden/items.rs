//! `bw list items` JSON turned into the vault's vocabulary: login metadata for lists and
//! pickers, secrets for the in-memory fill cache, and cards and identities for autofill.

//! Nothing here starts a process.

use std::collections::HashMap;

use serde_json::Value;

use crate::model::{AgentHint, CardItem, CardValues, Credential, CredentialId, IdentityItem, IdentityValues, Secret, Source};
use crate::site;

/// A login's saved URI and its Bitwarden match type (None = base domain).
#[derive(Clone, Debug, PartialEq)]
pub struct Uri {
    pub uri: String,
    pub match_type: Option<u8>,
}

/// A login item, stripped: no secret.
#[derive(Clone, Debug)]
pub struct Login {
    pub id: String,
    pub name: String,
    pub folder: Option<String>,
    pub username: String,
    pub uris: Vec<Uri>,
    pub has_totp: bool,
    pub hint: AgentHint,
}

impl Login {
    pub fn credential(&self) -> Credential {
        let sites: Vec<String> = self.uris.iter().map(|u| u.uri.clone()).collect();
        Credential {
            id: CredentialId::Bitwarden(self.id.clone()),
            source: Source::Bitwarden,
            host: site::primary_host(&sites, &self.name),
            user: self.username.clone(),
            name: self.name.clone(),
            sites,
            has_totp: self.has_totp,
            used: None,
            folder: self.folder.clone(),
            agent_hint: self.hint,
        }
    }

    pub fn matches(&self, host: &str) -> bool {
        self.uris.iter().any(|u| site::uri_matches(&u.uri, u.match_type, host))
    }
}

/// Everything one `bw list items` brought.
#[derive(Default)]
pub struct Parsed {
    pub logins: Vec<Login>,
    pub secrets: HashMap<String, Secret>,
    pub cards: Vec<(CardItem, CardValues)>,
    pub identities: Vec<(IdentityItem, IdentityValues)>,
}

fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

fn opt(v: &Value, k: &str) -> String {
    v.get(k).map(s).unwrap_or_default()
}

/// The agent policy an item carries: a custom field `omega-agent` / `copper-agent` = `deny`
/// always denies; the folder `Agents` allows.
pub fn hint(fields: &[(String, String)], folder: Option<&str>) -> AgentHint {
    let denied = fields.iter().any(|(n, v)| {
        let n = n.trim().to_lowercase();
        (n == "omega-agent" || n == "copper-agent") && v.trim().eq_ignore_ascii_case("deny")
    });
    if denied {
        AgentHint::Deny
    } else if folder.is_some_and(|f| f.trim().eq_ignore_ascii_case("agents")) {
        AgentHint::Allow
    } else {
        AgentHint::None
    }
}

/// `bw list items` (and `bw list folders` for the names).
pub fn parse(items: &Value, folders: &HashMap<String, String>) -> Parsed {
    let mut out = Parsed::default();
    let Some(list) = items.as_array() else { return out };
    for row in list {
        let id = opt(row, "id");
        if id.is_empty() {
            continue;
        }
        let kind = row.get("type").and_then(Value::as_u64).unwrap_or(0);
        let name = opt(row, "name");
        let folder = row.get("folderId").and_then(Value::as_str).and_then(|f| folders.get(f)).cloned();
        let mut fields: Vec<(String, String)> = Vec::new();
        let mut hidden: Vec<(String, String)> = Vec::new();
        for f in row.get("fields").and_then(Value::as_array).into_iter().flatten() {
            let n = opt(f, "name");
            let v = opt(f, "value");
            if n.is_empty() {
                continue;
            }
            if f.get("type").and_then(Value::as_u64) == Some(1) {
                hidden.push((n.clone(), v.clone()));
            }
            fields.push((n, v));
        }
        let h = hint(&fields, folder.as_deref());
        match kind {
            1 => {
                let login = row.get("login").cloned().unwrap_or(Value::Null);
                let uris = login
                    .get("uris")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|u| {
                        let uri = opt(u, "uri");
                        (!uri.is_empty()).then(|| Uri { uri, match_type: u.get("match").and_then(Value::as_u64).map(|m| m as u8) })
                    })
                    .collect();
                let password = Some(opt(&login, "password")).filter(|p| !p.is_empty());
                let totp = Some(opt(&login, "totp")).filter(|p| !p.is_empty());
                out.secrets.insert(id.clone(), Secret { password, totp, hidden: hidden.into_iter().collect() });
                out.logins.push(Login {
                    id,
                    name,
                    folder,
                    username: opt(&login, "username"),
                    uris,
                    has_totp: !opt(&login, "totp").is_empty(),
                    hint: h,
                });
            }
            3 => {
                let c = row.get("card").cloned().unwrap_or(Value::Null);
                let number = opt(&c, "number");
                let digits: String = number.chars().filter(char::is_ascii_digit).collect();
                let last4 = (digits.len() >= 4).then(|| digits[digits.len() - 4..].to_string());
                let (m, y) = (opt(&c, "expMonth"), opt(&c, "expYear"));
                let expires = (!m.is_empty() || !y.is_empty()).then(|| format!("{m}/{y}"));
                let brand = Some(opt(&c, "brand")).filter(|b| !b.is_empty());
                out.cards.push((
                    CardItem { id: CredentialId::Bitwarden(id), source: Source::Bitwarden, name, brand: brand.clone(), last4, expires, agent_hint: h },
                    CardValues {
                        holder: opt(&c, "cardholderName"),
                        number,
                        brand: brand.unwrap_or_default(),
                        exp_month: m,
                        exp_year: y,
                        code: opt(&c, "code"),
                    },
                ));
            }
            4 => {
                let i = row.get("identity").cloned().unwrap_or(Value::Null);
                let v = IdentityValues {
                    title: opt(&i, "title"),
                    first_name: opt(&i, "firstName"),
                    middle_name: opt(&i, "middleName"),
                    last_name: opt(&i, "lastName"),
                    email: opt(&i, "email"),
                    phone: opt(&i, "phone"),
                    company: opt(&i, "company"),
                    address1: opt(&i, "address1"),
                    address2: opt(&i, "address2"),
                    address3: opt(&i, "address3"),
                    city: opt(&i, "city"),
                    state: opt(&i, "state"),
                    postal_code: opt(&i, "postalCode"),
                    country: opt(&i, "country"),
                    username: opt(&i, "username"),
                };
                let summary = [v.city.as_str(), v.country.as_str()].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(", ");
                out.identities.push((IdentityItem { id: CredentialId::Bitwarden(id), source: Source::Bitwarden, name, summary, agent_hint: h }, v));
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn logins_cards_identities_and_policy() {
        let folders: HashMap<String, String> = [("f1".to_string(), "Agents".to_string())].into();
        let items = json!([
            {"id": "a", "type": 1, "name": "Example", "folderId": "f1",
             "login": {"username": "me@x.com", "password": "pw-a", "totp": "JBSWY3DPEHPK3PXP", "uris": [{"uri": "https://example.com/login", "match": null}]}},
            {"id": "b", "type": 1, "name": "Denied", "folderId": "f1", "fields": [{"name": "copper-agent", "value": "deny", "type": 0}, {"name": "pin", "value": "1234", "type": 1}],
             "login": {"username": "x", "password": "pw-b", "uris": [{"uri": "example.org", "match": 1}]}},
            {"id": "c", "type": 3, "name": "Visa", "card": {"cardholderName": "A B", "number": "4111 1111 1111 1234", "expMonth": "4", "expYear": 2031, "code": "123", "brand": "Visa"}},
            {"id": "d", "type": 4, "name": "Home", "identity": {"firstName": "A", "city": "Austin", "country": "US", "address1": "1 Main"}},
            {"id": "e", "type": 2, "name": "A note"},
            {"type": 1, "name": "no id"}
        ]);
        let p = parse(&items, &folders);
        assert_eq!(p.logins.len(), 2);
        let a = p.logins[0].credential();
        assert_eq!((a.host.as_str(), a.user.as_str(), a.has_totp, a.agent_hint), ("example.com", "me@x.com", true, AgentHint::Allow));
        assert_eq!(p.logins[1].hint, AgentHint::Deny);
        assert!(p.logins[0].matches("accounts.example.com"));
        assert!(!p.logins[1].matches("www.example.org"), "match type 1 is the exact host");
        assert_eq!(p.secrets["a"].password.as_deref(), Some("pw-a"));
        assert_eq!(p.secrets["b"].hidden.get("pin").map(String::as_str), Some("1234"));
        assert_eq!(p.cards[0].0.last4.as_deref(), Some("1234"));
        assert_eq!(p.cards[0].0.expires.as_deref(), Some("4/2031"));
        assert_eq!(p.identities[0].0.summary, "Austin, US");
        // What lists and agents see carries no secret.
        let shown = serde_json::to_string(&(a, &p.cards[0].0, &p.identities[0].0)).unwrap();
        for secret in ["pw-a", "JBSWY3DPEHPK3PXP", "4111", "123\"", "1 Main"] {
            assert!(!shown.contains(secret), "protected data leaked into a public view");
        }
    }
}
