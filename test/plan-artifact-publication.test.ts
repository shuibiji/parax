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
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan", "SKILL.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const LOCATE_CLI = join(ROOT, "bin", "parax-plan-locate.ts");
const dirs: string[] = [];

/**
 * 提取带固定标记的生产 Bash 片段
 * @param text 模板正文
 * @param marker 片段标记
 * @returns 完整 Bash 片段
 */
function markedBash(text: string, marker: string): string {
    const start = `# PARAX_${marker}_BEGIN`;
    const end = `# PARAX_${marker}_END`;
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    expect(from, `${start} missing`).toBeGreaterThanOrEqual(0);
    expect(to, `${end} missing`).toBeGreaterThan(from);
    return text.slice(from, to + end.length);
}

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
): Record<string, unknown> {
    return {
        sections: {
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
            openQuestions: "None.",
            successCriteria: "The published Plan strictly round-trips every semantic field.",
            distributionPlan: "Ship the generated Claude and Codex Skills.",
            nextSteps: "Run the planning review chain.",
        },
        independentReviewEvidence: null,
    };
}

/**
 * 写入计划语义输入
 * @param fx 隔离夹具
 * @param value 语义输入
 * @returns 输入路径
 */
function writeInput(fx: Fixture, value: unknown = planInput()): string {
    const path = join(fx.root, `plan-input-${crypto.randomUUID()}.json`);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    return path;
}

/**
 * 运行计划产物命令
 * @param fx 隔离夹具
 * @param args CLI 参数
 * @param extraEnv 附加环境变量
 * @returns 子进程结果
 */
