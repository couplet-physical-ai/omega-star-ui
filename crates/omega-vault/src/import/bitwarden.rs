//! Bitwarden's JSON export: plain, or protected with a file password.
//!
//! The protected export, from Bitwarden's clients (`BaseVaultExportService.buildPasswordExport`
//! and `BitwardenPasswordProtectedImporter`) and SDK (`bitwarden-exporters/encrypted_json.rs`,
//! `bitwarden-crypto` `kdf.rs` / `keys/utils.rs`):
//!
//! - `salt` is 16 random bytes in base64, and that base64 *text* (its UTF-8 bytes) is the salt.
//! - The key material is PBKDF2-HMAC-SHA256(password, salt, `kdfIterations`, 32 bytes) for
//!   `kdfType` 0, or Argon2id v0x13(password, SHA-256(salt), t = `kdfIterations`,
//!   m = `kdfMemory` MiB, p = `kdfParallelism`, 32 bytes) for `kdfType` 1.
//! - It is stretched with HKDF-Expand (SHA-256, the material as the PRK, no extract step):
//!   32 bytes with info "enc" for AES, 32 with info "mac" for the HMAC.
//! - `encKeyValidation_DO_NOT_EDIT` (a random GUID) and `data` (the plain export's JSON) are
//!   EncStrings of type 2, `2.<iv b64>|<ciphertext b64>|<mac b64>`: AES-256-CBC with PKCS#7
//!   padding, and MAC = HMAC-SHA256(mac key, iv ‖ ciphertext), checked before decrypting.
//!
//! The validation string is decrypted first: if its MAC doesn't hold, the password is wrong.

use aes::Aes256;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use super::{sentences, Format, ImportedLogin, Parsed};

type HmacSha256 = Hmac<Sha256>;

/// How a file password becomes a key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kdf {
    Pbkdf2 { iterations: u32 },
    Argon2id { iterations: u32, memory_mib: u32, parallelism: u32 },
}

impl Kdf {
    /// Bounds a file's settings must sit in before any work is done for them: wider than any
    /// Bitwarden client offers, narrow enough that a doctored file can't stall the import.
    fn checked(self) -> Option<Kdf> {
        let ok = match self {
            Kdf::Pbkdf2 { iterations } => (1..=10_000_000).contains(&iterations),
            Kdf::Argon2id { iterations, memory_mib, parallelism } => {
                (1..=100).contains(&iterations) && (1..=1024).contains(&memory_mib) && (1..=16).contains(&parallelism)
            }
        };
        ok.then_some(self)
    }
}

/// The stretched key: AES-256 key and HMAC key. Wiped when dropped.
struct Key {
    enc: Zeroizing<[u8; 32]>,
    mac: Zeroizing<[u8; 32]>,
}

/// PBKDF2-HMAC-SHA256 for one 32-byte block (all a key needs). The keyed HMAC state is made
/// once and cloned per round, which is the whole of the usual speed-up.
pub fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: u32) -> Zeroizing<[u8; 32]> {
    let prf = HmacSha256::new_from_slice(password).expect("HMAC takes a key of any length");
    let mut round = prf.clone();
    round.update(salt);
    round.update(&1u32.to_be_bytes());
    let mut u: Zeroizing<[u8; 32]> = Zeroizing::new(round.finalize().into_bytes().into());
    let mut out = Zeroizing::new(*u);
    for _ in 1..iterations {
        let mut round = prf.clone();
        round.update(&u[..]);
        *u = round.finalize().into_bytes().into();
        for (o, x) in out.iter_mut().zip(u.iter()) {
            *o ^= x;
        }
    }
    out
}

/// The 32 bytes of key material a file password gives under `kdf` (before stretching).
fn material(password: &[u8], salt: &str, kdf: Kdf) -> Result<Zeroizing<[u8; 32]>, ()> {
    match kdf {
        Kdf::Pbkdf2 { iterations } => Ok(pbkdf2_sha256(password, salt.as_bytes(), iterations)),
        Kdf::Argon2id { iterations, memory_mib, parallelism } => {
            let salt_hash = Sha256::digest(salt.as_bytes());
            let params = argon2::Params::new(memory_mib * 1024, iterations, parallelism, Some(32)).map_err(|_| ())?;
            let argon = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
            let mut out = Zeroizing::new([0u8; 32]);
            argon.hash_password_into(password, &salt_hash, &mut out[..]).map_err(|_| ())?;
            Ok(out)
        }
    }
}

