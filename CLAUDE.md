# How we work on Tyst

Guidelines for anyone changing Tyst, including AI assistants. Claude reads this file at the start of
every session in this repository. When a guideline and a request disagree, stop and ask.

## What Tyst promises

- No permissions, not even internet access.
- Nothing stored: Tyst wipes everything when the phone locks or you leave it, and keeps no keys or files.
- Secrets don't linger: Tyst clears secret keys it copied or was pasted from the clipboard.
- Only text Tyst can stand behind: say "Delete", never "Wipe" or "Shred", unless it's true.

A change that weakens any of these needs a decision from the maintainer before work starts.

## Encryption comes from libraries, never from Tyst

All encryption is done by the age-encryption library and the libraries it's built on. Tyst doesn't
write, copy or adapt encryption code, even when it's small, tested, or taken from a trusted source.

When the library can't do something yet:

1. Use what the library does, and write down the limits (README, security review, release notes).
2. Or leave the feature out until the library supports it.

Never the third way: filling the gap with Tyst's own code.

Allowed, because they don't encrypt anything:

- Reading a key to check it's valid before use (for example, that a hardware key is on the curve).
- Reading a file's header to see how it's locked.
- Test code that only runs on GitHub (the Go helper, interop checks). It never ships in the app.

## Ask before, not after

Explain the options and their trade-offs, then wait for a decision, before building anything that:

- touches encryption, keys, the clipboard, or how data is handled or wiped;
- adds a permission or a dependency;
- changes signing, releases, or what's published publicly;
- would make a guideline in this file not true.

If something only becomes clear while building, stop and ask. Don't finish it first and explain afterwards.

## Dependencies

- Prefer none. If one is needed, say why, pin the exact version, and prefer something already in the app.
- Build tools and GitHub Actions are pinned (by version and checksum, or by commit).

## Facts and claims

- Check how things work now in the primary source (the project's code, changelog or spec), not from memory.
- Say when something is uncertain or unreleased.
- Known limits are written down where users will see them, not only in code comments.

## How changes are made

1. UX changes are wireframed first, with short text. Colours meet WCAG AA contrast.
2. Work happens on a branch with a pull request. The maintainer merges.
3. Every change passes the unit tests, the check against the official Go age library, and the phone tests.
   New behaviour gets a new test.
4. Releases go through the Release workflow, approved by the maintainer. Builds are reproducible.
5. Being open about AI assistance: say so plainly when anyone asks, including app stores.
