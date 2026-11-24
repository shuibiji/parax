/**
 * @fileoverview 验证核心阶段产物中的 Bash 语法和可执行命令
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {addTodo} from "../lib/todos-artifact.ts";

// 仓库根目录与需要检查的阶段
const ROOT = join(import.meta.dir, "..");
const PHASES = ["plan", "autoplan", "plan-case-review", "implement", "review", "ship"] as const;

/**
 * 匹配需要在执行前填充的占位符
 */
const PLACEHOLDER = /<[^>\s][^>]*>|\{[a-z_]+\}|\$\{[A-Z][A-Z0-9_]*:\?[^}]*\}|\$(?:TODO_INPUT|PLAN_FILE|PLAN_TEMP|RESTORE_FILE)\b|\b(?:TYPE|KEY|COVERAGE_PCT|NEW_VERSION)\b/;

/**
 * 提取指定 Skill 的全部 Bash 代码块
 * @param skill Skill 名称
 * @returns Bash 正文
 */
function bashBlocks(skill: string): string[] {
    const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    return [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
}

let home = "";
let repo = UNINITIALIZED_DIR;

beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "parax-bash-home-"));
    mkdirSync(join(home, ".parax"), {recursive: true});
    repo = mkdtempSync(join(tmpdir(), "parax-bash-repo-"));
    const env = {
        ...process.env,
        HOME: home,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
    };
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: repo, env});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "init"], {cwd: repo, env});
    addTodo(join(repo, "TODOS.md"), {
        component: "Tests",
        title: "Exercise generated command prerequisites",
        what: "Provide one canonical item while generic Bash blocks run.",
        why: "The generated read command requires a canonical backlog fixture.",
        context: "Free generated-prose command execution.",
        effort: "S",
        priority: "P3",
        sourceKey: "test:skill-bash-executable",
    });
});

afterAll(() => {
    for (const dir of [home, repo]) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("generated Bash syntax", () => {
    for (const skill of PHASES) {
        test(`${skill}: every complete Bash block passes bash -n`, () => {
            const blocks = bashBlocks(skill);
            expect(blocks.length, `${skill} has no Bash blocks; extraction may be broken`)
                .toBeGreaterThan(0);
            const broken: string[] = [];
            for (const [index, block] of blocks.entries()) {
                if (PLACEHOLDER.test(block)) {
                    continue;
                }
                const result = Bun.spawnSync(["bash", "-n", "-c", block], {
                    stdout: "pipe",
                    stderr: "pipe",
                });
                if (result.exitCode !== 0) {
                    const error = new TextDecoder().decode(result.stderr).split("\n")[0];
                    broken.push(`block ${index}: ${error}`);
                }
            }
            expect(broken, `${skill} has invalid Bash blocks:\n  ${broken.join("\n  ")}`)
                .toEqual([]);
        });
    }

    test("Plan related discovery uses the strict artifact command", () => {
        const block = bashBlocks("plan").find((value) => value.includes('parax-plan.ts" find-related'));
        expect(block, "Plan related-discovery block is missing").toBeDefined();
        const command = block!.replace("<keyword1>", "$PLAN_FILE").replace("<keyword2>", "build").replace("<keyword3>", "lint");
        const result = Bun.spawnSync(["bash", "-c", command], {
            cwd: repo,
            env: {...process.env, HOME: home, PARAX_ROOT: ROOT, PLAN_FILE: ""},
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString())).toEqual({plans: []});
    });

    test("checks a substantive set of complete blocks", () => {
        let checked = 0;
        for (const skill of PHASES) {
            checked += bashBlocks(skill).filter((block) => !PLACEHOLDER.test(block)).length;
        }
        expect(checked, "placeholder matcher skipped every Bash block").toBeGreaterThanOrEqual(20);
    });
});

describe("generated Bash execution", () => {
    test("runs complete blocks from all six stages", () => {
        const env = {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        };
        // 发布流水线探测在空仓库中允许返回未找到
        const probe = /\.github\/workflows|\.gitlab-ci\.yml/;
        const failed: string[] = [];
        let ran = 0;
        for (const skill of PHASES) {
            for (const [index, block] of bashBlocks(skill).entries()) {
                if (PLACEHOLDER.test(block) || probe.test(block)) {
                    continue;
                }
                ran++;
                const result = Bun.spawnSync(["bash", "-c", block], {
                    cwd: repo,
                    env,
                    stdout: "pipe",
                    stderr: "pipe",
                    timeout: 90_000,
                });
                if (result.exitCode !== 0) {
                    const error = new TextDecoder().decode(result.stderr) ||
                        new TextDecoder().decode(result.stdout);
                    const firstLine = error.split("\n")[0] ?? "";
                    failed.push(
                        `[${skill}] block ${index} exit=${result.exitCode}: ${firstLine.slice(0, 90)}`,
                    );
                }
            }
        }
        expect(ran, "no complete Bash block was executed").toBeGreaterThanOrEqual(20);
        expect(failed, `Bash blocks failed:\n  ${failed.join("\n  ")}`).toEqual([]);
    }, 180_000);
});
