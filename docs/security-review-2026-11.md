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
| 6 | Medium | "Copy the matching age command" put file names into a shell command unquoted; a crafted name could run code when pasted into a terminal. | Names are single-quoted, and `--` ends the options. |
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
- Debug builds can be inspected over USB. Only signed release builds are meant for everyday use.
