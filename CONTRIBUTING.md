# Contributing to Tyst

Thanks for helping. Tyst is small and maintained by one person, so a short note first saves everyone time.

## Before you start

- **Bugs and ideas:** open an [issue](https://github.com/PeskyMiller/tyst/issues/new/choose). Issues are
  public: never paste a secret key, a passphrase or a private file.
- **Security problems:** report them privately, as [SECURITY.md](SECURITY.md) explains.
- **Code:** open an issue first for anything bigger than a small fix, so we can agree on the approach
  before you build it.

## How changes are made

The full guidelines are in [CLAUDE.md](CLAUDE.md). It's written for both people and AI assistants. In short:

- Tyst's promises come first: no permissions, nothing stored, secrets don't linger, and only text Tyst can
  stand behind.
- Encryption comes only from the age-encryption library. Tyst doesn't write its own, however small.
- Prefer no new dependencies. Anything that adds one, or touches keys, the clipboard, or how data is
  wiped, is agreed with the maintainer before work starts.
- Work on a branch and open a pull request. The maintainer merges.
- Unit tests, the check against the official Go age library, and the phone tests must pass. New
  behaviour gets a new test.
- Say plainly if AI helped with your change.

To build and test locally, see [How it's built](README.md#how-its-built) in the README.

## Licence of your contribution

By contributing, you agree that your contribution is licensed under the GNU General Public License,
version 3 or later, like the rest of Tyst.

You also give the maintainer permission to distribute your contribution as part of Tyst through app
stores, such as Google Play or Apple's App Store, even if a store's terms add restrictions that the GPL
wouldn't otherwise allow. The source code stays GPL and free for everyone.
