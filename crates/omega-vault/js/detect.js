// Watches a page for sign-in, one-time-code, card and address fields and tells Omega Star what
// happens (Copper's form watcher), through `post(event)`:
//
//   {type: "load", site}                                   the page (or this watcher) started
//   {type: "focus", field, site, hint, rect: {x, y, w, h}} a fillable field got focus
//   {type: "blur"}                                         it lost focus
//   {type: "submit", site, username, password}             a sign-in form was sent
//   {type: "formGone", site}                               …and its password box went away
//
// field: "username" | "password" | "otp" | "card" | "identity". `hint` is the username the
// page already shows (to rank the picker), never a password. The submitted password goes to
// Omega Star only for the save offer; nothing else ever reads a value here.
//
// In live web tabs Rust runs this on every page load with `post` wired to the
// `plugin:omega-vault|page_event` command; in the main window the shell runs it with `post`
// wired to `vault_page_event` and `opts.scoped`: there only fields inside an element with
// `data-omega-site` (a page's own sign-in form, naming its site) count, so Omega Star's own
// password boxes (Settings › Passwords) are never offered or reported. Anything inside
// `data-omega-vault-ignore` never counts.
(function (post, opts) {
  "use strict";
  if (window.__omegaVaultWatching) return;
  window.__omegaVaultWatching = true;
  var MARK = "data-omega-vault";
  var scoped = !!(opts && opts.scoped);

  // Whether a field may be watched at all.
  function counts(el) {
    if (!el || !el.closest) return false;
    if (el.closest("[data-omega-vault-ignore]")) return false;
    return !scoped || !!el.closest("[data-omega-site]");
  }

  function words(el) {
    return [el.name, el.id, el.getAttribute("autocomplete"), el.getAttribute("placeholder"), el.getAttribute("aria-label")]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  function site(el) {
    var withSite = (el && el.closest && el.closest("[data-omega-site]")) || document.querySelector("[data-omega-site]");
    return withSite ? withSite.getAttribute("data-omega-site") : location.host;
  }

  // The first password box in `scope` that counts.
  function passwordIn(scope) {
    if (!scope || !scope.querySelectorAll) return null;
    var list = scope.querySelectorAll('input[type="password"]');
    for (var i = 0; i < list.length; i++) if (counts(list[i])) return list[i];
    return null;
  }

  function hasPassword(scope) {
    return !!passwordIn(scope);
  }

  // What a field is for, or null when it isn't one Omega Star fills.
  function kindOf(el) {
    if (!el || (el.tagName !== "INPUT" && el.tagName !== "SELECT")) return null;
    if (!counts(el)) return null;
    var t = (el.type || "text").toLowerCase();
    var a = (el.getAttribute("autocomplete") || "").toLowerCase();
    var w = words(el);
    if (a === "off" && /search/.test(w)) return null;
    if (t === "password") return /one-time|otp|2fa|mfa|verification/.test(w) ? "otp" : "password";
    if (a === "one-time-code" || /one-time|\botp\b|totp|2fa|mfa|two-factor|verification code|security code|passcode/.test(w)) return "otp";
    if (/^cc-/.test(a) || /card.?number|cc.?num|cvc|cvv|expir|card.?holder|name.?on.?card/.test(w)) return "card";
    if (/(given|family|additional)-name|street-address|address-line|address-level|postal-code|country|organization|\btel\b/.test(a) ||
        /first.?name|last.?name|surname|street|address|postal|zip|city|phone/.test(w)) return "identity";
    if (t === "email" || a.indexOf("username") >= 0 || a.indexOf("email") >= 0 || /user|login|email|e-mail|account|identifier/.test(w)) {
      var scope = el.form || document;
      if (hasPassword(scope) || a.indexOf("username") >= 0 || /user|login|identifier/.test(w)) return "username";
    }
    return null;
  }

  function usernameNear(pw) {
    var scope = pw.form || pw.ownerDocument;
    var list = Array.prototype.slice.call(scope.querySelectorAll("input"));
    var at = list.indexOf(pw);
    for (var i = at - 1; i >= 0; i--) {
      var k = kindOf(list[i]);
      var t = (list[i].type || "text").toLowerCase();
      if (k === "username" || t === "email") return list[i];
    }
    for (var j = at - 1; j >= 0; j--) if ((list[j].type || "text").toLowerCase() === "text") return list[j];
    return null;
  }

  var blurTimer = null;
  document.addEventListener(
    "focusin",
    function (e) {
      var el = e.target;
      var field = kindOf(el);
      if (!field) return;
      clearTimeout(blurTimer);
      var old = document.querySelectorAll("[" + MARK + '="focus"]');
      for (var i = 0; i < old.length; i++) if (old[i] !== el) old[i].removeAttribute(MARK);
      el.setAttribute(MARK, "focus");
      var r = el.getBoundingClientRect();
      var user = field === "password" ? usernameNear(el) : field === "username" ? el : null;
      post({
        type: "focus",
        field: field,
        site: site(el),
        hint: user && user.value ? String(user.value).slice(0, 200) : "",
        rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      });
    },
    true,
  );
  document.addEventListener(
    "focusout",
    function (e) {
      if (!kindOf(e.target)) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(function () {
        post({ type: "blur" });
      }, 250);
    },
    true,
  );

  // A sign-in was sent: by the form's submit, a click on its button, or Enter in its fields.
  var lastSent = 0;
  function sent(scope) {
    var pw = passwordIn(scope);
    if (!pw || !pw.value) return;
    var now = Date.now();
    if (now - lastSent < 800) return;
    lastSent = now;
    var user = usernameNear(pw);
    post({ type: "submit", site: site(pw), username: user ? String(user.value) : "", password: String(pw.value) });
    // The cue that the sign-in went through: the password box goes away (or the page does).
    var started = now;
    var watch = setInterval(function () {
      var gone = !pw.isConnected || pw.offsetParent === null && pw.getClientRects().length === 0;
      if (gone) {
        clearInterval(watch);
        post({ type: "formGone", site: site(null) });
      } else if (Date.now() - started > 15000) clearInterval(watch);
    }, 400);
  }

  document.addEventListener("submit", function (e) { sent(e.target); }, true);
  document.addEventListener(
    "click",
    function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button, input[type="submit"], [role="button"]') : null;
      if (!b) return;
      var form = b.form || (b.closest && b.closest("form"));
      sent(form || document);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    function (e) {
      if (e.key !== "Enter" || !e.target || e.target.tagName !== "INPUT") return;
      sent(e.target.form || document);
    },
    true,
  );

  post({ type: "load", site: site(null) });
});
