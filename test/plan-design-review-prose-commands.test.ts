/**
 * @fileoverview 验证计划设计评审散文中的生产命令能够真实执行
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {checkPlanArtifactShape, extractDesignEvidence} from "../lib/plan-artifact.ts";
import {genPlanDesignReview} from "../scripts/resolvers/gen-plan-design-review.ts";
import type {BuildContext} from "../scripts/resolvers";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-design-review", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan-design-review", "SKILL.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const REVIEW_LOG_CLI = join(ROOT, "bin", "parax-review-log.ts");
const DESIGN_CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const RESOLVER_CONTEXT: BuildContext = {
    skillName: "plan-design-review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    hostName: "claude",
};
const dirs: string[] = [];

const BASE_PLAN = [
    "# Plan: Checkout refresh",
    "",
    "## Problem Statement",
    "Checkout needs complete interaction states.",
    "",
    "## Implementation Tasks",
    "- Build checkout.",
    "",
].join("\n");

const MOCKUPS = [
    "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
    "|----------------|-------------|--------|-----------|-------|",
    "| Checkout | ~/.parax/projects/owner-repo/designs/checkout-run/variant-A.png | image-run-a | Compact | Keep errors inline |",
    "",
].join("\n");

interface Fixture {
    root: string;
    home: string;
    planA: string;
    planB: string;
    mockups: string;
    image: string;
    commit: string;
    env: Record<string, string>;
}

interface PublicationBlocks {
    setup: string;
    render: string;
    publish: string;
}

interface CommandResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

/**
 * 提取文档中的 Bash 代码块
 * @param text 文档正文
 * @returns Bash 代码块
 */
function bashBlocks(text: string): string[] {
    return [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
}

/**
 * 选择唯一包含标记的代码块
 * @param blocks Bash 代码块
 * @param marker 目标标记
 * @returns 唯一代码块
 */
function oneBlock(blocks: string[], marker: string): string {
    const found = blocks.filter((block) => block.includes(marker));
    expect(found, `expected one production Bash block containing ${marker}`).toHaveLength(1);
    return found[0]!;
}

/**
 * 提取计划发布命令块
 * @param text 文档正文
 * @returns 发布命令块
 */
function publicationBlocks(text: string): PublicationBlocks {
    const blocks = bashBlocks(text);
    return {
        setup: oneBlock(blocks, "approved-mockups.XXXXXXXX.md"),
        render: oneBlock(blocks, "parax-plan-artifact.ts mockups-replace"),
        publish: oneBlock(blocks, "parax-plan-artifact.ts plan-replace"),
    };
}

/**
 * 提取带指定标记的运行命令块
 * @param text 文档正文
 * @param marker 目标标记
 * @returns 运行命令块
 */
function runtimeBlock(text: string, marker: string): string {
    return oneBlock(bashBlocks(text), marker);
}

/**
 * 填充生产命令占位符
 * @param block 命令块
 * @param values 占位符值
 * @returns 完成填充的命令
 */
function fill(block: string, values: Record<string, string>): string {
    let result = block.replaceAll("${PARAX_ROOT}", ROOT);
    for (const [placeholder, value] of Object.entries(values)) {
        result = result.replaceAll(`<${placeholder}>`, value);
    }
    expect(result, "runtime command still contains an unfilled prose placeholder").not.toMatch(/<[^>]+>/);
    return result;
}

/**
 * 创建设计评审命令夹具
 * @returns 隔离夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-prose-"));
    dirs.push(root);
    const home = join(root, "home");
    const planDir = join(home, ".parax", "projects", basename(root));
    mkdirSync(planDir, {recursive: true});
    const planA = join(planDir, "tester-main-checkout-plan-20260820-000000.md");
    const planB = join(planDir, "tester-main-account-plan-20260820-000001.md");
    const mockups = join(root, "approved-mockups.md");
    const image = join(root, "generated.png");
    writeFileSync(planA, BASE_PLAN);
    writeFileSync(planB, BASE_PLAN.replace("Checkout refresh", "Account refresh"));
    writeFileSync(mockups, MOCKUPS);
    writeFileSync(image, TINY_PNG);
    writeFileSync(join(root, "README.md"), "# Fixture\n");

    /**
     * 运行夹具仓库的 Git 命令
     * @param args Git 参数
     * @returns 子进程结果
     */
    const git = (...args: string[]) => spawnSync("git", args, {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
        env: {
            ...process.env,
            HOME: home,
            GIT_AUTHOR_NAME: "design fixture",
            GIT_AUTHOR_EMAIL: "design@fixture.test",
            GIT_COMMITTER_NAME: "design fixture",
            GIT_COMMITTER_EMAIL: "design@fixture.test",
        },
    });
    expect(git("init", "-q", "-b", "main").status).toBe(0);
    expect(git("add", "README.md").status).toBe(0);
    expect(git("commit", "-q", "-m", "seed plans").status).toBe(0);
    const commit = String(git("rev-parse", "--short", "HEAD").stdout).trim();
    expect(commit).toMatch(/^[a-f0-9]{7,40}$/);

    return {
        root,
        home,
        planA,
        planB,
        mockups,
        image,
        commit,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
            SLUG: "owner-repo",
            MOCKUPS_SOURCE: mockups,
        },
    };
}

