# Signing the macOS app

macOS files what a person allowed an app to do under the app's **designated requirement** (DR):
each keychain item's access list (the `omegastarToken`, `bingoKey`, … secrets and saved
passwords), and Full Disk Access, Automation and the other privacy grants. A build signed ad hoc
has no certificate, so its DR is `cdhash H"…"`, the hash of that one build: every install of a new
build looked like a different app, and the keychain asked "Omega Star wants to use your
confidential information stored in "Omega Star"" for each secret before the window opened. Deny
(or a dismissed prompt) left the app signed out.

The self-signed Omega Star certificate below gives builds a stable DR when
`ci-signing-keychain.sh` is used. Roadrunner's current release pipeline does not invoke that helper,
so its bundles do not get this certificate:

```
designated => identifier "com.exowatt.omegastar" and certificate root = H"bdd5dde71eae1a9bac3efd9400f7d99690c4db8e"
```

- `omega-star-signing.cer`: the certificate's public half, `CN=Omega Star Signing, O=Exowatt`, RSA
  3072, SHA-256, `extendedKeyUsage=codeSigning`, valid 2026-10-15 → 2036-10-12. SHA-1 above.
- `designated-requirement.txt`: the one line every signed build must carry (what Tauri's
  `codesign -s <SHA-1>` gives a self-signed leaf; checked after each build).
- The private half is kept offline as a password-protected `.p12` and password, not in the repository.
  The old `OMEGA_SIGNING_P12_BASE64` / `OMEGA_SIGNING_P12_PASSWORD` GitHub Actions secrets are not
  consumed by Roadrunner's release pipelines.
- `client/scripts/ci-signing-keychain.sh setup` imports it into a keychain of that run only (on the
  search list, partition list set so codesign needs no prompt), checks it is the certificate named
  here, and sets `APPLE_SIGNING_IDENTITY`, which Tauri hands to codesign (hardened runtime, as the
  ad-hoc builds had; no entitlements). `check` compares the built app's DR with
  `designated-requirement.txt` and runs `codesign --verify --deep --strict`; `cleanup` deletes the
  keychain. Roadrunner's `client.yaml` runs Linux checks only, and `release-macos.yaml` calls
  `rr-release.sh mac` without this setup/check/cleanup, so the stable DR is not enforced by CI.
  The updater-signing secrets used for releases are separate from this macOS code-signing `.p12`.

Check an installed copy:

```sh
codesign -d -r- "/Applications/Omega Star.app"
codesign --verify --deep --strict -R="$(cat client/packaging/macos/designated-requirement.txt)" "/Applications/Omega Star.app"
```

## The first signed build

Installing the first signed build over an ad-hoc one still changes the DR (cdhash → certificate),
so the keychain asks one last time per secret: click **Always Allow**. From then on, builds signed
with this certificate open without asking. If someone clicked Deny, the app shows signed out for
that run (nothing is deleted); signing in again replaces the item with one the new build owns.

## Adding the secrets

The old `gh secret set` instructions targeted the removed GitHub Actions workflow and do not
configure Roadrunner. If stable macOS signing is restored, its secret delivery and
`ci-signing-keychain.sh` setup/check/cleanup must be wired into the Mac agent pipeline first.
Keep the `.p12` and `p12-password` together offline (a password manager entry).

## Rotating the certificate

A new certificate is a new DR, so the build that switches costs one more Always Allow per secret.
On a trusted machine, with openssl only:

```sh
umask 077; mkdir -p ~/.config/omega-star-signing && cd ~/.config/omega-star-signing
# openssl.cnf: CN = Omega Star Signing, O = Exowatt; basicConstraints = critical, CA:FALSE;
# keyUsage = critical, digitalSignature; extendedKeyUsage = critical, codeSigning
openssl genrsa -out release.key 3072
openssl req -new -x509 -config openssl.cnf -key release.key -sha256 -days 3650 -out release.pem
openssl x509 -in release.pem -outform DER -out omega-star-signing.cer
openssl rand -base64 60 | tr -dc 'A-Za-z0-9' | head -c 40 > p12-password
openssl pkcs12 -export -inkey release.key -in release.pem -name "Omega Star Signing" \
  -out omega-star-signing.p12 -passout file:p12-password \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1   # what `security import` reads
rm release.key; sha1sum omega-star-signing.cer
```

In one commit: the new `.cer` here and its SHA-1 in `designated-requirement.txt`; then set the two
signing credentials to the active Mac agent pipeline. The helper's setup step fails if the
credential and this folder disagree.
