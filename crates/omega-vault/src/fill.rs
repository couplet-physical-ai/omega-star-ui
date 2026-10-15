//! The page side: the scripts that watch a page for sign-in forms (`js/detect.js`) and fill one
//! (`js/fill.js`), and how Rust builds them. A fill evaluates `fill.js` with the values in the
//! target webview and reads back a report that never carries a value; the values live only in
//! the script string (zeroized after) and in the fields they go into.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use crate::model::{CardValues, IdentityValues};

/// Watches a page and reports focus / submit / formGone through `post(event)`.
pub const DETECT_JS: &str = include_str!("../js/detect.js");
/// Fills (or probes) a page: `(spec) => report`.
pub const FILL_JS: &str = include_str!("../js/fill.js");

/// The command a live web tab's watcher posts to (an inlined Tauri plugin in the app).
pub const PAGE_EVENT_COMMAND: &str = "plugin:omega-vault|page_event";

/// What to put in: borrowed values, serialised once into a zeroized script.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FillSpec<'a> {
    pub kind: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub otp: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card: Option<&'a CardValues>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identity: Option<&'a IdentityValues>,
    pub submit: bool,
}

/// What a fill came to. Never a value.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FillReport {
    #[serde(default)]
    pub filled: u32,
    #[serde(default)]
    pub fields: Vec<String>,
    #[serde(default)]
    pub submitted: bool,
    #[serde(default)]
    pub site: String,
    #[serde(default)]
    pub error: Option<String>,
}

/// What a page offers (the `probe` kind).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    #[serde(default)]
    pub site: String,
    #[serde(default)]
    pub has_password: bool,
    #[serde(default)]
    pub has_username: bool,
    #[serde(default)]
    pub has_otp: bool,
    #[serde(default)]
    pub has_card: bool,
    #[serde(default)]
    pub has_identity: bool,
}

fn wrap(arg_json: &str) -> String {
    // `fill.js` is an expression ending in `);` with comments before it: bind it, then call.
    format!("(function(){{var omegaVaultFill = {FILL_JS}\n;return JSON.stringify(omegaVaultFill({arg_json}));}})()")
}

/// The script that fills `spec` (zeroized when dropped).
pub fn fill_script(spec: &FillSpec<'_>) -> Zeroizing<String> {
    let json = Zeroizing::new(serde_json::to_string(spec).unwrap_or_else(|_| "{}".into()));
    Zeroizing::new(wrap(&json))
}

/// The script that asks a page what it offers.
pub fn probe_script() -> String {
    wrap("{\"kind\":\"probe\"}")
}

/// The watcher for a live web tab: `DETECT_JS` posting to [`PAGE_EVENT_COMMAND`]. Add it with
/// `WebviewBuilder::initialization_script`.
pub fn web_init_script() -> String {
    format!(
        "(function(){{var w = {DETECT_JS}\n;w(function(e){{try{{var t=window.__TAURI_INTERNALS__;if(t&&t.invoke)t.invoke({cmd:?},{{args:e}}).catch(function(){{}});}}catch(_){{}}}});}})();",
        cmd = PAGE_EVENT_COMMAND
    )
}

/// The value an evaluation handed back: the JSON the script stringified (webviews hand it
/// over as a JSON string of that string, or as the string itself).
pub fn parse_result<T: for<'de> Deserialize<'de> + Default>(raw: &str) -> T {
    let v: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    let v = match v {
        Value::String(s) => serde_json::from_str(&s).unwrap_or(Value::Null),
        other => other,
    };
    serde_json::from_value(v).unwrap_or_default()
}

/// A page event, as the watcher posts it.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PageEvent {
    Load {
        #[serde(default)]
        site: String,
    },
    Focus {
        field: String,
        #[serde(default)]
        site: String,
        #[serde(default)]
        hint: String,
        #[serde(default)]
        rect: Option<Rect>,
    },
    Blur,
    Submit {
        #[serde(default)]
        site: String,
        #[serde(default)]
        username: String,
        #[serde(default)]
        password: Zeroizing<String>,
    },
    FormGone {
        #[serde(default)]
        site: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_carry_values_only_where_asked() {
        let spec = FillSpec { kind: "login", username: Some("me@x.com"), password: Some("pw\"</script>"), submit: true, ..Default::default() };
        let s = fill_script(&spec);
        assert!(s.contains("\"password\":\"pw\\\"</script>\""), "JSON-escaped");
        assert!(s.starts_with("(function(){var omegaVaultFill = "));
        assert!(!probe_script().contains("password\":"));
        assert!(web_init_script().contains("plugin:omega-vault|page_event"));
    }

    #[test]
    fn results_and_events() {
        let r: FillReport = parse_result("\"{\\\"filled\\\":2,\\\"fields\\\":[\\\"username\\\",\\\"password\\\"],\\\"submitted\\\":true,\\\"site\\\":\\\"example.com\\\"}\"");
        assert_eq!(r.filled, 2);
        let r: FillReport = parse_result("{\"filled\":1}");
        assert_eq!(r.filled, 1);
        let r: FillReport = parse_result("not json");
        assert_eq!(r, FillReport::default());
        let e: PageEvent = serde_json::from_str(r#"{"type":"focus","field":"password","site":"example.com","rect":{"x":1,"y":2,"w":3,"h":4}}"#).unwrap();
        assert!(matches!(e, PageEvent::Focus { ref field, .. } if field == "password"));
        let e: PageEvent = serde_json::from_str(r#"{"type":"submit","site":"example.com","username":"u","password":"p"}"#).unwrap();
        assert!(matches!(e, PageEvent::Submit { ref password, .. } if password.as_str() == "p"));
        assert!(serde_json::from_str::<PageEvent>(r#"{"type":"formGone"}"#).is_ok());
    }
}
