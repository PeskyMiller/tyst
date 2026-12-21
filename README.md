# Tyst

**Quiet, offline file encryption for Android.**

Tyst (Swedish for *quiet*) encrypts and decrypts files and messages with the
[age](https://age-encryption.org) format, using post-quantum keys. Everything happens on your phone:
Tyst asks for no permissions at all, not even internet, and keeps nothing once you're done.

## What it does

- **Encrypt** files or text with a passphrase, or to someone's public key.
- **Decrypt** `.age` files and pasted text, made by Tyst or by `age` on a computer.
- **Keys:** make a post-quantum key, or add one you already have from your password manager. Share the
  public half; the secret half never leaves Tyst unless you copy it to back it up.
- **Works with other apps:** share files to Tyst, or open `.age` files with it from the Files app.

Files work both ways with `age` on a computer: `age -d` opens Tyst's files, and Tyst opens age's.
Post-quantum keys need age 1.3 or newer.

## What Tyst promises

- **No permissions, no network.** The app can't reach the internet, and every build checks this.
- **Nothing is stored.** Files, keys and passphrases live only in memory while the app is open.
- **Wiped when you step away:** when the phone locks, after a minute in the background (five minutes
  while Android's Save or Choose files screen is open), and when you close Tyst. A note tells you when
  it happened.
- **Secrets stay off the clipboard:** secret keys Tyst copies, or that you paste into it (with Tyst's
  Paste button, Android's Paste or the keyboard's clipboard), are cleared after a minute, at a wipe, or
  as soon as they've been used.
- **No screenshots, no Recents preview, no backups,** and the keyboard isn't allowed to learn what you
  type.
- **Post-quantum by default.** New keys are post-quantum, following age 1.4. Classic keys still open
  old files, with a warning.

The details, and the limits Tyst can't get around, are in the [security review](docs/security-review-2026-11.md).

## Install

Download the APK from the [latest release](https://github.com/PeskyMiller/tyst/releases/latest) and
open it on your phone. Android 8.0 or newer.

### Get updates automatically

Tyst never checks for updates itself, because it has no internet access. To be told when a new
version is out, use [Obtainium](https://github.com/ImranR98/Obtainium), an open-source app that
installs and updates apps straight from their GitHub releases:

1. Install Obtainium from its GitHub releases, IzzyOnDroid or F-Droid.
2. In Obtainium, tap **Add app**, paste `https://github.com/PeskyMiller/tyst` and tap **Add**.
3. Install Tyst from there, or let Obtainium take over a copy you already installed from GitHub.

Obtainium needs internet access to do this; Tyst still doesn't. Whichever way you install, Android
only accepts updates signed with Tyst's key (below).

### Check your download

Each release lists the APK's SHA-256 checksum. On a computer:

```
shasum -a 256 tyst-<version>.apk      # macOS
sha256sum tyst-<version>.apk          # Linux
```

Every release is signed with the same key. Its certificate's SHA-256 fingerprint is:

```
32:30:86:D0:90:A8:21:E0:2E:6A:53:43:AD:D6:02:9A:E6:46:04:6D:22:F9:47:CE:A1:6F:5C:0E:60:DF:E6:B5
```

With Android's build tools, `apksigner verify --print-certs tyst-<version>.apk` shows it. Android
itself also refuses any update that isn't signed with this key.

## Limits

- Files up to 100 MB.
- Hardware keys (`age1tag1…`, `age1tagpq1…`, for a YubiKey or a computer's security chip): Tyst can
  lock files to them, but can't open files locked only to them. Open those on the computer the key
  belongs to, with age-plugin-yubikey 0.6.0 or later, or age-plugin-se 0.3.0 or later (a Mac's Secure
  Enclave). Tyst writes these files in age 1.4's format. Tyst 1.1.0 to 1.2.0 used the older age 1.3
  format, where someone with a lot of computing power could tell which files were sent to the same
  hardware key, though not what's in them or whose key it is. If that matters for a file, encrypt it
  again with a newer Tyst.
- SSH keys and age plugins aren't supported.
- When you share a file from Tyst to another app, that app keeps whatever it has already read. Tyst's
  copy is wiped as usual, and so is the copy handed to the other app, if that app hasn't read it yet.

## Privacy and security

- [Privacy policy](PRIVACY.md): Tyst collects nothing.
- [Security policy](SECURITY.md): how to report a vulnerability privately.

## How it's built

Tyst is a small native Android app around a local web page:

| Path | What it is |
|---|---|
| `app/src/main/java/.../MainActivity.kt` | The Android app: shows the page, wipes it, handles files, the clipboard and sharing |
| `app/src/main/AndroidManifest.xml` | App settings. No permissions at all |
| `app/src/main/assets/index.html` | The built user interface (generated, don't edit by hand) |
| `web/src/` | Source of the user interface and the encryption helpers |
| `e2e/` | Device tests: Tyst on an Android emulator, checked against the official age library |

Encryption is done by [age-encryption](https://www.npmjs.com/package/age-encryption), the official
TypeScript implementation of age, bundled into the app. Every build tool and library is pinned to an
exact version and checksum.

- Rebuild the user interface: `cd web && npm ci && npm run build`
- Build the app: `./gradlew assembleDebug` (needs JDK 17 and the Android SDK)
- Tests: `cd web && npm test`; the device tests run on GitHub (Actions › Device tests)

Releases are built, signed and published by GitHub Actions after the maintainer approves them; the
signing key is used in that one step only.

Tyst is an independent project and is not affiliated with the age project.

## License

Tyst is free software under the [GNU General Public License v3.0 or later](LICENSE).
