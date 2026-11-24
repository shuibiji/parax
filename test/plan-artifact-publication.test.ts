/**
 * @fileoverview 验证计划只在确认后由 TypeScript 完整持久化发布
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir, userInfo} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {slugify} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
// 计划文件名中的系统登录名段
const LOGIN = slugify(userInfo().username);
const TEMPLATE = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const WRITING_TEMPLATE = join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl");
const WRITING_GENERATED = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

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
 * @param extraEnv 附加环境变量
 * @returns 子进程结果
 */
function runPlanCli(
    fx: Fixture,
    args: string[],
    input?: string | Uint8Array,
    extraEnv: Record<string, string> = {},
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
            ...extraEnv,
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
 * @param extraEnv 附加环境变量
 * @returns 子进程结果
 */
function publishPlan(
    fx: Fixture,
    value: unknown = planInput(),
    extraEnv: Record<string, string> = {},
): CommandResult {
    return runPlanCli(fx, ["publish"], `${JSON.stringify(value)}\n`, extraEnv);
}

/**
 * 解析成功发布输出中的正式计划和严格快照
 * @param result 发布命令结果
 * @returns 正式计划路径和快照
 */
function publishedResult(
    result: CommandResult,
): {planPath: string; snapshot: Record<string, any>} {
    expect(result.status, result.stderr).toBe(0);
    expect(result.signal).toBeNull();
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^PLAN_PUBLISHED=.+$/);
    expect(lines[1]).toMatch(/^PLAN_SNAPSHOT=\{.+\}$/);
    return {
        planPath: lines[0]!.slice("PLAN_PUBLISHED=".length),
        snapshot: JSON.parse(lines[1]!.slice("PLAN_SNAPSHOT=".length)) as Record<string, any>,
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
 * 返回计划目录中的正式计划文件
 * @param fx 隔离夹具
 * @returns 排序后的正式计划文件名
 */
function formalPlans(fx: Fixture): string[] {
    if (!existsSync(fx.planDir)) {
        return [];
    }
    return readdirSync(fx.planDir)
        .filter((name) => /-plan-\d{8}-\d{6}\.md$/.test(name))
        .sort();
}

/**
 * 返回计划目录中的受管内部临时文件
 * @param fx 隔离夹具
 * @returns 排序后的临时文件名
 */
function managedTemps(fx: Fixture): string[] {
    if (!existsSync(fx.planDir)) {
        return [];
    }
    return readdirSync(fx.planDir)
        .filter((name) => /\.md\.[1-9]\d*\.[0-9a-f-]{36}\.tmp$/i.test(name))
        .sort();
}

/**
 * 严格读取正式计划快照
 * @param fx 隔离夹具
 * @param plan 正式计划路径
 * @returns 解析后的计划快照
 */
function snapshot(fx: Fixture, plan: string): Record<string, any> {
    const result = runPlanCli(fx, ["read-published", plan]);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as Record<string, any>;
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
        expect(text).toContain("Use AskUserQuestion to confirm or correct it");
        expect(text).toContain("Complete Plan draft — Accept, Revise, or Restart?");
        expect(text).toContain("show the complete draft again, and repeat this decision");
        expect(text).toContain("return to Phase 2: Requirement Clarification");
        expect(text).toContain("Do not publish or enter Phase 6");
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

    test("publishes and strictly reads back accepted semantics from standard input", () => {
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
        expect(result.snapshot.body).toBe(readFileSync(result.planPath, "utf8"));
        expect(result.snapshot.body.split("\n")[0]).toBe(`# Plan: ${title}`);
        expect(formalPlans(fx)).toEqual([basename(result.planPath)]);
        expect(result.planPath.startsWith(`${fx.planDir}/`)).toBe(true);
        expect(basename(result.planPath)).toMatch(/^.+--main-plan-\d{8}-\d{6}\.md$/);
        expect(basename(result.planPath).startsWith(`${LOGIN}--main-plan-`)).toBe(true);
        expect(result.snapshot.planPath).toBe(result.planPath);
        expect(result.snapshot.body).not.toContain("Supersedes:");
    });

    test("rejects missing and malformed standard input without publishing", () => {
        for (const input of [undefined, "{not-json}\n"]) {
            const fx = fixture();
            const result = runPlanCli(fx, ["publish"], input);

            expect(result.status).toBe(2);
            expect(result.stderr).toContain("INVALID_PLAN_INPUT: expected JSON");
            expect(formalPlans(fx)).toEqual([]);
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
            {
                input: new Uint8Array(16 * 1024 * 1024 + 1).fill(0x20),
                error: "INVALID_PLAN_INPUT: exceeds 16777216 bytes",
            },
        ];
        for (const entry of cases) {
            const fx = fixture();
            const result = runPlanCli(fx, ["publish"], entry.input);

            expect(result.status).toBe(2);
            expect(result.stderr).toContain(entry.error);
            expect(formalPlans(fx)).toEqual([]);
        }
    });

    test("leaves a complete formal Plan when strict readback is interrupted", () => {
        const fx = fixture();
        const result = publishPlan(fx, planInput(), {
            NODE_ENV: "test",
            PARAX_TEST_PLAN_PUBLISH_FAIL_AT: "before-readback",
        });

        expect(result.status).toBeNull();
        expect(result.signal).toBe("SIGKILL");
        expect(formalPlans(fx)).toHaveLength(1);
    });
});

describe("formal Plan publication", () => {
    test("publishes one accepted Plan and links the latest Plan on the current branch", () => {
        const fx = fixture();
        const prior = "planfixture--main-plan-20260820-000000.md";
        const priorPath = join(fx.planDir, prior);
        const priorBody = "# Plan: Prior requirement\n\n## Problem Statement\nPrior requirement.\n";
        mkdirSync(fx.planDir, {recursive: true});
        writeFileSync(priorPath, priorBody);
        expect(formalPlans(fx)).toEqual([prior]);

        const published = publishedResult(publishPlan(fx));
        const plan = published.planPath;
        expect(plan.startsWith(`${fx.planDir}/`)).toBe(true);
        expect(basename(plan)).toMatch(/^.+--main-plan-\d{8}-\d{6}\.md$/);
        expect(basename(plan).startsWith(`${LOGIN}--main-plan-`)).toBe(true);
        expect(formalPlans(fx)).toEqual([prior, basename(plan)].sort());
        expect(readFileSync(priorPath, "utf8")).toBe(priorBody);
        expect(managedTemps(fx)).toEqual([]);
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

    test("selects the current branch latest canonical filename for Supersedes", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const plans = [
            ["planfixture--main-plan-20260820-000000.md", 3],
            ["planfixture--main-plan-20260820-000001.md", 1],
            ["planfixture--feature-plan-20260820-000002.md", 4],
            ["other-user--topic-main-plan-20260820-000003.md", 5],
        ] as const;
        for (const [name, modifiedAt] of plans) {
            const path = join(fx.planDir, name);
            writeFileSync(path, `# Plan: Prior requirement\n\n## Problem Statement\n${name}\n`);
            utimesSync(path, modifiedAt, modifiedAt);
        }

        const published = publishedPath(publishPlan(fx));
        const parsed = snapshot(fx, published);

        expect(parsed.planBase.supersedes)
            .toBe("planfixture--main-plan-20260820-000001.md");
    });

    test("does not derive Supersedes from an ambiguous filename", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const prior = join(fx.planDir, "other-user-topic-main-plan-20260820-000000.md");
        writeFileSync(prior, "# Plan: Prior requirement\n\n## Problem Statement\nPrior requirement.\n");
        expect(runPlanCli(fx, ["read-published", prior]).status).toBe(2);
        const published = publishedResult(publishPlan(fx));
        expect(published.snapshot.planBase.supersedes).toBeNull();
    });

    test("rejects malformed semantic input before any formal path appears", () => {
        const cases = [
            {value: {...planInput(), title: undefined}, error: "expected only"},
            {value: {...planInput(), reviewerConcerns: undefined}, error: "expected only"},
            ...["", " Two words", "Two words ", "Two\nwords"].map((invalidTitle) => ({
                value: {...planInput(), title: invalidTitle}, error: "title",
            })),
            {value: {...planInput(), reviewerConcerns: ""}, error: "reviewerConcerns"},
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
            expect(formalPlans(fx)).toEqual([]);
            expect(managedTemps(fx)).toEqual([]);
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
        expect(managedTemps(fx)).toEqual([]);
    });

    for (const point of ["before-write", "during-temp-write", "before-rename"] as const) {
        test(`keeps the formal path absent after interruption at ${point}`, () => {
            const fx = fixture();
            const interrupted = publishPlan(fx, planInput(), {
                NODE_ENV: "test",
                PARAX_TEST_PLAN_PUBLISH_FAIL_AT: point,
            });
            expect(interrupted.status).toBeNull();
            expect(interrupted.signal).toBe("SIGKILL");
            expect(formalPlans(fx)).toEqual([]);
            if (point === "before-write") {
                expect(managedTemps(fx)).toEqual([]);
            } else {
                expect(managedTemps(fx)).toHaveLength(1);
            }

            const recovered = publishedPath(publishPlan(fx));
            expect(existsSync(recovered)).toBe(true);
            expect(managedTemps(fx)).toEqual([]);
            expect(snapshot(fx, recovered).planBase.sections.problemStatement)
                .toBe("Publish one complete Plan.");
        });
    }

    for (const point of ["after-rename", "before-readback"] as const) {
        test(`recovers the complete formal Plan after interruption at ${point}`, () => {
            const fx = fixture();
            const interrupted = publishPlan(fx, planInput(), {
                NODE_ENV: "test",
                PARAX_TEST_PLAN_PUBLISH_FAIL_AT: point,
            });
            expect(interrupted.status).toBeNull();
            expect(interrupted.signal).toBe("SIGKILL");
            const plans = formalPlans(fx);
            expect(plans).toHaveLength(1);
            const plan = join(fx.planDir, plans[0]!);
            expect(snapshot(fx, plan).planBase.sections.recommendedApproach)
                .toBe("Render and publish through the TypeScript writer.");
            expect(managedTemps(fx)).toEqual([]);
        });
    }

    test("preserves a live writer temporary file during cleanup", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const atomicId = "123e4567-e89b-42d3-a456-426614174000";
        const active = join(
            fx.planDir,
            `planfixture--main-plan-20260820-000000.md.${process.pid}.${atomicId}.tmp`,
        );
        writeFileSync(active, "active writer\n");

        const plan = publishedPath(publishPlan(fx));

        expect(readFileSync(active, "utf8")).toBe("active writer\n");
        expect(managedTemps(fx)).toEqual([basename(active)]);
        expect(snapshot(fx, plan).planBase.sections.problemStatement)
            .toBe("Publish one complete Plan.");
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
        expect(managedTemps(fx)).toEqual([]);
        for (const plan of paths) {
            expect(snapshot(fx, plan).planBase.sections.problemStatement)
                .toBe("Publish one complete Plan.");
        }
    });
});