/**
 * 运行计划发布命令序列
 * @param fx 隔离夹具
 * @param plan 计划路径
 * @param designRunId 设计评审运行编号
 * @param through 执行终点
 * @returns 命令结果
 */
function runPublication(
    fx: Fixture,
    plan: string,
    designRunId: string,
    through: "render" | "publish",
): CommandResult {
    const blocks = publicationBlocks(readFileSync(TEMPLATE, "utf8"));
    const common = {
        PLAN_FILE: plan,
        DESIGN_REVIEW_RUN_ID: designRunId,
    };
    const setup = runBash(fx, blocks.setup, common);
    if (setup.status !== 0) {
        return setup;
    }
    const planTemp = outputValue(setup.stdout, "PLAN_TEMP");
    const planBase = outputValue(setup.stdout, "PLAN_BASE");
    const mockupsTemp = outputValue(setup.stdout, "MOCKUPS_TEMP");
    writeFileSync(mockupsTemp, readFileSync(fx.mockups));

    const render = runBash(fx, blocks.render, {
        ...common,
        PLAN_TEMP: planTemp,
        PLAN_BASE: planBase,
        MOCKUPS_TEMP: mockupsTemp,
    });
    const rendered: CommandResult = {
        status: render.status,
        stdout: `${setup.stdout}${render.stdout}`,
        stderr: `${setup.stderr}${render.stderr}`,
    };
    if (render.status !== 0 || through === "render") {
        return rendered;
    }

    const publish = runBash(fx, blocks.publish, {
        ...common,
        PLAN_TEMP: planTemp,
        PLAN_BASE: planBase,
        MOCKUPS_TEMP: mockupsTemp,
    });
    return {
        status: publish.status,
        stdout: `${rendered.stdout}${publish.stdout}`,
        stderr: `${rendered.stderr}${publish.stderr}`,
    };
}

/**
 * 运行隔离 Bash 命令
 * @param fx 隔离夹具
 * @param script Bash 脚本
 * @param extraEnv 附加环境变量
 * @returns 命令结果
 */
