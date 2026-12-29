# Public Launch & First-Release Operator Playbook

This guide captures the remaining maintainer-owned execution steps once code gates on `chore/release-prep` are green.

## 1. Version & Repository Hygiene Findings

- **Registry state**: `agentguard-mcp-server` (`3.1.0`, `3.1.1`, `3.1.2`) and `agentguard-mcp-sdk` (`3.1.0`, `3.1.1`, `3.1.2`) are already published on npm and PyPI, so **`4.0.0`** is the next consistent SemVer major release *(unless both packages are renamed)*. Official MCP Registry (`io.github.sreejith1357/agentguard-mcp`), Glama, and Smithery do not list this repository yet.
- **Git history exposure note**: Historical `agentguard.db` blobs in commits `2eac2a91`..`21d78031` (deleted in `e9f79a46`) included `10` active `api_keys` SHA-256 hashes + prefixes, `17` loopback `admin_audit_logs` rows, `0` `webhooks` rows, and `1` tenant row with a `gmail.com` email + notes. Rotate any real credentials created outside local testing, confirm `forks_count === 0` on GitHub, and recreate/force-clean `main` from a fresh single-commit export (`git archive`) using a GitHub `noreply` email (`git config user.email`) before the initial public push.

## 2. Clean Repo Reset + Initial Push Commands (Human Step)

```bash
# 1. Confirm git author uses your GitHub noreply address:
git config user.email "<id>+sreejith1357@users.noreply.github.com"

# 2. Export a clean history-free snapshot from your verified HEAD:
mkdir -p /tmp/agentguard-clean
git archive HEAD | tar -x -C /tmp/agentguard-clean
cd /tmp/agentguard-clean
git init -b main
git add -A
git commit -m "chore: AgentGuard MCP v4.0.0 initial hardened public release"
git remote add origin https://github.com/<OWNER>/<REPO>.git
git push -u origin main
```

Push to `main` triggers `.github/workflows/ci.yml` (`Consistency`, `Lint & Typecheck`, `Test Matrix (Node 22)`, `Full Suite (PostgreSQL 16)`, SQLite & Postgres `Adversarial Suite`, `Real-Client E2E`, `CodeQL SAST`, `npm audit & CycloneDX SBOM`, `Secret Scan (Gitleaks)`, `Docker Build & Trivy Scan`, and `Docker Compose Persistence E2E`) so every required check name becomes selectable under GitHub Branch Protection.

## 3. Initial npm Publish (`--tag next`) + OIDC Trusted Publishing

Because npm requires a package to exist before configuring OIDC Trusted Publishing, avoid burning `v4.0.0` or colliding with `v4.0.0-rc.1`:

1. Bump package manifests to `4.0.0-rc.0` (or `4.0.0-rc.1` for the manual step, then `4.0.0-rc.2` for the automated CI step) and build/pack locally:
   ```bash
   npm ci && npm run build
   npm pack --pack-destination dist-npm
   npm publish dist-npm/agentguard-mcp-server-4.0.0-rc.0.tgz --tag next --access public --otp=<6-digit-2FA-code>
   ```
2. On `npmjs.com` → `agentguard-mcp-server` → **Settings** → **Trusted Publisher**, bind `<OWNER>/<REPO>`, workflow `.github/workflows/release.yml`, and environment `release`, and disable static automation token publishing.
3. Configure PyPI Pending Publisher on `pypi.org` for `agentguard-mcp-sdk` (same owner/repo, `release.yml`, `release` environment).
4. Push `v4.0.0-rc.1` (`git tag -a v4.0.0-rc.1 -m "Release v4.0.0-rc.1" && git push origin v4.0.0-rc.1`), approve the `release` environment in GitHub Actions, and verify every job passes.

## 4. Clean Pre-Release Smoke Verification

```bash
# Clean directory npm pre-release install
mkdir -p /tmp/ag-rc-check && cd /tmp/ag-rc-check
npm init -y
npm install agentguard-mcp-server@next
npx agentguard-mcp-server --help

# GHCR multi-arch image check (replace <owner>/<repo> and tag)
docker run --rm -p 127.0.0.1:3000:3000 \
  -e AGENTGUARD_DEV_MODE=true \
  -e STORAGE_BACKEND=sqlite \
  ghcr.io/<owner>/<repo>:4.0.0-rc.1
```

## 5. Final `v4.0.0` Release & Registry Submissions

1. Bump manifests to `4.0.0`, verify green CI on `main`, and push `v4.0.0`.
2. Approve `release` environment, confirm `github-release` attaches `.tgz`, `.whl`, `.tar.gz`, `sbom.cdx.json`, `SHA256SUMS.txt`, and dated `CHANGELOG.md` notes, and set `ghcr.io/<owner>/<repo>` visibility to **Public** under GitHub Packages settings.
3. Publish/claim directory listings:
   - **Official MCP Registry** *(requires npm `4.0.0` tarball live with matching `package.json#mcpName`)*:
     ```bash
     mcp-publisher login github
     mcp-publisher validate server.json
     mcp-publisher publish
     ```
   - **Glama**: Submit repo URL on `glama.ai/mcp/servers` and complete **Claim ownership** (reads root `glama.json`).
   - **Smithery / Arcade**: Submit repo URL or run `smithery` publish flow using root `smithery.yaml`.

## 6. Community Launch Copy (Honest Advisory Pitch)

> **Show HN**: AgentGuard MCP v4.0.0 – Self-hosted advisory guardrail MCP server (loop detection, circuit breakers, SSRF-pinned probes, tamper-evident audit logs)
>
> AgentGuard MCP is an Apache-2.0 self-hosted MCP server providing 12 advisory guardrail tools over Streamable HTTP, legacy SSE, and `--stdio` (SQLite WAL or PostgreSQL 16).
>
> What it is **not**: AgentGuard is not an inline blocking proxy unless placed behind your host orchestrator or gateway—tools return structured verdicts (`OPEN`, `loop_detected`, anomaly scores) rather than intercepting third-party calls natively, and prompt-injection checks are signature-based (256 KB scan cap), not an LLM classifier.
>
> Built with AI assistance and verified with 217 unit/integration tests, 155+ packed-tarball black-box adversarial tests (SSRF DNS rebinding, 200-way quota races, two-instance Postgres, SIGKILL crash recovery), CodeQL, Trivy, and Gitleaks—we also opened a public security-review request issue asking human reviewers to audit `ssrfGuard.ts`, `auth.ts`, and `webhookCrypto.ts` before broader production adoption.
