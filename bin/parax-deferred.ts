#!/usr/bin/env bun
/**
 * @fileoverview Write the project-local deferred requirements ledger.
 *
 * Input is one JSON object on stdin:
 *   {"requirement":"...","reason":"...","unblocks_when":"..."}
 *
 * The Markdown shape is intentionally small and fixed so a later reader can tell the
 * requirement, why now is wrong, and what condition reopens it. Repeating the same
 * record is idempotent; a file lock serializes the complete read/modify/write transaction.
 */
import {existsSync, readFileSync} from "node:fs";
import {deriveSlug, projectDir} from "./parax-slug.ts";
import {expandTilde} from "../lib/jsonl-store.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";

interface DeferredRecord {
    requirement: string;
    reason: string;
    unblocks_when: string;
}

const HEADER = "# Deferred Requirements\n";

function fail(message: string): never {
    process.stderr.write(`parax-deferred: ${message}\n`);
    process.exit(2);
}

function oneLine(value: unknown, field: keyof DeferredRecord): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        fail(`${field} must be a non-empty string`);
    }
    return value.replace(/\s+/g, " ").trim();
}

function parseRecord(raw: string): DeferredRecord {
    let value: unknown;
    try { value = JSON.parse(raw); } catch { fail("stdin must be valid JSON"); }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        fail("stdin must be a JSON object");
    }
    const record = value as Record<string, unknown>;
    return {
        requirement: oneLine(record["requirement"], "requirement"),
        reason: oneLine(record["reason"], "reason"),
        unblocks_when: oneLine(record["unblocks_when"], "unblocks_when"),
    };
}

function block(record: DeferredRecord): string {
    return [
        `## ${record.requirement}`,
        `- **Why now is wrong:** ${record.reason}`,
        `- **Unblocks when:** ${record.unblocks_when}`,
        "",
    ].join("\n");
}

function validLedger(text: string): boolean {
    if (!text.startsWith(`${HEADER}\n`)) { return false; }
    const body = text.slice(HEADER.length + 1);
    if (body.length === 0) { return true; }
    const entries = body.split(/\n(?=## )/);
    return entries.every((entry) => {
        const lines = entry.trimEnd().split("\n");
        return /^## \S/.test(lines[0] ?? "")
            && /^- \*\*Why now is wrong:\*\* \S/.test(lines[1] ?? "")
            && /^- \*\*Unblocks when:\*\* \S/.test(lines[2] ?? "")
            && lines.length === 3;
    });
}

function main(): void {
    if (process.argv[2] !== "write" || process.argv.length !== 3) {
        fail("usage: parax-deferred.ts write (JSON record on stdin)");
    }
    const record = parseRecord(readFileSync("/dev/stdin", "utf8"));
    const path = expandTilde(`${projectDir(deriveSlug())}/deferred.md`);
    const entry = block(record);
    withFileLock(path, "parax-deferred", () => {
        let current = `${HEADER}\n`;
        if (existsSync(path)) {
            current = readFileSync(path, "utf8");
            if (!validLedger(current)) {
                fail(`existing deferred.md is malformed; refusing to overwrite ${path}`);
            }
        }
        if (current.includes(`\n${entry}`) || current.endsWith(entry)) {
            process.stdout.write(`ALREADY_DEFERRED: ${path}\n`);
            return;
        }
        writeFileAtomic(path, `${current}${entry}`);
        process.stdout.write(`DEFERRED: ${path}\n`);
    });
}

if (import.meta.main) { main(); }
