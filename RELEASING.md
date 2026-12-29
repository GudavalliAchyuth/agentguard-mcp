# Releasing AgentGuard

This document describes the end-to-end release procedure for `agentguard-mcp-server` (npm), `agentguard-mcp-sdk` (PyPI), and the multi-arch container image (`ghcr.io/<owner>/<repo>`).

## Prerequisites

1. **Default Branch = `main`**: Ensure GitHub default branch is set to `main` and protected per [`docs/maintainers/GITHUB_SETTINGS.md`](docs/maintainers/GITHUB_SETTINGS.md).
2. **Protected `release` Environment**: GitHub repository Settings → Environments → `release` must configure **Required reviewers** (manual maintainer approval) and deployment branch/tag policy before `publish-npm`, `publish-pypi`, `publish-container`, or `github-release` execute.
3. **First Manual npm Publish + Trusted Publishing (OIDC)**:
   - npm only allows configuring OIDC Trusted Publishing on an **existing** package. For the very first release of `agentguard-mcp-server`:
     1. Ensure your npm account has **Two-Factor Authentication (2FA)** enabled for write/publish actions.
     2. Build and pack locally (`npm run build && npm pack --pack-destination dist-npm`), inspect the tarball, and run the initial manual publish with OTP:
        ```bash
        npm publish dist-npm/agentguard-mcp-server-<version>.tgz --access public --otp=<6-digit-2FA-code>
        ```
     3. Immediately on `npmjs.com` → `agentguard-mcp-server` → **Settings** → **Trusted Publisher**, bind GitHub owner/repo, workflow `.github/workflows/release.yml`, and environment `release`, then set 2FA/token publishing mode to disallow automation tokens so future CI releases use OIDC (`id-token: write`) with `--provenance` and zero stored `NPM_TOKEN`.
4. **PyPI Pending Publisher (OIDC)**:
   - PyPI supports registering a **Pending Publisher** before the first package upload:
     1. On `pypi.org` → **Your account** → **Publishing** → **Add a new pending publisher**.
     2. Enter PyPI project name `agentguard-mcp-sdk`, GitHub owner/repo, workflow filename `release.yml`, and environment name `release`.
     3. Future CI tag releases authenticate cleanly via `pypa/gh-action-pypi-publish` OIDC without storing `PYPI_API_TOKEN`.
5. **CI Gate on `main`**: Every release tag must point to a commit reachable from `origin/main` with a green run of `.github/workflows/ci.yml` verified by `scripts/verify-release-ci.mjs`.

## Pre-Release Checklist

Run all checks locally on a clean `main` branch before running a dry run or tagging:

1. **Update version manifests cleanly**:
   Ensure `package.json`, `package-lock.json`, `server.json`, `deploy/k8s/agentguard.yaml`, `public/admin.html`, and `sdk/python/pyproject.toml` carry the target `X.Y.Z` version (and `package.json#mcpName` matches `server.json#name`), then run:
   ```bash
   npm run check:versions
   ```
2. **Verify [`CHANGELOG.md`](CHANGELOG.md) & release date placeholder**:
   Keep the target release heading `## [X.Y.Z] - YYYY-MM-DD` under `## [Unreleased]`. During release execution, `scripts/set-release-date.mjs` automatically populates `YYYY-MM-DD` with today's UTC date before generating release notes. Confirm extraction and date tooling locally:
   ```bash
   node scripts/set-release-date.mjs --tag vX.Y.Z --check
   node scripts/extract-release-notes.mjs --tag vX.Y.Z
   ```
3. **Verify workflow pin integrity, consistency, & full test suites**:
   ```bash
   npm run verify:action-pins
   npm run check:consistency
   npm run lint
   npm run format:check
   npm run build
   npx --no-install tsc --noEmit --noUnusedLocals --noUnusedParameters
   npm test
   npm run test:adversarial
   PYTHONPATH=sdk/python python3 -m unittest discover -s sdk/python/tests -v
   ```
4. **Confirm CI is green on `main`**:
   Push the version/changelog commit to `main` and wait for `.github/workflows/ci.yml` (`Consistency`, `Lint & Typecheck`, `Test Matrix (Node 22)`, `Full Suite (PostgreSQL 16)`, both `Adversarial Suite` jobs, `Real-Client E2E`, `CodeQL SAST`, `npm audit & CycloneDX SBOM`, `Secret Scan (Gitleaks)`, `Docker Build & Trivy Scan`, and `Docker Compose Persistence E2E`) to finish with status `success`.
