//! The pure half of the desktop's two outside connections (`omegastar_request` and
//! `site_ems_request` in client/app/src-tauri/src/connections.rs): which paths may be called, how a
//! base URL and a path are joined, and how a failed call becomes one error shape the page shows,
//! `{status, code, message, hint}`. No I/O here, so it is tested without a server.
//!
//! Error bodies understood:
//! * Omegastar: `{"error": {"code", "message", "hint"}}`.
//! * site-controller (FastAPI): `{"detail": "text"}`, `{"detail": {"code"?, "message"?, "hint"?}}`
//!   or a 422 validation list `{"detail": [{"loc": [...], "msg": "..."}]}`.
//! * anything else: the status line and a hint for that status.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Which outside service a call goes to (it picks the hints).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Service {
    Omegastar,
    SiteEms,
}

impl Service {
    pub fn name(self) -> &'static str {
        match self {
            Service::Omegastar => "Omegastar",
            Service::SiteEms => "the site EMS",
        }
    }
}

/// A failed call, as the Commission page shows it. `status` is the HTTP status, or 0 when no
/// response came back (not configured, timeout, unreachable, TLS).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ConnectError {
    pub status: u16,
    pub code: String,
    pub message: String,
    pub hint: String,
    /// The server's error body, when there was one (for the page's Payload view).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<Value>,
    /// How long the call took, in ms.
    pub ms: u64,
}

impl ConnectError {
    pub fn new(status: u16, code: &str, message: impl Into<String>, hint: impl Into<String>) -> ConnectError {
        ConnectError { status, code: code.into(), message: message.into(), hint: hint.into(), body: None, ms: 0 }
    }
}

impl std::fmt::Display for ConnectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

pub const METHODS: [&str; 5] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/// The method, upper-cased, if it is one we send.
pub fn method(m: &str) -> Result<String, ConnectError> {
    let up = m.trim().to_ascii_uppercase();
    if METHODS.contains(&up.as_str()) {
        Ok(up)
    } else {
        Err(ConnectError::new(0, "bad_request", format!("{m:?} isn't a method we send"), format!("Use one of {}.", METHODS.join(", "))))
    }
}

/// A path we may call: `/api/v1/…` (with an optional query), no `..`, no scheme or fragment,
/// no whitespace or control characters. The connections never reach anything but the API.
pub fn api_path(path: &str) -> Result<&str, ConnectError> {
    let bad = |why: &str| {
        Err(ConnectError::new(
            0,
            "bad_request",
            format!("{path:?} {why}"),
            "Paths start with /api/v1/ and stay under it, e.g. /api/v1/p3/resolve?qr=….",
        ))
    };
    if !path.starts_with("/api/v1/") {
        return bad("isn't under /api/v1/");
    }
    let route = path.split('?').next().unwrap_or("");
    if route.split('/').any(|seg| seg == ".." || seg == ".") {
        return bad("has a . or .. segment");
    }
    if route.contains("://") || path.contains('#') || path.contains('\\') {
        return bad("has a scheme, fragment or backslash");
    }
    if path.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return bad("has whitespace or control characters");
    }
    Ok(path)
}

/// `base` (no trailing slash needed) + an [`api_path`]. `https://h/site-api` + `/api/v1/x` →
/// `https://h/site-api/api/v1/x`.
pub fn join(base: &str, path: &str) -> Result<String, ConnectError> {
    let path = api_path(path)?;
    let base = base.trim().trim_end_matches('/');
    if !crate::settings::valid_url(base) {
        return Err(ConnectError::new(0, "not_configured", format!("{base:?} isn't an http(s) URL"), "Set the URL in Settings › Connections."));
    }
    if base.contains('?') || base.contains('#') {
        return Err(ConnectError::new(0, "not_configured", format!("{base:?} has a query or fragment"), "Set a plain base URL in Settings › Connections."));
    }
    Ok(format!("{base}{path}"))
}

fn text(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// What to do about a status, when the server didn't say.
pub fn default_hint(service: Service, status: u16) -> &'static str {
    match (service, status) {
        (Service::Omegastar, 401) => "Omegastar refused the key. Paste a fresh os_… key in Settings › Connections (mint one at omegastar.exowatt.com/keys).",
        (Service::SiteEms, 401) => "The site EMS refused the sign-in. Check the email and password (or the exwk_ key) in Settings › Connections.",
        (Service::Omegastar, 403) => "The key works but may not do this. Ask an Omegastar admin for deploy access.",
        (Service::SiteEms, 403) => "This site user may not enroll systems. Use an admin or an engineer login on the site.",
        (_, 404) => "Not found. Check the QR and that the unit has a provisioning in Omegastar.",
        (_, 409) => "It conflicts with what the server already has. Read the message, fix the record, then Retry.",
        (_, 422) => "The server couldn't accept the document. Check the provisioning's fields in Omegastar.",
        (_, 429) => "Rate limited. Wait a moment, then Retry.",
        (_, s) if s >= 500 => "The server failed. Retry; it is safe, every step is idempotent.",
        _ => "Retry; it is safe, every step is idempotent.",
    }
}

