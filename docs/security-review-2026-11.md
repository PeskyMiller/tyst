# Security review, November 2026 (before 0.8.0)

Two reviews were done before the first public release: one by the author's assistant, and an independent
one by a separate reviewer who read the code cold. Neither is a professional audit. The encryption itself is
done by the [age-encryption](https://github.com/FiloSottile/typage) library; these reviews cover how Tyst
uses it and everything around it.

## Findings and what was done

| # | Severity | Finding | Fixed in 0.8.0 |
|---|---|---|---|
| 1 | High | Backing out of Tyst or pressing Home left everything in memory (results, secret keys), possibly for hours. | Tyst wipes everything when the screen turns off, after one minute in the background, and when you back out of the first screen (which now closes it fully). |
| 2 | Medium | The keyboard could learn typed text and shown passphrases. | The keyboard is asked not to learn (incognito mode); the text box has spellcheck and autocorrect off. |
| 3 | Medium | Hybrid "tag" post-quantum keys (`age1tagpq1…`) counted as classic, so they could be mixed with classic keys and lose their post-quantum protection. | Public keys are checked against an explicit list of kinds; tests cover it. |
| 4 | Medium | Sharing a decrypted file wrote it to the app's cache until the next launch. | Shared files stay in memory only and are forgotten when Tyst wipes. |
| 5 | Medium | Autofill and content-capture services could receive typed secrets. | Both are turned off for the whole page. |
| 6 | Medium | "Copy the matching age command" put file names into a shell command unquoted; a crafted name could run code when pasted into a terminal. | Names are single-quoted, and `--` ends the options. The feature was removed in 0.8.15. |
| 7 | Medium | Copied secrets stayed on the clipboard. | Tyst removes its own secret after a minute (or as soon as it's back in front, since Android hides the clipboard from apps in the background), and when it wipes. |
| 8 | Low | Shared-in `file://` addresses or Tyst's own provider could make Tyst read its own files; shared text replaced typed text silently. | Only other apps' `content://` files are accepted; Tyst asks before replacing text and ignores shares while working. |
| 9 | Low | A passphrase file asking for 1 GB of scrypt memory, or a crashed worker, could take the app down. | scrypt is capped at 2^19 (512 MB); a crashed worker reports an error; a crashed page restarts cleanly; transfers are capped at 100 MB. |
| 10 | Low | When trying the session's keys automatically, a damaged-file error was hidden; files with post-quantum and classic keys were labelled post-quantum. | Only "no key matches" falls through to asking for a key; such files are labelled as including a classic key. |
| 11 | Low | Build supply chain. | GitHub Actions pinned to commits; Gradle download checked against its checksum; every Gradle dependency checked against `gradle/verification-metadata.xml`; npm packages installed without running install scripts. |
| 12 | Info | Smaller hardening. | Content-Security-Policy on the page; content access off; direction-control characters removed from file names; obvious passphrases flagged; tapjacking protection. (A task-hijacking flag was tried in 0.8.0 and removed in 0.8.1: it made Android start a fresh copy of Tyst from the home screen, and the attack it guards against mainly affects older, unpatched Android versions.) |

## Already in place before the review

No Android permissions at all (checked on every build), no network access for the page, screenshots and the
Recents preview blocked, no backups, no way for a decrypted file to run code in the page, an unbiased
passphrase generator (about 119 bits), current dependencies with no known vulnerabilities, and a built page
that must match its source exactly.

## Known limits

- JavaScript strings (typed text, passphrases, secret keys) can't be overwritten in memory; Tyst drops them
  and overwrites the bytes it can.
- Android hides the clipboard from apps in the background, so a secret copied just before leaving Tyst stays
  on the clipboard until Tyst is opened again (Android 13+ also clears it by itself after an hour).
- Debug builds can be inspected over USB. Only signed release builds are meant for everyday use; every
  build checks that the release build isn't debuggable and that no code turns WebView debugging on.
- While Android's Save or Choose files screen that Tyst opened is showing, Tyst waits 5 minutes instead
  of 1 before wiping. Tyst can't see whether that screen is still in front, so leaving it for another app
  also gets 5 minutes. Locking the phone still wipes at once.
- If Tyst is swiped away in Recents while a secret is on the clipboard, nothing is left running to clear it.
  If Android ends Tyst instead, the next start clears it.

## Follow-up review (0.8.5)

A second independent review covered everything since the first one: the 0.8.0 fixes themselves, and the
changes in 0.8.1 to 0.8.4 ("Open with", big-file progress, the removed-key check, the clipboard bridge
call). It found nothing critical or high. It confirmed by running them that the post-quantum key check,
the age command quoting, the scrypt limit and the error handling hold, and that a damaged or cut-off file
can never show partly decrypted content.

| # | Severity | Finding | Fixed in 0.8.5 |
|---|---|---|---|
| M1 | Medium | When Android recreated Tyst, it handed over the original share or "Open with" again, so a file from before a restart came back (or a file that crashed Tyst crashed it again). | Shares are only handled on a fresh start. |
| M2 | Medium | Android 14+ freezes apps in the background, so the one-minute timer and the screen-off message could wait until Tyst came back. | The page is hidden as Tyst leaves, and on return Tyst checks how long it was away (or whether the screen went off) and wipes before showing anything. If the screen is already off when Tyst leaves, it wipes at once. |
| L1 | Low | A `user@` prefix in a content address could slip past the "not Tyst's own files" check. | Such addresses are refused. |
| L2 | Low | A wipe could overwrite a shared file while the receiving app was still reading it. | Wiped files can't be opened again, and their bytes are overwritten once the last read finishes. |
| L3 | Low | Clipboard clearing could miss its own secret, and removing a key read other apps' clipboard content. | Tyst labels its clips and recognises its secret by a hash; it looks inside a clip only when the label is its own. |
| L4 | Low | A wipe while the Save screen was open left an empty file named after the plaintext. | Tyst deletes that file. Saved bytes are overwritten after writing. |
| L5 | Low | 100 MB coming in didn't fit through the bridge reliably; sharing out had no limit. | 50 MB in, 100 MB out for both save and share, one share at a time. (0.8.7 raised the limit in to 100 MB with a new way of passing files; see below.) |
| L6 | Low | Files and encrypted text shared in replaced or joined work in progress without asking. | Tyst asks first. |
| Info | Info | Smaller items. | More plaintext copies overwritten; results that arrive after a wipe are dropped; system setting changes (language, bold text, …) no longer restart Tyst; the restart note says whether Android closed Tyst or it ran out of memory; control characters removed from file names. |

Known limits added by this review: Gradle's dependency checksums were recorded on first use (they are
compared on every build, but weren't checked against signatures), and without `taskAffinity=""` task
hijacking remains possible on older, unpatched Android versions.

## Change in 0.8.7: how shared files reach the page

Files shared to Tyst (or opened with it) used to be pushed into the page as text, which needed several
copies in memory and limited them to 50 MB. Now the app gives each file a random, one-time address under
`https://appassets.androidplatform.net/tyst-shared/` (an address Google reserves for apps' own local content),
and the page fetches it as raw bytes. The app answers that request itself, streaming from the app that
shared the file; the request never leaves the phone, and Tyst still has no internet permission. Each address
works once and is forgotten on wipe. The page's Content-Security-Policy allows a fetch to that one path and
nothing else.
Files of up to 100 MB can now come in, the same as can go out, and Tyst warns before encrypting or decrypting
anything that would come out too large to save.

### Review of 0.8.7, fixed in 0.8.8

A third independent review looked only at this change and found nothing high. It confirmed that only Tyst's
own page can reach those addresses, that the responses are never cached, and that the policy change opens
nothing beyond the one path.

| # | Severity | Finding | Fixed in 0.8.8 |
|---|---|---|---|
| 1 | Medium | If the sharing app didn't report a file's size and stopped sending early, a file cut short could be accepted as complete. | Tyst needs a size, from the sharing app or the file itself, and refuses the file otherwise (with a note to save it and open it from Files). The app side fails the transfer unless exactly that many bytes arrive, and the page checks again. |
| 2 | Medium-low | A file still arriving could land in the middle of an encryption or decryption you had started meanwhile. | Arrivals are dropped (with a note) if something started meanwhile, and a second share waits until the first has arrived. |
| 3 | Low | Files of unknown or negative size slipped past the 100 MB total. | One shared budget per share, counted on the bytes that actually arrive. |
| 4 | Low | A wipe didn't stop a transfer already under way. | A wipe stops it on both sides. |
| 5 | Low | An unusual error from the sharing app could crash Tyst. | Reported as a failed transfer instead. |
| 6 | Low | Unused addresses could stay in memory until the next wipe; stale comments. | Cleared; comments and this document corrected. |

## Pre-v1.0 review (0.8.19)

Everything since 0.8.8: adding a key you already have, the key and wipe-note changes, the 5-minute
window in Save and Choose files, the wrapping passphrase field, the device tests, the Gradle 9 and
Android build plugin 9 update, and the CI checks. A separate reviewer who hadn't seen the work checked
the same ground. Fixed in 0.8.19:

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Medium | On Android 14+, Android freezes Tyst soon after it leaves the screen and holds back the "screen turned off" message. Locking the phone then coming back within the minute (or the 5-minute Save window) could show the old page before that message arrived to wipe it. | On return, Tyst checks whether the phone slept while it was away (the uptime clock stops during sleep) and wipes if so. Otherwise it waits a moment before showing the page, so a held-back message wipes first. The note then says the phone locked, without a time Tyst can't know. Device test W10. |
| 2 | Medium-low | A secret key pasted into Tyst (say, from a password manager) stayed on the clipboard. | Cleared as soon as it's used (a key added, a file decrypted), while Tyst is in front; otherwise after a minute or at a wipe, once Tyst is back in front (Android lets only the app in front touch the clipboard). The entry is recognised by its timestamp, so Tyst never reads it again. Device test K10. Since 0.8.20. |
| 3 | Low | If Android ended Tyst before a secret was cleared from the clipboard, it stayed there. | Tyst notes (without the secret) that one was there, and clears it on its next start. |
| 4 | Low | Nothing stopped a release build from being debuggable, which would let a connected computer read Tyst's page. | Every build fails if the release build is debuggable or the code turns WebView debugging on; the check can't pass without checking. |
| 5 | Low | The weekly build-tools check printed text fetched from the internet into the build log. | Only version numbers are accepted, each checked separately. |
| 6 | Low | The device tests' Go helper resolved its dependencies at run time. | Downloads are checked against Go's public checksum database; the checksum file is being pinned. |
| 7 | Info | A wipe dropped shared files waiting on an Add or Replace question without zeroing their bytes. | They're zeroed. |
| 8 | Info | A lock note could reuse an old time. | Fixed. |
| 9 | Info | Two build-tool checksums were missing (Gradle fetches a package's .pom or .module depending on its cache). | Both recorded. |

Checked and found sound: the values passed to the page at a wipe; clipboard threading and timers; the
passphrase field (no keyboard learning, Enter blocked, a password field when hidden); adding a key you
have (wipe checks after each wait, duplicates refused, name shown as text); key checks in core.js; the
workflows (read-only permissions, actions pinned to exact commits, no inline inputs in scripts, npm
install scripts off, no secrets); the pinned Gradle download and wrapper check; no debuggable flag or
debugging code in the release build.

## age 1.4.0: post-quantum by default (0.8.21)

age 1.4.0 (December 2026) says classic X25519 keys are no longer safe for files that must stay secret
for a long time, because of new estimates of when quantum computers could break them, and that files
locked to them should be re-encrypted to post-quantum keys. Tyst follows it:

- New keys are post-quantum only; the "Most compatible" (classic) choice is gone.
- Classic keys still work, so old files can be opened: adding one, encrypting to one, or opening a file
  locked to one shows a warning and suggests a post-quantum key or re-encrypting.
- Hardware-key recipients (age1tag…) were refused at first: age 1.4.0 writes files for them in a new way
  (p256tagv2, mlkem768p256tagv2), because with the old way (p256tag, mlkem768p256tag) someone who tries
  about 4 billion guesses can tell which files were sent to the same recipient, without learning who it
  is or what's in them. The library Tyst uses (age-encryption 0.3.1) still writes the old way.
- Since Tyst 1.1.0 they're accepted, written by the library in the old way. Writing the new way would have
  meant encryption code of Tyst's own; a prototype did, and was dropped: every byte of encryption in Tyst
  comes from a library. Hardware-key plugins open both ways (age-plugin-yubikey and age-plugin-se, as of
  December 2026). Known limit: the linking above. It goes away when the library writes the new way.
- Update, December 2026: age-encryption 0.4.0 writes the new way (p256tagv2, mlkem768p256tagv2), and Tyst
  moved to it, so the known limit is gone for new files. Files from Tyst 1.1.0 to 1.2.0 keep the old
  stanzas. Opening new files needs age-plugin-yubikey 0.6.0 or later, or age-plugin-se 0.3.0 or later.
  The unit tests check the stanzas are the new ones, and a stand-in hardware key built from Go age
  v1.4.0's tag code opens them; CI also requires the new stanzas when Go age opens Tyst's files.
  The same update moved ML-KEM to @noble/post-quantum 0.8.0.
- Tyst checks a hardware key is well formed and on the curve when it's pasted (core.js, no encryption),
  and never opens these files: their secret key stays in the hardware. CI checks the library's files
  open with the official Go age library (web/test/interop.mjs, device test C6).
- Passphrase files use scrypt, which age labels post-quantum; they aren't affected.
- The device tests now check compatibility against age 1.4.0.

## AI reviews of 1.3.0 (December 2026)

Two AI tools reviewed the source of Tyst 1.3.0 (tag v1.3.0) from a written brief: Google's Gemini, given
the security-relevant files as one line-numbered text file, and OpenAI's ChatGPT, reading the public
repository. Neither is an independent professional audit: nobody stands behind their findings. Claude,
which helps write Tyst, checked each finding against the code.

| # | Reported by | Severity given | Finding | Verdict | Fix |
|---|---|---|---|---|---|
| A1 | ChatGPT | Medium | A secret key pasted with Android's own Paste, or the keyboard's clipboard suggestions, wasn't tracked, so it stayed on the clipboard; only Tyst's Paste button was. README and PRIVACY promised otherwise. | Real | A secret key pasted any way into a secret-key field is tracked, after checking the clipboard holds that same key, and cleared like one pasted with the button. Device test D7. |
| A2 | ChatGPT | Medium | On Android 11+, a file shared to another app stayed readable there after Tyst wiped: Tyst closed its own handle to the in-memory copy, so a wipe couldn't reach it. | Real | Tyst keeps its handle and overwrites the copy with zeros on a wipe. What the other app already read, it keeps (now in README and PRIVACY). Device test W11, with a test-only receiving app (e2e/receiver). |
| A3 | Gemini | Medium | Race between a wipe and a save in progress. | Not real | The save is taken out of `pendingSave` before its write starts, and a wipe only reaches `pendingSave`. |
| A4 | Gemini | Medium | `paste()` doesn't catch a clipboard error. | Not real | The page's call to it is wrapped in try/catch; the worst case is an empty paste. |
| A5 | Gemini | Low | `Access-Control-Allow-Origin: *` on shared files handed to the page. | No change | The page is a `file://` page, whose origin is `null`, so naming one origin would break opening shared files; only Tyst's own page can reach these addresses. |
| A6 | Gemini | Low | The worker's blob URL wasn't revoked when the worker restarts. | Real, no security impact | Revoked (it held only code). |
| A7 | Gemini | Low | Shared text that only contains an encrypted block lands in Decrypt and fails there. | Convenience, not security | Unchanged for now. |
| A8 | Gemini | Low | CI runs `go mod tidy` before checking go.sum. | No change | Test-only code, never shipped; CI fails if the checksums change. |

Found while checking: a comment in core.js still described the old hardware-key format (fixed), and a
failed write while sharing on Android 11+ counted the read as finished twice, which could stop the
shared file's bytes being overwritten later (fixed with A2).