5. **Run a manual Release Dry Run (`workflow_dispatch`)**:
   In GitHub Actions → **Release** → **Run workflow**, trigger a manual run against `main`. This executes `verify-release-ci.mjs --dry-run`, full build/tests/tarball E2E/adversarial suites, Python wheel/sdist build, dated `CHANGELOG` extraction + SBOM/checksums, and container Trivy `CRITICAL,HIGH` scanning without publishing packages, pushing to GHCR, or creating a GitHub Release.

## Creating & Publishing a Release

### Stable Release (`vX.Y.Z`)

1. Pull the latest `main` commit and create an annotated tag matching the manifest version:
   ```bash
   git checkout main
   git pull --ff-only
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```
2. `.github/workflows/release.yml` runs automatically on tags matching `v*`:
   - **`verify-and-package`**:
     - Confirms the tag commit is an ancestor of `origin/main` and passed `.github/workflows/ci.yml` via `scripts/verify-release-ci.mjs` (printing exact missing or failed CI job names on failure).
     - Confirms all manifests and `deploy/k8s/agentguard.yaml` match `vX.Y.Z` via `scripts/check-versions.mjs`.
     - Runs lint, strict typecheck, build, packaging allowlist verification (`scripts/check-packaging.mjs`), the unit/integration suite (`>= 180` tests), real-client tarball E2E (`scripts/real-client-e2e.mjs`), and the packed-tarball adversarial suite (`>= 140` tests).
     - Builds the Python SDK wheel/sdist, runs Python unit tests, populates the UTC release date via `scripts/set-release-date.mjs`, generates a CycloneDX production SBOM (`sbom.cdx.json`) using pinned `@cyclonedx/cyclonedx-npm@7.0.1`, generates `SHA256SUMS.txt` covering `.tgz`, `.whl`, `.tar.gz`, and `sbom.cdx.json`, and extracts the release section via `scripts/extract-release-notes.mjs`.
   - **`verify-container`**:
     - Builds the local `linux/amd64` Docker image and blocks if Trivy detects unfixed/fixable `HIGH` or `CRITICAL` vulnerabilities (`exit-code: "1"`).
   - **`publish-container`** *(awaits `release` environment approval)*:
     - Builds & pushes multi-arch (`linux/amd64`, `linux/arm64`) images to `ghcr.io/<owner>/<repo>:<version>`, `<major>.<minor>`, and `latest` (stable tags only), and attaches build provenance (`actions/attest-build-provenance`) + CycloneDX SBOM (`actions/attest-sbom`) attestations.
   - **`publish-npm`** *(awaits `release` environment approval)*: Publishes the exact tested tarball using npm OIDC Trusted Publishing with `--provenance`.
   - **`publish-pypi`** *(awaits `release` environment approval)*: Publishes the exact tested wheel/sdist using PyPI Trusted Publishing.
   - **`github-release`** *(awaits all publish jobs)*: Verifies `sha256sum -c SHA256SUMS.txt` and runs `gh release create` to publish a GitHub Release with the npm tarball, Python wheel/sdist, `sbom.cdx.json`, `SHA256SUMS.txt`, and dated `CHANGELOG.md` notes.

### Release Candidate (`vX.Y.Z-rc.N`) Flow

Because npm and PyPI never allow overwriting a published stable version number, publish release candidates under a pre-release identifier:

1. Bump package manifests to the pre-release version (e.g. `4.0.0-rc.1`; remember Python `setuptools` normalizes PEP 440 pre-releases during wheel/sdist build) and ensure `## [4.0.0-rc.1] - YYYY-MM-DD` exists in `CHANGELOG.md`.
2. Push to `main`, confirm green CI, tag `git tag -a v4.0.0-rc.1 -m "Release v4.0.0-rc.1"`, and push the tag.
3. In `.github/workflows/release.yml`, any tag containing `-` (such as `v4.0.0-rc.1`) automatically:
   - Publishes npm with `--tag next` (`npm publish ... --tag next --provenance --access public`) so `npm install agentguard-mcp-server@latest` stays on the latest stable version.
   - Omits the floating `latest` tag on the GHCR multi-arch container image.
   - Marks the GitHub Release with `--prerelease`.
4. Once validated, bump manifests to the final `X.Y.Z` version on `main`, confirm green CI, and tag `vX.Y.Z`.

## Verifying Published Artifacts & Rollback

- Verify downloaded release assets against the attached checksums:
  ```bash
  sha256sum -c SHA256SUMS.txt
  ```
- **Hotfix / Rollback**: Never delete and re-push an already published git tag or overwrite published npm/PyPI versions. If a regression escapes post-publish, deprecate the affected npm version (`npm deprecate`), yank the PyPI release in PyPI project management, cut a patch release `vX.Y.(Z+1)` from `main`, and document the notice in `CHANGELOG.md`.