fn code_for(status: u16) -> &'static str {
    match status {
        400 => "bad_request",
        401 => "unauthorized",
        403 => "forbidden",
        404 => "not_found",
        409 => "conflict",
        422 => "unprocessable",
        429 => "rate_limited",
        s if s >= 500 => "server_error",
        _ => "http_error",
    }
}

/// A non-2xx answer as a [`ConnectError`], from whatever error body the server sent.
pub fn error_from_response(service: Service, status: u16, body: Option<Value>) -> ConnectError {
    let mut code: Option<String> = None;
    let mut message: Option<String> = None;
    let mut hint: Option<String> = None;
    if let Some(b) = &body {
        // Omegastar: {"error": {code, message, hint}}; a bare {code, message, hint} too.
        let obj = b.get("error").filter(|e| e.is_object()).unwrap_or(b);
        code = text(obj.get("code"));
        message = text(obj.get("message"));
        hint = text(obj.get("hint"));
        if message.is_none() {
            message = text(b.get("error")); // {"error": "text"}
        }
        match b.get("detail") {
            Some(Value::String(d)) => message = message.or_else(|| Some(d.trim().to_string()).filter(|d| !d.is_empty())),
            Some(d @ Value::Object(_)) => {
                code = code.or_else(|| text(d.get("code")));
                message = message.or_else(|| text(d.get("message")).or_else(|| text(d.get("detail"))));
                hint = hint.or_else(|| text(d.get("hint")));
            }
            Some(Value::Array(items)) => {
                let parts: Vec<String> = items
                    .iter()
                    .filter_map(|i| {
                        let msg = text(i.get("msg"))?;
                        let loc = i
                            .get("loc")
                            .and_then(Value::as_array)
                            .map(|l| l.iter().map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).collect::<Vec<_>>().join("."));
                        Some(match loc {
                            Some(l) if !l.is_empty() => format!("{l}: {msg}"),
                            _ => msg,
                        })
                    })
                    .collect();
                if !parts.is_empty() {
                    message = message.or_else(|| Some(parts.join("; ")));
                }
            }
            _ => {}
        }
        if message.is_none() {
            if let Some(s) = b.as_str() {
                let s = s.trim();
                if !s.is_empty() {
                    message = Some(s.chars().take(300).collect());
                }
            }
        }
    }
    ConnectError {
        status,
        code: code.unwrap_or_else(|| code_for(status).to_string()),
        message: message.unwrap_or_else(|| format!("{} answered {status}", service.name())),
        hint: hint.unwrap_or_else(|| default_hint(service, status).to_string()),
        body,
        ms: 0,
    }
}

