# Releasing

Versions and changelogs are managed with [Changesets](https://changesets.dev). The package is private, so
Changesets only bumps `package.json` (which WXT uses as the manifest version), writes `CHANGELOG.md`, and tags
releases; the extension itself ships through `wxt submit`.

## Day to day

- For a user-visible change, run `pnpm changeset`, pick a bump (patch/minor/major) and describe the change for
  users. Commit the generated `.changeset/*.md` with the change. A bot comment on each PR says whether it has one.
- Changes that need no release (tests, CI, docs) don't need a changeset.

## Workflows

- `ci.yml`: lint, typecheck, unit tests, e2e tests and zips for Chrome, Firefox and Edge, on PRs and `main`.
- `changeset-status.yml`: comments on PRs whether they include a changeset (PRs from branches of this repo; not
  forks, whose read-only token cannot comment).
- `release.yml`, on each push to `main`:
  1. With pending changesets, it opens or updates the **Version Packages** PR (version bump + changelog).
  2. Once that PR is merged, it pushes the `vX.Y.Z` tag, creates the GitHub Release from the changelog, attaches
     the zips (`*-chrome.zip`, `*-firefox.zip`, `*-sources.zip`) and calls `submit.yml`.
- `submit.yml`: submits a release's zips to the stores, one job per store, each in its own environment (approval
  required). Run it by hand (Actions → Submit to stores) to retry a store or, with **Dry run**, to check credentials.

CI doesn't run on the Version Packages PR by itself (PRs opened with `GITHUB_TOKEN` trigger no workflows): run
**CI** on its branch by hand (Actions → CI → Run workflow) before merging.

## Setup

Repository settings:

- Actions → General: enable **Allow GitHub Actions to create and approve pull requests**.
- Environments `chrome-web-store`, `firefox-addons`, `edge-addons`: required reviewers, deployment branches and
  tags limited to `main` and `v*`.

### Chrome Web Store (API v2, keyless)

1. In a Google Cloud project, enable the **Chrome Web Store API** and create a service account (no keys).
2. Create a Workload Identity pool with a GitHub OIDC provider (issuer `https://token.actions.githubusercontent.com`),
   with the attribute condition
   `assertion.repository == 'okdevme/unison' && assertion.environment == 'chrome-web-store'`.
3. Grant the pool's principal set for the repository
   (`principalSet://iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/attribute.repository/okdevme/unison`,
   with `attribute.repository` mapped to `assertion.repository`) `roles/iam.workloadIdentityUser` on the service
   account.
4. In the Chrome Web Store developer dashboard (Account), add the service account's email.
5. Variables of the `chrome-web-store` environment:
   - `GCP_WORKLOAD_IDENTITY_PROVIDER`: `projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>`
   - `GCP_SERVICE_ACCOUNT`: the service account's email
   - `CHROME_EXTENSION_ID`: `gldhkhpdcagcgfjglipipfighjgjpdgk`
   - `CHROME_PUBLISHER_ID`: from the developer dashboard

### Firefox Add-ons (not enabled yet)

1. Create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
2. `firefox-addons` environment: variable `FIREFOX_EXTENSION_ID` (`unison@extension`), secrets
   `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`.
3. Check the sources zip rebuilds the same extension (`pnpm i && pnpm zip:firefox` inside it) and tell reviewers how
   to build it, then set the repository variable `FIREFOX_SUBMIT` to `true`.

### Edge Add-ons (not enabled yet)

1. Create API credentials in Partner Center (Microsoft Edge → Publish API).
2. `edge-addons` environment: variable `EDGE_PRODUCT_ID`, secrets `EDGE_CLIENT_ID` and `EDGE_API_KEY`.
3. Set the repository variable `EDGE_SUBMIT` to `true`.
