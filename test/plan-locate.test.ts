// Tier: gate · Cost: free · Method: synthetic plan inputs and production CLI subprocesses
/**
 * @fileoverview 验证项目计划定位选择命令和生成消费接线
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {
    explainingKeys,
    locate,
    repoBranchKeyCollisions,
    repoBranchKeys,
    selectPlan,
} from "../bin/parax-plan-locate.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 生成产物必须执行的定位命令
const LOCATOR_COMMAND = "bun ${PARAX_ROOT}/bin/parax-plan-locate.ts";

/**
 * 创建测试计划文件
 * @param dir 保存计划的目录
 * @param name 计划文件名
 * @returns 计划文件路径
 */
function plan(dir: string, name: string): string {
    const path = join(dir, name);
    writeFileSync(path, "# Plan\n", "utf8");
    return path;
}

describe("project-level plan selection", () => {
    let dir = "";

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "parax-locate-"));
    });

    afterEach(() => {
        rmSync(dir, {recursive: true, force: true});
    });

    test("branch keys explain filename provenance without assigning ownership", () => {
        expect(explainingKeys("u-feature-auth-plan-20260820-100000.md", [
            "main",
            "feature-auth",
        ])).toEqual(["feature-auth"]);
        expect(explainingKeys("u-a-b-plan-20260820-100000.md", ["b", "a-b"]))
            .toEqual(["b", "a-b"]);
    });

    test("one current-origin plan wins while every project plan remains a candidate", () => {
        plan(dir, "u-b-plan-20260820-100000.md");
        plan(dir, "u-main-plan-20260819-100000.md");
        const located = locate({dir, branchKey: "b", branchKeys: ["main", "b"]});
        const selected = selectPlan(located);

        expect(basename(selected.selected!)).toBe("u-b-plan-20260820-100000.md");
        expect(selected.reason).toBe("origin");
        expect(selected.candidates.map((path) => basename(path))).toEqual([
            "u-b-plan-20260820-100000.md",
            "u-main-plan-20260819-100000.md",
        ]);
    });

    test("a sole project plan remains selectable after a branch switch", () => {
        plan(dir, "u-main-plan-20260820-100000.md");
        const selected = selectPlan(locate({
            dir,
            branchKey: "feature-auth",
            branchKeys: ["main", "feature-auth"],
        }));

        expect(basename(selected.selected!)).toBe("u-main-plan-20260820-100000.md");
        expect(selected.reason).toBe("only-project-candidate");
    });

    test("multiple project plans require a choice and use filename timestamps, not mtime", () => {
        const older = plan(dir, "u-main-plan-20260819-100000.md");
        plan(dir, "u-other-plan-20260820-100000.md");
        utimesSync(older, new Date(2030, 0, 1), new Date(2030, 0, 1));
        const selected = selectPlan(locate({
            dir,
            branchKey: "feature-auth",
            branchKeys: ["main", "other", "feature-auth"],
        }));

        expect(selected.selected).toBeNull();
        expect(selected.reason).toBe("choice-required");
        expect(selected.candidates.map((path) => basename(path))).toEqual([
            "u-other-plan-20260820-100000.md",
            "u-main-plan-20260819-100000.md",
        ]);
    });

    test("an empty project has no selection", () => {
        const selected = selectPlan(locate({dir, branchKey: "main", branchKeys: ["main"]}));
        expect(selected).toEqual({selected: null, candidates: [], reason: "none"});
    });
});

