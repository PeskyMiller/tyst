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
- Debug builds can be inspected over USB. Only signed release builds are meant for everyday use.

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
