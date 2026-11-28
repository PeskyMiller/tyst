# Tyst

**Quiet, offline file encryption for Android.**

Tyst (Swedish for *quiet*) encrypts and decrypts files with the
[age](https://age-encryption.org) format, including post-quantum keys.
Everything happens on your phone: the app has no internet permission at all.

> **Work in progress.** There is no release yet.

Tyst uses the age file format and the official age library for JavaScript.
It is an independent project and is not affiliated with the age project.

## How it's built

Tyst is a small native Android app around a local web page:

| Path | What it is |
|---|---|
| `app/src/main/java/.../MainActivity.kt` | The Android app: shows the page, opens Android's file picker and "Save to" screen, copies text |
| `app/src/main/AndroidManifest.xml` | App settings. Tyst requests **no permissions at all**, not even internet |
| `app/src/main/assets/index.html` | The built user interface (generated, don't edit by hand) |
| `web/src/` | Source of the user interface and the encryption helpers |
| `web/build.mjs` | Builds `web/src` into `app/src/main/assets/index.html` |

Encryption is done by [age-encryption](https://www.npmjs.com/package/age-encryption),
the official TypeScript implementation of age, bundled into the app.

To rebuild the user interface: `cd web && npm ci && npm run build`.
To build the app: `./gradlew assembleDebug` (needs JDK 17 and the Android SDK).

## License

Tyst is free software under the [GNU General Public License v3.0 or later](LICENSE).
