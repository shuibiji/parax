/**
 * @fileoverview 验证 Plan 相关搜索先严格解析全部候选再筛选
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {PLAN_BASE_SECTION_FIELDS} from "../lib/artifacts/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

type Fixture = {
    repo: string;
    home: string;
    state: string;
};

type Result = {status: number; stdout: string; stderr: string};

/**
 * 创建隔离的 Git 仓库和 ParaX 状态目录
 * @returns 相关计划搜索夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-related-plans-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    mkdirSync(repo, {recursive: true});
    mkdirSync(home, {recursive: true});
    mkdirSync(state, {recursive: true});
    const initialized = spawnSync("git", ["init", "-q", "-b", "main", repo], {encoding: "utf8"});
    expect(initialized.status, initialized.stderr).toBe(0);
    return {
        repo,
        home,
        state,
    };
}

/**
 * 发布供搜索的正式计划并取回快照
 * @param fx 搜索夹具
 * @param fields 本份计划的标题和待匹配正文
 */
function publish(fx: Fixture, fields: Record<string, string>): {planPath: string} {
    const input = {
        ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field]) => [field, null])),
        independentReviewEvidence: null,
        reviewerConcerns: null,
        ...fields,
    };
    const result = run(fx, ["publish"], JSON.stringify(input));
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout.trimEnd().split("\n")[1]!.slice("PLAN_SNAPSHOT=".length));
}

/**
 * 运行相关计划搜索命令
 * @param fx 搜索夹具
 * @param args Plan 产物命令参数
 * @param input 发布时传入的 JSON 正文
 * @returns 子进程结果
 */
function run(
    fx: Fixture,
    args: string[] = ["find-related", "button"],
    input?: string,
): Result {
    const result = spawnSync("bun", [CLI, ...args], {
        input,
        cwd: fx.repo,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_PROJECT_SLUG: undefined,
            PARAX_STATE_ROOT: fx.state,
        },
        encoding: "utf8",
        timeout: 20_000,
    });
    return {
        status: result.status ?? -1,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("related published Plan discovery", () => {
    test("returns a fixed empty list when the project has no database", () => {
        const fx = fixture();
        const result = run(fx);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({plans: []});
    });

    test("returns only fixed-string matches as closed strict snapshots", () => {
        const fx = fixture();
        const current = publish(fx, {
            title: "Rounded controls: ΟΣ",
            problemStatement: "Change the primary button color.",
            independentReviewEvidence: "The keyboard audit found a focus issue.",
        });
        const branch = spawnSync("git", ["switch", "--orphan", "accessibility"], {cwd: fx.repo, encoding: "utf8"});
        expect(branch.status, branch.stderr).toBe(0);
        const other = publish(fx, {title: "Control layout", reviewerConcerns: "Check contrast in sunlight."});
        const planDir = join(fx.state, "projects", "repo");
        mkdirSync(planDir, {recursive: true});
        writeFileSync(join(planDir, "tester-main-eng-review-test-plan-20260830-120002.md"), "# Engineering checklist\n");
        writeFileSync(join(planDir, "tester-main-plan-20260830-120003.md"), "# Ambiguous filename\n");
        for (const [keywords, expected] of [
            [["BUTTON"], [current]],
            [["keyboard"], [current]],
            [["Σ"], [current]],
            [[".*"], []],
            [["round", "SUNLIGHT"], [other, current]],
            [["reviewerConcerns", "problemStatement"], []],
        ] as const) {
            const result = run(fx, ["find-related", ...keywords]);
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({plans: expected});
        }
    });

    test("rejects a damaged formal Plan even when its content would not match", () => {
        const fx = fixture();
        publish(fx, {title: "Button layout"});
        projectRows(join(fx.state, "projects", "repo"), "UPDATE parax_plans SET title = ''");
        const result = run(fx);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_PLAN_ARTIFACT:");
        expect(result.stderr).toContain("Plan title must be");
        expect(result.stdout).toBe("");
    });

    test("rejects invalid keyword arguments before reading candidates", () => {
        for (const args of [
            ["find-related"],
            ["find-related", "button", "BUTTON"],
            ["find-related", "Σ", "ς"],
            ["find-related", " button"],
            ["find-related", "a", "b", "c", "d", "e", "f"],
        ]) {
            const fx = fixture();
            const result = run(fx, args);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain("INVALID_RELATED_PLAN_KEYWORDS");
            expect(result.stdout).toBe("");
        }
    });
});