/// HKDF-Expand of the material into the encryption and MAC keys (Bitwarden's `stretchKey`).
fn stretch(material: &[u8; 32]) -> Key {
    let hk = hkdf::Hkdf::<Sha256>::from_prk(material).expect("a 32-byte PRK is long enough");
    let mut enc = Zeroizing::new([0u8; 32]);
    let mut mac = Zeroizing::new([0u8; 32]);
    hk.expand(b"enc", &mut enc[..]).expect("32 bytes is a valid HKDF length");
    hk.expand(b"mac", &mut mac[..]).expect("32 bytes is a valid HKDF length");
    Key { enc, mac }
}

fn derive(password: &str, salt: &str, kdf: Kdf) -> Result<Key, ()> {
    Ok(stretch(&*material(password.as_bytes(), salt, kdf)?))
}

/// Why an EncString didn't open.
#[derive(Debug, PartialEq, Eq)]
enum Open {
    /// Not `2.<iv>|<ct>|<mac>` with a 16-byte IV and a 32-byte MAC.
    Malformed,
    /// The MAC doesn't hold (the wrong key), or the padding is off.
    Refused,
}

fn open(enc: &str, key: &Key) -> Result<Zeroizing<Vec<u8>>, Open> {
    let rest = enc.trim().strip_prefix("2.").ok_or(Open::Malformed)?;
    let parts: Vec<&str> = rest.split('|').collect();
    let [iv, ct, mac] = parts.as_slice() else { return Err(Open::Malformed) };
    let iv = B64.decode(iv).map_err(|_| Open::Malformed)?;
    let ct = B64.decode(ct).map_err(|_| Open::Malformed)?;
    let mac = B64.decode(mac).map_err(|_| Open::Malformed)?;
    if iv.len() != 16 || mac.len() != 32 || ct.is_empty() || ct.len() % 16 != 0 {
        return Err(Open::Malformed);
    }
    let mut check = HmacSha256::new_from_slice(&key.mac[..]).expect("HMAC takes a key of any length");
    check.update(&iv);
    check.update(&ct);
    check.verify_slice(&mac).map_err(|_| Open::Refused)?;
    let cipher = cbc::Decryptor::<Aes256>::new_from_slices(&key.enc[..], &iv).map_err(|_| Open::Malformed)?;
    cipher.decrypt_padded_vec_mut::<Pkcs7>(&ct).map(Zeroizing::new).map_err(|_| Open::Refused)
}

fn seal(plain: &[u8], key: &Key, iv: [u8; 16]) -> String {
    let cipher = cbc::Encryptor::<Aes256>::new_from_slices(&key.enc[..], &iv).expect("32-byte key, 16-byte IV");
    let ct = cipher.encrypt_padded_vec_mut::<Pkcs7>(plain);
    let mut mac = HmacSha256::new_from_slice(&key.mac[..]).expect("HMAC takes a key of any length");
    mac.update(&iv);
    mac.update(&ct);
    format!("2.{}|{}|{}", B64.encode(iv), B64.encode(&ct), B64.encode(mac.finalize().into_bytes()))
}

