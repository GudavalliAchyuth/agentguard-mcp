#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Offline JSON/YAML schema + ownership validator for MCP registry manifests:
 *  - server.json (official MCP Registry 2025-12-11 schema + npm package/mcpName ownership)
 *  - glama.json  (Glama server schema)
 *  - smithery.yaml (Smithery container + CLI v4 schema)
 *
 * Uses vendored schemas under `scripts/schemas/` so CI runs completely offline.
 * Pass `--refresh` manually to re-fetch upstream JSON schemas.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AjvImport from "ajv";
import addFormatsImport from "ajv-formats";
import * as yaml from "js-yaml";

const Ajv = AjvImport.default ?? AjvImport;
const addFormats = addFormatsImport.default ?? addFormatsImport;

export const EXPECTED_MCP_SCHEMA_URI =
    "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json";
export const EXPECTED_GLAMA_SCHEMA_URI = "https://glama.ai/mcp/schemas/server.json";

const SCRIPT_SCHEMAS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "schemas");

function loadJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function formatAjvErrors(errors) {
    return (errors || []).map((err) => {
        const instance = err.instancePath || "/";
        return `${instance} ${err.message || "validation error"}`.trim();
    });
}

function createValidator(schemaObj) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    return ajv.compile(schemaObj);
}

/**
 * Validates `server.json`, `glama.json`, `smithery.yaml`, and `package.json#mcpName`
 * inside `rootDir` against the vendored schemas.
 */