function runBash(
    fx: Fixture,
    script: string,
    extraEnv: Record<string, string> = {},
): CommandResult {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", script], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 30_000,
        env: {...fx.env, ...extraEnv},
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

/**
 * 解析成功命令的 JSON 输出
 * @param result 命令结果
 * @returns JSON 对象
 */
function commandJson(result: CommandResult): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

/**
 * 读取键值输出中的指定值
 * @param stdout 标准输出
 * @param key 键名
 * @returns 键值
 */
function outputValue(stdout: string, key: string): string {
    const line = stdout.split("\n").find((entry) => entry.startsWith(`${key}=`));
    expect(line, `missing ${key} in production command output`).toBeDefined();
    return line!.slice(key.length + 1);
}

/**
 * 调用评审台账命令
 * @param fx 隔离夹具
 * @param command 台账子命令
 * @param input 标准输入
 * @returns 命令结果
 */
function reviewLog(
    fx: Fixture,
    command: "read" | "write",
    input = "",
): CommandResult {
    const result = spawnSync("bun", [REVIEW_LOG_CLI, command], {
        cwd: fx.root,
        encoding: "utf8",
        input,
        timeout: 20_000,
        env: fx.env,
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

/**
 * 解析评审台账记录
 * @param stdout 台账命令输出
 * @returns 台账记录
 */
function reviewRecords(stdout: string): Array<Record<string, unknown>> {
    const json = stdout.split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = json ? JSON.parse(json) : [];
    expect(Array.isArray(parsed)).toBe(true);
    return parsed as Array<Record<string, unknown>>;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        spawnSync("bun", [DESIGN_CLI, "daemon", "stop", "--force"], {
            cwd: dir,
            encoding: "utf8",
            timeout: 10_000,
            env: {
                ...process.env,
                HOME: join(dir, "home"),
                PARAX_STATE_ROOT: join(dir, "home", ".parax"),
                SLUG: "owner-repo",
            },
        });
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan-design-review production publication prose", () => {
    test("template and generated skill carry the same three publication blocks", () => {
        expect(publicationBlocks(readFileSync(GENERATED, "utf8")))
            .toEqual(publicationBlocks(readFileSync(TEMPLATE, "utf8")));
    });

    test("resolver output and generated skill carry the same artifact-runtime command blocks", () => {
        const resolver = genPlanDesignReview(RESOLVER_CONTEXT, "runtime");
        const generated = readFileSync(GENERATED, "utf8");
        for (const marker of [
            "parax-design.ts run create",
            "parax-design.ts image import",
            "parax-design.ts board render",
            "parax-design.ts board publish",
            "parax-design.ts board reload",
            "parax-design.ts run approve",
        ]) {
            expect(runtimeBlock(generated, marker)).toBe(runtimeBlock(resolver, marker));
        }
    });

    test("the extracted runtime commands create, import, render, publish, reload, and approve one run", async () => {
        const fx = fixture();
        const source = readFileSync(GENERATED, "utf8");
        const created = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts run create"),
            {
                "screen-or-coherent-screen-set": "Checkout",
                "frozen-branch": "main",
                "selected-plan-basename": basename(fx.planA),
                "unique-image-run-id": "image-run-prose",
            },
        )));
        const runDir = String(created["runDir"]);

        for (const label of ["A", "B", "C"]) {
            const imported = commandJson(runBash(fx, fill(
                runtimeBlock(source, "parax-design.ts image import"),
                {
                    "run-dir-from-create": runDir,
                    "A|B|C": label,
                    "exact-imagegen-result-path": fx.image,
                    "pass|fail|unchecked": label === "C" ? "unchecked" : "pass",
                    "concrete-problems-or-empty": label === "C" ? "Inspection unavailable" : "",
                },
            )));
            expect(imported["label"]).toBe(label);
        }

        const rendered = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts board render"),
            {
                "run-dir": runDir,
                "comparison-title": "Checkout directions",
            },
        )));
        expect(rendered).toMatchObject({
            runId: "image-run-prose",
            revision: 1,
            labels: ["A", "B", "C"],
        });
        const published = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts board publish"),
            {"run-dir": runDir},
        )));
        expect(String(published["url"])).toContain("127.0.0.1");
        expect(published["sourceDir"]).toBe(runDir);
        const listed = commandJson(runBash(
            fx,
            `bun ${JSON.stringify(DESIGN_CLI)} board list`,
        ));
        expect(listed["boards"]).toEqual([
            expect.objectContaining({runId: "image-run-prose", revision: 1, state: "serving"}),
        ]);

        const revised = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts board render"),
            {
                "run-dir": runDir,
                "comparison-title": "Checkout revised directions",
            },
        )));
        expect(revised).toMatchObject({runId: "image-run-prose", revision: 2});
        const reloaded = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts board reload"),
            {"run-dir": runDir},
        )));
        expect(reloaded).toMatchObject({
            reloaded: true,
            runId: "image-run-prose",
            revision: 2,
        });
        const revisedBoard = await fetch(String(published["url"]));
        expect(revisedBoard.status).toBe(200);
        expect(await revisedBoard.text()).toContain("Checkout revised directions");

        const approved = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts run approve"),
            {
                "run-dir": runDir,
                "A|B|C": "B",
                "confirmed-feedback-summary": "Use B with inline validation.",
            },
        )));
        expect(approved).toMatchObject({
            runId: "image-run-prose",
            plan: basename(fx.planA),
        });
        expect(String(approved["imagePath"])).toContain("variant-B.png");
        expect(existsSync(join(runDir, "approved.json"))).toBe(true);
    });

    test("staging through the locked mockup replacement leaves the selected plan unchanged", () => {
        const fx = fixture();
        const before = readFileSync(fx.planA, "utf8");
        const result = runPublication(fx, fx.planA, "design-review-staged", "render");
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(before);

        const staged = outputValue(result.stdout, "PLAN_TEMP");
        expect(existsSync(staged)).toBe(true);
        expect(checkPlanArtifactShape(readFileSync(staged, "utf8"))).toEqual([]);
        expect(extractDesignEvidence(readFileSync(staged, "utf8")).designReviewRunId)
            .toBe("design-review-staged");
    });

    test("the complete production sequence publishes one validated design revision", () => {
        const fx = fixture();
        const result = runPublication(fx, fx.planA, "design-review-published", "publish");
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain(`PLAN_DESIGN_REVIEW_PUBLISHED=${fx.planA}`);

        const plan = readFileSync(fx.planA, "utf8");
        expect(checkPlanArtifactShape(plan)).toEqual([]);
        expect(extractDesignEvidence(plan)).toMatchObject({
            designReviewRunId: "design-review-published",
            approvedMockups: [{screen: "Checkout", runId: "image-run-a"}],
        });
        expect(plan.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(plan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(existsSync(outputValue(result.stdout, "MOCKUPS_TEMP"))).toBe(false);
        expect(existsSync(outputValue(result.stdout, "PLAN_TEMP"))).toBe(false);
        expect(existsSync(outputValue(result.stdout, "PLAN_BASE"))).toBe(false);
    });

    test("the selected plan target isolates publication when two plans share one branch", () => {
        const fx = fixture();
        const beforeB = readFileSync(fx.planB, "utf8");
        const first = runPublication(fx, fx.planA, "design-review-a", "publish");
        expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
        expect(readFileSync(fx.planB, "utf8")).toBe(beforeB);

        const afterA = readFileSync(fx.planA, "utf8");
        const second = runPublication(fx, fx.planB, "design-review-b", "publish");
        expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(afterA);
        expect(extractDesignEvidence(readFileSync(fx.planB, "utf8")).designReviewRunId)
            .toBe("design-review-b");
    });

    test("a same-plan rerun replaces the owned design evidence instead of duplicating it", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-one", "publish").status).toBe(0);
        writeFileSync(fx.mockups, MOCKUPS.replace("image-run-a", "image-run-b"));
        const rerun = runPublication(fx, fx.planA, "design-review-two", "publish");
        expect(rerun.status, `${rerun.stdout}\n${rerun.stderr}`).toBe(0);

        const plan = readFileSync(fx.planA, "utf8");
        expect(plan.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(plan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(plan).not.toContain("design-review-one");
        expect(plan).not.toContain("image-run-a");
        expect(extractDesignEvidence(plan)).toMatchObject({
            designReviewRunId: "design-review-two",
            approvedMockups: [{runId: "image-run-b"}],
        });
    });

    test("post-publication ledger recovery appends only the missing plan-bound evidence", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-recovery", "publish").status).toBe(0);
        const published = readFileSync(fx.planA, "utf8");
        const beforeLedger = reviewLog(fx, "read");
        expect(beforeLedger.status, beforeLedger.stderr).toBe(0);
        expect(reviewRecords(beforeLedger.stdout)).toEqual([]);

        const row = {
            type: "plan-design-review",
            plan: basename(fx.planA),
            ts: "2026-08-22T00:00:00.000Z",
            status: "clean",
            unresolved: 0,
            issues_found: 0,
            visual_status: "pass",
            design_review_run_id: "design-review-recovery",
            approved_mockup_run_ids: ["image-run-a"],
            commit: fx.commit,
        };
        const write = reviewLog(fx, "write", `${JSON.stringify(row)}\n`);
        expect(write.status, write.stderr).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(published);

        const afterLedger = reviewLog(fx, "read");
        expect(afterLedger.status, afterLedger.stderr).toBe(0);
        expect(reviewRecords(afterLedger.stdout)).toEqual([row]);
        const design = extractDesignEvidence(readFileSync(fx.planA, "utf8"));
        expect(design.designReviewRunId).toBe(row.design_review_run_id);
        expect(design.approvedMockups.map((mockup) => mockup.runId))
            .toEqual(row.approved_mockup_run_ids);
    });

    test("the production plan checker accepts the published result", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-check", "publish").status).toBe(0);
        const rawCheck = spawnSync("bun", [PLAN_CLI, "check", fx.planA], {
            cwd: fx.root,
            encoding: "utf8",
            timeout: 20_000,
            env: fx.env,
        });
        const check: CommandResult = {
            status: rawCheck.status,
            stdout: String(rawCheck.stdout),
            stderr: String(rawCheck.stderr),
        };
        expect(check.status, check.stderr).toBe(0);
    });
});
