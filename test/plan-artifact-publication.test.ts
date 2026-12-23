/**
 * @fileoverview 验证计划只在确认后由 TypeScript 完整持久化发布
 */
import {seedPlan, projectRows, planBody} from "./helpers/artifact-handoff.ts";
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir, userInfo} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import type {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {withParaxDb} from "../lib/db";
import {slugify} from "../lib/config/settings.ts";

const ROOT = join(import.meta.dir, "..");
// 计划文件名中的系统登录名段
const LOGIN = slugify(userInfo().username);
const TEMPLATE = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const WRITING_TEMPLATE = join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl");
const WRITING_GENERATED = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

type PlanSnapshot = ReturnType<typeof readStoredPlan>;

/**
 * 隔离计划发布测试使用的仓库和状态目录
 */
interface Fixture {
    root: string;
    repo: string;
    home: string;
    stateRoot: string;
    planDir: string;
}

/**
 * 子进程命令结果
 */
interface CommandResult {
    status: number | null;
    signal: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
}

/**
 * 创建隔离 Git 计划夹具
 * @returns 仓库和隔离状态路径
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-publication-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const stateRoot = join(home, ".parax");
    mkdirSync(repo);
    mkdirSync(home);
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "plan fixture"],
        ["config", "user.email", "plan@fixture.test"],
    ]) {
        const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(spawnSync("git", ["add", "README.md"], {cwd: repo}).status).toBe(0);
    expect(spawnSync("git", ["commit", "-qm", "fixture"], {cwd: repo}).status).toBe(0);
    const slug = spawnSync(
        "bun",
        [join(ROOT, "bin", "parax-slug.ts")],
        {
            cwd: repo,
            encoding: "utf8",
            env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
        },
    );
    expect(slug.status, slug.stderr).toBe(0);
    return {
        root,
        repo,
        home,
        stateRoot,
        planDir: join(stateRoot, "projects", slug.stdout.trim()),
    };
}

/**
 * 构建一个完整闭合的计划语义输入
 * @param problem 问题正文
 * @returns 计划语义输入
 */
function planInput(
    problem = "Publish one complete Plan.",
) {
    return {
        title: "Publish one complete Plan",
        problemStatement: problem,
        motivation: "Users need deterministic Plan state.",
        constraints: "Do not expose partial formal files.",
        narrowestWedge: "Publish one accepted Plan.",
        nonGoals: "Do not add document fingerprints.",
        premises: "The user accepted the complete semantic draft.",
        approachesConsidered: "Compare typed publication with direct file writes.",
        recommendedApproach: "Render and publish through the TypeScript writer.",
        risksAndDrawbacks: "A killed process can leave a managed internal temporary file.",
        dependencies: "A writable project state directory.",
        openQuestions: null,
        successCriteria: "The published Plan strictly round-trips every semantic field.",
        distributionPlan: "Ship the generated Claude and Codex Skills.",
        nextSteps: "Run the planning review chain.",
        independentReviewEvidence: null,
        reviewerConcerns: null,
    };
}

/**
 * 运行计划产物命令
 * @param fx 隔离夹具
 * @param args CLI 参数
 * @param input 标准输入字节
 * @returns 子进程结果
 */
function runPlanCli(
    fx: Fixture,
    args: string[],
    input?: string | Uint8Array,
): CommandResult {
    const result = spawnSync("bun", [PLAN_CLI, ...args], {
        cwd: fx.repo,
        encoding: "utf8",
        input,
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_STATE_ROOT: fx.stateRoot,
            TZ: "UTC",
        },
    });
    return {
        status: result.status,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr,
    };
}

/**
 * 通过标准输入发布计划语义
 * @param fx 隔离夹具
 * @param value 计划语义输入
 * @returns 子进程结果
 */
function publishPlan(
    fx: Fixture,
    value: unknown = planInput(),
): CommandResult {
    return runPlanCli(fx, ["publish"], `${JSON.stringify(value)}\n`);
}

/**
 * 解析成功发布输出中的正式计划和严格快照
 * @param result 发布命令结果
 * @returns 正式计划路径和快照
 */
function publishedResult(
    result: CommandResult,
): {planPath: string; snapshot: PlanSnapshot} {
    expect(result.status, result.stderr).toBe(0);
    expect(result.signal).toBeNull();
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^PLAN_PUBLISHED=.+$/);
    expect(lines[1]).toMatch(/^PLAN_SNAPSHOT=\{.+\}$/);
    return {
        planPath: lines[0]!.slice("PLAN_PUBLISHED=".length),
        snapshot: JSON.parse(lines[1]!.slice("PLAN_SNAPSHOT=".length)) as PlanSnapshot,
    };
}

