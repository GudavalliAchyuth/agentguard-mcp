#!/usr/bin/env node
/* global process, console, URL, fetch, AbortSignal */
// SPDX-License-Identifier: Apache-2.0
/**
 * Repository-wide consistency gate checking:
 *  1. Env vars parity across `src/`, `docs/CONFIG_REFERENCE.md`, and `.env.example`.
 *  2. Version parity across `package.json`, manifests, SDKs, `User-Agent`, and docs.
 *  3. Registered MCP tool count and names across `src/` and `README.md`.
 *  4. Broken relative Markdown links and `#anchor` slugs (plus external URL syntax / optional probe warnings).
 *  5. Banned claims/phrases, personal email addresses, and hardcoded OS `/home/` or `/Users/` paths.
 *  6. Strict `npm pack --dry-run` file allowlist and mandatory `LICENSE` + `NOTICE`.
 *  7. Mandatory `SPDX-License-Identifier: Apache-2.0` headers across `src/` and `scripts/`.
 *  8. Schema & ownership parity across `server.json`, `glama.json`, `smithery.yaml`, and `package.json#mcpName`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as yaml from "js-yaml";
import { validateAllManifests } from "./validate-manifests.mjs";

const ROOT = process.cwd();
const errors = [];
const warnings = [];

function fail(msg) {
    errors.push(msg);
}
function warn(msg) {
    warnings.push(msg);
}

function getTrackedFiles() {
    return execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
}

function readRel(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ---------------------------------------------------------------------------
// 1. Env var parity across src/, docs/CONFIG_REFERENCE.md, and .env.example
// ---------------------------------------------------------------------------
function checkEnvVars(tracked) {
    const srcFiles = tracked.filter((f) => f.startsWith("src/") && f.endsWith(".ts"));
    const srcVars = new Set();

    for (const f of srcFiles) {
        const txt = readRel(f);
        for (const m of txt.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g)) {
            srcVars.add(m[1]);
        }
        for (const m of txt.matchAll(
            /\bparseEnv(?:Int|Bool|Float|String|List)?\(\s*["']([A-Z][A-Z0-9_]*)["']/g
        )) {
            srcVars.add(m[1]);
        }
    }

    // Include Zod-validated keys in StartupEnvSchema (PORT, PG_POOL_MAX, etc.)
    const validationTxt = readRel("src/utils/validation.ts");
    const schemaMatch = validationTxt.match(
        /export const StartupEnvSchema\s*=\s*z\s*\.object\(\{([\s\S]*?)\}\)\s*\.superRefine/
    );
    if (schemaMatch) {
        for (const m of schemaMatch[1].matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*:/gm)) {
            srcVars.add(m[1]);
        }
    }

    const cfgTxt = readRel("docs/CONFIG_REFERENCE.md");
    const cfgVars = new Set([...cfgTxt.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm)].map((m) => m[1]));

    const envExTxt = readRel(".env.example");
    const envExVars = new Set([...envExTxt.matchAll(/^(?:#\s*)?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));

    for (const v of [...srcVars].sort()) {
        if (!cfgVars.has(v)) fail(`[env] '${v}' used in src/ is missing from docs/CONFIG_REFERENCE.md`);
        if (!envExVars.has(v)) fail(`[env] '${v}' used in src/ is missing from .env.example`);
    }
    for (const v of [...cfgVars].sort()) {
        if (!srcVars.has(v)) fail(`[env] '${v}' in docs/CONFIG_REFERENCE.md is not used in src/`);
    }
    for (const v of [...envExVars].sort()) {
        if (!srcVars.has(v)) fail(`[env] '${v}' in .env.example is not used in src/`);
    }
}

// ---------------------------------------------------------------------------
// 2. Version parity across package.json, manifests, SDKs, User-Agent, docs
// ---------------------------------------------------------------------------
function checkVersions(expectedVersion) {
    // Run dedicated script first
    try {
        execFileSync(process.execPath, [path.join(ROOT, "scripts/check-versions.mjs")], {
            cwd: ROOT,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        });
    } catch (err) {
        fail(`[version] check-versions.mjs failed: ${err?.stderr || err?.message}`);
    }

    const baseExpected = expectedVersion.replace(/-.+$/, "");
    const assertMatches = (relPath, re, label, { allowBase = false } = {}) => {
        const txt = readRel(relPath);
        const m = txt.match(re);
        if (!m) {
            fail(`[version] ${relPath} (${label}) missing expected version pattern`);
            return;
        }
        const ok = m[1] === expectedVersion || (allowBase && m[1] === baseExpected);
        if (!ok) {
            fail(`[version] ${relPath} (${label}): expected ${expectedVersion}, got ${m[1]}`);
        }
    };

    const verRx = "([0-9]+\\.[0-9]+\\.[0-9]+(?:-[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*)?)";
    assertMatches("deploy/k8s/agentguard.yaml", new RegExp(`agentguard-mcp:${verRx}`), "image tag");
    assertMatches("README.md", new RegExp(`^#\\s*AgentGuard MCP \\(v${verRx}\\)`, "m"), "banner", { allowBase: true });
    assertMatches(
        "docs/admin_console_guide.md",
        new RegExp(`Admin Console \\(\`v${verRx}\`\\)`),
        "intro",
        { allowBase: true }
    );
    assertMatches("docs/ARCHITECTURE.md", new RegExp(`\\(\`v${verRx}\`\\)`), "header", { allowBase: true });
    assertMatches(
        "docs/maintainers/ADVERSARIAL_RESULTS.md",
        new RegExp(`agentguard-mcp-server@${verRx}`),
        "title",
        { allowBase: true }
    );
    assertMatches("examples/README.md", new RegExp(`\\(\`v${verRx}\`\\)`), "intro", { allowBase: true });
    assertMatches(".env.example", new RegExp(`^#\\s*AgentGuard MCP v${verRx}`, "m"), "header", {
        allowBase: true,
    });
    assertMatches("sdk/python/README.md", new RegExp(`\\(\`${verRx}\`\\)`), "tagline", {
        allowBase: true,
    });
    assertMatches(
        "sdk/python/agentguard/client.py",
        new RegExp(`AgentGuard MCP v${verRx}\\.`),
        "docstring"
    );
    assertMatches(
        "sdk/python/agentguard/async_client.py",
        new RegExp(`AgentGuard MCP v${verRx}\\.`),
        "docstring"
    );

    // Src headers must not retain stale 3.1.x / 3.2.x doc labels; User-Agent headers must use PACKAGE_VERSION
    for (const f of getTrackedFiles().filter((p) => p.startsWith("src/") && p.endsWith(".ts"))) {
        const txt = readRel(f);
        const hdr = txt.match(/AgentGuard MCP v([0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?)/);
        if (hdr && hdr[1] !== expectedVersion && hdr[1] !== baseExpected) {
            fail(`[version] ${f} JSDoc header has stale version v${hdr[1]} (expected v${expectedVersion})`);
        }
        for (const ua of txt.matchAll(/"User-Agent":\s*([^,\n]+)/g)) {
            if (!ua[1].includes("PACKAGE_VERSION")) {
                fail(`[version] ${f} User-Agent does not derive from PACKAGE_VERSION: ${ua[1].trim()}`);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 3. Tool count & names parity across src, README, and manifests (plus smithery env parity)
// ---------------------------------------------------------------------------
function checkTools() {
    const valTxt = readRel("src/utils/validation.ts");
    const regMatch = valTxt.match(/export const REGISTERED_TOOL_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const/);
    if (!regMatch) {
        fail("[tools] Could not parse REGISTERED_TOOL_NAMES from src/utils/validation.ts");
        return;
    }
    const canonical = [...regMatch[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]).sort();

    // Verify all server.registerTool(...) calls in src/tools/*.ts match canonical
    const registeredInSrc = [];
    for (const f of getTrackedFiles().filter((p) => p.startsWith("src/tools/") && p.endsWith(".ts"))) {
        const txt = readRel(f);
        for (const m of txt.matchAll(/server\.registerTool\(\s*"([a-z0-9_]+)"/g)) {
            registeredInSrc.push(m[1]);
        }
    }
    registeredInSrc.sort();
    if (JSON.stringify(canonical) !== JSON.stringify(registeredInSrc)) {
        fail(
            `[tools] src/tools registerTool set (${registeredInSrc.join(",")}) !== REGISTERED_TOOL_NAMES (${canonical.join(",")})`
        );
    }

    // README.md table of the 12 tools
    const readmeTxt = readRel("README.md");
    const tableSection = readmeTxt.split("## The 12 MCP Tools")[1]?.split(/\r?\n---\r?\n/)[0] || "";
    const readmeTools = [...tableSection.matchAll(/^\|\s*\d+\s*\|\s*`([a-z0-9_]+)`\s*\|/gm)]
        .map((m) => m[1])
        .sort();
    if (JSON.stringify(canonical) !== JSON.stringify(readmeTools)) {
        fail(
            `[tools] README.md tools table (${readmeTools.join(",")}) !== src tools (${canonical.join(",")})`
        );
    }

    // Check server.json, glama.json, smithery.yaml descriptions/counts for stale tool references
    for (const manifest of ["server.json", "glama.json", "smithery.yaml"]) {
        const txt = readRel(manifest);
        const countMatch = txt.match(/\b(\d+)\s+(?:registered\s+)?tools\b/i);
        if (countMatch && Number(countMatch[1]) !== canonical.length) {
            fail(`[tools] ${manifest} claims ${countMatch[1]} tools, expected ${canonical.length}`);
        }
    }

    // Verify smithery.yaml configSchema property names correspond to real env vars in src/
    const smitheryDoc = yaml.load(readRel("smithery.yaml"));
    const smitheryProps = Object.keys(smitheryDoc?.startCommand?.configSchema?.properties || {});
    if (smitheryProps.length > 0) {
        const cfgTxt = readRel("docs/CONFIG_REFERENCE.md");
        const documentedVars = new Set([...cfgTxt.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm)].map((m) => m[1]));
        for (const prop of smitheryProps) {
            if (!documentedVars.has(prop)) {
                fail(`[env] smithery.yaml configSchema property '${prop}' is missing from docs/CONFIG_REFERENCE.md`);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 4. Relative markdown links, #anchors & external URL warnings
// ---------------------------------------------------------------------------
function githubSlug(heading) {
    return heading
        .trim()
        .toLowerCase()
        .replace(/[`*_~]/g, "")
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .replace(/\s+/g, "-");
}

function getMarkdownAnchors(absPath) {
    const lines = fs.readFileSync(absPath, "utf8").split(/\r?\n/);
    const slugs = new Set();
    const counts = new Map();
    let inFence = false;
    for (const line of lines) {
        if (/^```/.test(line.trim())) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        const m = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
        if (!m) continue;
        const base = githubSlug(m[1]);
        const idx = counts.get(base) || 0;
        counts.set(base, idx + 1);
        slugs.add(idx === 0 ? base : `${base}-${idx}`);
    }
    return slugs;
}

async function checkMarkdownLinks(tracked) {
    const mdFiles = tracked.filter((f) => f.endsWith(".md"));
    const externalUrls = new Set();

    for (const md of mdFiles) {
        const raw = readRel(md);
        const stripped = raw.replace(/^```[\s\S]*?^```/gm, "");
        for (const m of stripped.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
            const href = m[1].trim().split(/\s+/)[0];
            if (!href) continue;
            if (/^mailto:/i.test(href)) continue;
            if (/^https?:\/\//i.test(href)) {
                try {
                    new URL(href);
                    externalUrls.add(href);
                } catch {
                    warn(`[link-external] Malformed URL in ${md}: ${href}`);
                }
                continue;
            }
            if (href.startsWith("#")) {
                const slugs = getMarkdownAnchors(path.join(ROOT, md));
                const anchor = href.slice(1).toLowerCase();
                if (!slugs.has(anchor)) fail(`[link] Broken anchor ${href} in ${md}`);
                continue;
            }
            const [relTarget, hash] = href.split("#");
            const absTarget = path.resolve(path.dirname(path.join(ROOT, md)), decodeURIComponent(relTarget));
            if (!fs.existsSync(absTarget)) {
                fail(`[link] Broken relative link (${href}) in ${md}`);
            } else if (hash && absTarget.endsWith(".md")) {
                const slugs = getMarkdownAnchors(absTarget);
                if (!slugs.has(hash.toLowerCase())) {
                    fail(`[link] Broken target anchor (${href}) in ${md}`);
                }
            }
        }
    }

    if (process.argv.includes("--check-external")) {
        for (const url of externalUrls) {
            try {
                const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4000) });
                if (res.status >= 400 && res.status !== 405 && res.status !== 403) {
                    warn(`[link-external] HTTP ${res.status} for ${url}`);
                }
            } catch (err) {
                warn(`[link-external] Could not reach ${url} (${err?.code || err?.message || "offline"})`);
            }
        }
    } else if (externalUrls.size > 0) {
        warn(
            `[link-external] ${externalUrls.size} external links parsed (pass --check-external to probe live)`
        );
    }
}

// ---------------------------------------------------------------------------
// 5. Banned phrases, personal emails, and hardcoded OS home paths
// ---------------------------------------------------------------------------
function checkBannedPhrasesAndPii(tracked) {
    const scanFiles = tracked.filter(
        (f) =>
            !f.startsWith("tests/") &&
            f !== "scripts/check-consistency.mjs" &&
            f !== "docs/CLEANUP_PLAN.md" &&
            /\.(md|ts|js|mjs|cjs|json|yml|yaml|toml|html|py)$/.test(f)
    );

    const bannedPatterns = [
        { name: "air-gapped", re: /\bair-gapped\b/i },
        { name: "SOC2", re: /\bSOC\s*2\b/i },
        { name: "enterprise-grade", re: /\benterprise-grade\b/i },
        { name: "100%", re: /\b100%/i },
        { name: "military", re: /\bmilitary(?:-grade)?\b/i },
        { name: "bulletproof", re: /\bbulletproof\b/i },
        { name: "prevent", re: /\bprevent\b/i },
        { name: "personal email", re: /sjith310@gmail\.com/i },
        { name: "absolute /home/ path", re: /\/home\/[a-z0-9._-]+/i },
        { name: "absolute /Users/ path", re: /\/Users\/[a-z0-9._-]+/i },
    ];

    for (const f of scanFiles) {
        if (!fs.existsSync(path.join(ROOT, f))) continue;
        const txt = readRel(f);
        for (const bp of bannedPatterns) {
            // Skip intentional JS DOM e.preventDefault() calls or CSS width: 100%
            if (bp.name === "100%" && (f.endsWith(".css") || /style=.*100%/.test(txt))) continue;
            if (bp.name === "prevent" && f === "public/admin.js") {
                const withoutPreventDefault = txt.replace(/\.preventDefault\(\)/g, "");
                if (!bp.re.test(withoutPreventDefault)) continue;
            }
            if (bp.name === "prevent" && f === "package-lock.json") continue;
            if (
                f === "package-lock.json" &&
                bp.name !== "personal email" &&
                bp.name !== "absolute /home/ path"
            )
                continue;

            if (bp.re.test(txt)) {
                fail(`[wording/pii] Forbidden "${bp.name}" found in ${f}`);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 6. npm pack --dry-run allowlist & LICENSE/NOTICE presence
// ---------------------------------------------------------------------------
function checkNpmPackAllowlist() {
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "ag-consistency-pack-"));
    try {
        const raw = execFileSync("npm", ["pack", "--dry-run", "--json"], {
            cwd: ROOT,
            env: { ...process.env, npm_config_cache: tmpCache },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        });
        const parsed = JSON.parse(raw);
        const packInfo = Array.isArray(parsed) ? parsed[0] : parsed;
        const paths = (packInfo?.files || []).map((f) => String(f.path));

        if (!paths.includes("LICENSE")) fail("[pack] npm tarball missing required LICENSE");
        if (!paths.includes("NOTICE")) fail("[pack] npm tarball missing required NOTICE");

        const allowRe =
            /^(?:package\.json|README\.md|LICENSE|NOTICE|server\.json|glama\.json|smithery\.yaml|dist\/.+\.(?:js|d\.ts|js\.map)|public\/admin\.(?:html|js|css))$/;
        for (const p of paths) {
            if (!allowRe.test(p)) {
                fail(`[pack] Unlisted file in npm pack --dry-run: ${p}`);
            }
        }
    } finally {
        fs.rmSync(tmpCache, { recursive: true, force: true });
    }
}

// ---------------------------------------------------------------------------
// 7. SPDX headers across src/*.ts and scripts/*.mjs
// ---------------------------------------------------------------------------
function checkSpdxHeaders(tracked) {
    const targets = tracked.filter(
        (f) => (f.startsWith("src/") && f.endsWith(".ts")) || (f.startsWith("scripts/") && f.endsWith(".mjs"))
    );
    for (const f of targets) {
        const head = readRel(f).split(/\r?\n/).slice(0, 6).join("\n");
        if (!head.includes("SPDX-License-Identifier: Apache-2.0")) {
            fail(`[spdx] Missing SPDX-License-Identifier: Apache-2.0 header in ${f}`);
        }
    }
}

async function main() {
    const tracked = getTrackedFiles();
    const pkg = JSON.parse(readRel("package.json"));

    checkEnvVars(tracked);
    checkVersions(pkg.version);
    checkTools();
    await checkMarkdownLinks(tracked);
    checkBannedPhrasesAndPii(tracked);
    checkNpmPackAllowlist();
    checkSpdxHeaders(tracked);

    const manifestValidation = validateAllManifests({ rootDir: ROOT });
    for (const msg of manifestValidation.errors) {
        fail(`[manifest] ${msg}`);
    }

    for (const w of warnings) {
        console.warn(`WARN: ${w}`);
    }
    if (errors.length > 0) {
        console.error(`\nConsistency check FAILED (${errors.length} issue(s)):`);
        for (const e of errors) console.error(`  - ${e}`);
        process.exit(1);
    }

    console.log(
        `Consistency check OK (version=${pkg.version}, env parity verified, tools verified, pack allowlist + SPDX clean).`
    );
}

main().catch((err) => {
    console.error("[check-consistency] Unexpected error:", err);
    process.exit(1);
});
