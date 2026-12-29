# Security Review Request (GitHub Issue Draft)

Use the template below when creating the public **"Security review requested: SSRF guard, tenant auth, and webhook crypto"** GitHub issue right after your pre-release is live.

---

**Issue Title**: `Security review requested: SSRF guard, auth/tenancy isolation, and webhook crypto`

**Body**:

```markdown
## Why We Are Asking for Human Security Review

AgentGuard MCP v4.0.0 was developed with AI assistance and verified across unit/integration tests, black-box packed-tarball adversarial tests, CodeQL, Trivy, and Gitleaks. Automated suites are **not** a substitute for independent human security review.

Before recommending production multi-tenant adoption, we are explicitly seeking external scrutiny on our three highest-risk security modules.

## Priority Review Targets

1. **SSRF & Pinned-DNS Guard — [`src/utils/ssrfGuard.ts`](../../src/utils/ssrfGuard.ts)**
   - Pre-connect DNS resolution via `dns.lookup` (`all: true`) and pinned socket `lookup` hook
   - Private/reserved/CGNAT/NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`)/6to4 (`2002::/16`) CIDR blocking + IP canonicalization
   - Port allowlist (`80`/`443` default), redirect re-validation, `https` → `http` downgrade blocking, and stream byte/timeout caps

2. **Authentication, Scopes & Tenant Context — [`src/utils/auth.ts`](../../src/utils/auth.ts) & [`src/utils/apiKeyStore.ts`](../../src/utils/apiKeyStore.ts)**
   - `AsyncLocalStorage` fail-closed tenant context (`MissingTenantContextError` outside `--stdio`)
   - Timing-safe key verification, empty `[]` scope zero-access enforcement, LRU key cache bounded at 10,000 entries
   - Admin vs API key separation, SSE `/messages` key identity binding, `X-Forwarded-*` refusal in dev mode

3. **Webhook Encryption & Signing — [`src/utils/webhookCrypto.ts`](../../src/utils/webhookCrypto.ts) & [`src/utils/webhookDispatcher.ts`](../../src/utils/webhookDispatcher.ts)**
   - AES-256-GCM at-rest encryption (`enc:v1:...`) with `webhook.id` AAD binding and KEK rotation
   - Dual HMAC signing (`t=<ts>,v2=<sig>,v1=<legacy>`), replay window enforcement, and `requireV2` option

4. **Context & Known Advisory Boundaries — [`docs/THREAT_MODEL.md`](../THREAT_MODEL.md)**
   - AgentGuard tools are strictly **advisory** (structured verdicts, not an inline blocking proxy)
   - Prompt injection scanning is signature-based (256 KB cap, non-semantic)
   - SQLite mode is single-node only; horizontal HA requires PostgreSQL (`STORAGE_BACKEND=postgres`)

## Specific Questions for Reviewers

- Are there any remaining IPv4/IPv6 encoding, DNS rebinding, redirect, or parser edge cases in `ssrfGuard.ts` or `webhookDispatcher.ts`?
- Can any Express middleware error path, SSE route, batch JSON-RPC handler, or `AsyncLocalStorage` boundary leak tenant data or bypass scope checks?
- Are there cryptographic weaknesses in KEK AAD binding (`webhookCrypto.ts`), audit log HMAC checkpointing (`auditHash.ts`), or dev-mode key derivation?

## Disclosure

If you find a **high-impact security vulnerability**, please use **GitHub Private Vulnerability Reporting** per [`SECURITY.md`](../../SECURITY.md) rather than posting exploit details publicly. Low-severity observations, hardening suggestions, and architecture notes are welcome directly on this issue.
```