/**
 * 解析成功发布输出中的正式计划路径
 * @param result 发布命令结果
 * @returns 正式计划路径
 */
function publishedPath(result: CommandResult): string {
    return publishedResult(result).planPath;
}

/**
 * 列出当前项目的正式方案编号
 * @param fx 隔离夹具
 * @returns 排序后的正式计划文件名
 */
function formalPlans(fx: Fixture): string[] {
    return projectRows(fx.planDir, "SELECT plan_key FROM parax_plans ORDER BY plan_key")
        .map((row) => String(row.plan_key));
}

/**
 * 严格读取正式计划快照
 * @param fx 隔离夹具
 * @param plan 正式计划路径
 * @returns 解析后的计划快照
 */
function snapshot(fx: Fixture, plan: string): PlanSnapshot {
    const result = runPlanCli(fx, ["read-published", plan]);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as PlanSnapshot;
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("Plan confirmation and publication contract", () => {
    test("publishes the accepted Plan only after the final decision", () => {
        for (const source of [WRITING_TEMPLATE, WRITING_GENERATED]) {
            const text = readFileSync(source, "utf8").replace(/\s+/g, " ");
            const decision = text.indexOf("Ask for one final decision through AskUserQuestion");
            const publish = text.indexOf("parax-plan.ts\" publish");
            expect(decision).toBeGreaterThanOrEqual(0);
            expect(publish).toBeGreaterThan(decision);
            expect(text).toContain("Only after Accept, serialize the accepted complete Plan fields");
            expect(text).toContain("Without Accept, do not publish or run post-publication statistics or decision capture");
            expect(text).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
        }
    });

    test("preserves Plan questions and decisions before publication", () => {
        const text = `${readFileSync(TEMPLATE, "utf8")}\n${readFileSync(WRITING_TEMPLATE, "utf8")}`
            .replace(/\s+/g, " ");
        expect(text).toContain("Develop two or three genuinely different approaches");
        expect(text).toContain("until the user chooses; do not start synthesis or publication");
        expect(text).toContain("ask the user in plain text to confirm or correct the premises and wait for their answer");
        expect(text).toContain("On AGY use `ask_question`; on Codex follow the preamble's `request_user_input` rules");
        expect(text).toContain("Use the host's choice tool and fallback rules to list every approach");
        const engineering = readFileSync(join(ROOT, "skills/plan-eng-review/SKILL.md.tmpl"), "utf8");
        expect(engineering).toContain("AskUserQuestion on Claude, `ask_question` on AGY or `request_user_input` on Codex");
        expect(text).toContain("Complete Plan draft — Accept, Revise, or Restart?");
        expect(text).toContain("show the complete draft again, and repeat this decision");
        expect(text).toContain("return to Phase 2: Requirement Clarification");
        expect(text).toContain("Do not publish or enter Phase 6");
    });

    test("keeps managed handoff rules without repository-only links", () => {
        const plan = readFileSync(WRITING_TEMPLATE, "utf8");
        const autoplan = readFileSync(join(ROOT, "skills/autoplan/SKILL.md.tmpl"), "utf8");
        expect(plan).toContain("Accept alone grants no dispatch permission");
        expect(autoplan).toContain("follow the parent's selected phases and gates");
        expect(plan + autoplan).not.toContain("notes/orchestration-doc.md");
    });

    test("rejects arguments for stdin-only publication", () => {
        const fx = fixture();
        const result = runPlanCli(
            fx,
            ["publish", join(fx.root, "unexpected.json")],
            `${JSON.stringify(planInput())}\n`,
        );

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("usage: parax-plan.ts publish");
        expect(formalPlans(fx)).toEqual([]);
    });

    test("publishes and returns validated accepted semantics from standard input", () => {
        const fx = fixture();
        const accepted = {
            ...planInput("Document this example:\n\n```md\n# Example\n## Motivation\n```"),
            openQuestions: "Which release carries this change?",
            independentReviewEvidence: "The reviewer checked the rollout schedule.",
            reviewerConcerns: "Confirm the release date before rollout.",
        };
        const result = publishedResult(publishPlan(fx, accepted));
        const {title, independentReviewEvidence, reviewerConcerns, ...sections} = accepted;
        expect(snapshot(fx, result.planPath)).toEqual(result.snapshot);
        expect(result.snapshot.planBase).toEqual({
            title, supersedes: null, restorePoint: null, sections, independentReviewEvidence, reviewerConcerns,
        });
        expect(result.snapshot.body).toBe(planBody(fx.planDir, result.planPath));
        expect(result.snapshot.body.split("\n")[0]).toBe(`# Plan: ${title}`);
        expect(formalPlans(fx)).toEqual([basename(result.planPath)]);
        expect(result.planPath.startsWith(`parax-plan://${basename(fx.planDir)}/`)).toBe(true);
        expect(basename(result.planPath)).toMatch(/^.+--main-plan-\d{8}-\d{6}\.md$/);
        expect(basename(result.planPath).startsWith(`${LOGIN}--main-plan-`)).toBe(true);
        expect(result.snapshot.planPath).toBe(result.planPath);
        expect(result.snapshot.body).not.toContain("Supersedes:");
    });

    test("publishes to the repository project when the slug override contains only dots", () => {
        delete process.env.PARAX_PROJECT_SLUG;
        const fx = fixture();
        const result = spawnSync("bun", [PLAN_CLI, "publish"], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: fx.stateRoot, PARAX_PROJECT_SLUG: ".."},
            input: JSON.stringify(planInput()),
            encoding: "utf8",
        });
        const published = publishedResult(result);
        const key = basename(published.planPath);
        expect(result.stderr).toBe("");
        expect(published.planPath).toBe(`parax-plan://${basename(fx.planDir)}/${key}`);
        expect(formalPlans(fx)).toEqual([key]);
        expect(snapshot(fx, published.planPath)).toEqual(published.snapshot);
    });

    test("rejects an invalid title without creating the database", () => {
        const fx = fixture();
        const result = publishPlan(fx, {...planInput(), title: ""});
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("Plan title must be");
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
    });

    test("rejects a missing revision target without creating the database", () => {
        const fx = fixture();
        const name = "tester--main-plan-20261001-120000.md";
        const slug = basename(fx.planDir);
        const dir = join(fx.stateRoot, "tmp", "plan-revisions", slug, name);
        mkdirSync(dir, {recursive: true});
        const staged = join(dir, `${crypto.randomUUID()}.md`);
        writeFileSync(staged, "# Plan: Revised\n");
        const result = runPlanCli(fx, ["publish-revision", `parax-plan://${slug}/${name}`, staged]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("UNREADABLE_PLAN");
        expect(existsSync(staged)).toBe(true);
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
    });

    test("rejects missing and malformed standard input without publishing", () => {
        for (const input of [undefined, "{not-json}\n"]) {
            const fx = fixture();
            const result = runPlanCli(fx, ["publish"], input);

            expect(result.status).toBe(2);
            expect(result.stderr).toContain("INVALID_PLAN_INPUT: expected JSON");
            expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        }
    });

    test("rejects invalid standard-input bytes without publishing", () => {
        const cases = [
            {
                input: new Uint8Array([0xc3, 0x28]),
                error: "INVALID_PLAN_INPUT: invalid UTF-8",
            },
            {
                input: "{}\r\n",
                error: "INVALID_PLAN_INPUT: expected LF text without NUL",
            },
        ];
        for (const entry of cases) {
            const fx = fixture();
            const result = runPlanCli(fx, ["publish"], entry.input);

            expect(result.status).toBe(2);
            expect(result.stderr).toContain(entry.error);
            expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        }
    });

});

