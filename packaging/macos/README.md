# Signing the macOS app

## Releases: Developer ID, notarized

Every release (`scripts/release.sh`) is signed with **Developer ID Application: Exowatt Inc (XXXXXXXXXX)**,
notarized by Apple and stapled, with no keychain anywhere: Tauri builds the `.app` unsigned for distribution
(`signingIdentity "-"`), then [`exo-macsign`](https://github.com/Exowatt-Labs/exo-macsign) (rcodesign and a
`.p12` file) signs it on the build Mac.

- **Tool**: `packaging/macos/exo-macsign`, vendored from `Exowatt-Labs/exo-macsign@093d334`; `release.sh` pins its
  sha256 (`EXO_MACSIGN_SHA256`) and the build Mac refuses any other copy. To update: copy the new script here and
  bump the pin in the same commit.
- **Credentials**: on the build Mac (`OMEGA_MAC_BUILD_HOST`, or this Mac), from `EXO_MACSIGN_*` in its environment
  or `~/.config/exowatt-apple-signing/` (0700; the `.p12`, its password, the App Store Connect `.p8` key, issuer).
  The build runs `exo-macsign doctor` first and stops if the Mac can't sign. Never in this repository.
- **What happens** (`build.sh` inside `release.sh`): `tauri build --bundles app` (no Tauri DMG or updater
  tarball); `exo-macsign release` signs the app inside-out with the hardened runtime and
  [`entitlements.plist`](entitlements.plist) (camera and location, for the Commission page's QR scan), notarizes
  and staples it, then makes the DMG from the stapled app and signs, notarizes and staples that too. The updater
  `.app.tar.gz` is made from the stapled app and signed with the Tauri updater key (`tauri signer sign`)
  afterwards. Any rejection fails the release (exit 3 rejected, 4 auth/network, 5 timeout).
- **Checked**: on the build Mac (`exo-macsign verify --notarized`, also on the unpacked updater tarball) and again
  on the copies back on the release laptop: `codesign --verify --deep --strict`, `spctl -a -t exec` =>
  `source=Notarized Developer ID`, `stapler validate`, and `spctl -t open --context context:primary-signature` on
  the DMG.

Check a downloaded release:

```sh
spctl -a -vv -t exec "/Applications/Omega Star.app"      # source=Notarized Developer ID, origin=... (XXXXXXXXXX)
xcrun stapler validate "/Applications/Omega Star.app"
codesign -d -r- "/Applications/Omega Star.app"           # anchor apple generic ... leaf[subject.OU] = "XXXXXXXXXX"
```

The first Developer ID build replaces the ad-hoc release builds' `cdhash` requirement, so the keychain asks one
last time per secret (**Always Allow**, as below); later releases keep the same requirement. The Homebrew cask no
longer clears the quarantine flag.

## CI builds: Omega Star's own certificate

macOS files what a person allowed an app to do under the app's **designated requirement** (DR):
each keychain item's access list (the `omegastarToken`, `bingoKey`, … secrets and saved
passwords), and Full Disk Access, Automation and the other privacy grants. A build signed ad hoc
has no certificate, so its DR is `cdhash H"…"`, the hash of that one build: every install of a new
build looked like a different app, and the keychain asked "Omega Star wants to use your
confidential information stored in "Omega Star"" for each secret before the window opened. Deny
(or a dismissed prompt) left the app signed out.

So every CI build is signed with one self-signed certificate of Omega Star's own, and the DR stays the
same from build to build:

```
designated => identifier "com.exowatt.omegastar" and certificate root = H"bdd5dde71eae1a9bac3efd9400f7d99690c4db8e"
```

- `omega-star-signing.cer`: the certificate's public half, `CN=Omega Star Signing, O=Exowatt`, RSA
  3072, SHA-256, `extendedKeyUsage=codeSigning`, valid 2026-10-15 → 2036-10-12. SHA-1 above.
- `designated-requirement.txt`: the one line every signed build must carry (what Tauri's
  `codesign -s <SHA-1>` gives a self-signed leaf; checked after each build).
- The private half is only in the repository secrets `OMEGA_SIGNING_P12_BASE64` (the
  password-protected `.p12`, base64) and `OMEGA_SIGNING_P12_PASSWORD`, plus an offline copy kept
  with them. Never in the repository.
- `scripts/ci-signing-keychain.sh setup` imports it into a keychain of that run only (on the
  search list, partition list set so codesign needs no prompt), checks it is the certificate named
  here, and sets `APPLE_SIGNING_IDENTITY`, which Tauri hands to codesign (hardened runtime, as the
  ad-hoc builds had; no entitlements). `check` compares the built app's DR with
  `designated-requirement.txt` and runs `codesign --verify --deep --strict`; `cleanup` deletes the
  keychain. `.github/workflows/client.yml` runs all three; without the secrets it warns and signs ad
  hoc as before. This is for CI builds only; releases are signed with Exowatt's Developer ID
  ([below](#releases-developer-id-notarized)).

Check an installed copy:

```sh
codesign -d -r- "/Applications/Omega Star.app"
codesign --verify --deep --strict -R="$(cat packaging/macos/designated-requirement.txt)" "/Applications/Omega Star.app"
```

### The first signed build

Installing the first signed build over an ad-hoc one still changes the DR (cdhash → certificate),
so the keychain asks one last time per secret: click **Always Allow**. From then on, builds signed
with this certificate open without asking. If someone clicked Deny, the app shows signed out for
that run (nothing is deleted); signing in again replaces the item with one the new build owns.

### Adding the secrets

```sh
cd ~/.config/omega-star-signing          # where the .p12 and its password were made (0700)
base64 -w0 omega-star-signing.p12 | gh secret set OMEGA_SIGNING_P12_BASE64 -R Exowatt-PhysicalAI/omega-star-ui
gh secret set OMEGA_SIGNING_P12_PASSWORD -R Exowatt-PhysicalAI/omega-star-ui < p12-password
```

Then keep the `.p12` and `p12-password` together offline (a password manager entry) and empty the
folder.

### Rotating the certificate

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
secrets as above. The setup step fails the run if the secret and this folder disagree.
