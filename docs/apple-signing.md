# Apple signing setup and operation

## Organization configuration

The organization uses this publisher identity:

```text
Developer ID Application: V-Media s.r.o. (G663WAP3L2)
```

Credentials are configured in
[go-extras organization Actions secrets](https://github.com/organizations/go-extras/settings/secrets/actions),
and the public identity is configured in
[organization Actions variables](https://github.com/organizations/go-extras/settings/variables/actions).

| Setting | Kind | Required contents |
| --- | --- | --- |
| `APPLE_CERTIFICATE_BASE64` | Secret | Base64 of a `.p12` export containing the Developer ID Application certificate **and its private key**. |
| `APPLE_CERTIFICATE_PASSWORD` | Secret | Password protecting that `.p12` export. |
| `APPLE_ID` | Secret | Apple account authorized to notarize for the team. |
| `APPLE_APP_SPECIFIC_PASSWORD` | Secret | An app-specific password for that Apple account. |
| `APPLE_TEAM_ID` | Secret | The expected ten-character Team ID, matching the certificate. |
| `APPLE_SIGNING_IDENTITY` | Variable | Exact Developer ID Application certificate common name shown above. |

The initial configuration has `REPLACE_ME_*` placeholders for the certificate,
its export password, and the app-specific password. The Apple ID, Team ID,
and signing identity are configured. Replace the three placeholders before
validating credentials or preparing a signed release. The action fails
explicitly when any input is absent or remains a placeholder.

The configured scope is **Public repositories**, including future public
repositories in `go-extras`. The current GitHub Free organization plan does not
make organization Actions secrets or variables available to private repositories.
For a future private project, configure equivalent repository settings, or move
to a plan that supports organization settings for private repositories.
Organization secrets become usable configuration; each project's release
workflow still needs to call the signing action explicitly.

## Replace the three placeholders

### Certificate and private key

On the Mac that owns the existing signing identity, check:

```sh
security find-identity -v -p codesigning
```

In **Keychain Access → My Certificates**, locate the matching **Developer ID
Application** identity. Expand it to confirm that its private key is present.
Export the identity and key as a password-protected `.p12` file. A downloaded
`.cer` file alone does not contain the private key and cannot sign software.

If the existing `.p12` export is already available, reuse it. Encode it on the
Mac and copy the result:

```sh
base64 -i /path/to/developer-id.p12 | pbcopy
```

Open the organization secrets page, edit `APPLE_CERTIFICATE_BASE64`, and replace
its value with the clipboard contents. Edit `APPLE_CERTIFICATE_PASSWORD` and
enter the export password. Keep the existing repository access scope.

### Notarization authentication

In [Apple Account](https://account.apple.com/), use **Sign-In and Security →
App-Specific Passwords** to create a password for `go-extras`, or use the existing
dedicated notarization password if it is still available and valid. Replace
`APPLE_APP_SPECIFIC_PASSWORD` with that value.

The `.p12` password, app-specific password, and normal Apple account password
are different values. Only the first two are stored in the secrets above.
Do not paste a certificate, private key, or password into an issue, pull request,
workflow file, or workflow dispatch input.

### Optional GitHub CLI path

With `gh` authenticated as an organization owner with organization-secret
administration access, the same updates can be made from the Mac:

```sh
base64 -i /path/to/developer-id.p12 |
  gh secret set APPLE_CERTIFICATE_BASE64 --org go-extras --visibility all

gh secret set APPLE_CERTIFICATE_PASSWORD --org go-extras --visibility all
gh secret set APPLE_APP_SPECIFIC_PASSWORD --org go-extras --visibility all
```

The GitHub CLI calls this scope `all`. On the current Free organization plan,
the UI labels the effective scope **Public repositories**; private repositories
still cannot consume organization secrets.

The two final commands prompt for values. This avoids placing passwords in shell
arguments or command history. Existing GitHub secret values cannot be read back;
the UI and CLI replace them with newly supplied values.

## Validate credentials without signing software

Open [Validate Apple signing credentials](https://github.com/go-extras/.github/actions/workflows/validate-apple-signing.yml),
select **Run workflow**, and keep branch **master**. The workflow is manual-only
and refuses other branches. It does the following:

1. Reject missing or placeholder values.
2. Create a temporary keychain with a random password and restricted file permissions.
3. Import the certificate/private key and find one valid identity matching the configured publisher.
4. Check the certificate's Team ID, validity interval, and Developer ID Application certificate extension.
5. Run `notarytool store-credentials` to validate the Apple account credentials and save a temporary profile.
6. Restore the original keychain search list and delete the temporary credentials.

This workflow never invokes `codesign` or `notarytool submit`. A passing result
establishes that the credentials can be loaded and authenticated. A release must
still pass signing, Apple notarization, and native execution verification on its
actual final artifacts.

## Connect a project's release workflow

Pin both actions to the **same reviewed full commit SHA** of this repository.
Do not use a moving branch for a workflow handling signing credentials. The
current commit is available from the repository's commit page or:

```sh
gh api repos/go-extras/.github/commits/master --jq .sha
```

Call setup only in the trusted release-preparation job, after the unsigned build
and its qualification checks have completed. Pass the configured secrets
explicitly. If the project uses a reusable workflow, declare and pass the secrets
through each workflow boundary; organization secrets are not implicitly forwarded
to a called workflow.

The following step configuration shows the action interface. Replace
`<reviewed-commit-sha>` with the actual SHA in the project's workflow:

```yaml
- name: Set up Apple signing
  id: apple
  uses: go-extras/.github/actions/setup-apple-signing@<reviewed-commit-sha>
  with:
    certificate-base64: ${{ secrets.APPLE_CERTIFICATE_BASE64 }}
    certificate-password: ${{ secrets.APPLE_CERTIFICATE_PASSWORD }}
    apple-id: ${{ secrets.APPLE_ID }}
    app-specific-password: ${{ secrets.APPLE_APP_SPECIFIC_PASSWORD }}
    team-id: ${{ secrets.APPLE_TEAM_ID }}
    signing-identity: ${{ vars.APPLE_SIGNING_IDENTITY }}
```

The project-specific signing step consumes these outputs through environment
variables, without putting passwords into its own script arguments:

| Output | Use |
| --- | --- |
| `keychain-path` | Pass as `codesign --keychain` and `notarytool --keychain`. |
| `signing-identity` | Selected certificate SHA-1 fingerprint; pass as `codesign --sign` to avoid an ambiguous name match. |
| `notary-profile` | Pass as `notarytool --keychain-profile`. |
| `state-path` | Pass to the early-cleanup action below. |

After signing and notarization, remove credentials before executing application
tests or uploading artifacts:

```yaml
- name: Remove Apple signing credentials
  if: always() && steps.apple.outputs.state-path != ''
  uses: go-extras/.github/actions/cleanup-apple-signing@<reviewed-commit-sha>
  with:
    state-path: ${{ steps.apple.outputs.state-path }}
```

Automatic post-job cleanup is registered as a fallback and is safe after explicit
early cleanup. Only one setup instance should be active at a time in a job. Do not
alter the keychain search list between setup and cleanup. The default keychain is
not changed. The temporary `.p12` is removed immediately after import, and the
keychain has a two-hour unlock timeout.

## Responsibilities of each release pipeline

The shared action manages credentials. Each project owns its artifact format,
manifest rules, release qualification, and publication gates:

- Start from a qualified reproducible unsigned build. Keep its commit, input
  digests, and qualification evidence. Signing changes the binary bytes;
  timestamped signatures are not reproducible unsigned-build output.
- Sign every shipped executable or nested executable with Developer ID
  Application, hardened runtime, and a secure timestamp. Avoid broad entitlements
  unless the executable actually requires them.
- Regenerate every manifest and checksum affected by the signed bytes. For
  `goplsd`, this includes the private backend identity manifest.
- Submit the final distributable ZIP, disk image, or installer to Apple and
  require an `Accepted` result. Preserve the submission ID, log, final archive
  digest, and link to the unsigned input. A notarization timeout does not cancel
  Apple's submission; inspect the original submission before retrying it.
- Verify signed code against the expected Apple anchor, Developer ID Application
  type, Team ID, and identifier. Run actual installation/execution checks on
  fresh native macOS runners with quarantine retained and Gatekeeper enabled.
- Publish those exact verified artifacts without rebuilding or modifying them.

Standalone command-line executables and ZIP archives cannot carry a stapled
notarization ticket. For them, verification requires online ticket lookup, such
as `codesign --check-notarization` with a `notarized` requirement. A signed,
notarized `.pkg` or `.dmg` is a separate distribution option when an offline
ticket is required. Do not treat an app-only `spctl --type execute` check as the
sole acceptance test for a standalone CLI executable.

Ordinary CI must keep building unsigned development artifacts. Enabling this
organization configuration does not turn every build into a signing request.

## Rotation and rollback

The setup action rejects expired certificates and warns when the selected
certificate expires within 30 days. Use the actual certificate's expiry date;
do not assume a fixed certificate lifetime.

To rotate a certificate, export the replacement certificate and matching private
key to a new `.p12`, then update `APPLE_CERTIFICATE_BASE64` and
`APPLE_CERTIFICATE_PASSWORD` together. If the publisher name or team changes,
also update `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`, and the project's expected
publisher verification policy. Run the manual credential validation before the
next release. Existing projects using the organization settings receive the new
credentials without copying them into each repository.

To rotate notarization credentials, create a replacement app-specific password,
update `APPLE_APP_SPECIFIC_PASSWORD`, validate it, and then retire the previous
password. Keep certificate exports and their passwords in the owner's secure
backup; GitHub secrets are not a recoverable credential backup.

For a configuration rollback, restore the previous still-valid certificate
export/password and reviewed action SHA, then validate credentials again. For a
software rollback, distribute the previous verified release assets unchanged.
Do not rebuild or re-sign a historical release under the same published version.
A revoked or compromised identity requires replacement credentials and newly
qualified release artifacts; do not restore it as a rollback.

## References

- [GitHub: Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- [GitHub: Reusing workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [GitHub: Action metadata syntax and post actions](https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax)
- [Apple: Customizing the notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)
- [Apple TN3147: Migrating to the latest notarization tool](https://developer.apple.com/documentation/technotes/tn3147-migrating-to-the-latest-notarization-tool)
- [Apple TN3127: Inside Code Signing: Requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)
- [Apple DTS: Testing a Notarised Product](https://developer.apple.com/forums/thread/130560)
