# GitHub Repository Settings Checklist

Configure every setting below under **Settings** on `sreejith1357/agentguard-mcp` before cutting the first tagged release from `.github/workflows/release.yml`.

## 1. General & Default Branch

- **Settings → General → Default branch**: Rename the default branch from `master` to **`main`** (both `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/verify-release-ci.mjs`, and `RELEASING.md` require `main`).
- **Settings → General → Features**:
  - Enable **Discussions** (`hasDiscussionsEnabled: true`) for community Q&A, launch feedback, and roadmap proposals (keep security reports out of public Discussions; route them to Private Vulnerability Reporting).
  - Enable **Automatically delete head branches** after pull request merge.
  - Under **Pull Requests**: enable Squash merging and Rebase merging as desired, and require linear/clean PR attribution matching `DCO`/`Apache-2.0`.

## 2. Branch Protection Rules (`main`)

Create a **Branch protection rule** (or Ruleset) targeting **`main`**:

- [x] **Require a pull request before merging** (require approval count `>= 1` once collaborating; dismiss stale pull request approvals when new commits are pushed).
- [x] **Require status checks to pass before merging** and **Require branches to be up to date before merging**.
  Select every required check emitted by `.github/workflows/ci.yml`:
  1. `Consistency`
  2. `Lint & Typecheck`
  3. `Test Matrix (Node 22)`
  4. `Full Suite (PostgreSQL 16)`
  5. `Adversarial Suite (Packed Tarball + SQLite + Strict npm install)`
  6. `Adversarial Suite (Packed Tarball + PostgreSQL 16 + Strict npm install)`
  7. `Real-Client E2E (Packed Tarball + npx + SDK)`
  8. `CodeQL SAST (javascript-typescript)`
  9. `CodeQL SAST (python)`
  10. `Dependency Review`
  11. `npm audit & CycloneDX SBOM`
  12. `Secret Scan (Gitleaks)`
  13. `Docker Build & Trivy Scan`
  14. `Docker Compose Persistence E2E`
- [x] **Require conversation resolution before merging**.
- [x] **Do not allow bypassing the above settings** (also apply rules to administrators).
- [x] **Restrict force pushes** and **block branch deletions** on `main` and release tags (`v*` tag ruleset).

## 3. Code Security & Analysis

Under **Settings → Code security** (or **Security & analysis**):

- [x] **Dependency graph**: Enabled (required by `Dependency Review`).
- [x] **Dependabot alerts**: Enabled.
- [x] **Dependabot security updates**: Enabled.
- [x] **Dependabot version updates**: Active via [`.github/dependabot.yml`](../../.github/dependabot.yml) covering `npm`, `pip`, `docker`, and `github-actions`.
- [x] **Code scanning (CodeQL)**: Default/advanced setup paired with `.github/workflows/ci.yml` (`codeql` job for `javascript-typescript` and `python`).
- [x] **Secret scanning**: Enabled.
- [x] **Secret scanning → Push protection**: Enabled to reject commits containing high-confidence tokens before they reach `main` or PR branches.
- [x] **Private vulnerability reporting**: Enabled (referenced by [`SECURITY.md`](../../SECURITY.md)).

## 4. Protected `release` Environment & Package Registry Trust

Under **Settings → Environments → New environment → `release`**:

- [x] **Required reviewers**: Add maintainer GitHub handle(s) (`sreejith1357`) so `publish-container`, `publish-npm`, `publish-pypi`, and `github-release` pause for explicit approval on real `v*` tag pushes.
- [x] **Deployment branches and tags**: Restrict `release` environment deployments exclusively to **Selected tags**: `v*`.
- [x] **Workflow permissions**: Keep repository default `GITHUB_TOKEN` permissions read-only (`Read repository contents and packages permission`); `.github/workflows/release.yml` elevates `packages: write`, `attestations: write`, `id-token: write`, and `contents: write` strictly per publish job.
- [x] **npm Trusted Publisher**: After the one-time 2FA manual initial publish of `agentguard-mcp-server` (see [`RELEASING.md`](../../RELEASING.md)), bind `sreejith1357/agentguard-mcp`, `.github/workflows/release.yml`, and environment `release` in npm package settings.
- [x] **PyPI Pending / Trusted Publisher**: Register `agentguard-mcp-sdk` bound to `sreejith1357/agentguard-mcp`, `release.yml`, and environment `release` on `pypi.org`.
- [x] **GHCR Package Visibility**: After the first `publish-container` run pushes `ghcr.io/sreejith1357/agentguard-mcp`, set package visibility to **Public** under Package Settings and link it to `sreejith1357/agentguard-mcp`.