describe("formal Plan publication", () => {
    test("publishes one accepted Plan and links the latest Plan on the current branch", () => {
        const fx = fixture();
        const prior = "planfixture--main-plan-20260820-000000.md";
        const priorBody = "# Plan: Prior requirement\n\n## Problem Statement\n\nPrior requirement.\n";
        mkdirSync(fx.planDir, {recursive: true});
        const priorPath = seedPlan(fx.planDir, prior, priorBody);
        expect(formalPlans(fx)).toEqual([prior]);

        const published = publishedResult(publishPlan(fx));
        const plan = published.planPath;
        expect(plan.startsWith(`parax-plan://${basename(fx.planDir)}/`)).toBe(true);
        expect(basename(plan)).toMatch(/^.+--main-plan-\d{8}-\d{6}\.md$/);
        expect(basename(plan).startsWith(`${LOGIN}--main-plan-`)).toBe(true);
        expect(formalPlans(fx)).toEqual([prior, basename(plan)].sort());
        expect(planBody(fx.planDir, priorPath)).toBe(priorBody);
        expect(published.snapshot.planPath).toBe(plan);
        expect(published.snapshot.planBase.supersedes).toBe(prior);
        expect(published.snapshot.planBase.sections.problemStatement)
            .toBe("Publish one complete Plan.");
        expect(published.snapshot.body).toContain(`Supersedes: ${prior}`);
        expect(published.snapshot.planBase.sections.openQuestions).toBeNull();
        expect(published.snapshot.planBase.reviewerConcerns).toBeNull();
        expect(published.snapshot.body).not.toContain("## Open Questions");
        expect(published.snapshot.body).not.toContain("## Reviewer Concerns");
    });

    test("reports publication outside Git and an invalid selected prior Plan", () => {
        const fx = fixture();
        const outside = publishPlan({...fx, repo: fx.home});
        expect(outside.status).toBe(2);
        expect(outside.stderr).toContain("PLAN: NOT_GIT_REPOSITORY");
        const prior = join(fx.planDir, "tester--main-plan-20260101-120000.md");
        seedPlan(fx.planDir, prior, "# Plan: Prior\n");
        projectRows(fx.planDir, "UPDATE parax_plans SET title = ''");
        const invalid = publishPlan(fx);
        expect(invalid.status).toBe(2);
        expect(invalid.stderr).toContain("INVALID_PLAN_ARTIFACT:");
        expect(invalid.stderr).toContain("Plan title must be");
        seedPlan(fx.planDir, "tester--main-plan-20260101-120001.md", "# Plan: Latest\n");
        expect(publishedResult(publishPlan(fx)).snapshot.planBase.supersedes).toBe("tester--main-plan-20260101-120001.md");
    });

    test("reports exhausted allocation without overwriting existing Plans", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const now = Date.now();
        const keys = Array.from({length: 91}, (_, i) => {
            const date = new Date(now + i * 1000);
            const stamp = date.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "").replace("T", "-");
            return `${LOGIN}--main-plan-${stamp}.md`;
        });
        seedPlan(fx.planDir, keys[0]!, "# Plan: Existing\n");
        projectRows(fx.planDir, `INSERT INTO parax_plans
            (id, created_by, created_at, updated_by, updated_at, project_id, plan_key, branch, title)
            SELECT json_each.value, created_by, created_at, updated_by, updated_at, project_id, value, branch, title
            FROM parax_plans, json_each(?)`, JSON.stringify(keys.slice(1)));
        const result = publishPlan(fx);
        expect(result.status, `${formalPlans(fx)[0]}: ${result.stdout.split("\n")[0]}`).toBe(2);
        expect(result.stderr).toContain("PLAN: NAME_ALLOCATION_EXHAUSTED");
        expect(formalPlans(fx)).toEqual(keys);
        expect(projectRows(fx.planDir, "SELECT DISTINCT title FROM parax_plans")).toEqual([{title: "Existing"}]);
    });

    test("selects the current branch latest canonical filename for Supersedes", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const plans = [
            ["planfixture--main-plan-20260820-000000.md", 3],
            ["planfixture--main-plan-20260820-000001.md", 1],
            ["planfixture--feature-plan-20260820-000002.md", 4],
            ["other-user--topic-main-plan-20260820-000003.md", 5],
        ] as const;
        seedPlan(fx.planDir, plans[0][0], "# Plan: Prior\n");
        projectRows(fx.planDir, `INSERT INTO parax_plans
            (id, created_by, created_at, updated_by, updated_at, project_id, plan_key, branch, title)
            SELECT json_each.value, created_by, created_at, updated_by, json_extract(value,'$[1]'), project_id,
            json_extract(value,'$[0]'), json_extract(value,'$[2]'), title FROM parax_plans, json_each(?)`,
        JSON.stringify(plans.slice(1).map(([key, time]) => [key, time, key.split("--")[1]!.split("-plan-")[0]])));

        const published = publishedPath(publishPlan(fx));
        const parsed = snapshot(fx, published);

        expect(parsed.planBase.supersedes)
            .toBe("planfixture--main-plan-20260820-000001.md");
    });

    test("does not link a topic-main Plan as the predecessor on main", () => {
        const fx = fixture();
        const key = "other-user--topic-main-plan-20260820-000000.md";
        seedPlan(fx.planDir, key, "# Plan: Prior requirement\n", "topic-main");
        mkdirSync(fx.planDir, {recursive: true});
        const prior = join(fx.planDir, key);
        writeFileSync(prior, "# Plan: Prior requirement\n");
        expect(runPlanCli(fx, ["read-published", prior]).status).toBe(2);
        const published = publishedResult(publishPlan(fx));
        expect(published.snapshot.planBase.supersedes).toBeNull();
    });

    test("stores empty and absent sections separately in the 35-column row", () => {
        const fx = fixture();
        const published = publishedResult(publishPlan(fx, {...planInput(), reviewerConcerns: ""}));
        expect(projectRows(fx.planDir, "PRAGMA table_info(parax_plans)")).toHaveLength(35);
        expect(projectRows(fx.planDir, "SELECT reviewer_concerns, open_questions FROM parax_plans"))
            .toEqual([{reviewer_concerns: "", open_questions: null}]);
        expect(snapshot(fx, published.planPath)).toEqual(published.snapshot);
    });

    test("preserves an empty direction but rejects an empty stored review report", () => {
        const fx = fixture();
        const body = "# Plan: Empty text\n\n## Approved Design Direction\n";
        const plan = seedPlan(fx.planDir, "tester--main-plan-20261001-120000.md", body);
        expect(projectRows(fx.planDir, "SELECT approved_design_direction, review_report FROM parax_plans"))
            .toEqual([{approved_design_direction: "", review_report: null}]);
        expect(snapshot(fx, plan)).toMatchObject({body, approvedDesignDirection: ""});
        withParaxDb(fx.stateRoot, db => db.run("UPDATE parax_plans SET review_report = ''"));
        const result = runPlanCli(fx, ["read-published", plan]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PARAX REVIEW REPORT cannot be empty");
    });

    test("rejects malformed semantic input before any formal path appears", () => {
        const cases = [
            {value: {...planInput(), title: undefined}, error: "expected only"},
            {value: {...planInput(), reviewerConcerns: undefined}, error: "expected only"},
            ...["", " Two words", "Two words ", "Two\nwords"].map((invalidTitle) => ({
                value: {...planInput(), title: invalidTitle}, error: "title",
            })),
            {value: {...planInput(), reviewerConcerns: "  "}, error: "reviewerConcerns"},
            {
                value: {...planInput(), extra: true},
                error: "expected only title",
            },
            {
                value: {
                    sections: planInput(),
                    independentReviewEvidence: null,
                },
                error: "expected only title",
            },
            {
                value: planInput("Body.\n\n## Open Questions\nWhich release?"),
                error: "cannot contain a first- or second-level heading",
            },
            {
                value: {...planInput(), problemStatement: false},
                error: "problemStatement must be a non-empty string or null",
            },
        ];
        for (const entry of cases) {
            const fx = fixture();
            const result = publishPlan(fx, entry.value);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain(entry.error);
            expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        }
    });

    test("publishes from detached HEAD under the head branch segment", () => {
        const fx = fixture();
        const detached = spawnSync("git", ["checkout", "--detach", "-q"], {
            cwd: fx.repo,
            encoding: "utf8",
        });
        expect(detached.status, detached.stderr).toBe(0);
        const published = publishedResult(publishPlan(fx));
        expect(basename(published.planPath).startsWith(`${LOGIN}--head-plan-`)).toBe(true);
        expect(formalPlans(fx)).toEqual([basename(published.planPath)]);
    });

    test("serializes concurrent publications into distinct complete Plans", async () => {
        const fx = fixture();
        const inputs = Array.from({length: 5}, () => `${JSON.stringify(planInput())}\n`);
        const children = inputs.map((input) => Bun.spawn([
            "bun",
            PLAN_CLI,
            "publish",
        ], {
            cwd: fx.repo,
            env: {
                ...process.env,
                HOME: fx.home,
                PARAX_STATE_ROOT: fx.stateRoot,
            },
            stdin: new Blob([input]),
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            status: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results.map(({status, stderr}) => ({status, stderr}))).toEqual(
            Array.from({length: 5}, () => ({status: 0, stderr: ""})),
        );
        const paths = results.map(({stdout}) => {
            const lines = stdout.trimEnd().split("\n");
            expect(lines).toHaveLength(2);
            expect(lines[0]).toMatch(/^PLAN_PUBLISHED=.+$/);
            expect(lines[1]).toMatch(/^PLAN_SNAPSHOT=\{.+\}$/);
            return lines[0]!.slice("PLAN_PUBLISHED=".length);
        });
        expect(new Set(paths).size).toBe(5);
        expect(formalPlans(fx)).toHaveLength(5);
        const related = runPlanCli(fx, ["find-related", "Publish"]);
        expect(related.status, related.stderr).toBe(0);
        const {plans} = JSON.parse(related.stdout);
        expect(plans.map((plan: {planPath: string}) => plan.planPath)).toEqual(paths.sort());
        for (const plan of plans) {
            expect(plan.planBase.sections.problemStatement).toBe("Publish one complete Plan.");
        }
    });
});