describe("locator CLI", () => {
    let repo = UNINITIALIZED_DIR;
    let dir = "";

    /**
     * 在临时测试仓库中运行 Git 命令
     * @param args Git 参数
     * @returns 去除首尾空白的标准输出
     */
    function git(...args: string[]): string {
        const result = Bun.spawnSync(["git", ...args], {
            cwd: repo,
            env: {
                ...process.env,
                GIT_AUTHOR_NAME: "t",
                GIT_AUTHOR_EMAIL: "t@t",
                GIT_COMMITTER_NAME: "t",
                GIT_COMMITTER_EMAIL: "t@t",
            },
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
        return new TextDecoder().decode(result.stdout).trim();
    }

    /**
     * 运行真实计划定位命令
     * @param extra 附加命令参数
     * @returns 退出码和命令输出
     */
    function run(...extra: string[]): {status: number; stdout: string; stderr: string} {
        const result = Bun.spawnSync([
            "bun",
            join(ROOT, "bin", "parax-plan-locate.ts"),
            "--dir",
            dir,
            ...extra,
        ], {cwd: repo, stdout: "pipe", stderr: "pipe"});
        return {
            status: result.exitCode ?? -1,
            stdout: new TextDecoder().decode(result.stdout).trim(),
            stderr: new TextDecoder().decode(result.stderr).trim(),
        };
    }

    beforeEach(() => {
        repo = mkdtempSync(join(tmpdir(), "parax-locate-repo-"));
        dir = mkdtempSync(join(tmpdir(), "parax-locate-dir-"));
        git("init", "-q", "-b", "b");
        git("commit", "-q", "--allow-empty", "-m", "seed");
        git("branch", "a-b");
    });

    afterEach(() => {
        rmSync(repo, {recursive: true, force: true});
        rmSync(dir, {recursive: true, force: true});
    });

    test("no plan prints NO_PLAN and exits successfully", () => {
        expect(run()).toEqual({status: 0, stdout: "NO_PLAN", stderr: ""});
    });

    test("one current-origin plan is selected from multiple project plans", () => {
        plan(dir, "u-b-plan-20260820-100000.md");
        plan(dir, "u-main-plan-20260819-100000.md");
        const result = run();

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/^PLAN: .*u-b-plan-20260820-100000\.md$/);
        expect(result.stdout).not.toContain("CANDIDATE:");
    });

    test("detached HEAD still selects the sole project plan", () => {
        plan(dir, "u-b-plan-20260820-100000.md");
        git("checkout", "-q", git("rev-parse", "HEAD"));
        expect(git("branch", "--show-current")).toBe("");

        expect(run().stdout).toMatch(/^PLAN: .*u-b-plan-20260820-100000\.md$/);
    });

    test("detached HEAD with multiple plans prints every candidate", () => {
        plan(dir, "u-b-plan-20260820-100000.md");
        plan(dir, "u-main-plan-20260819-100000.md");
        git("checkout", "-q", git("rev-parse", "HEAD"));
        const lines = run().stdout.split("\n");

        expect(lines).toHaveLength(2);
        expect(lines[0]).toMatch(/^CANDIDATE: .*u-b-plan-20260820-100000\.md$/);
        expect(lines[1]).toMatch(/^CANDIDATE: .*u-main-plan-20260819-100000\.md$/);
    });

    test("--branch overrides the current provenance hint", () => {
        plan(dir, "u-a-b-plan-20260820-100000.md");
        expect(run("--branch", "a-b").stdout)
            .toMatch(/^PLAN: .*u-a-b-plan-20260820-100000\.md$/);
    });

    test("--json exposes classification and selection reason", () => {
        plan(dir, "u-b-plan-20260820-100000.md");
        const parsed = JSON.parse(run("--json").stdout) as {
            branchKeys: string[];
            selection: {reason: string; selected: string | null};
        };

        expect(parsed.branchKeys).toContain("b");
        expect(parsed.branchKeys).toContain("a-b");
        expect(parsed.selection.reason).toBe("origin");
        expect(parsed.selection.selected).toEndWith("u-b-plan-20260820-100000.md");
    });

    test("--print-dir follows local and shared artifact scope", () => {
        const stateRoot = join(repo, "state");
        /**
         * 读取当前范围对应的计划目录
         * @returns 命令执行结果
         */
        const command = () => Bun.spawnSync([
            "bun",
            join(ROOT, "bin", "parax-plan-locate.ts"),
            "--slug",
            "owner-repo",
            "--print-dir",
        ], {
            cwd: repo,
            env: {
                ...process.env,
                HOME: join(repo, "home"),
                PARAX_STATE_ROOT: stateRoot,
            },
            stdout: "pipe",
            stderr: "pipe",
        });
        const local = command();
        expect(local.exitCode, new TextDecoder().decode(local.stderr)).toBe(0);
        expect(new TextDecoder().decode(local.stdout).trim())
            .toBe(join(stateRoot, "projects", "owner-repo"));

        mkdirSync(join(repo, ".parax"), {recursive: true});
        writeFileSync(
            join(repo, ".parax", "config.json"),
            '{"version":1,"artifact_scope":"shared"}\n',
        );
        const shared = command();
        expect(shared.exitCode, new TextDecoder().decode(shared.stderr)).toBe(0);
        expect(new TextDecoder().decode(shared.stdout).trim())
            .toBe(join(repo, ".parax", "plans"));
    });

    test("blocks a current branch whose normalized key collides", () => {
        git("checkout", "-q", "-b", "feature/collide");
        git("branch", "feature-collide");

        const result = run("--print-dir");
        expect(result.status).toBe(2);
        expect(result.stdout).toBe(
            "KEY_COLLISION: feature-collide <- feature-collide, feature/collide",
        );
    });

    test("reports every raw branch behind a colliding key", () => {
        git("branch", "a/b");
        expect(repoBranchKeyCollisions(repo)).toEqual([{
            key: "a-b",
            branches: ["a-b", "a/b"],
        }]);
    });

    test("repoBranchKeys degrades to an empty list outside git", () => {
        expect(repoBranchKeys(dir)).toEqual([]);
        expect(repoBranchKeyCollisions(dir)).toEqual([]);
    });
});

// 共享计划定位命令的生成消费文件
const PLAN_CONSUMERS = [
    "skills/autoplan/SKILL.md",
    "skills/plan-review/SKILL.md",
    "skills/plan-eng-review/SKILL.md",
    "skills/plan-case/SKILL.md",
    "skills/implement/SKILL.md",
    "skills/review/SKILL.md",
    "skills/ship/SKILL.md",
    "skills/codex/SKILL.md",
] as const;

/**
 * 检查生成文件是否真正执行计划定位命令
 * @param relativePath 生成文件的仓库相对路径
 * @param text 生成文件内容
 * @returns 接线错误或空值
 */
function selectionWiringError(relativePath: string, text: string): string | null {
    const markerAt = text.indexOf("**Select the exact project plan.**");
    if (markerAt < 0) {
        return `${relativePath}: selection marker is missing`;
    }
    const fenceAt = text.indexOf("```bash", markerAt);
    if (fenceAt < 0) {
        return `${relativePath}: selection marker has no Bash block`;
    }
    const fenceEnd = text.indexOf("\n```", fenceAt + "```bash".length);
    if (fenceEnd < 0) {
        return `${relativePath}: selection Bash block is not closed`;
    }
    const lines = text.slice(fenceAt + "```bash".length, fenceEnd)
        .split("\n")
        .map((line) => line.trim());
    return lines.includes(LOCATOR_COMMAND)
        ? null
        : `${relativePath}: selection Bash block does not execute ${LOCATOR_COMMAND}`;
}

describe("generated plan-consumer wiring", () => {
    for (const rel of PLAN_CONSUMERS) {
        test(`${rel} executes the shared locator in its selection Bash block`, () => {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(selectionWiringError(rel, text)).toBeNull();
            expect(text).not.toMatch(/ls -t[^\n]*-plan-\*\.md/);
            expect(text).toContain("Show every candidate");
            expect(text).toContain("never select the first or newest candidate");
        });
    }

    test("the wiring guard rejects a command left only in prose", () => {
        const rel = PLAN_CONSUMERS[0];
        const text = readFileSync(join(ROOT, rel), "utf8");
        expect(selectionWiringError(rel, text)).toBeNull();
        const anchor = `\n${LOCATOR_COMMAND}\n`;
        expect(text.split(anchor).length - 1, "mutation anchor is not unique").toBe(1);
        const mutated = text.replace(anchor, `\n# ${LOCATOR_COMMAND}\n`);
        expect(mutated, "mutation did not reach the generated product").not.toBe(text);
        expect(selectionWiringError(rel, mutated)).toContain("does not execute");
    });

    test("ship freezes one located plan before completion audit", () => {
        const parent = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        const completion = readFileSync(
            join(ROOT, "skills/ship/sections/plan-completion.md"),
            "utf8",
        );
        const commandAt = parent.indexOf(`\n${LOCATOR_COMMAND}\n`);
        const step1At = parent.indexOf("## Step 1: Pre-flight");

        expect(commandAt).toBeGreaterThan(-1);
        expect(commandAt).toBeLessThan(step1At);
        expect(parent.indexOf(`\n${LOCATOR_COMMAND}\n`, commandAt + 1)).toBe(-1);
        expect(completion).not.toContain(`\n${LOCATOR_COMMAND}\n`);
        expect(completion).toContain("Use the frozen plan from the parent workflow");
        expect(completion.indexOf("- `SHIP_MODE=standalone`")).toBeLessThan(
            completion.indexOf("**Dispatch the pipeline audit as a subagent**"),
        );
    });
});
