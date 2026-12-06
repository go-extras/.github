# Shared release infrastructure for go-extras

This repository contains the shared Apple Developer ID credential setup used by
release workflows in `go-extras`.

**Signing and notarization are reserved for release preparation.** Ordinary
builds, pull requests, tests, and scheduled qualification runs remain unsigned.
The manual credential validation workflow does not sign a binary or submit
anything for notarization.

## Available actions

| Action | Purpose |
| --- | --- |
| [`actions/setup-apple-signing`](actions/setup-apple-signing) | Validate and import a Developer ID Application identity into an isolated keychain; validate an App Store Connect team API key and store a temporary `notarytool` profile. |
| [`actions/cleanup-apple-signing`](actions/cleanup-apple-signing) | Delete the temporary credentials immediately after signing and notarization. The setup action also registers automatic post-job cleanup. |

Both actions are dependency-free JavaScript actions using Node.js 24 and native
macOS tools. The setup action supports ephemeral GitHub-hosted macOS runners.
It rejects pull request events, missing values, and `REPLACE_ME` placeholders
before it creates a keychain.

See [Apple signing setup and operation](docs/apple-signing.md) for credential
replacement, release integration, certificate rotation, and rollback.

## Validation

The [Test signing infrastructure](.github/workflows/test.yml) workflow runs
credential-free unit tests. It uses a public test certificate and mocked
keychain operations; it never contacts Apple's notarization service.

After supplying the certificate and App Store Connect team API key settings, run
[Validate Apple signing credentials](https://github.com/go-extras/.github/actions/workflows/validate-apple-signing.yml)
manually on `master`. It validates the certificate, private key, expected
publisher, and API credentials for notarization, then removes the temporary
keychain. This validation is separate from the final native verification of a
specific signed release.