/// Writes a password-protected export the way Bitwarden does — for tests and fixtures, which
/// need a file this reader didn't make up its own mind about. The salt and both IVs are given,
/// not drawn at random, so it must never write a real export.
#[doc(hidden)]
pub fn protect(plain_json: &str, password: &str, salt: &str, kdf: Kdf, ivs: [[u8; 16]; 2]) -> Result<String, String> {
    let key = derive(password, salt, kdf).map_err(|_| "those KDF settings aren't usable".to_string())?;
    let (kdf_type, iterations, memory, parallelism) = match kdf {
        Kdf::Pbkdf2 { iterations } => (0, iterations, None, None),
        Kdf::Argon2id { iterations, memory_mib, parallelism } => (1, iterations, Some(memory_mib), Some(parallelism)),
    };
    let doc = serde_json::json!({
        "encrypted": true,
        "passwordProtected": true,
        "salt": salt,
        "kdfType": kdf_type,
        "kdfIterations": iterations,
        "kdfMemory": memory,
        "kdfParallelism": parallelism,
        "encKeyValidation_DO_NOT_EDIT": seal(b"5c4a0c58-55a4-4ff3-9a0b-9a1e2b3c4d5e", &key, ivs[0]),
        "data": seal(plain_json.as_bytes(), &key, ivs[1]),
    });
    serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())
}

// MARK: - the file

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Export {
    encrypted: Option<bool>,
    password_protected: Option<bool>,
    salt: Option<String>,
    kdf_type: Option<serde_json::Value>,
    kdf_iterations: Option<serde_json::Value>,
    kdf_memory: Option<serde_json::Value>,
    kdf_parallelism: Option<serde_json::Value>,
    #[serde(rename = "encKeyValidation_DO_NOT_EDIT")]
    enc_key_validation: Option<String>,
    data: Option<String>,
    #[serde(default)]
    items: Option<Vec<Item>>,
}

#[derive(Deserialize)]
struct Item {
    #[serde(rename = "type")]
    kind: Option<u64>,
    name: Option<String>,
    login: Option<Login>,
}

#[derive(Deserialize)]
struct Login {
    username: Option<String>,
    password: Option<String>,
    totp: Option<String>,
    uris: Option<Vec<Uri>>,
}

/// Whatever secret wasn't taken out (a skipped item's) is wiped, not just freed.
impl Drop for Login {
    fn drop(&mut self) {
        self.password.zeroize();
        self.totp.zeroize();
    }
}

#[derive(Deserialize)]
struct Uri {
    uri: Option<String>,
}

/// Reads a Bitwarden JSON export; `password` opens a password-protected one.
pub fn parse_json(text: &str, password: Option<&str>) -> Parsed {
    let Ok(export) = serde_json::from_str::<Export>(text) else {
        return Parsed::refusal(None, sentences::NOT_EXPORT_JSON);
    };
    if export.encrypted == Some(true) {
        if export.password_protected != Some(true) {
            return Parsed::refusal(Some(Format::BitwardenJson), sentences::ACCOUNT_LOCKED);
        }
        return protected(&export, password);
    }
    match export.items {
        Some(items) => logins(items),
        None => Parsed::refusal(None, sentences::NOT_EXPORT_JSON),
    }
}

fn number(v: &Option<serde_json::Value>) -> Option<u32> {
    v.as_ref()?.as_u64().and_then(|n| u32::try_from(n).ok())
}

fn protected(export: &Export, password: Option<&str>) -> Parsed {
    let format = Some(Format::BitwardenJson);
    let bad = || Parsed::refusal(format, sentences::BAD_PROTECTION);
    let (Some(salt), Some(validation), Some(data)) = (&export.salt, &export.enc_key_validation, &export.data) else {
        return bad();
    };
    let kdf = match number(&export.kdf_type) {
        Some(0) => number(&export.kdf_iterations).map(|iterations| Kdf::Pbkdf2 { iterations }),
        Some(1) => {
            match (number(&export.kdf_iterations), number(&export.kdf_memory), number(&export.kdf_parallelism)) {
                (Some(iterations), Some(memory_mib), Some(parallelism)) => {
                    Some(Kdf::Argon2id { iterations, memory_mib, parallelism })
                }
                _ => None,
            }
        }
        _ => None,
    };
    let Some(kdf) = kdf.and_then(Kdf::checked) else { return bad() };
    if salt.is_empty() {
        return bad();
    }
    let Some(password) = password.filter(|p| !p.trim().is_empty()) else {
        return Parsed {
            format,
            refused: Some(sentences::NEEDS_PASSWORD.into()),
            needs_password: true,
            ..Parsed::default()
        };
    };
    let Ok(key) = derive(password, salt, kdf) else { return bad() };
    match open(validation, &key) {
        Ok(_) => {}
        Err(Open::Malformed) => return bad(),
        Err(Open::Refused) => {
            return Parsed {
                format,
                refused: Some(sentences::WRONG_PASSWORD.into()),
                needs_password: true,
                ..Parsed::default()
            }
        }
    }
    let Ok(plain) = open(data, &key) else {
        return Parsed::refusal(format, sentences::DAMAGED_EXPORT);
    };
    let Ok(plain) = std::str::from_utf8(&plain) else {
        return Parsed::refusal(format, sentences::DAMAGED_EXPORT);
    };
    match serde_json::from_str::<Export>(plain) {
        Ok(inner) if inner.encrypted != Some(true) && inner.items.is_some() => logins(inner.items.unwrap_or_default()),
        _ => Parsed::refusal(format, sentences::DAMAGED_EXPORT),
    }
}

