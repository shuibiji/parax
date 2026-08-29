/**
 * @fileoverview 验证 Learn Prune 删除同键历史记录且不会复活旧值
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
let home = "";
let dir = "";

/**
 * 使用生产命令计算当前仓库标识
 * @param isolatedHome 隔离 HOME
 * @returns 项目标识
 */
function slugFor(isolatedHome: string): string {
    const result = Bun.spawnSync(["bun", "bin/parax-slug.ts"], {
        cwd: ROOT,
        env: {...process.env, HOME: isolatedHome},
        stdout: "pipe",
        stderr: "ignore",
    });
    return new TextDecoder().decode(result.stdout).trim();
}

/**
 * 构建经验记录
 * @param key 记录键
 * @param insight 经验正文
 * @param timestamp 时间戳
 * @returns JSONL 行
 */
const record = (key: string, insight: string, timestamp: string): string =>
    JSON.stringify({
        type: "tool",
        key,
        insight,
        confidence: 8,
        source: "user-stated",
        trusted: true,
        ts: timestamp,
    });

/**
 * 覆盖经验库记录
 * @param lines JSONL 行
 */
function write(lines: readonly string[]): void {
    const file = join(dir, "learnings.jsonl");
    if (lines.length === 0) {
        rmSync(file, {force: true});
        return;
    }
    writeFileSync(file, `${lines.join("\n")}\n`);
}

/**
 * 运行生产检索并读取可见经验
 * @returns 用户可见的经验正文
 */
function visible(): string[] {
    const result = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search"], {
        cwd: ROOT,
        env: {...process.env, HOME: home},
        stdout: "pipe",
        stderr: "ignore",
    });
    expect(result.exitCode, "Learning search failed").toBe(0);
    return (JSON.parse(new TextDecoder().decode(result.stdout)) as Array<{insight: string}>)
        .map((entry) => entry.insight);
}

/**
 * 读取经验库中的非空行
 * @returns JSONL 行
 */
const read = (): string[] => readFileSync(join(dir, "learnings.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-prune-home-"));
    dir = join(home, ".parax", "projects", slugFor(home));
    mkdirSync(dir, {recursive: true});
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("pruning a visible record does not revive older values", () => {
    beforeEach(() => {
        write([
            record("dup", "OLD say A", "2026-01-01"),
            record("dup", "NEW say B", "2026-06-01"),
        ]);
    });

    test("shows only the newest value for a repeated key", () => {
        expect(visible(), "Learning collapse did not select the newest value")
            .toEqual(["NEW say B"]);
    });

    test("removing only the visible row demonstrates the stale-value hazard", () => {
        write(read().filter((line) => !line.includes("NEW say B")));
        expect(visible(), "Removing one row no longer exposes the older value")
            .toEqual(["OLD say A"]);
    });

    test("removing every matching type and key leaves no visible value", () => {
        const remaining = read().filter((line) => {
            const entry = JSON.parse(line) as {type: string; key: string};
            return !(entry.type === "tool" && entry.key === "dup");
        });
        write(remaining);
        expect(visible(), "Matching records remain after pruning").toEqual([]);
    });

    test("removes all three rows for a repeated key", () => {
        write([
            record("dup", "v1", "2026-01-01"),
            record("dup", "v2", "2026-03-01"),
            record("dup", "v3", "2026-06-01"),
        ]);
        expect(visible()).toEqual(["v3"]);
        write(read().filter((line) => (JSON.parse(line) as {key: string}).key !== "dup"));
        expect(visible(), "A repeated-key row remains after pruning").toEqual([]);
    });

    test("preserves records with other keys", () => {
        write([
            record("dup", "OLD say A", "2026-01-01"),
            record("dup", "NEW say B", "2026-06-01"),
            record("other", "keep me", "2026-06-01"),
        ]);
        write(read().filter((line) => (JSON.parse(line) as {key: string}).key !== "dup"));
        expect(visible(), "Pruning removed a different key").toEqual(["keep me"]);
    });
});

describe("Learn prune prose contract", () => {
    /**
     * 提取 Prune 章节
     * @returns Prune 正文
     */
    const prose = (): string => {
        const text = readFileSync(join(ROOT, "skills/learn/SKILL.md"), "utf8");
        const from = text.indexOf("## Prune");
        expect(from, "Prune section is missing").toBeGreaterThan(-1);
        return text.slice(from, text.indexOf("\n## ", from + 5));
    };

    test("requires removing every row with the same type and key", () => {
        expect(prose(), "Prune rule no longer removes every matching row")
            .toContain("removes EVERY line with that exact `type` + `key`");
    });

    test("explains the superseded-row revival hazard", () => {
        expect(prose()).toMatch(/revive a superseded older line/);
    });

    test("never uses confidence decay for automatic deletion", () => {
        expect(prose()).toMatch(/NEVER used to auto-delete/);
    });

    test("does not turn parser failures into an empty learning result", () => {
        expect(prose()).not.toContain("2>/dev/null");
        expect(prose()).not.toContain('|| echo "No learnings yet."');
        expect(prose()).toContain("STOP");
    });
});