function runPlanCli(
    fx: Fixture,
    args: string[],
    extraEnv: Record<string, string> = {},
): CommandResult {
    const result = spawnSync("bun", [PLAN_CLI, ...args], {
        cwd: fx.repo,
        encoding: "utf8",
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
 * 原样执行 Plan Skill 中的生产 Bash 片段
 * @param fx 隔离夹具
 * @param block 生产 Bash 片段
 * @param extraEnv 附加环境变量
 * @returns 子进程结果
 */
function runBashBlock(
    fx: Fixture,
    block: string,
    extraEnv: Record<string, string>,
): CommandResult {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_STATE_ROOT: fx.stateRoot,
            PARAX_ROOT: ROOT,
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
 * 解析成功发布输出中的正式计划路径
 * @param result 发布命令结果
 * @returns 正式计划路径
 */
function publishedPath(result: CommandResult): string {
    expect(result.status, result.stderr).toBe(0);
    expect(result.signal).toBeNull();
    expect(result.stdout).toMatch(/^PLAN_PUBLISHED=.+\n$/);
    return result.stdout.trim().slice("PLAN_PUBLISHED=".length);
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
 * 运行共享计划定位器
 * @param fx 隔离夹具
 * @returns 定位器输出
 */
function locate(fx: Fixture): string {
    const result = spawnSync(
        "bun",
        [LOCATE_CLI, "--dir", fx.planDir, "--branch", "main"],
        {
            cwd: fx.repo,
            encoding: "utf8",
            timeout: 20_000,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: fx.stateRoot},
        },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 严格读取正式计划快照
 * @param fx 隔离夹具
 * @param plan 正式计划路径
 * @returns 解析后的计划快照
 */
function snapshot(fx: Fixture, plan: string): Record<string, any> {
    const result = runPlanCli(fx, ["snapshot-durable", plan]);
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
        for (const source of [TEMPLATE, GENERATED]) {
            const text = readFileSync(source, "utf8").replace(/\s+/g, " ");
            const decision = text.indexOf("Ask for one final decision through AskUserQuestion");
            const input = text.indexOf("PLAN_INPUT=$(mktemp");
            const publish = text.indexOf("parax-plan-artifact.ts new-publish");
            expect(decision).toBeGreaterThanOrEqual(0);
            expect(input).toBeGreaterThan(decision);
            expect(publish).toBeGreaterThan(input);
            expect(text).toContain("A session that ends without Accept leaves formal Plan state unchanged");
            expect(text).toContain("TypeScript owns the formal path, filename, current branch, `Supersedes`");
        }
        const generated = readFileSync(GENERATED, "utf8").replace(/\s+/g, " ");
        expect(generated).toContain("strictly parses the most recently modified one and writes its filename in `Supersedes`");
        expect(generated).toContain("The prior Plan remains unchanged");
    });

    test("preserves Plan questions and decisions before the final write step", () => {
        const text = readFileSync(TEMPLATE, "utf8");
        expect(text).toContain("Develop two or three viable engineering approaches");
        expect(text).toContain("Do not continue to the complete draft until the user chooses the direction");
        expect(text).toContain("Show the premises and ask the user to confirm or correct them");
        expect(text).toContain("Complete Plan draft — Accept, Revise, or Reject?");
        expect(text).toContain("change only the in-conversation draft");
    });
    test("executes the exact accepted new-publication Bash block", () => {
        const templateBlock = markedBash(readFileSync(TEMPLATE, "utf8"), "PLAN_PUBLISH");
        expect(markedBash(readFileSync(GENERATED, "utf8"), "PLAN_PUBLISH"))
            .toBe(templateBlock);
        const fx = fixture();
        const input = writeInput(fx);

        const result = runBashBlock(fx, templateBlock, {PLAN_INPUT: input});

        expect(result.status, result.stderr).toBe(0);
        expect(result.signal).toBeNull();
        const published = /^PLAN_PUBLISHED=(.+)$/m.exec(result.stdout)?.[1];
        expect(published).toBeDefined();
        expect(existsSync(input)).toBe(false);
        expect(formalPlans(fx)).toEqual([basename(published!)]);
        expect(snapshot(fx, published!).planBase.sections.problemStatement)
            .toBe("Publish one complete Plan.");
        expect(result.stdout).toContain(`"planPath":"${published}"`);
    });
});

describe("new Plan durable publication", () => {
    test("publishes one accepted Plan and links the latest Plan on the current branch", () => {
        const fx = fixture();
        const prior = "planfixture-main-plan-20260820-000000.md";
        const priorPath = join(fx.planDir, prior);
        const priorBody = "# Plan\n\n## Problem Statement\nPrior requirement.\n";
        mkdirSync(fx.planDir, {recursive: true});
        writeFileSync(priorPath, priorBody);
        const input = writeInput(fx);
        expect(formalPlans(fx)).toEqual([prior]);

        const plan = publishedPath(runPlanCli(fx, ["new-publish", input]));
        expect(plan.startsWith(`${fx.planDir}/`)).toBe(true);
        expect(basename(plan)).toMatch(/^planfixture-main-plan-\d{8}-\d{6}\.md$/);
        expect(formalPlans(fx)).toEqual([prior, basename(plan)].sort());
        expect(readFileSync(priorPath, "utf8")).toBe(priorBody);
        expect(managedTemps(fx)).toEqual([]);
        const parsed = snapshot(fx, plan);
        expect(parsed.planPath).toBe(plan);
        expect(parsed.planBase.supersedes).toBe(prior);
        expect(parsed.planBase.sections.problemStatement).toBe("Publish one complete Plan.");
        expect(parsed.body).toContain(`Supersedes: ${prior}`);
    });

    test("selects the most recently modified Plan from the current branch", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const plans = [
            ["planfixture-main-plan-20260820-000000.md", 1],
            ["planfixture-main-plan-20260820-000001.md", 2],
            ["planfixture-feature-plan-20260820-000002.md", 3],
        ] as const;
        for (const [name, modifiedAt] of plans) {
            const path = join(fx.planDir, name);
            writeFileSync(path, `# Plan\n\n## Problem Statement\n${name}\n`);
            utimesSync(path, modifiedAt, modifiedAt);
        }

        const published = publishedPath(runPlanCli(fx, ["new-publish", writeInput(fx)]));
        const parsed = snapshot(fx, published);

        expect(parsed.planBase.supersedes)
            .toBe("planfixture-main-plan-20260820-000001.md");
    });

    test("rejects malformed semantic input before any formal path appears", () => {
        const cases = [
            {
                value: {...planInput(), extra: true},
                error: "expected only sections, independentReviewEvidence",
            },
            {
                value: planInput("Body.\n\n## Injected\nInvalid."),
                error: "cannot contain a first- or second-level heading",
            },
            {
                value: {...planInput(), sections: null},
                error: "PLAN_INPUT_SECTIONS: expected object",
            },
        ];
        for (const entry of cases) {
            const fx = fixture();
            const result = runPlanCli(fx, ["new-publish", writeInput(fx, entry.value)]);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain(entry.error);
            expect(formalPlans(fx)).toEqual([]);
            expect(managedTemps(fx)).toEqual([]);
            expect(locate(fx)).toBe("NO_PLAN");
        }
    });

    test("rejects detached HEAD before allocating a formal Plan", () => {
        const fx = fixture();
        const detached = spawnSync("git", ["checkout", "--detach", "-q"], {
            cwd: fx.repo,
            encoding: "utf8",
        });
        expect(detached.status, detached.stderr).toBe(0);
        const result = runPlanCli(fx, ["new-publish", writeInput(fx)]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PLAN: DETACHED_HEAD");
        expect(formalPlans(fx)).toEqual([]);
        expect(managedTemps(fx)).toEqual([]);
    });

    for (const point of ["before-write", "during-temp-write", "before-rename"] as const) {
        test(`keeps the formal path absent after interruption at ${point}`, () => {
            const fx = fixture();
            const input = writeInput(fx);
            const interrupted = runPlanCli(fx, ["new-publish", input], {
                NODE_ENV: "test",
                PARAX_TEST_PLAN_PUBLISH_FAIL_AT: point,
            });
            expect(interrupted.status).toBeNull();
            expect(interrupted.signal).toBe("SIGKILL");
            expect(formalPlans(fx)).toEqual([]);
            expect(locate(fx)).toBe("NO_PLAN");
            if (point === "before-write") {
                expect(managedTemps(fx)).toEqual([]);
            } else {
                expect(managedTemps(fx)).toHaveLength(1);
            }

            const recovered = publishedPath(runPlanCli(fx, ["new-publish", input]));
            expect(existsSync(recovered)).toBe(true);
            expect(managedTemps(fx)).toEqual([]);
            expect(snapshot(fx, recovered).planBase.sections.problemStatement)
                .toBe("Publish one complete Plan.");
        });
    }

    for (const point of ["after-rename", "before-readback"] as const) {
        test(`recovers the complete formal Plan after interruption at ${point}`, () => {
            const fx = fixture();
            const interrupted = runPlanCli(fx, ["new-publish", writeInput(fx)], {
                NODE_ENV: "test",
                PARAX_TEST_PLAN_PUBLISH_FAIL_AT: point,
            });
            expect(interrupted.status).toBeNull();
            expect(interrupted.signal).toBe("SIGKILL");
            const plans = formalPlans(fx);
            expect(plans).toHaveLength(1);
            const plan = join(fx.planDir, plans[0]!);
            expect(locate(fx)).toBe(`PLAN: ${plan}`);
            expect(snapshot(fx, plan).planBase.sections.recommendedApproach)
                .toBe("Render and publish through the TypeScript writer.");
            expect(managedTemps(fx)).toEqual([]);
        });
    }

    test("preserves live-owner and unrelated temporary files during cleanup", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const atomicId = "123e4567-e89b-42d3-a456-426614174000";
        const active = join(
            fx.planDir,
            `planfixture-main-plan-20260820-000000.md.${process.pid}.${atomicId}.tmp`,
        );
        const unrelated = join(
            fx.planDir,
            "planfixture-main-plan-20260820-000000.md.manual.tmp",
        );
        writeFileSync(active, "active writer\n");
        writeFileSync(unrelated, "unrelated temporary file\n");

        const plan = publishedPath(runPlanCli(fx, ["new-publish", writeInput(fx)]));

        expect(readFileSync(active, "utf8")).toBe("active writer\n");
        expect(readFileSync(unrelated, "utf8")).toBe("unrelated temporary file\n");
        expect(managedTemps(fx)).toEqual([basename(active)]);
        expect(snapshot(fx, plan).planBase.sections.problemStatement)
            .toBe("Publish one complete Plan.");
    });

    test("serializes concurrent publications into distinct complete Plans", async () => {
        const fx = fixture();
        const input = writeInput(fx);
        const children = Array.from({length: 5}, () => Bun.spawn([
            "bun",
            PLAN_CLI,
            "new-publish",
            input,
        ], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: fx.stateRoot},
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
        const paths = results.map(({stdout}) => stdout.trim().slice("PLAN_PUBLISHED=".length));
        expect(new Set(paths).size).toBe(5);
        expect(formalPlans(fx)).toHaveLength(5);
        expect(managedTemps(fx)).toEqual([]);
        for (const plan of paths) {
            expect(snapshot(fx, plan).planBase.sections.problemStatement)
                .toBe("Publish one complete Plan.");
        }
    });
});

describe("strict formal Plan readback", () => {
    test("reports malformed formal Plan bytes instead of treating them as absent", () => {
        const fx = fixture();
        mkdirSync(fx.planDir, {recursive: true});
        const plan = join(fx.planDir, "plan-fixture-main-plan-20260820-000000.md");
        writeFileSync(plan, "# Plan\n\n## Unknown\nInvalid.\n");

        const result = runPlanCli(fx, ["snapshot-durable", plan]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("unknown Plan section: ## Unknown");
        expect(result.stdout).toBe("");
        expect(locate(fx)).toBe(`PLAN: ${plan}`);
    });
});
