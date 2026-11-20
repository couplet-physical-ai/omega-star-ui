# Signing the macOS app

macOS files what a person allowed an app to do under the app's **designated requirement** (DR):
each keychain item's access list (the `omegastarToken`, `bingoKey`, … secrets and saved
passwords), and Full Disk Access, Automation and the other privacy grants. A build signed ad hoc
has no certificate, so its DR is `cdhash H"…"`, the hash of that one build: every install of a new
build looked like a different app, and the keychain asked "Omega Star wants to use your
confidential information stored in "Omega Star"" for each secret before the window opened. Deny
(or a dismissed prompt) left the app signed out.

So every build is signed with one self-signed certificate of Omega Star's own, and the DR stays the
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
- `client/scripts/ci-signing-keychain.sh setup` imports it into a keychain of that run only (on the
  search list, partition list set so codesign needs no prompt), checks it is the certificate named
  here, and sets `APPLE_SIGNING_IDENTITY`, which Tauri hands to codesign (hardened runtime, as the
  ad-hoc builds had; no entitlements). `check` compares the built app's DR with
  `designated-requirement.txt` and runs `codesign --verify --deep --strict`; `cleanup` deletes the
  keychain. `.github/workflows/client.yml` runs all three; without the secrets it warns and signs ad
  hoc as before. Releases (`client/scripts/release.sh`) are still ad hoc
  signed; they should run the same steps with `OMEGA_SIGNING_REQUIRED=1`.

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

```sh
cd ~/.config/omega-star-signing          # where the .p12 and its password were made (0700)
base64 -w0 omega-star-signing.p12 | gh secret set OMEGA_SIGNING_P12_BASE64 -R Exowatt-PhysicalAI/omega-star
gh secret set OMEGA_SIGNING_P12_PASSWORD -R Exowatt-PhysicalAI/omega-star < p12-password
```

Then keep the `.p12` and `p12-password` together offline (a password manager entry) and empty the
folder.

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
secrets as above. The setup step fails the run if the secret and this folder disagree.
