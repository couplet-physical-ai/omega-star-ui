//! Version numbers as Omega Star, its releases (`v0.2.0`) and the cask (`0.2.0`, or
//! `0.2.0,1234` with a build after the comma) write them.

use std::cmp::Ordering;
use std::fmt;

/// `major.minor.patch` with an optional prerelease (`0.3.0-beta.1`). Build metadata (`+…`)
/// and anything after a comma are ignored.
#[derive(Debug, Clone)]
pub struct Version {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Option<String>,
}

impl Version {
    /// "0.2.0", "v0.2.0", " 0.2.0 ", "0.2" (patch 0), "0.2.0,1234", "0.3.0-beta.1".
    pub fn parse(s: &str) -> Option<Version> {
        let s = s.trim();
        let s = s.split(',').next().unwrap_or("").trim();
        let s = s.strip_prefix(['v', 'V']).unwrap_or(s);
        let s = s.split('+').next().unwrap_or("");
        let (core, pre) = match s.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (s, None),
        };
        let pre = match pre {
            Some(p) if p.is_empty() || p.split('.').any(str::is_empty) => return None,
            Some(p) => Some(p.to_string()),
            None => None,
        };
        let nums: Vec<&str> = core.split('.').collect();
        if !(2..=3).contains(&nums.len()) {
            return None;
        }
        let num = |i: usize| -> Option<u64> {
            match nums.get(i) {
                None => Some(0),
                Some(n) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => n.parse().ok(),
                Some(_) => None,
            }
        };
        Some(Version { major: num(0)?, minor: num(1)?, patch: num(2)?, pre })
    }
}

/// True when `latest` is a newer version than `current` (false if either doesn't parse).
pub fn is_newer(latest: &str, current: &str) -> bool {
    match (Version::parse(latest), Version::parse(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

fn cmp_pre(a: &str, b: &str) -> Ordering {
    let mut ai = a.split('.');
    let mut bi = b.split('.');
    loop {
        match (ai.next(), bi.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let o = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(x), Ok(y)) => x.cmp(&y),
                    _ => x.cmp(y),
                };
                if o != Ordering::Equal {
                    return o;
                }
            }
        }
    }
}

impl Ord for Version {
    fn cmp(&self, other: &Self) -> Ordering {
        let core = (self.major, self.minor, self.patch).cmp(&(other.major, other.minor, other.patch));
        if core != Ordering::Equal {
            return core;
        }
        // A prerelease comes before its release.
        match (&self.pre, &other.pre) {
            (None, None) => Ordering::Equal,
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (Some(a), Some(b)) => cmp_pre(a, b),
        }
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Version {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for Version {}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
        if let Some(p) = &self.pre {
            write!(f, "-{p}")?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap_or_else(|| panic!("{s} should parse"))
    }

    #[test]
    fn parses_the_shapes_we_see() {
        assert_eq!(v("0.2.0").to_string(), "0.2.0");
        assert_eq!(v("v0.2.0").to_string(), "0.2.0");
        assert_eq!(v(" 0.2.0 ").to_string(), "0.2.0");
        assert_eq!(v("0.2").to_string(), "0.2.0");
        assert_eq!(v("0.2.0,1234").to_string(), "0.2.0");
        assert_eq!(v("1.4.2+build.7").to_string(), "1.4.2");
        let b = v("0.3.0-beta.1");
        assert_eq!((b.major, b.minor, b.patch, b.pre.as_deref()), (0, 3, 0, Some("beta.1")));
        assert_eq!(b.to_string(), "0.3.0-beta.1");
    }

    #[test]
    fn refuses_garbage() {
        for s in ["", "latest", "1", "1.2.3.4", "1..2", "a.b.c", "1.2.x", "1.2.3-", "1.2.3-a..b", "-1.2.3", ","] {
            assert!(Version::parse(s).is_none(), "{s:?} should not parse");
        }
    }

    #[test]
    fn orders_releases_and_prereleases() {
        assert!(v("0.2.0") > v("0.1.9"));
        assert!(v("0.10.0") > v("0.9.0"));
        assert!(v("1.0.0") > v("0.99.99"));
        assert!(v("0.3.0-beta.1") < v("0.3.0"));
        assert!(v("0.3.0-beta.1") > v("0.2.9"));
        assert!(v("0.3.0-beta.2") < v("0.3.0-beta.10"));
        assert!(v("0.3.0-alpha") < v("0.3.0-beta"));
        assert!(v("0.3.0-beta") < v("0.3.0-beta.1"));
        assert_eq!(v("0.2"), v("0.2.0"));
        assert_eq!(v("v0.2.0,99"), v("0.2.0"));
    }

    #[test]
    fn is_newer_compares_or_says_no() {
        assert!(is_newer("0.2.0", "0.1.0"));
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("0.2.0,77", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.2.0"));
        assert!(!is_newer("0.3.0-beta.1", "0.3.0"));
        assert!(is_newer("0.3.0", "0.3.0-beta.1"));
        assert!(!is_newer("nonsense", "0.1.0"));
        assert!(!is_newer("0.2.0", ""));
    }
}