/// Type 1 items are logins; the rest (notes, cards, identities, keys) are counted as skipped.
fn logins(items: Vec<Item>) -> Parsed {
    let mut out = Parsed { format: Some(Format::BitwardenJson), ..Parsed::default() };
    for item in items {
        match login(item) {
            Some(login) => out.keep(login),
            None => out.skipped += 1,
        }
    }
    out
}

fn login(mut item: Item) -> Option<ImportedLogin> {
    if item.kind != Some(1) {
        return None;
    }
    let login = item.login.as_mut()?;
    let password = Zeroizing::new(login.password.take().unwrap_or_default());
    let totp = login.totp.take().map(Zeroizing::new).filter(|t| !t.trim().is_empty());
    let (url, host) = login
        .uris
        .iter()
        .flatten()
        .filter_map(|u| u.uri.as_deref())
        .map(|u| (u.trim().to_string(), super::web_host(u)))
        .find(|(_, h)| !h.is_empty())?;
    if password.is_empty() {
        return None;
    }
    let name = item.name.take().map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    Some(ImportedLogin {
        name: name.unwrap_or_else(|| host.clone()),
        url,
        host,
        username: login.username.take().unwrap_or_default().trim().to_string(),
        password,
        totp: totp.map(|t| Zeroizing::new(t.trim().to_string())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAIN: &str = r#"{"encrypted":false,"folders":[],"items":[
        {"type":1,"name":"Example","login":{"username":"ada@example.com","password":"correct-horse-1","totp":null,
         "uris":[{"uri":"https://example.com/login","match":null}]}},
        {"type":2,"name":"A note","notes":"hello"}]}"#;

    fn hex32(s: &str) -> [u8; 32] {
        hex::decode(s).unwrap().try_into().unwrap()
    }

    /// RFC 7914 §11 (scrypt's paper) lists PBKDF2-HMAC-SHA256 vectors: P="passwd", S="salt",
    /// c=1, and P="Password", S="NaCl", c=80000 (first 32 bytes of the 64 shown).
    #[test]
    fn pbkdf2_matches_rfc_7914() {
        assert_eq!(
            *pbkdf2_sha256(b"passwd", b"salt", 1),
            hex32("55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc")
        );
        assert_eq!(
            *pbkdf2_sha256(b"Password", b"NaCl", 80000),
            hex32("4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56")
        );
    }

    /// Bitwarden SDK `bitwarden-crypto/src/keys/utils.rs` `test_stretch_kdf_key`.
    #[test]
    fn stretch_matches_bitwardens_sdk() {
        let material = [
            31, 79, 104, 226, 150, 71, 177, 90, 194, 80, 172, 209, 17, 129, 132, 81, 138, 167, 69, 167, 254, 149, 2,
            27, 39, 197, 64, 42, 22, 195, 86, 75,
        ];
        let key = stretch(&material);
        assert_eq!(
            *key.enc,
            [
                111, 31, 178, 45, 238, 152, 37, 114, 143, 215, 124, 83, 135, 173, 195, 23, 142, 134, 120, 249, 61, 132,
                163, 182, 113, 197, 189, 204, 188, 21, 237, 96
            ]
        );
        assert_eq!(
            *key.mac,
            [
                221, 127, 206, 234, 101, 27, 202, 38, 86, 52, 34, 28, 78, 28, 185, 16, 48, 61, 127, 166, 209, 247, 194,
                87, 232, 26, 48, 85, 193, 249, 179, 155
            ]
        );
    }

    /// Bitwarden SDK `master_key.rs` `test_password_hash_pbkdf2`: the server hash of the key
    /// material is PBKDF2(material, password, 1), so it pins the material itself.
    #[test]
    fn pbkdf2_material_matches_bitwardens_sdk() {
        let m = material(b"asdfasdf", "test@bitwarden.com", Kdf::Pbkdf2 { iterations: 100_000 }).unwrap();
        let hash = pbkdf2_sha256(&m[..], b"asdfasdf", 1);
        assert_eq!(B64.encode(*hash), "wmyadRMyBZOH7P/a/ucTCbSghKgdzDpPqUnu/DAVtSw=");
    }

    /// Bitwarden SDK `master_key.rs` `test_password_hash_argon2id`: pins Argon2id with the
    /// SHA-256 of the salt.
    #[test]
    fn argon2_material_matches_bitwardens_sdk() {
        let kdf = Kdf::Argon2id { iterations: 4, memory_mib: 32, parallelism: 2 };
        let m = material(b"asdfasdf", "test_salt", kdf).unwrap();
        let hash = pbkdf2_sha256(&m[..], b"asdfasdf", 1);
        assert_eq!(B64.encode(*hash), "PR6UjYmjmppTYcdyTiNbAhPJuQQOmynKbdEl1oyi/iQ=");
    }

    #[test]
    fn a_protected_export_round_trips_with_pbkdf2_and_argon2() {
        for kdf in [Kdf::Pbkdf2 { iterations: 5000 }, Kdf::Argon2id { iterations: 2, memory_mib: 16, parallelism: 1 }] {
            let file = protect(PLAIN, "correct-horse-1", "c2FsdHNhbHRzYWx0c2FsdA==", kdf, [[1; 16], [2; 16]]).unwrap();
            let p = parse_json(&file, Some("correct-horse-1"));
            assert_eq!(p.refused, None, "{kdf:?}");
            assert_eq!((p.logins.len(), p.skipped), (1, 1));
            assert_eq!(p.logins[0].host, "example.com");
            assert!(*p.logins[0].password == "correct-horse-1", "the password didn't come back intact");
        }
    }

    #[test]
    fn the_wrong_or_no_password_asks_for_one() {
        let file = protect(PLAIN, "correct-horse-1", "c2FsdA==", Kdf::Pbkdf2 { iterations: 1000 }, [[3; 16], [4; 16]])
            .unwrap();
        let none = parse_json(&file, None);
        assert!(none.needs_password);
        assert_eq!(none.refused.as_deref(), Some(sentences::NEEDS_PASSWORD));
        let blank = parse_json(&file, Some("  "));
        assert_eq!(blank.refused.as_deref(), Some(sentences::NEEDS_PASSWORD));
        let wrong = parse_json(&file, Some("wrong-staple-2"));
        assert!(wrong.needs_password);
        assert_eq!(wrong.refused.as_deref(), Some(sentences::WRONG_PASSWORD));
        assert!(wrong.logins.is_empty());
    }

    #[test]
    fn a_tampered_ciphertext_is_refused() {
        let file = protect(PLAIN, "correct-horse-1", "c2FsdA==", Kdf::Pbkdf2 { iterations: 1000 }, [[5; 16], [6; 16]])
            .unwrap();
        let mut doc: serde_json::Value = serde_json::from_str(&file).unwrap();
        let data = doc["data"].as_str().unwrap().to_string();
        let mut parts: Vec<String> = data.split('|').map(str::to_string).collect();
        let mut ct = B64.decode(&parts[1]).unwrap();
        ct[0] ^= 1;
        parts[1] = B64.encode(ct);
        doc["data"] = parts.join("|").into();
        let p = parse_json(&doc.to_string(), Some("correct-horse-1"));
        assert_eq!(p.refused.as_deref(), Some(sentences::DAMAGED_EXPORT));
    }

    #[test]
    fn unusable_kdf_settings_are_refused_before_any_work() {
        for (t, i, m, p) in [(0, 0, 0, 0), (0, 2_000_000_000, 0, 0), (1, 3, 100_000, 4), (7, 1, 1, 1)] {
            let doc = serde_json::json!({"encrypted": true, "passwordProtected": true, "salt": "c2FsdA==",
                "kdfType": t, "kdfIterations": i, "kdfMemory": m, "kdfParallelism": p,
                "encKeyValidation_DO_NOT_EDIT": "2.AAAAAAAAAAAAAAAAAAAAAA==|AAAAAAAAAAAAAAAAAAAAAA==|AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
                "data": "2.x|y|z"});
            let parsed = parse_json(&doc.to_string(), Some("correct-horse-1"));
            assert_eq!(parsed.refused.as_deref(), Some(sentences::BAD_PROTECTION), "{t} {i} {m} {p}");
        }
    }

    #[test]
    fn an_account_locked_export_is_refused() {
        let doc = r#"{"encrypted": true, "encKeyValidation_DO_NOT_EDIT": "2.a|b|c", "folders": [], "items": []}"#;
        let p = parse_json(doc, Some("correct-horse-1"));
        assert_eq!(p.refused.as_deref(), Some(sentences::ACCOUNT_LOCKED));
        assert!(!p.needs_password);
    }

    #[test]
    fn logins_need_a_site_and_a_password() {
        let doc = r#"{"encrypted":false,"items":[
            {"type":1,"name":"","login":{"username":"ada","password":"correct-horse-1","uris":[{"uri":"androidapp://x"},{"uri":"example.org"}]}},
            {"type":1,"name":"No uris","login":{"username":"ada","password":"correct-horse-1","uris":null}},
            {"type":1,"name":"No password","login":{"username":"ada","password":"","uris":[{"uri":"https://example.com"}]}},
            {"type":1,"name":"Code","login":{"username":"ada","password":"correct-horse-2","totp":"otpauth://totp/x?secret=JBSWY3DPEHPK3PXP","uris":[{"uri":"https://example.net"}]}},
            {"type":3,"name":"Card","card":{"number":"4111111111111111"}}]}"#;
        let p = parse_json(doc, None);
        assert_eq!((p.logins.len(), p.skipped, p.with_codes), (2, 3, 1));
        assert_eq!(p.logins[0].host, "example.org");
        assert_eq!(p.logins[0].name, "example.org", "an empty name falls back to the host");
        assert_eq!(p.logins[1].name, "Code");
    }

    /// KeePassXC's test data (`tests/data/bitwarden_encrypted_export.json` and
    /// `bitwarden_encrypted_argon2id_export.json`, both made by Bitwarden, file password "a").
    /// Not vendored (KeePassXC is GPL); run with
    /// `OMEGA_VAULT_BW_VECTORS=<dir holding them> cargo test -p omega-vault -- --ignored`.
    #[test]
    #[ignore]
    fn opens_exports_bitwarden_made() {
        let dir = std::env::var("OMEGA_VAULT_BW_VECTORS").expect("OMEGA_VAULT_BW_VECTORS");
        for name in ["bitwarden_encrypted_export.json", "bitwarden_encrypted_argon2id_export.json"] {
            let text = std::fs::read_to_string(std::path::Path::new(&dir).join(name)).unwrap();
            let wrong = parse_json(&text, Some("b"));
            assert_eq!(wrong.refused.as_deref(), Some(sentences::WRONG_PASSWORD), "{name}");
            let p = parse_json(&text, Some("a"));
            assert_eq!(p.refused, None, "{name}");
            assert!(!p.logins.is_empty() || p.skipped > 0, "{name} opened but held nothing");
            eprintln!("{name}: {} logins, {} skipped", p.logins.len(), p.skipped);
        }
    }
}
