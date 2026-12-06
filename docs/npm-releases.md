# Publish through GitHub Actions

[Publish to npm](https://github.com/devmwall/paperclip-agent-chat-voice/actions/workflows/publish.yml) publishes to **npmjs.org**. It tests and packs the tagged source in a job without publishing credentials. The publishing job receives the prebuilt tarball and does not execute package scripts.

## First release: one-time setup

The package does not need to exist before this step. npm supports [staging a new package](https://docs.npmjs.com/staged-publishing/), then approving it on the website.

1. Using the npm account that should own `paperclip-plugin-agent-chat-voice`, enable 2FA. In **Access Tokens → Generate New Token → Granular Access Token**, choose **Read and write (stage only)** for packages. The new unscoped name does not exist yet, so choose **All packages**. Use a short expiration and leave **Bypass two-factor authentication** off.
2. Add the token to the repository’s [Actions secrets](https://github.com/devmwall/paperclip-agent-chat-voice/settings/secrets/actions/new) as `NPM_BOOTSTRAP_TOKEN`.
3. Open **[Publish to npm](https://github.com/devmwall/paperclip-agent-chat-voice/actions/workflows/publish.yml) → Run workflow**, select branch **main** and mode **stage-first-release**. The pipeline verifies that the tarball matches the SHA-256 of the public v0.4.0 release and stages that exact version. **verify-only**, the default, performs a dry run without a token.
4. In your npmjs.com account settings, open **Staged Packages**, review **paperclip-plugin-agent-chat-voice@0.4.0**, and click **Approve** with 2FA. If a run already staged the version, approve the existing submission. After approval, revoke the bootstrap token on npm and remove its GitHub secret.

## Later releases: tags publish automatically

Before the next release, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) in the package’s **Settings → Trusted Publisher → GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `devmwall` |
| Repository | `paperclip-agent-chat-voice` |
| Workflow filename | `publish.yml` |
| Environment | Leave blank |
| Allowed action | Enable **`npm publish`** |

Configure the trust when ready to publish the next version: npm requires its first successful use within two days of setup. No npm token is needed for subsequent releases.

Update the package, lockfile, and plugin manifest to the new version and merge to `main`. Push a stable tag matching `package.json` (for example, `v0.4.1` for `0.4.1`). GitHub Actions tests, packs, and publishes the package with provenance. Ordinary branches, pull requests, and prerelease tags do not publish.