export function validateAllManifests({ rootDir = process.cwd(), schemaDir } = {}) {
    const localSchemaDir = path.join(rootDir, "scripts", "schemas");
    const resolvedSchemaDir =
        schemaDir || (fs.existsSync(localSchemaDir) ? localSchemaDir : SCRIPT_SCHEMAS_DIR);

    const errors = [];
    const pkgPath = path.join(rootDir, "package.json");
    if (!fs.existsSync(pkgPath)) {
        return { ok: false, errors: [`Missing ${pkgPath}`], checked: [] };
    }
    const pkg = loadJson(pkgPath);

    // 1. Validate server.json
    const serverJsonPath = path.join(rootDir, "server.json");
    if (!fs.existsSync(serverJsonPath)) {
        errors.push("[server.json] File is missing");
    } else {
        try {
            const serverJson = loadJson(serverJsonPath);
            const mcpSchema = loadJson(path.join(resolvedSchemaDir, "mcp-server.schema.json"));
            const validateMcp = createValidator(mcpSchema);
            if (!validateMcp(serverJson)) {
                for (const msg of formatAjvErrors(validateMcp.errors)) {
                    errors.push(`[server.json] schema: ${msg}`);
                }
            }
            if (serverJson.$schema !== EXPECTED_MCP_SCHEMA_URI) {
                errors.push(
                    `[server.json] $schema must be ${EXPECTED_MCP_SCHEMA_URI} (got ${String(serverJson.$schema)})`
                );
            }
            if (typeof pkg.mcpName !== "string" || !pkg.mcpName.trim()) {
                errors.push("[package.json] Missing required mcpName field for MCP Registry ownership");
            } else if (pkg.mcpName !== serverJson.name) {
                errors.push(
                    `[package.json] mcpName (${pkg.mcpName}) must match server.json#name (${serverJson.name})`
                );
            }
            if (!/^io\.github\.[a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+$/.test(String(serverJson.name || ""))) {
                errors.push(
                    `[server.json] name (${String(serverJson.name)}) must follow io.github.<owner>/<repo> namespace format`
                );
            }
            if (String(serverJson.description || "").length > 100) {
                errors.push(
                    `[server.json] description exceeds 100 chars (${String(serverJson.description).length})`
                );
            }
            if (Array.isArray(serverJson.remotes) && serverJson.remotes.length > 0) {
                errors.push("[server.json] remotes must be omitted when no hosted remote endpoint exists");
            }
            const packages = serverJson.packages;
            if (!Array.isArray(packages) || packages.length !== 1) {
                errors.push("[server.json] packages must contain exactly one npm package entry");
            } else {
                const p = packages[0];
                if (p.registryType !== "npm") {
                    errors.push(`[server.json] packages[0].registryType must be "npm" (got ${p.registryType})`);
                }
                if (p.identifier !== pkg.name) {
                    errors.push(
                        `[server.json] packages[0].identifier (${p.identifier}) must match package.json#name (${pkg.name})`
                    );
                }
                if (p.version !== pkg.version) {
                    errors.push(
                        `[server.json] packages[0].version (${p.version}) must match package.json#version (${pkg.version})`
                    );
                }
                if (p.transport?.type !== "stdio") {
                    errors.push(
                        `[server.json] packages[0].transport.type must be "stdio" (got ${p.transport?.type})`
                    );
                }
            }
        } catch (err) {
            errors.push(`[server.json] Parse/validation failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    // 2. Validate glama.json
    const glamaJsonPath = path.join(rootDir, "glama.json");
    if (!fs.existsSync(glamaJsonPath)) {
        errors.push("[glama.json] File is missing");
    } else {
        try {
            const glamaJson = loadJson(glamaJsonPath);
            const glamaSchema = loadJson(path.join(resolvedSchemaDir, "glama-server.schema.json"));
            const validateGlama = createValidator(glamaSchema);
            if (!validateGlama(glamaJson)) {
                for (const msg of formatAjvErrors(validateGlama.errors)) {
                    errors.push(`[glama.json] schema: ${msg}`);
                }
            }
            if (glamaJson.$schema !== EXPECTED_GLAMA_SCHEMA_URI) {
                errors.push(
                    `[glama.json] $schema must be ${EXPECTED_GLAMA_SCHEMA_URI} (got ${String(glamaJson.$schema)})`
                );
            }
            if (!Array.isArray(glamaJson.maintainers) || glamaJson.maintainers.length === 0) {
                errors.push("[glama.json] maintainers must be a non-empty array of GitHub usernames");
            }
        } catch (err) {
            errors.push(`[glama.json] Parse/validation failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    // 3. Validate smithery.yaml
    const smitheryPath = path.join(rootDir, "smithery.yaml");
    if (!fs.existsSync(smitheryPath)) {
        errors.push("[smithery.yaml] File is missing");
    } else {
        try {
            const smitheryDoc = yaml.load(fs.readFileSync(smitheryPath, "utf8"));
            const smitherySchema = loadJson(path.join(resolvedSchemaDir, "smithery.schema.json"));
            const validateSmithery = createValidator(smitherySchema);
            if (!validateSmithery(smitheryDoc)) {
                for (const msg of formatAjvErrors(validateSmithery.errors)) {
                    errors.push(`[smithery.yaml] schema: ${msg}`);
                }
            }
            if (
                smitheryDoc &&
                typeof smitheryDoc === "object" &&
                smitheryDoc.runtime === "container" &&
                smitheryDoc.build?.dockerfile
            ) {
                const dfPath = path.join(rootDir, String(smitheryDoc.build.dockerfile));
                if (!fs.existsSync(dfPath)) {
                    errors.push(
                        `[smithery.yaml] build.dockerfile target does not exist: ${smitheryDoc.build.dockerfile}`
                    );
                }
            }
        } catch (err) {
            errors.push(
                `[smithery.yaml] Parse/validation failed: ${err instanceof Error ? err.message : String(err)}`
            );
        }
    }

    return {
        ok: errors.length === 0,
        errors,
        checked: ["server.json", "glama.json", "smithery.yaml", "package.json#mcpName"],
    };
}

async function refreshVendoredSchemas(schemaDir) {
    fs.mkdirSync(schemaDir, { recursive: true });
    const downloads = [
        [EXPECTED_MCP_SCHEMA_URI, path.join(schemaDir, "mcp-server.schema.json")],
        [EXPECTED_GLAMA_SCHEMA_URI, path.join(schemaDir, "glama-server.schema.json")],
    ];
    for (const [url, dest] of downloads) {
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
        }
        const txt = await res.text();
        JSON.parse(txt);
        fs.writeFileSync(dest, txt, "utf8");
        console.log(`Refreshed ${path.basename(dest)} from ${url}`);
    }
}

async function main() {
    const args = process.argv.slice(2);
    let rootDir = process.cwd();
    let refresh = false;

    for (let i = 0; i < args.length; i += 1) {
        if (args[i] === "--root" && args[i + 1]) {
            rootDir = path.resolve(args[++i]);
        } else if (args[i] === "--refresh") {
            refresh = true;
        }
    }

    const targetSchemaDir = path.join(rootDir, "scripts", "schemas");
    if (refresh) {
        await refreshVendoredSchemas(targetSchemaDir);
    }

    const result = validateAllManifests({ rootDir });
    if (!result.ok) {
        console.error(`FAIL: Manifest schema validation failed (${result.errors.length} issue(s)):`);
        for (const err of result.errors) {
            console.error(`  - ${err}`);
        }
        process.exit(1);
    }

    console.log(`OK: Validated ${result.checked.join(", ")} against vendored schemas.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((err) => {
        console.error(`[validate-manifests] Unexpected error:`, err);
        process.exit(1);
    });
}
