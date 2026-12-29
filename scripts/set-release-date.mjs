#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Populates the Keep-a-Changelog release date (`## [<version>] - YYYY-MM-DD`)
 * for a version/tag using today's UTC date (or an explicit `--date`).
 *
 * Usage:
 *   node scripts/set-release-date.mjs [--tag vX.Y.Z | --version X.Y.Z] [--date YYYY-MM-DD]
 *                                     [--changelog CHANGELOG.md] [--out <path>] [--check]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Replaces a `YYYY-MM-DD` placeholder date on `## [<version>]` with `date`.
 * Returns `{ content, version, date, updated }` and is idempotent if already dated.
 */
export function applyReleaseDate(changelogText, { versionOrTag, date } = {}) {
    const version = String(versionOrTag || "")
        .trim()
        .replace(/^refs\/tags\//, "")
        .replace(/^v/i, "");
    if (!version) {
        throw new Error("A version or tag (e.g. v4.0.0) is required.");
    }

    const releaseDate = String(date || new Date().toISOString().slice(0, 10)).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) {
        throw new Error(`Invalid --date "${releaseDate}": expected YYYY-MM-DD.`);
    }

    const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const placeholderRx = new RegExp(`^(##\\s+\\[${escaped}\\]\\s+-\\s+)YYYY-MM-DD(\\s*)$`, "m");
    if (placeholderRx.test(changelogText)) {
        return {
            content: changelogText.replace(placeholderRx, `$1${releaseDate}$2`),
            version,
            date: releaseDate,
            updated: true,
        };
    }

    const existingHeaderRx = new RegExp(`^##\\s+\\[${escaped}\\](?:\\s|$)`, "m");
    if (existingHeaderRx.test(changelogText)) {
        return {
            content: changelogText,
            version,
            date: releaseDate,
            updated: false,
        };
    }

    throw new Error(`Changelog heading ## [${version}] not found.`);
}

function parseArgs(argv) {
    let versionOrTag = "";
    let date = "";
    let changelogPath = "CHANGELOG.md";
    let outPath = "";
    let checkOnly = false;

    for (let i = 0; i < argv.length; i++) {
        if ((argv[i] === "--tag" || argv[i] === "--version") && argv[i + 1]) {
            versionOrTag = argv[i + 1].trim();
            i += 1;
        } else if (argv[i] === "--date" && argv[i + 1]) {
            date = argv[i + 1].trim();
            i += 1;
        } else if (argv[i] === "--changelog" && argv[i + 1]) {
            changelogPath = argv[i + 1];
            i += 1;
        } else if (argv[i] === "--out" && argv[i + 1]) {
            outPath = argv[i + 1];
            i += 1;
        } else if (argv[i] === "--check") {
            checkOnly = true;
        }
    }

    return { versionOrTag, date, changelogPath, outPath, checkOnly };
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    let versionOrTag = opts.versionOrTag;
    if (!versionOrTag) {
        const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
        versionOrTag = pkg.version;
    }

    const resolvedChangelog = path.resolve(opts.changelogPath);
    const raw = fs.readFileSync(resolvedChangelog, "utf8");
    const result = applyReleaseDate(raw, { versionOrTag, date: opts.date });

    if (opts.checkOnly) {
        console.log(
            result.updated
                ? `OK: ## [${result.version}] placeholder ready for release date ${result.date}.`
                : `OK: ## [${result.version}] already has a release date.`
        );
        return;
    }

    const destination = opts.outPath ? path.resolve(opts.outPath) : resolvedChangelog;
    if (opts.outPath) {
        fs.mkdirSync(path.dirname(destination), { recursive: true });
    }
    fs.writeFileSync(destination, result.content, "utf8");
    console.log(
        result.updated
            ? `Updated ## [${result.version}] - ${result.date} in ${destination}`
            : `No date change needed for ## [${result.version}] in ${destination}`
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
}
