/**
 * @fileoverview 验证浏览器日志的私有权限和大小上限
 */
// Tier: gate · Cost: free · Method: bounded private JSONL writes in an isolated directory.
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {appendBrowserLog} from "../lib/browser-logs.ts";

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Browser persistent logs", () => {
    test("keeps valid recent JSONL within the configured byte limit", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-log-"));
        roots.push(root);
        const path = join(root, "browser", "audit.jsonl");
        for (let index = 0; index < 100; index++) {
            appendBrowserLog(path, {index, message: `entry-${index}`}, 512);
        }

        const contents = readFileSync(path, "utf8");
        expect(Buffer.byteLength(contents)).toBeLessThanOrEqual(512);
        const records = contents.trim().split("\n").map((line) => JSON.parse(line) as {index: number});
        expect(records.at(-1)?.index).toBe(99);
        expect(records[0]!.index).toBeGreaterThan(0);
        expect(statSync(root).mode & 0o077).toBe(0);
        expect(statSync(path).mode & 0o077).toBe(0);
    });
});
