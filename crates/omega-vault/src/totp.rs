//! Time-based one-time codes from a stored seed, as Bitwarden and 1Password keep them: an
//! `otpauth://totp/...?secret=...&digits=6&period=30&algorithm=SHA1` URI, or the bare base32
//! secret (Copper's TOTP.swift). `None` for anything this does not understand (Steam codes,
//! HOTP), so the caller can ask the CLI instead.

use hmac::{Hmac, Mac};
use url::Url;
use zeroize::Zeroizing;

/// The code for `seed` at `unix_seconds`.
pub fn code(seed: &str, unix_seconds: u64) -> Option<Zeroizing<String>> {
    let mut secret = Zeroizing::new(seed.trim().to_string());
    let mut digits: u32 = 6;
    let mut period: u64 = 30;
    let mut algorithm = String::from("SHA1");
    let lower = secret.to_ascii_lowercase();
    if lower.starts_with("otpauth://") {
        let url = Url::parse(&secret).ok()?;
        if !url.host_str().is_some_and(|h| h.eq_ignore_ascii_case("totp")) {
            return None;
        }
        let mut found: Option<Zeroizing<String>> = None;
        for (k, v) in url.query_pairs() {
            match k.to_ascii_lowercase().as_str() {
                "secret" => found = Some(Zeroizing::new(v.into_owned())),
                "digits" => digits = v.parse().unwrap_or(digits),
                "period" => period = v.parse().unwrap_or(period),
                "algorithm" => algorithm = v.to_ascii_uppercase(),
                _ => {}
            }
        }
        secret = found?;
    } else if lower.starts_with("steam://") {
        return None;
    }
    if !(6..=8).contains(&digits) || period == 0 {
        return None;
    }
    let key = Zeroizing::new(base32(&secret)?);
    if key.is_empty() {
        return None;
    }
    let counter = (unix_seconds / period).to_be_bytes();
    let mac: Vec<u8> = match algorithm.as_str() {
        "SHA1" => hmac_of::<Hmac<sha1::Sha1>>(&key, &counter)?,
        "SHA256" => hmac_of::<Hmac<sha2::Sha256>>(&key, &counter)?,
        "SHA512" => hmac_of::<Hmac<sha2::Sha512>>(&key, &counter)?,
        _ => return None,
    };
    let offset = (mac[mac.len() - 1] & 0x0f) as usize;
    let binary = (u32::from(mac[offset] & 0x7f) << 24)
        | (u32::from(mac[offset + 1]) << 16)
        | (u32::from(mac[offset + 2]) << 8)
        | u32::from(mac[offset + 3]);
    let value = binary % 10u32.pow(digits);
    Some(Zeroizing::new(format!("{value:0width$}", width = digits as usize)))
}

/// The code right now.
pub fn now(seed: &str) -> Option<Zeroizing<String>> {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    code(seed, t)
}

fn hmac_of<M: Mac + hmac::digest::KeyInit>(key: &[u8], msg: &[u8]) -> Option<Vec<u8>> {
    let mut m = <M as hmac::digest::KeyInit>::new_from_slice(key).ok()?;
    m.update(msg);
    Some(m.finalize().into_bytes().to_vec())
}

fn base32(text: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut bits = 0u32;
    let mut buffer = 0u32;
    let mut out = Vec::new();
    for c in text.chars() {
        let c = c.to_ascii_uppercase();
        if c == '=' || c == ' ' || c == '-' {
            continue;
        }
        let v = ALPHABET.iter().position(|&a| a as char == c)? as u32;
        buffer = (buffer << 5) | v;
        bits += 5;
        if bits >= 8 {
            out.push(((buffer >> (bits - 8)) & 0xff) as u8);
            bits -= 8;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    // RFC 6238 test vectors (the ASCII seeds, base32-encoded).
    const SHA1_SEED: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"

    #[test]
    fn rfc6238_vectors() {
        let at = |seed: &str, t: u64| code(seed, t).map(|c| c.to_string());
        let uri = format!("otpauth://totp/x?secret={SHA1_SEED}&digits=8");
        assert_eq!(at(&uri, 59).as_deref(), Some("94287082"));
        assert_eq!(at(&uri, 1111111109).as_deref(), Some("07081804"));
        assert_eq!(at(&uri, 20000000000).as_deref(), Some("65353130"));
        // SHA256: "12345678901234567890123456789012"
        let s256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
        assert_eq!(at(&format!("otpauth://totp/x?secret={s256}&digits=8&algorithm=SHA256"), 59).as_deref(), Some("46119246"));
        // A bare seed, six digits.
        assert_eq!(at(SHA1_SEED, 59).as_deref(), Some("287082"));
        assert_eq!(at("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59).as_deref(), Some("287082"), "spaces and case");
    }

    #[test]
    fn what_it_does_not_understand() {
        assert!(code("steam://ABCDEF", 59).is_none());
        assert!(code("otpauth://hotp/x?secret=GEZDGNBV", 59).is_none());
        assert!(code("not base32 !!", 59).is_none());
        assert!(code("otpauth://totp/x?secret=GEZDGNBV&digits=12", 59).is_none());
        assert!(code("", 59).is_none());
    }
}
