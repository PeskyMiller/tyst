# Security policy

Tyst protects files and keys, so security problems are taken seriously. Thank you for reporting them
privately first.

## Reporting a vulnerability

**Please don't open a public issue.** Instead, use GitHub's private reporting:
[Report a vulnerability](https://github.com/PeskyMiller/tyst/security/advisories/new)
(the **Security** tab › **Report a vulnerability**). Only the maintainer can see it.

Helpful to include:

- the Tyst version (About in the app) and your Android version
- what happens, and how to make it happen
- what an attacker could gain: read a secret, keep something from being wiped, and so on

Tyst is maintained by one person in their spare time. You can expect a first reply within a week, and a
fix as soon as one is ready, with credit in the release notes if you'd like it. Please give a fix a
chance to ship before you publish details.

## Supported versions

Only the latest release gets fixes. Updates are signed with the same key, so updating is safe; see
[Check your download](README.md#check-your-download).

## What's in scope

- Tyst's app and its build and release setup in this repository.
- Problems in age itself or in the age-encryption library belong with
  [their maintainers](https://github.com/FiloSottile); please tell us too if Tyst is affected.

What Tyst promises, how it was reviewed, and the limits it can't get around (for example, that text typed in
the app can't be overwritten in memory, only dropped) are in the
[security review](docs/security-review-2026-11.md).
