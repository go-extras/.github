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
| `APPLE_API_KEY` | Secret | Raw, unencrypted PKCS#8 PEM contents of the App Store Connect **team** API key `.p8` file, including the BEGIN/END lines. **Do not Base64-encode it.** |
| `APPLE_API_KEY_ID` | Secret | The ten-character Key ID for that API key. |
| `APPLE_API_ISSUER_ID` | Secret | The App Store Connect team Issuer ID, in UUID form. |
| `APPLE_TEAM_ID` | Secret | The expected ten-character Team ID, matching the certificate. |
| `APPLE_SIGNING_IDENTITY` | Variable | Exact Developer ID Application certificate common name shown above. |

This uses the same API key secret names as the existing `stokaro` release
workflows. Reuse an existing working team API key for the same Apple Developer
team if its `.p8` file is available. **To finish the current migration, replace
the three newly created API placeholders: `APPLE_API_KEY`, `APPLE_API_KEY_ID`,
and `APPLE_API_ISSUER_ID`.** Existing certificate secrets have been retained;
their current values are not readable. Keep any valid certificate settings.
The Team ID and signing identity are already configured. Replace any remaining
`REPLACE_ME_*` values before validating
credentials or preparing a signed release. The action fails explicitly when any
required input is absent or remains a placeholder.

The Team ID identifies the expected code-signing publisher. The API Issuer ID is
a different value: it identifies the App Store Connect team used for
notarization authentication. This workflow uses a team API key and does not
require an Apple ID or an app-specific password. Existing `APPLE_ID` and
`APPLE_APP_SPECIFIC_PASSWORD` secrets can remain stored; the action does not read
them.

The configured scope is **Public repositories**, including future public
repositories in `go-extras`. The current GitHub Free organization plan does not
make organization Actions secrets or variables available to private repositories.
For a future private project, configure equivalent repository settings, or move
to a plan that supports organization settings for private repositories.
Organization secrets become usable configuration; each project's release
workflow still needs to call the signing action explicitly.

## Supply the certificate and API key settings

For the API key migration, complete the [team API key settings](#app-store-connect-team-api-key)
below. The certificate instructions are for initial setup or certificate rotation;
there is no need to repeat them if those two secrets already hold valid values.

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

### App Store Connect team API key

In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api),
open **Users and Access → Integrations → App Store Connect API → Team Keys**.
Use the existing team key already authorized for notarization, or create a team
key with the required access for that Apple Developer team. This workflow expects
the team key's Key ID and the team's Issuer ID.

Set these three organization secrets:

1. `APPLE_API_KEY`: the complete raw text from `AuthKey_<KEY_ID>.p8`, including
   `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----`. Preserve the
   line breaks. To copy it on macOS, use `pbcopy < /path/to/AuthKey_KEYID.p8`.
2. `APPLE_API_KEY_ID`: the Key ID shown next to that key in App Store Connect.
3. `APPLE_API_ISSUER_ID`: the Issuer ID shown on the Team Keys page. This is a
   UUID, not the ten-character Apple Developer Team ID.

The `.p8` is a private key, separate from the Developer ID certificate's `.p12`
export and its password. Apple only offers the API private key for download once.
If the existing `.p8` file is unavailable, create and securely retain a new team
key; GitHub settings do not expose saved secret values for reading or copying.
Do not paste a certificate, private key, or password into an issue, pull request,
workflow file, or workflow dispatch input.

### Optional GitHub CLI path

With `gh` authenticated as an organization owner with organization-secret
administration access, the same updates can be made from the Mac:

```sh
base64 -i /path/to/developer-id.p12 |
  gh secret set APPLE_CERTIFICATE_BASE64 --org go-extras --visibility all

gh secret set APPLE_CERTIFICATE_PASSWORD --org go-extras --visibility all

gh secret set APPLE_API_KEY --org go-extras --visibility all < /path/to/AuthKey_KEYID.p8
gh secret set APPLE_API_KEY_ID --org go-extras --visibility all
gh secret set APPLE_API_ISSUER_ID --org go-extras --visibility all
```

The GitHub CLI calls this scope `all`. On the current Free organization plan,
the UI labels the effective scope **Public repositories**; private repositories
still cannot consume organization secrets.

Commands without redirected input prompt for values. This avoids placing
passwords or key contents in shell arguments or command history. The `.p12`
export is Base64-encoded; the `.p8` is supplied as raw PEM text. Existing GitHub
secret values cannot be read back; the UI and CLI replace them with newly
supplied values.

## Validate credentials without signing software

Open [Validate Apple signing credentials](https://github.com/go-extras/.github/actions/workflows/validate-apple-signing.yml),
select **Run workflow**, and keep branch **master**. The workflow is manual-only
and refuses other branches. It does the following:

1. Reject missing or placeholder values, malformed API key identifiers, and API
   keys that are not unencrypted EC P-256 PKCS#8 PEM.
2. Create a temporary keychain with a random password and restricted file permissions.
3. Import the certificate/private key and find one valid identity matching the configured publisher.
4. Check the certificate's Team ID, validity interval, and Developer ID Application certificate extension.
5. Run `notarytool store-credentials` with `--key`, `--key-id`, and `--issuer` to validate the team
   API credentials and save a temporary profile.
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
    api-key: ${{ secrets.APPLE_API_KEY }}
    api-key-id: ${{ secrets.APPLE_API_KEY_ID }}
    api-issuer-id: ${{ secrets.APPLE_API_ISSUER_ID }}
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
not changed. The temporary `.p12` is removed immediately after certificate
import. The API key `.p8` is created exclusively as a regular file with mode
`0600` in the action's `0700` directory, then removed immediately after
`notarytool store-credentials`, including when authentication fails. Subsequent
notarization commands use only the keychain profile. The keychain has a two-hour
unlock timeout.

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

To rotate notarization credentials, create a replacement App Store Connect team
API key, update `APPLE_API_KEY` and `APPLE_API_KEY_ID`, and confirm that
`APPLE_API_ISSUER_ID` identifies the same team. Validate the replacement before
revoking the previous key. A change of Apple Developer team also requires
matching publisher certificate settings and verification policy. Keep certificate
exports, their passwords, and the original `.p8` files in the owner's secure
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
- [Apple: Creating API Keys for App Store Connect API](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api)
- [Apple TN3127: Inside Code Signing: Requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)
- [Apple DTS: Testing a Notarised Product](https://developer.apple.com/forums/thread/130560)
