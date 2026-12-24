/**
 * @fileoverview 执行 Claude 与 Codex 产物中的 TODOS 生产命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

// 生产命令路径与临时目录登记
const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-todos.ts");
const CLAUDE_TODO_PRODUCT = join(ROOT, "skills", "autoplan", "SKILL.md");
const CODEX_TODO_PRODUCT = codexSkillPath("autoplan");
const dirs: string[] = [];

/**
 * 创建隔离的 TODOS 命令仓库
 * @returns 临时仓库和状态路径
 */
function fixture(): {root: string; repo: string; input: string; home: string; state: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-todos-prose-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    for (const dir of [repo, home, state]) {
        mkdirSync(dir, {recursive: true});
    }
    const initialized = Bun.spawnSync(["git", "init", "-q", repo], {stderr: "pipe"});
    expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
    return {root, repo, input: join(root, "todo.json"), home, state};
}

/**
 * 提取指定 TODOS 动作的唯一生产命令
 * @param text 生成产物正文
 * @returns 完整命令行
 */
function command(text: string): string {
    const suffix = '/bin/parax-todos.ts" add "$TODO_INPUT"';
    const matches = text.split("\n").map((line) => line.trim()).filter((line) => line.includes(suffix));
    expect(matches, "expected one generated add command").toHaveLength(1);
    return matches[0]!;
}

/**
 * 在隔离仓库中执行生成命令
 * @param fx 测试夹具
 * @param generated 生成命令
 * @returns 子进程结果
 */
function runGenerated(fx: ReturnType<typeof fixture>, generated: string): ReturnType<typeof spawnSync> {
    return spawnSync("bash", ["-c", generated], {
        cwd: fx.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_STATE_ROOT: fx.state,
            PARAX_ROOT: ROOT,
            TODO_INPUT: fx.input,
        },
    });
}

/**
 * 读取生产命令选中的 TODOS 文件
 * @param fx 测试夹具
 * @returns TODOS 文件路径
 */
function todosTarget(fx: ReturnType<typeof fixture>): string {
    const checked = spawnSync(process.execPath, [CLI, "check"], {
        cwd: fx.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: fx.state},
    });
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    return (JSON.parse(checked.stdout) as {target: string}).target;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("generated TODOS prose commands", () => {
    test("Claude and Codex TODO-owning products execute the generated add command", () => {
        for (const product of [CLAUDE_TODO_PRODUCT, CODEX_TODO_PRODUCT]) {
            const text = readFileSync(product, "utf8");
            const generated = command(text);
            const fx = fixture();
            writeFileSync(fx.input, `${JSON.stringify({
                component: "Autoplan",
                title: "Record an approved deferred decision",
                what: "Preserve the decision outside the selected planning scope.",
                why: "The user chose Add rather than silently dropping the work.",
                context: `Generated command product=${product.includes(".agents") ? "codex" : "claude"}.`,
                effort: "S",
                priority: "P2",
                sourceKey: `autoplan:${product.includes(".agents") ? "codex" : "claude"}:D1`,
            }, null, 2)}\n`);
            const first = runGenerated(fx, generated);
            expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
            const receipt = JSON.parse(String(first.stdout));
            expect(receipt).toMatchObject({changed: true, state: "open"});
            const target = todosTarget(fx);
            const before = readFileSync(target, "utf8");
            expect(before).toContain(`<!-- parax-todo-id: ${receipt.id} -->`);
            const second = runGenerated(fx, generated);
            expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(0);
            expect(JSON.parse(String(second.stdout))).toEqual({...receipt, changed: false});
            expect(readFileSync(target, "utf8")).toBe(before);
        }
    });

    test("both host commands reject a multiline context before creating a TODO", () => {
        for (const product of [CLAUDE_TODO_PRODUCT, CODEX_TODO_PRODUCT]) {
            const fx = fixture();
            writeFileSync(fx.input, JSON.stringify({
                component: "Tests", title: "Failed case", what: "Save failed", why: "Blocks release",
                context: "first error\nsecond error", effort: "S", priority: "P0", sourceKey: "triage:write",
            }));
            const result = runGenerated(fx, command(readFileSync(product, "utf8")));
            expect(result.status).toBe(2);
            expect(String(result.stderr)).toContain("context must be one non-empty line");
            expect(existsSync(join(fx.repo, "TODOS.md"))).toBe(false);
        }
    });

    test("generated TODO-owning products contain no legacy checkbox writer", () => {
        const products = [
            join(ROOT, "skills", "implement", "SKILL.md"),
            join(ROOT, "skills", "review", "SKILL.md"),
            join(ROOT, "skills", "ship", "sections", "todos.md"),
            codexSkillPath("implement"),
            codexSkillPath("review"),
            codexSkillPath("ship"),
        ];
        for (const product of products) {
            const text = readFileSync(product, "utf8");
            expect(text, product).not.toMatch(/- \[ \] P[0-4]:/);
            expect(text, product).not.toContain("with a standard header first");
            expect(text, product).toContain("parax-todos.ts");
        }
    });
});
