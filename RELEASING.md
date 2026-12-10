# Releasing Documents

The public repository uses standard GitHub-hosted Ubuntu runners. It does not use larger runners, Actions caches or uploaded Actions artifacts. Release archives are attached to GitHub Releases. npm publishing uses a trusted GitHub publisher rather than a stored npm token.

For a new release:

1. Choose a new semantic version. Update `package.json`, the root entries in `package-lock.json`, the matching heading in `CHANGELOG.md`, and the documentation release manifest.
2. Run the internal documentation and product qualification. Review changed examples and screenshots, or document why an unchanged contract needs no new example. Record the qualified runtime commit and documentation hashes in `docs/release-manifest.json`.
3. Push the qualified release commit to `main`. The Release workflow validates version and documentation consistency, checks types and lint, runs unit tests, builds with Medusa, and inspects the npm archive. It checks the bundled ExcelJS runtime against upstream package inventories, installs the exact tarball into a fresh consumer with a fresh cache, and blocks publication on high or critical runtime advisories. Application-supplied Medusa peers are qualified separately.
4. The workflow prepares a draft GitHub release at the exact source commit. With publishing enabled, it publishes that archive to npm, verifies registry integrity and makes the release public.

A retry uses the same tag and archive. The publish job waits up to five minutes for npm metadata within its ten-minute timeout; only registry 404 responses are retried. Authorization, rate-limit and other registry errors stop the job. An existing npm version must have the same integrity. Tags and published package versions are never overwritten. Source changes need a new version; documentation-only updates can remain on `main` without republishing the existing package.

Before invoking npm, the workflow attaches `npm-publication-attempt.json` to the draft release. This receipt binds the attempt to the exact source and archive. If a run stops after npm accepts the archive, a retry verifies the receipt and waits for registry metadata without publishing again. Once the registry integrity matches, it makes the GitHub release public.

If npm fails before accepting the archive, or the version remains absent after the wait, inspect the original npm output and registry state. A receipt records an attempt, not confirmed acceptance. Remove it only after confirming that no publication was accepted and authorizing another attempt. Never delete or replace a tag, package version or release archive to force a retry.

## First publication

Publish the first inspected release archive with an authorized npm account. Configure npm trusted publishing for GitHub organization `manta-js`, repository `medusa-plugin-documents`, workflow `release.yml`, allowing direct publishing. Set the repository variable `NPM_PUBLISH_ENABLED` to `true`, then rerun the Release workflow. Until this variable is enabled, only the draft release is prepared.

The full internal qualification, browser recipes and working tools stay on the maintainer's infrastructure. The manifest binds that review to the version and qualified source; its hashes alone do not execute or replace those reviews.
