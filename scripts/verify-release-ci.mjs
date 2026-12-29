#!/usr/bin/env node
/**
 * Copyright 2026 Sreejith
 * SPDX-License-Identifier: Apache-2.0
 *
 * Release gate verifying:
 *  1. The released git tag commit is an ancestor of `origin/main`.
 *  2. GitHub Actions `.github/workflows/ci.yml` succeeded on that exact commit,
 *     including Postgres, CodeQL, Real-Client E2E, and Trivy jobs.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_REQUIRED_CI_JOBS = [
    "Lint & Typecheck",
    "Test Matrix (Node 22)",
    "Full Suite (PostgreSQL 16)",
    "Adversarial Suite (Packed Tarball + SQLite + Strict npm install)",
    "Adversarial Suite (Packed Tarball + PostgreSQL 16 + Strict npm install)",
    "Real-Client E2E (Packed Tarball + npx + SDK)",
    "CodeQL SAST",
    "npm audit & CycloneDX SBOM",
    "Secret Scan (Gitleaks)",
    "Docker Build & Trivy Scan",
];

export function parseTestSummaryCount(output) {
    const clean = String(output || "").replace(/\u001b\[[0-9;]*m/g, "");
    const floorMatch = clean.match(/(?:^|\n)\s*Test floor OK:\s*(\d+)\s+tests executed\b/m);
    if (floorMatch) {
        return Number(floorMatch[1]);
    }
    const match = clean.match(/(?:^|\n)\s*(?:ℹ|#)?\s*tests\s+(\d+)\b/m);
    return match ? Number(match[1]) : 0;
}

export function findMissingOrFailedJobs(jobs, requiredJobs = DEFAULT_REQUIRED_CI_JOBS) {
    const missingOrFailed = [];
    const matchedIds = new Set();

    for (const req of requiredJobs) {
        const matched = (jobs || []).filter((j) => j.name === req || j.name.startsWith(`${req} (`));
        for (const m of matched) {
            if (m.id !== undefined) matchedIds.add(m.id);
        }
        if (matched.length === 0) {
            missingOrFailed.push(`${req} (missing)`);
        } else if (matched.some((j) => j.conclusion !== "success")) {
            const bad = matched.filter((j) => j.conclusion !== "success");
            const states = bad.map((j) => `${j.name}=${j.conclusion || j.status || "unknown"}`).join(", ");
            missingOrFailed.push(states);
        }
    }

    for (const job of jobs || []) {
        if (job.id !== undefined && matchedIds.has(job.id)) continue;
        if (
            job.conclusion &&
            !["success", "skipped", "neutral"].includes(job.conclusion)
        ) {
            missingOrFailed.push(`${job.name}=${job.conclusion}`);
        }
    }

    return missingOrFailed;
}

export function evaluateCiRunStatus({ runs, jobsByRunId, requiredJobs = DEFAULT_REQUIRED_CI_JOBS }) {
    const observedRuns = runs || [];
    const successfulRuns = observedRuns.filter((r) => r.conclusion === "success");
    if (successfulRuns.length === 0) {
        const statuses = observedRuns.map((r) => `${r.id}:${r.status}/${r.conclusion}`).join(", ") || "none";
        const runDiagnostics = [];
        for (const run of observedRuns) {
            if (jobsByRunId && jobsByRunId.has(run.id)) {
                const issues = findMissingOrFailedJobs(jobsByRunId.get(run.id) || [], requiredJobs);
                runDiagnostics.push(
                    `run ${run.id} (${run.status}/${run.conclusion}): ${issues.join("; ") || "missing required jobs"}`
                );
            }
        }
        const detail = runDiagnostics.length > 0 ? ` Missing/failed jobs: [${runDiagnostics.join(" | ")}]` : "";
        throw new Error(
            `No completed successful CI workflow run found for tag commit (observed: ${statuses}).${detail}`
        );
    }

    const errors = [];
    for (const run of successfulRuns) {
        const jobs = (jobsByRunId && jobsByRunId.get(run.id)) || [];
        const missingOrFailed = findMissingOrFailedJobs(jobs, requiredJobs);
        if (missingOrFailed.length === 0) {
            return { runId: run.id, verifiedJobs: jobs.length };
        }
        errors.push(`run ${run.id}: ${missingOrFailed.join("; ")}`);
    }

    throw new Error(`CI workflow run did not pass all required jobs (${errors.join(" | ")})`);
}

export function parseVerifyArgs(argv) {
    let tag = "";
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--tag" && argv[i + 1]) {
            tag = argv[i + 1].trim();
            i += 1;
        } else if (argv[i] === "--dry-run") {
            dryRun = true;
        }
    }
    if (!tag && !dryRun && process.env.GITHUB_REF_NAME) {
        tag = process.env.GITHUB_REF_NAME.trim();
    }
    return { tag, dryRun };
}

async function fetchJson(url, token) {
    const headers = {
        Accept: "application/vnd.github+json",
        "User-Agent": "agentguard-release-gate",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`GitHub API ${res.status} for ${url}: ${body.slice(0, 300)}`);
    }
    return await res.json();
}

export async function verifyReleaseTagAndCi(tag, options = {}) {
    const dryRun = Boolean(options.dryRun);
    if (!tag && !dryRun) {
        throw new Error("Missing required --tag <vX.Y.Z> argument");
    }

    const targetRef = tag ? `${tag}^{commit}` : process.env.GITHUB_SHA || "HEAD";
    const targetCommit = execFileSync("git", ["rev-parse", targetRef], { encoding: "utf8" }).trim();

    let onMain = false;
    let mainCheckError = "";
    try {
        execFileSync("git", ["fetch", "origin", "refs/heads/main:refs/remotes/origin/main"], {
            stdio: dryRun ? "pipe" : "inherit",
        });
        execFileSync("git", ["merge-base", "--is-ancestor", targetCommit, "refs/remotes/origin/main"], {
            stdio: dryRun ? "pipe" : "inherit",
        });
        onMain = true;
    } catch (err) {
        mainCheckError = err instanceof Error ? err.message : String(err);
        if (!dryRun) {
            throw new Error(
                `Release tag ${tag} (${targetCommit}) is NOT an ancestor of origin/main.${mainCheckError ? ` (${mainCheckError})` : ""}`
            );
        }
    }

    const repo = process.env.GITHUB_REPOSITORY;
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (!repo || !token) {
        if (dryRun) {
            console.log(
                `[dry-run] Commit ${targetCommit.slice(0, 12)} | origin/main=${onMain ? "yes" : "no"} | CI API check skipped (no GITHUB_REPOSITORY/GITHUB_TOKEN).`
            );
            return { dryRun: true, commit: targetCommit, onMain, ciVerified: false };
        }
        throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required to verify CI status.");
    }

    const runsUrl = `https://api.github.com/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(targetCommit)}&status=completed&per_page=20`;
    const runsData = await fetchJson(runsUrl, token);
    const runs = runsData.workflow_runs || [];
    const jobsByRunId = new Map();
    for (const run of runs.slice(0, 10)) {
        const jobsData = await fetchJson(
            `https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`,
            token
        );
        jobsByRunId.set(run.id, jobsData.jobs || []);
    }

    if (dryRun) {
        if (!onMain) {
            console.warn(
                `[dry-run] WARNING: commit ${targetCommit.slice(0, 12)} is NOT an ancestor of origin/main (would block a real tag release).`
            );
        }
        try {
            const verified = evaluateCiRunStatus({ runs, jobsByRunId });
            console.log(
                `[dry-run] Release gate OK: ${tag || targetCommit.slice(0, 12)} passed CI run ${verified.runId} (${verified.verifiedJobs} jobs).`
            );
            return { dryRun: true, commit: targetCommit, onMain, ciVerified: true, runId: verified.runId };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[dry-run] CI gate notice (would block real tag release): ${msg}`);
            return { dryRun: true, commit: targetCommit, onMain, ciVerified: false, reason: msg };
        }
    }

    const verified = evaluateCiRunStatus({ runs, jobsByRunId });
    console.log(
        `Release gate OK: ${tag} (${targetCommit.slice(0, 12)}) is on origin/main and passed CI run ${verified.runId} (${verified.verifiedJobs} jobs).`
    );
    return { dryRun: false, commit: targetCommit, onMain: true, ciVerified: true, runId: verified.runId };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const { tag, dryRun } = parseVerifyArgs(process.argv.slice(2));
    verifyReleaseTagAndCi(tag, { dryRun }).catch((err) => {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
    });
}
