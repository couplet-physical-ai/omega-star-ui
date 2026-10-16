// Fills a saved login, one-time code, card or identity into the page, in-process (Copper's
// fill scripts). Rust evaluates `(<this>)(<spec JSON>)` in the target webview and reads back
// the report; the values exist only in this call and in the fields they go into. The report
// never carries a value: only how many fields were filled, which kinds, and whether it
// submitted. Synchronous on purpose (webviews don't await a promise from an evaluation).
//
// spec: {kind: "login"|"otp"|"card"|"identity"|"probe", username?, password?, otp?, card?,
//        identity?, submit?: boolean}
(function (spec) {
  "use strict";
  var MARK = "data-omega-vault";

  function docs() {
    var out = [document];
    var frames = document.querySelectorAll("iframe, frame");
    for (var i = 0; i < frames.length; i++) {
      try {
        var d = frames[i].contentDocument;
        if (d && d.documentElement) out.push(d);
      } catch (e) {
        /* cross-origin: not ours to fill */
      }
    }
    return out;
  }

  function visible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.type === "hidden") return false;
    var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    var style = el.ownerDocument.defaultView.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    // jsdom lays nothing out; a real page with a 0×0 box hides the field.
    if (r && r.width === 0 && r.height === 0 && el.ownerDocument.defaultView.navigator.userAgent.indexOf("jsdom") < 0) return false;
    return true;
  }

  function inputs(sel) {
    var out = [];
    docs().forEach(function (d) {
      var list = d.querySelectorAll(sel);
      for (var i = 0; i < list.length; i++) if (visible(list[i])) out.push(list[i]);
    });
    return out;
  }

  function words(el) {
    return [el.name, el.id, el.getAttribute("autocomplete"), el.getAttribute("placeholder"), el.getAttribute("aria-label"), labelOf(el)]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  function labelOf(el) {
    if (el.id) {
      try {
        var l = el.ownerDocument.querySelector('label[for="' + el.id.replace(/["\\]/g, "\\$&") + '"]');
        if (l) return l.textContent || "";
      } catch (e) {}
    }
    var p = el.closest ? el.closest("label") : null;
    return p ? p.textContent || "" : "";
  }

  function set(el, value) {
    if (!el || value == null) return false;
    var proto = el instanceof el.ownerDocument.defaultView.HTMLTextAreaElement ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype : el.ownerDocument.defaultView.HTMLInputElement.prototype;
    if (el.tagName === "SELECT") {
      var v = String(value).toLowerCase();
      for (var i = 0; i < el.options.length; i++) {
        var o = el.options[i];
        if (o.value.toLowerCase() === v || o.text.trim().toLowerCase() === v) {
          el.value = o.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
      }
      return false;
    }
    try {
      el.focus();
    } catch (e) {}
    var desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, String(value));
    else el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function marked() {
    var all = [];
    docs().forEach(function (d) {
      var m = d.querySelector("[" + MARK + '="focus"]');
      if (m) all.push(m);
    });
    return all[0] || null;
  }

  var USERNAME = /user|login|email|e-mail|account|identifier|signin|sign-in/;
  function isUserField(el) {
    if (el.tagName !== "INPUT") return false;
    var t = (el.type || "text").toLowerCase();
    if (t === "email") return true;
    if (t !== "text" && t !== "tel") return false;
    var a = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (a.indexOf("username") >= 0 || a.indexOf("email") >= 0) return true;
    return USERNAME.test(words(el));
  }

  var OTP = /one-time|otp|totp|2fa|mfa|two-factor|verification|security code|passcode|\bcode\b|token/;
  function isOtpField(el) {
    if (el.tagName !== "INPUT") return false;
    var a = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (a === "one-time-code") return true;
    var t = (el.type || "text").toLowerCase();
    if (t !== "text" && t !== "tel" && t !== "number" && t !== "password") return false;
    return OTP.test(words(el));
  }

  // The username field for a password field: the closest text/email field before it, in its form.
  function userFor(pw) {
    var scope = pw ? pw.form || pw.ownerDocument : document;
    var list = Array.prototype.slice.call(scope.querySelectorAll("input")).filter(visible);
    var at = pw ? list.indexOf(pw) : list.length;
    for (var i = at - 1; i >= 0; i--) if (isUserField(list[i])) return list[i];
    for (var j = at - 1; j >= 0; j--) {
      var t = (list[j].type || "text").toLowerCase();
      if (t === "text" || t === "email") return list[j];
    }
    return null;
  }

  function submit(el) {
    if (!el) return false;
    var form = el.form || (el.closest && el.closest("form"));
    var button = form
      ? form.querySelector('button[type="submit"], input[type="submit"], button:not([type])')
      : null;
    if (button && visible(button)) {
      button.click();
      return true;
    }
    if (form) {
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.submit();
      return true;
    }
    var opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true };
    el.dispatchEvent(new KeyboardEvent("keydown", opts));
    el.dispatchEvent(new KeyboardEvent("keypress", opts));
    el.dispatchEvent(new KeyboardEvent("keyup", opts));
    return true;
  }

  function site() {
    var m = marked();
    var withSite = (m && m.closest && m.closest("[data-omega-site]")) || document.querySelector("[data-omega-site]");
    if (withSite) return withSite.getAttribute("data-omega-site");
    return location.host;
  }

  var report = { filled: 0, fields: [], submitted: false, site: site() };
  function did(kind, ok) {
    if (ok) {
      report.filled++;
      if (report.fields.indexOf(kind) < 0) report.fields.push(kind);
    }
  }

  // --- by autocomplete token or words, for cards and identities ---
  function byToken(tokens, re) {
    var list = inputs("input, select, textarea");
    for (var i = 0; i < list.length; i++) {
      var a = (list[i].getAttribute("autocomplete") || "").toLowerCase().split(/\s+/);
      for (var k = 0; k < tokens.length; k++) if (a.indexOf(tokens[k]) >= 0) return list[i];
    }
    if (re) for (var j = 0; j < list.length; j++) if (re.test(words(list[j]))) return list[j];
    return null;
  }

  var kind = spec.kind;
  if (kind === "probe") {
    var pws = inputs('input[type="password"]');
    return {
      site: report.site,
      hasPassword: pws.length > 0,
      hasUsername: !!(pws.length ? userFor(pws[0]) : inputs("input").filter(isUserField)[0]),
      hasOtp: inputs("input").filter(isOtpField).length > 0,
      hasCard: !!byToken(["cc-number"], /card.?number|cc.?num|ccnumber/),
      hasIdentity: !!byToken(["street-address", "address-line1", "postal-code"], /address|postal|zip/),
    };
  }

  if (kind === "login") {
    var focus = marked();
    var pw = focus && focus.type === "password" ? focus : inputs('input[type="password"]')[0] || null;
    var user = focus && isUserField(focus) ? focus : userFor(pw);
    if (!user && !pw) return { filled: 0, fields: [], submitted: false, site: report.site, error: "No sign-in form on this page" };
    if (user && spec.username != null && spec.username !== "") did("username", set(user, spec.username));
    if (pw && spec.password) did("password", set(pw, spec.password));
    if (spec.submit) report.submitted = submit(pw || user);
    return report;
  }

  if (kind === "otp") {
    var cells = inputs('input[maxlength="1"]');
    var code = String(spec.otp || "");
    if (cells.length >= code.length && code.length >= 6 && cells.length <= 8) {
      for (var c = 0; c < code.length; c++) set(cells[c], code[c]);
      did("otp", true);
      if (spec.submit) report.submitted = submit(cells[code.length - 1]);
      return report;
    }
    var m = marked();
    var box = m && isOtpField(m) ? m : inputs("input").filter(isOtpField)[0];
    if (!box) return { filled: 0, fields: [], submitted: false, site: report.site, error: "No one-time-code box on this page" };
    did("otp", set(box, code));
    if (spec.submit) report.submitted = submit(box);
    return report;
  }

  if (kind === "card" && spec.card) {
    var cd = spec.card;
    did("holder", set(byToken(["cc-name"], /card.?holder|name.?on.?card|cc.?name/), cd.holder));
    did("number", set(byToken(["cc-number"], /card.?number|cc.?num|ccnumber/), cd.number));
    var exp = byToken(["cc-exp"], /expir|exp.?date|mm.?\/.?yy/);
    var month = byToken(["cc-exp-month"], /exp.?month|month/);
    var year = byToken(["cc-exp-year"], /exp.?year|year/);
    if (month || year) {
      did("expiry", set(month, cd.expMonth));
      did("expiry", set(year, year && year.maxLength === 2 ? String(cd.expYear).slice(-2) : cd.expYear));
    } else if (exp) {
      var mm = ("0" + cd.expMonth).slice(-2);
      did("expiry", set(exp, mm + "/" + String(cd.expYear).slice(-2)));
    }
    did("code", set(byToken(["cc-csc"], /cvc|cvv|csc|security.?code/), cd.code));
    did("brand", set(byToken(["cc-type"], null), cd.brand));
    if (!report.filled) return { filled: 0, fields: [], submitted: false, site: report.site, error: "No card fields on this page" };
    return report;
  }

  if (kind === "identity" && spec.identity) {
    var id = spec.identity;
    var full = [id.firstName, id.middleName, id.lastName].filter(Boolean).join(" ");
    var given = byToken(["given-name"], /first.?name|given/);
    var family = byToken(["family-name"], /last.?name|surname|family/);
    if (given || family) {
      did("name", set(given, id.firstName));
      did("name", set(family, id.lastName));
    } else did("name", set(byToken(["name"], /full.?name|^name$/), full));
    did("email", set(byToken(["email"], /e-?mail/), id.email));
    did("phone", set(byToken(["tel"], /phone|mobile|tel/), id.phone));
    did("company", set(byToken(["organization"], /company|organi[sz]ation/), id.company));
    var line1 = byToken(["address-line1"], /address.?(line)?.?1|street/);
    if (line1) {
      did("address", set(line1, id.address1));
      did("address", set(byToken(["address-line2"], /address.?(line)?.?2|apt|suite/), id.address2));
    } else did("address", set(byToken(["street-address"], /address/), [id.address1, id.address2].filter(Boolean).join(", ")));
    did("city", set(byToken(["address-level2"], /city|town/), id.city));
    did("state", set(byToken(["address-level1"], /state|province|region|county/), id.state));
    did("postal", set(byToken(["postal-code"], /zip|postal|postcode/), id.postalCode));
    did("country", set(byToken(["country", "country-name"], /country/), id.country));
    if (!report.filled) return { filled: 0, fields: [], submitted: false, site: report.site, error: "No address fields on this page" };
    return report;
  }

  return { filled: 0, fields: [], submitted: false, site: report.site, error: "Nothing to fill" };
});