/// A call that got no answer, classified from the transport's description of what went wrong.
/// `timeout` and `connect` come from the HTTP client; `detail` is its message.
pub fn transport_error(service: Service, timeout: bool, connect: bool, detail: &str) -> ConnectError {
    let d = detail.to_ascii_lowercase();
    let tls = ["certificate", "tls", "handshake", "unknownissuer", "invalid peer", "self signed", "self-signed"]
        .iter()
        .any(|w| d.contains(w));
    let (code, message, hint) = if timeout {
        ("timeout", format!("{} didn't answer in time", service.name()), match service {
            Service::Omegastar => "Check the network (Omegastar is only reachable from the office or VPN), then Retry.",
            Service::SiteEms => "Check that this machine can reach the site (office IP allowlist or the site LAN), then Retry.",
        })
    } else if tls {
        ("tls", format!("{} has a certificate this machine doesn't trust", service.name()), match service {
            Service::Omegastar => "Check the Omegastar URL in Settings › Connections.",
            Service::SiteEms => "Sites use their own CA. Turn on \"Accept the site's self-signed certificate\" in Settings › Connections, then Retry.",
        })
    } else if connect {
        ("unreachable", format!("Couldn't reach {}", service.name()), match service {
            Service::Omegastar => "Check the URL in Settings › Connections and that you're on the office network or VPN.",
            Service::SiteEms => "Check the site-EMS URL in Settings › Connections and that this machine can reach the site.",
        })
    } else {
        ("network", format!("The call to {} failed", service.name()), "Retry; it is safe, every step is idempotent.")
    };
    let mut e = ConnectError::new(0, code, message, hint);
    // The client's own words, never headers or secrets.
    e.body = Some(Value::String(detail.chars().take(300).collect()));
    e
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_api_paths() {
        assert!(api_path("/api/v1/p3/resolve?qr=exowatt://p3-v0-5-1-20261015-P3-SIM-0101").is_ok(), "a query may carry a URI");
        assert!(api_path("/api/v1/provisionings/0192/scan").is_ok());
        for bad in ["/api/v2/x", "api/v1/x", "/api/v1/../admin", "/api/v1/./x", "/api/v1/x#y", "/api/v1/x y", "//evil/api/v1/", "https://x/api/v1/", "/api/v1/a\\b", "/api/v1/a\nb"] {
            let e = api_path(bad).unwrap_err();
            assert_eq!(e.code, "bad_request", "{bad}");
        }
        assert_eq!(method("post").unwrap(), "POST");
        assert!(method("TRACE").is_err());
    }

    #[test]
    fn joins_bases_with_and_without_a_prefix() {
        assert_eq!(join("https://omegastar.exowatt.com/", "/api/v1/sites").unwrap(), "https://omegastar.exowatt.com/api/v1/sites");
        assert_eq!(join(" https://203.0.113.17/site-api ", "/api/v1/enrollments").unwrap(), "https://203.0.113.17/site-api/api/v1/enrollments");
        assert_eq!(join("ftp://x", "/api/v1/sites").unwrap_err().code, "not_configured");
        assert_eq!(join("https://x?y=1", "/api/v1/sites").unwrap_err().code, "not_configured");
        assert_eq!(join("https://x", "/admin").unwrap_err().code, "bad_request");
    }

    #[test]
    fn omegastar_errors_keep_code_message_hint() {
        let body = json!({"error": {"code": "not_found", "message": "no provisioning for serial P3-X", "hint": "Create one with POST /api/v1/provisionings."}});
        let e = error_from_response(Service::Omegastar, 404, Some(body.clone()));
        assert_eq!((e.status, e.code.as_str()), (404, "not_found"));
        assert_eq!(e.message, "no provisioning for serial P3-X");
        assert_eq!(e.hint, "Create one with POST /api/v1/provisionings.");
        assert_eq!(e.body, Some(body));
    }

    #[test]
    fn fastapi_errors_in_three_shapes() {
        let e = error_from_response(Service::SiteEms, 409, Some(json!({"detail": "host lh:4840 is owned by P3-QRSIM-0101"})));
        assert_eq!((e.code.as_str(), e.message.as_str()), ("conflict", "host lh:4840 is owned by P3-QRSIM-0101"));
        assert!(e.hint.contains("Retry"), "a default hint: {}", e.hint);
        let e = error_from_response(Service::SiteEms, 409, Some(json!({"detail": {"code": "wrong_site", "message": "for site-1, this is site-2", "hint": "Scan it at site-1."}})));
        assert_eq!((e.code.as_str(), e.hint.as_str()), ("wrong_site", "Scan it at site-1."));
        let e = error_from_response(Service::SiteEms, 422, Some(json!({"detail": [{"loc": ["body", "provisioning", "port"], "msg": "must be ≤ 65535"}]})));
        assert_eq!(e.message, "body.provisioning.port: must be ≤ 65535");
        assert_eq!(e.code, "unprocessable");
    }

    #[test]
    fn bare_statuses_get_a_hint() {
        let e = error_from_response(Service::SiteEms, 401, None);
        assert_eq!(e.code, "unauthorized");
        assert_eq!(e.message, "the site EMS answered 401");
        assert!(e.hint.contains("Settings › Connections"));
        let e = error_from_response(Service::Omegastar, 502, Some(json!("<html>bad gateway</html>")));
        assert_eq!(e.code, "server_error");
        assert!(e.hint.contains("idempotent"));
    }

    #[test]
    fn transport_failures_are_classified() {
        assert_eq!(transport_error(Service::SiteEms, true, false, "operation timed out").code, "timeout");
        let tls = transport_error(Service::SiteEms, false, true, "invalid peer certificate: UnknownIssuer");
        assert_eq!(tls.code, "tls");
        assert!(tls.hint.contains("self-signed"));
        assert_eq!(transport_error(Service::Omegastar, false, true, "dns error").code, "unreachable");
        assert_eq!(transport_error(Service::Omegastar, false, false, "body").code, "network");
    }
}
